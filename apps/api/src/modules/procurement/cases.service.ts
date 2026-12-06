import { Types } from 'mongoose';
import {
  PRC_OPEN_PHASES,
  PRC_PHASES,
  PRC_PHASE_AR,
  PRC_PRIORITY_AR,
  PRC_SOURCE_AR,
  PRC_SOURCE_TYPES,
  arabicSearchRegex,
  type PrcCaseActionInput,
  type PrcCaseListQuery,
  type PrcCaseUpdateInput,
  type PrcPhase,
  type PrcPriority,
  type PrcSourceType,
  type PrcStageTargets,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { addBusinessDays, loadHolidaySet, riyadhDate } from '../../core/dates/businessDays';
import { withTransaction } from '../../db';
import { OID, departmentNames, logPrcEvent, prcEventsOf, prcReach, procurementUserIds, userNames } from './access';
import { PrcCase, PrcSyncState } from './model';
import type { PrcSourceRow } from './ports';
import { PORTS } from './sources';

/**
 * «صفحة استقبال طلبات الشراء» [PRC §10.1; docs/PRC_PLAN.md §3.2, §6; DECISIONS §31 Q1]. One inbox over the three
 * sources — the module's own purchase requests, Sales requests and Marketing tickets — each shown once under its own
 * number and state. The index is refreshed from the sources on every read (an `updatedAt` watermark per source) and
 * after every Procurement action; it can be rebuilt from the sources at any time. Procurement writes only its own
 * fields (the buyer, notes, files); every step on the source goes through the source's port and workflow.
 */

// ---- Keeping the index in step with the sources --------------------------------------------------------------
const REVIEW_PHASES: PrcPhase[] = ['new', 'review'];

export async function upsertRows(rows: PrcSourceRow[]): Promise<void> {
  if (!rows.length) return;
  const [holidays, targets] = await Promise.all([loadHolidaySet(), getSetting('procurement.stageTargetDays') as Promise<PrcStageTargets>]);
  for (const row of rows) {
    // «المدة المستهدفة» from arrival to Finance (Q17): only when the owner gave a value; nothing is late on an empty rule.
    const targetDueAt = targets.review && row.arrivedAt && REVIEW_PHASES.includes(row.phase) ? addBusinessDays(row.arrivedAt, targets.review, holidays) : null;
    const mirror = {
      number: row.number,
      departmentId: row.departmentId ? new Types.ObjectId(row.departmentId) : null,
      departmentCode: row.departmentCode,
      title: row.title,
      typeAr: row.typeAr,
      neededBy: row.neededBy,
      priority: row.priority,
      estimatedBudgetHalalas: row.estimatedBudgetHalalas,
      state: row.state,
      stateAr: row.stateAr,
      phase: row.phase,
      arrivedAt: row.arrivedAt,
      sourceDueAt: row.dueAt,
      targetDueAt,
      requesterUserIds: row.requesterUserIds.map((u) => new Types.ObjectId(u)),
      followerUserIds: row.followerUserIds.map((u) => new Types.ObjectId(u)),
      sourceUpdatedAt: row.updatedAt,
    };
    try {
      await PrcCase.updateOne({ sourceType: row.sourceType, sourceId: row.sourceId }, { $set: mirror }, { upsert: true });
    } catch (err) {
      // Two readers creating the same file at once: the unique index keeps one; the other retries as an update.
      if ((err as { code?: number }).code !== 11000) throw err;
      await PrcCase.updateOne({ sourceType: row.sourceType, sourceId: row.sourceId }, { $set: mirror });
    }
  }
}

/** Read every source changed since its watermark into the index. Cheap when nothing changed. */
export async function syncCases(only?: PrcSourceType[]): Promise<number> {
  let n = 0;
  for (const type of only ?? PRC_SOURCE_TYPES) {
    const state = await PrcSyncState.findOne({ sourceType: type }).lean();
    let since = state?.since ? new Date(state.since.getTime() - 1000) : undefined;
    for (;;) {
      const rows = await PORTS[type].rows({ since, limit: 500 });
      await upsertRows(rows);
      n += rows.length;
      if (!rows.length) break;
      const last = rows.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), rows[0].updatedAt);
      await PrcSyncState.updateOne({ sourceType: type }, { $set: { since: last, at: new Date() } }, { upsert: true });
      if (rows.length < 500 || (since && last.getTime() <= since.getTime())) break;
      since = last;
    }
  }
  return n;
}
/** Rebuild the index from the sources (the P1 takeover, and a repair tool). Procurement's own fields are kept. */
export async function rebuildCases(): Promise<number> {
  await PrcSyncState.deleteMany({});
  return syncCases();
}
export async function syncOne(type: PrcSourceType, id: string): Promise<void> {
  await upsertRows(await PORTS[type].rows({ ids: [id] }));
}

// ---- Lists -------------------------------------------------------------------------------------------------
/** «متأخر» before an order exists: the need date passed, the source's own deadline passed, or a stage target passed. */
function lateClause(now: Date): Record<string, unknown> {
  return { phase: { $in: PRC_OPEN_PHASES }, $or: [{ neededBy: { $lt: riyadhDate(now) } }, { sourceDueAt: { $lt: now } }, { targetDueAt: { $lt: now } }] };
}
/** The one filter builder of the inbox; the dashboard counts with it. */
export function caseFilter(q: Partial<PrcCaseListQuery>, userId: string, now = new Date()): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];
  if (q.source) and.push({ sourceType: q.source });
  if (q.department) and.push({ departmentCode: q.department });
  if (q.phase) and.push({ phase: q.phase });
  else if (q.open) and.push({ phase: { $in: PRC_OPEN_PHASES } });
  if (q.priority) and.push({ priority: q.priority });
  if (q.late) and.push(lateClause(now));
  if (q.buyerUserId) and.push({ buyerUserId: new Types.ObjectId(q.buyerUserId) });
  if (q.unassigned) and.push({ buyerUserId: null });
  if (q.mine) and.push({ buyerUserId: new Types.ObjectId(userId) });
  if (q.q) and.push({ $or: [{ number: q.q.trim().toUpperCase() }, { title: arabicSearchRegex(q.q) }, { typeAr: arabicSearchRegex(q.q) }] });
  return and.length ? { $and: and } : {};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function caseCards(rows: any[], now = new Date()) {
  const [names, depts] = await Promise.all([userNames(rows.map((c) => c.buyerUserId)), departmentNames(rows.map((c) => c.departmentId))]);
  const today = riyadhDate(now);
  return rows.map((c) => {
    const open = PRC_OPEN_PHASES.includes(c.phase);
    const needPassed = open && !!c.neededBy && c.neededBy < today;
    const sourceLate = open && !!c.sourceDueAt && new Date(c.sourceDueAt) < now;
    const targetLate = open && !!c.targetDueAt && new Date(c.targetDueAt) < now;
    return {
      _id: String(c._id),
      sourceType: c.sourceType as PrcSourceType,
      sourceAr: PRC_SOURCE_AR[c.sourceType as PrcSourceType],
      sourceId: String(c.sourceId),
      number: c.number as string,
      departmentCode: (c.departmentCode ?? '') as string,
      departmentAr: c.departmentId ? (depts.get(String(c.departmentId))?.nameAr ?? '') : '',
      title: (c.title ?? '') as string,
      typeAr: (c.typeAr ?? '') as string,
      neededBy: (c.neededBy ?? null) as string | null,
      priority: (c.priority ?? null) as PrcPriority | null,
      priorityAr: c.priority ? PRC_PRIORITY_AR[c.priority as PrcPriority] : '',
      state: c.state as string,
      stateAr: (c.stateAr || c.state) as string,
      phase: c.phase as PrcPhase,
      phaseAr: PRC_PHASE_AR[c.phase as PrcPhase],
      arrivedAt: (c.arrivedAt ?? null) as Date | null,
      buyerUserId: c.buyerUserId ? String(c.buyerUserId) : null,
      buyerName: c.buyerUserId ? (names.get(String(c.buyerUserId)) ?? '') : '',
      late: needPassed || sourceLate || targetLate,
      lateReasons: [...(needPassed ? ['تجاوز تاريخ الحاجة'] : []), ...(sourceLate ? ['تجاوز مهلة القسم المحيل'] : []), ...(targetLate ? ['تجاوز المدة المستهدفة'] : [])],
    };
  });
}
export type CaseCard = Awaited<ReturnType<typeof caseCards>>[number];

async function assertReader(req: AuthedRequest) {
  const r = await prcReach(req);
  if (!r.reader) throw forbidden('صفحة استقبال طلبات الشراء لقسم المشتريات والإدارة التنفيذية');
  return r;
}

export async function listCases(req: AuthedRequest, q: PrcCaseListQuery) {
  await assertReader(req);
  await syncCases();
  const f = caseFilter(q, String(req.auth.user._id));
  const [rows, total] = await Promise.all([
    PrcCase.find(f)
      .sort({ arrivedAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    PrcCase.countDocuments(f),
  ]);
  return { items: await caseCards(rows), total, page: q.page, limit: q.limit };
}

// ---- One file: the source read-only, Procurement's own panel, Procurement's steps open to the caller -------------
const assertType = (t: string): PrcSourceType => {
  if (!(PRC_SOURCE_TYPES as readonly string[]).includes(t)) throw notFound();
  return t as PrcSourceType;
};

export async function getCase(req: AuthedRequest, sourceType: string, sourceId: string) {
  const type = assertType(sourceType);
  if (!OID.test(sourceId)) throw notFound();
  const r = await assertReader(req);
  // The source decides whether the caller may open its record (404 otherwise).
  const detail = await PORTS[type].detail(req, sourceId);
  await upsertRows([detail.row]);
  const c = await PrcCase.findOne({ sourceType: type, sourceId }).lean();
  if (!c) throw notFound();
  const [card] = await caseCards([c]);
  const me = r.userId;
  const own = detail.row.requesterUserIds.includes(me);
  return {
    ...card,
    notes: c.notes ?? '',
    attachmentIds: (c.attachmentIds ?? []).map(String),
    targetDueAt: c.targetDueAt ?? null,
    source: { facts: detail.facts, items: detail.items, attachmentIds: detail.attachmentIds, log: detail.log, link: detail.sourceLink, extra: detail.extra },
    actions: r.staff ? detail.actions : [],
    can: {
      edit: r.staff && !own,
      // «إسناد الطلب»: the Procurement manager names anyone; an employee takes what nobody holds.
      assign: r.manager && !own,
      takeOver: r.staff && !own && !c.buyerUserId,
      act: r.staff,
    },
    events: await prcEventsOf(type, sourceId),
  };
}

export async function updateCase(req: AuthedRequest, sourceType: string, sourceId: string, input: PrcCaseUpdateInput) {
  const type = assertType(sourceType);
  const r = await prcReach(req);
  if (!r.staff) throw forbidden('ملف المشتريات يعدّله قسم المشتريات');
  const detail = await PORTS[type].detail(req, sourceId); // the caller may open the source
  await upsertRows([detail.row]);
  const c = await PrcCase.findOne({ sourceType: type, sourceId });
  if (!c) throw notFound();
  if (detail.row.requesterUserIds.includes(r.userId)) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
  const set: Record<string, unknown> = {};
  const events: { type: string; from?: string; to?: string; note?: string }[] = [];
  let assignedTo: string | null = null;
  if (input.buyerUserId !== undefined && String(c.buyerUserId ?? '') !== String(input.buyerUserId ?? '')) {
    const self = input.buyerUserId === r.userId && !c.buyerUserId;
    if (!r.manager && !self) throw forbidden('يُسند الطلب مدير المشتريات؛ الموظف يستلم ما لم يُسند');
    if (input.buyerUserId) {
      if (!(await procurementUserIds()).includes(input.buyerUserId)) throw badRequest('الموظف ليس من قسم المشتريات', [{ path: 'buyerUserId', message: 'اختر من موظفي المشتريات' }]);
      if (detail.row.requesterUserIds.includes(input.buyerUserId)) throw badRequest('لا يُسند الطلب إلى من رفعه أو أرسله', [{ path: 'buyerUserId', message: 'اختر موظفاً آخر' }]);
    }
    if (c.buyerUserId && !input.reason?.trim()) throw badRequest('اذكر سبب تغيير موظف المشتريات', [{ path: 'reason', message: 'السبب مطلوب عند إعادة الإسناد' }]);
    const names = await userNames([c.buyerUserId, input.buyerUserId]);
    set.buyerUserId = input.buyerUserId;
    assignedTo = input.buyerUserId;
    events.push({ type: !input.buyerUserId ? 'unassigned' : c.buyerUserId ? 'reassigned' : 'assigned', from: c.buyerUserId ? names.get(String(c.buyerUserId)) : undefined, to: input.buyerUserId ? names.get(input.buyerUserId) : undefined, note: input.reason?.trim() || undefined });
  }
  if (input.notes !== undefined && input.notes !== (c.notes ?? '')) {
    set.notes = input.notes;
    events.push({ type: 'notes', note: input.notes });
  }
  if (!Object.keys(set).length) return getCase(req, type, sourceId);
  await withTransaction(async (session) => {
    const upd = await PrcCase.updateOne({ _id: c._id, updatedAt: c.updatedAt }, { $set: set }, { session });
    if (upd.modifiedCount !== 1) throw conflict('تغيّر الملف أثناء العمل، حدّث الصفحة');
    for (const e of events) await logPrcEvent(req, { sourceType: type, sourceId, ...e }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'procurement.cases', resourceId: String(c._id), before: { buyerUserId: c.buyerUserId, notes: c.notes }, after: set }, session);
  });
  if (assignedTo && assignedTo !== r.userId)
    await notify({ userIds: [assignedTo], type: 'procurement.case.assigned', bodyAr: `${c.number} — ${c.title}`, link: `/procurement/requests/${type}/${sourceId}`, data: { sourceType: type, sourceId } });
  return getCase(req, type, sourceId);
}

/** One Procurement step on the source, through its port (the source's own workflow and rules apply). */
export async function actOnCase(req: AuthedRequest, sourceType: string, sourceId: string, input: PrcCaseActionInput) {
  const type = assertType(sourceType);
  const r = await prcReach(req);
  if (!r.staff) throw forbidden('هذا الإجراء لقسم المشتريات');
  if (!OID.test(sourceId)) throw notFound();
  const before = await PORTS[type].detail(req, sourceId); // the caller may open the source
  const label = before.actions.find((a) => a.code === input.action)?.labelAr ?? input.action;
  await PORTS[type].act(req, sourceId, input);
  await syncOne(type, sourceId);
  // «استلام الطلب للمراجعة»: whoever takes an unassigned request becomes its buyer.
  if (type === 'prc_request' && input.action === 'take') {
    const taken = await PrcCase.findOneAndUpdate({ sourceType: type, sourceId, buyerUserId: null }, { $set: { buyerUserId: req.auth.user._id } });
    if (taken) await logPrcEvent(req, { sourceType: type, sourceId, type: 'assigned', to: req.auth.user.displayNameAr });
  }
  // A step on another department's record is logged on Procurement's file too (the source keeps its own log).
  if (type !== 'prc_request') await logPrcEvent(req, { sourceType: type, sourceId, type: 'source_action', to: label, note: input.reason?.trim() || input.note?.trim() || undefined });
  await recordAudit(actorFrom(req), { action: 'transition', resource: 'procurement.cases', resourceId: `${type}:${sourceId}`, after: { action: input.action, reason: input.reason } });
  return getCase(req, type, sourceId);
}

// ---- Meta --------------------------------------------------------------------------------------------------
export const PHASE_OPTIONS = PRC_PHASES.map((code) => ({ code, labelAr: PRC_PHASE_AR[code] }));
