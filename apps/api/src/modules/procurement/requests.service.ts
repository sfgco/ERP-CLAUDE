import { Types } from 'mongoose';
import {
  FIN_PROJECT_REF_TYPE_AR,
  PRC_PRIORITY_AR,
  PRC_REQUEST_DEPARTMENT_ACTIONS,
  PRC_REQUEST_STATE_AR,
  arabicSearchRegex,
  type PrcCaseActionInput,
  type PrcRequestActionInput,
  type PrcRequestInput,
  type PrcRequestListQuery,
  type PrcRequestState,
  type PrcRequestType,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { publish } from '../../core/outbox/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { getSetting } from '../../core/settings/service';
import { nextNumber } from '../../core/numbering/service';
import { resolveRecord } from '../../core/records/resolvers';
import { riyadhDate } from '../../core/dates/businessDays';
import { applyTransition, availableTransitions, getWorkflow, initWorkflow } from '../../core/workflow/engine';
import { withTransaction } from '../../db';
import { departmentSideUserIds } from '../finance/access';
import { OID, departmentNames, logPrcEvent, prcEventsOf, prcReach, procurementUserIds, userNames, type PrcReach } from './access';
import { PrcCase, PrcRequest, type PrcRequestDoc } from './model';
import { PRC_REQUEST_WORKFLOW } from './workflows';
import { refuse } from './errors';

/**
 * «طلب الشراء» from the department's side [PRC §2, §9; EP §9.1; docs/PRC_PLAN.md §3.1, §4.1, §5; DECISIONS §31 Q2–Q4].
 * The department manager (or a delegate he named for Finance, as a preparer) fills a draft; only the manager sends it.
 * Procurement's steps on the same record (take, completion, refusal) come through the inbox and this module's port.
 */
type Doc = PrcRequestDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
const STATE_AR = PRC_REQUEST_STATE_AR;
/** Procurement's steps on its own request (the port's actions); the rest are the department's. */
export const PRC_REQUEST_PROCUREMENT_ACTIONS = ['take', 'ask_department', 'procurement_reject'] as const;
const EVENT: Record<string, string> = {
  send: 'procurement.request.sent',
  take: 'procurement.request.taken',
  ask_department: 'procurement.request.returned',
  answer: 'procurement.request.answered',
  procurement_reject: 'procurement.request.rejected',
  withdraw: 'procurement.request.withdrawn',
};

export async function typesList(): Promise<PrcRequestType[]> {
  return (await getSetting('procurement.requestTypes')) as PrcRequestType[];
}

// ---- Who is who on one request ----------------------------------------------------------------------------
/** The department side of a request: its manager, or a delegate who prepared it or is answering a completion request. */
export function side(r: PrcReach, d: Pick<Doc, 'departmentId' | 'requesterUserId' | 'state'> & { answeredByUserIds?: unknown[] | null; completion?: { askedBy?: string | null } | null }): 'manager' | 'delegate' | null {
  const dept = String(d.departmentId);
  if (r.managed.includes(dept)) return 'manager';
  if (
    r.delegated.includes(dept) &&
    (String(d.requesterUserId) === r.userId || (d.state === 'needs_info' && d.completion?.askedBy === 'procurement') || (d.answeredByUserIds ?? []).some((u) => String(u) === r.userId))
  )
    return 'delegate';
  return null;
}
/** Procurement and the executive read every request that has been sent; a draft is the department's alone. */
const canRead = (r: PrcReach, d: Parameters<typeof side>[1]) => !!side(r, d) || (r.reader && d.state !== 'draft');
/** Whoever raised, prepared or sent a request takes no Procurement step on it (plan §5.3 rule 1). */
export const ownRequest = (r: PrcReach, d: Pick<Doc, 'requesterUserId' | 'sentByUserId'>) => String(d.requesterUserId) === r.userId || String(d.sentByUserId ?? '') === r.userId;

export function relationsFor(r: PrcReach, d: Parameters<typeof side>[1] & Pick<Doc, 'sentByUserId'>): string[] {
  const rel: string[] = [];
  const s = side(r, d);
  if (s === 'manager') rel.push('dept_manager');
  if (s === 'delegate' || (s === 'manager' && r.delegated.includes(String(d.departmentId)))) rel.push('dept_delegate');
  if (!ownRequest(r, d)) {
    if (r.staff) rel.push('procurement_staff');
    if (r.manager) rel.push('procurement_manager');
  }
  return rel;
}
function listScope(r: PrcReach): Record<string, unknown> | null {
  const or: Record<string, unknown>[] = [];
  if (r.reader) or.push({ state: { $ne: 'draft' } });
  if (r.managed.length) or.push({ departmentId: { $in: r.managed.map((x) => new Types.ObjectId(x)) } });
  if (r.delegated.length)
    or.push({
      departmentId: { $in: r.delegated.map((x) => new Types.ObjectId(x)) },
      $or: [{ requesterUserId: new Types.ObjectId(r.userId) }, { state: 'needs_info', 'completion.askedBy': 'procurement' }, { answeredByUserIds: new Types.ObjectId(r.userId) }],
    });
  return or.length ? { $or: or } : null;
}
export async function loadRequest(req: AuthedRequest, id: string): Promise<{ r: PrcReach; d: Doc }> {
  const r = await prcReach(req);
  if (!OID.test(id)) throw notFound();
  const d = (await PrcRequest.findOne({ _id: id, deletedAt: null }).lean()) as unknown as Doc | null;
  if (!d || !canRead(r, d)) throw notFound();
  return { r, d };
}
export async function canAccessPrcRequest(req: AuthedRequest, id: string): Promise<boolean> {
  try {
    await loadRequest(req, id);
    return true;
  } catch {
    return false;
  }
}
export async function prcRequestLabel(idOrNumber: string) {
  const d = await PrcRequest.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] })
    .select('number items')
    .lean();
  return d ? { id: String(d._id), label: `${d.number}${d.items?.[0]?.description ? ` — ${d.items[0].description.slice(0, 60)}` : ''}` } : null;
}

// ---- Completeness ------------------------------------------------------------------------------------------
/** What «إرسال» needs [PRC §2]: the type, at least one line, the need date (not past) and the priority. */
async function missingForSend(d: Pick<Doc, 'typeCode' | 'items' | 'neededBy' | 'priority'>): Promise<{ path: string; message: string }[]> {
  const out: { path: string; message: string }[] = [];
  const types = await typesList();
  if (!d.typeCode) out.push({ path: 'typeCode', message: 'اختر نوع الطلب' });
  else if (!types.some((t) => t.code === d.typeCode && t.active)) out.push({ path: 'typeCode', message: 'نوع الطلب غير متاح' });
  if (!d.items?.length) out.push({ path: 'items', message: 'أضف سطراً واحداً على الأقل: وصف الاحتياج والكمية' });
  if (!d.neededBy) out.push({ path: 'neededBy', message: 'حدّد تاريخ الحاجة' });
  else if (d.neededBy < riyadhDate(new Date())) out.push({ path: 'neededBy', message: 'تاريخ الحاجة مضى' });
  if (!d.priority) out.push({ path: 'priority', message: 'حدّد الأولوية' });
  return out;
}

// ---- Shaping -----------------------------------------------------------------------------------------------
async function contextOf(docs: Doc[]) {
  const [types, depts, users, cases, def] = await Promise.all([
    typesList(),
    departmentNames(docs.map((d) => d.departmentId)),
    userNames(docs.flatMap((d) => [d.requesterUserId, d.sentByUserId])),
    PrcCase.find({ sourceType: 'prc_request', sourceId: { $in: docs.map((d) => d._id) } })
      .select('sourceId buyerUserId')
      .lean(),
    getWorkflow(PRC_REQUEST_WORKFLOW),
  ]);
  const buyerOf = new Map(cases.map((c) => [String(c.sourceId), c.buyerUserId ? String(c.buyerUserId) : null]));
  const buyers = await userNames([...buyerOf.values()]);
  return { typeAr: new Map(types.map((t) => [t.code, t.nameAr])), depts, users, buyerOf, buyers, def };
}
type Ctx = Awaited<ReturnType<typeof contextOf>>;

function cardOf(ctx: Ctx, d: Doc) {
  const buyer = ctx.buyerOf.get(String(d._id)) ?? null;
  return {
    _id: String(d._id),
    number: d.number,
    departmentId: String(d.departmentId),
    departmentAr: ctx.depts.get(String(d.departmentId))?.nameAr ?? '',
    requesterUserId: String(d.requesterUserId),
    requesterName: ctx.users.get(String(d.requesterUserId)) ?? d.requesterName ?? '',
    sentByName: d.sentByUserId ? (ctx.users.get(String(d.sentByUserId)) ?? d.sentByName ?? '') : '',
    sentAt: d.sentAt ?? null,
    typeCode: d.typeCode ?? null,
    typeAr: d.typeCode ? (ctx.typeAr.get(d.typeCode) ?? d.typeCode) : '',
    title: d.items?.[0]?.description ?? '',
    itemsCount: d.items?.length ?? 0,
    neededBy: d.neededBy ?? null,
    priority: (d.priority ?? null) as keyof typeof PRC_PRIORITY_AR | null,
    priorityAr: d.priority ? PRC_PRIORITY_AR[d.priority as keyof typeof PRC_PRIORITY_AR] : '',
    estimatedBudgetHalalas: d.estimatedBudgetHalalas ?? null,
    state: d.state as PrcRequestState,
    stateAr: STATE_AR[d.state as PrcRequestState],
    buyerName: buyer ? (ctx.buyers.get(buyer) ?? '') : '',
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

async function fullOf(ctx: Ctx, r: PrcReach, d: Doc) {
  const s = side(r, d);
  const rel = relationsFor(r, d);
  const actions = availableTransitions(ctx.def, d.state, rel)
    .filter((t) => (PRC_REQUEST_DEPARTMENT_ACTIONS as readonly string[]).includes(t.code))
    .filter((t) => t.code !== 'answer' || d.completion?.askedBy === 'procurement')
    .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason }));
  const editable = (d.state === 'draft' && (s === 'manager' || String(d.requesterUserId) === r.userId)) || (d.state === 'needs_info' && d.completion?.askedBy === 'procurement' && !!s);
  return {
    ...cardOf(ctx, d),
    items: (d.items ?? []).map((i) => ({ _id: String((i as { _id?: unknown })._id ?? ''), description: i.description, quantity: i.quantity, unit: i.unit, specifications: i.specifications ?? '' })),
    attachmentIds: (d.attachmentIds ?? []).map(String),
    projectRef: d.projectRef?.id ? { type: d.projectRef.type as string, typeAr: FIN_PROJECT_REF_TYPE_AR[d.projectRef.type as keyof typeof FIN_PROJECT_REF_TYPE_AR] ?? (d.projectRef.type as string), id: d.projectRef.id, label: d.projectRef.label ?? '' } : null,
    notes: d.notes ?? '',
    completion: d.completion?.askedBy
      ? { askedBy: d.completion.askedBy, reason: d.completion.reason ?? '', askedByName: d.completion.askedByName ?? '', askedAt: d.completion.askedAt ?? null, answeredAt: d.completion.answeredAt ?? null, answerNote: d.completion.answerNote ?? '' }
      : null,
    rejection: d.rejection?.at ? { reason: d.rejection.reason ?? '', byName: d.rejection.byName ?? '', at: d.rejection.at } : null,
    withdrawal: d.withdrawal?.at ? { reason: d.withdrawal.reason ?? '', byName: d.withdrawal.byName ?? '', at: d.withdrawal.at } : null,
    side: s,
    missing: d.state === 'draft' ? await missingForSend(d) : [],
    actions,
    can: { edit: editable, delete: d.state === 'draft' && (s === 'manager' || String(d.requesterUserId) === r.userId) },
    log: await prcEventsOf('prc_request', d._id),
  };
}

// ---- Lists and one request ---------------------------------------------------------------------------------
export async function listRequests(req: AuthedRequest, q: PrcRequestListQuery) {
  const r = await prcReach(req);
  const scope = listScope(r);
  if (!scope) throw forbidden('طلبات الشراء لمديري الأقسام والمفوضين منهم ولقسم المشتريات');
  const and: Record<string, unknown>[] = [scope, { deletedAt: null }];
  if (q.state) and.push({ state: q.state });
  if (q.departmentId) and.push({ departmentId: new Types.ObjectId(q.departmentId) });
  if (q.typeCode) and.push({ typeCode: q.typeCode });
  if (q.priority) and.push({ priority: q.priority });
  if (q.q) and.push({ $or: [{ number: q.q.trim().toUpperCase() }, { 'items.description': arabicSearchRegex(q.q) }] });
  const f = { $and: and };
  const [rows, total] = await Promise.all([
    PrcRequest.find(f)
      .sort({ updatedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    PrcRequest.countDocuments(f),
  ]);
  const docs = rows as unknown as Doc[];
  const ctx = await contextOf(docs);
  return { items: docs.map((d) => cardOf(ctx, d)), total, page: q.page, limit: q.limit };
}

export async function getRequest(req: AuthedRequest, id: string) {
  const { r, d } = await loadRequest(req, id);
  return fullOf(await contextOf([d]), r, d);
}

// ---- Draft and edits ---------------------------------------------------------------------------------------
async function resolveFields(req: AuthedRequest, input: PrcRequestInput) {
  const set: Record<string, unknown> = {};
  const unset: string[] = [];
  if (input.typeCode !== undefined) {
    const types = await typesList();
    if (!types.some((t) => t.code === input.typeCode && t.active)) throw badRequest('نوع الطلب غير متاح', [{ path: 'typeCode', message: 'اختر من القائمة' }]);
    set.typeCode = input.typeCode;
  }
  if (input.items !== undefined) set.items = input.items;
  if (input.neededBy !== undefined) set.neededBy = input.neededBy;
  if (input.priority !== undefined) set.priority = input.priority;
  if (input.estimatedBudgetHalalas !== undefined) set.estimatedBudgetHalalas = input.estimatedBudgetHalalas;
  if (input.notes !== undefined) set.notes = input.notes;
  if (input.projectRef !== undefined) {
    if (!input.projectRef) unset.push('projectRef');
    else {
      const found = await resolveRecord(input.projectRef.type, input.projectRef.id, req);
      if (!found) throw badRequest('المشروع أو العقد غير موجود', [{ path: 'projectRef', message: 'لم يُعثر على سجل بهذا الرقم' }]);
      set.projectRef = { type: input.projectRef.type, id: found.id, label: found.label };
    }
  }
  return { set, unset };
}

export async function createRequest(req: AuthedRequest, input: PrcRequestInput) {
  const r = await prcReach(req);
  if (!r.raise.length) throw forbidden('يرفع طلب الشراء مديرو الأقسام والموظفون المفوضون منهم');
  const departmentId = input.departmentId ?? (r.raise.length === 1 ? r.raise[0] : undefined);
  if (!departmentId) throw badRequest('اختر القسم مقدم الطلب', [{ path: 'departmentId', message: 'مطلوب' }]);
  if (!r.raise.includes(departmentId)) throw forbidden('لا ترفع طلبات شراء لهذا القسم');
  const { set } = await resolveFields(req, input);
  const def = await getWorkflow(PRC_REQUEST_WORKFLOW);
  const now = new Date();
  const doc = await withTransaction(async (session) => {
    const [d] = await PrcRequest.create(
      [
        {
          ...set,
          number: await nextNumber('purchaseRequest', session),
          departmentId,
          requesterUserId: req.auth.user._id,
          requesterName: req.auth.user.displayNameAr,
          attachmentIds: input.attachmentIds ?? [],
          ...(await initWorkflow(def, now)),
        },
      ],
      { session },
    );
    if (input.attachmentIds?.length) await claimAttachments(input.attachmentIds, 'prc_request', String(d._id), req.auth.user._id, session);
    await logPrcEvent(req, { sourceType: 'prc_request', sourceId: d._id, type: 'created', to: STATE_AR.draft }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'procurement.requests', resourceId: String(d._id), after: d.toObject() }, session);
    return d;
  });
  return getRequest(req, String(doc._id));
}

export async function updateRequest(req: AuthedRequest, id: string, input: PrcRequestInput) {
  const { r, d } = await loadRequest(req, id);
  const s = side(r, d);
  const draftEditor = d.state === 'draft' && (s === 'manager' || String(d.requesterUserId) === r.userId);
  const completing = d.state === 'needs_info' && d.completion?.askedBy === 'procurement' && !!s;
  if (!draftEditor && !completing) throw d.state === 'draft' || s ? badRequest('لا يُعدَّل الطلب بعد إرساله إلا عند طلب الاستكمال من المشتريات') : forbidden();
  if (input.departmentId && input.departmentId !== String(d.departmentId)) throw badRequest('لا يتغير القسم مقدم الطلب', [{ path: 'departmentId', message: 'أنشئ طلباً جديداً للقسم الآخر' }]);
  const { set, unset } = await resolveFields(req, input);
  const touched = [...Object.keys(set), ...unset];
  const add = input.attachmentIds?.filter((a) => !(d.attachmentIds ?? []).some((x) => String(x) === a)) ?? [];
  if (!touched.length && !add.length) return getRequest(req, id);
  await withTransaction(async (session) => {
    if (add.length) await claimAttachments(add, 'prc_request', id, req.auth.user._id, session);
    const upd = await PrcRequest.updateOne(
      { _id: d._id, state: d.state, updatedAt: d.updatedAt },
      { ...(Object.keys(set).length ? { $set: set } : {}), ...(unset.length ? { $unset: Object.fromEntries(unset.map((k) => [k, 1])) } : {}), ...(add.length ? { $addToSet: { attachmentIds: { $each: add } } } : {}) },
      { session },
    );
    if (upd.modifiedCount !== 1) throw badRequest('تغيّر الطلب أثناء العمل، حدّث الصفحة');
    await logPrcEvent(req, { sourceType: 'prc_request', sourceId: d._id, type: 'updated', fields: [...touched, ...(add.length ? ['attachmentIds'] : [])] }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'procurement.requests', resourceId: id, before: Object.fromEntries(touched.map((k) => [k, (d as Record<string, unknown>)[k]])), after: set }, session);
  });
  return getRequest(req, id);
}

/** A draft no one sent may be deleted by who prepared it or the department's manager (soft delete). */
export async function deleteDraft(req: AuthedRequest, id: string) {
  const { r, d } = await loadRequest(req, id);
  if (d.state !== 'draft') throw badRequest('تُحذف المسودة فقط؛ الطلب المرسل يُسحب بسبب');
  if (side(r, d) !== 'manager' && String(d.requesterUserId) !== r.userId) throw forbidden();
  await withTransaction(async (session) => {
    await PrcRequest.updateOne({ _id: d._id, state: 'draft' }, { $set: { deletedAt: new Date() } }, { session });
    await logPrcEvent(req, { sourceType: 'prc_request', sourceId: d._id, type: 'deleted' }, session);
    await recordAudit(actorFrom(req), { action: 'delete', resource: 'procurement.requests', resourceId: id, before: { state: d.state } }, session);
  });
  return { ok: true };
}

// ---- Transitions -------------------------------------------------------------------------------------------
async function move(req: AuthedRequest, r: PrcReach, d: Doc, code: string, opts: { reason?: string; note?: string; set?: Record<string, unknown>; addToSet?: Record<string, unknown>; attachments?: string[] }) {
  const def = await getWorkflow(PRC_REQUEST_WORKFLOW);
  const rel = relationsFor(r, d);
  const now = new Date();
  let to = d.state as PrcRequestState;
  await withTransaction(async (session) => {
    if (opts.attachments?.length) await claimAttachments(opts.attachments, 'prc_request', String(d._id), req.auth.user._id, session);
    const res = await applyTransition({
      def,
      record: { _id: d._id, number: d.number, state: d.state, stateEnteredAt: d.stateEnteredAt ?? d.createdAt, dueAt: d.dueAt ?? null, closedAt: d.closedAt ?? null },
      recordType: 'prc_request',
      transition: code,
      actor: actorFrom(req),
      actorRelations: rel,
      reason: opts.reason,
      departmentId: String(d.departmentId),
      now,
      session,
      persist: async (fields, s) =>
        (await PrcRequest.updateOne({ _id: d._id, state: d.state, deletedAt: null }, { $set: { ...fields, ...(opts.set ?? {}) }, ...(opts.addToSet ? { $addToSet: opts.addToSet } : {}) }, { session: s })).modifiedCount === 1,
    });
    to = res.to as PrcRequestState;
    await logPrcEvent(req, { sourceType: 'prc_request', sourceId: d._id, type: code, from: STATE_AR[d.state as PrcRequestState], to: STATE_AR[to], note: (opts.reason ?? opts.note)?.trim() || undefined }, session);
    await recordAudit(actorFrom(req), { action: code === 'procurement_reject' ? 'reject' : 'transition', resource: 'procurement.requests', resourceId: String(d._id), before: { state: d.state }, after: { state: to, reason: opts.reason } }, session);
    await publish({ type: EVENT[code] ?? 'procurement.request.updated', aggregateType: 'prc_request', aggregateId: String(d._id), actorUserId: r.userId, payload: { id: String(d._id), number: d.number, departmentId: String(d.departmentId), state: to, transition: code } }, session);
  });
  return to;
}

const by = (req: AuthedRequest, now: Date) => ({ byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: now });
async function departmentSide(d: Doc): Promise<string[]> {
  return [...new Set([String(d.requesterUserId), ...(d.sentByUserId ? [String(d.sentByUserId)] : []), ...(await departmentSideUserIds(d.departmentId))])];
}
async function buyerOrProcurement(d: Doc): Promise<string[]> {
  const c = await PrcCase.findOne({ sourceType: 'prc_request', sourceId: d._id }).select('buyerUserId').lean();
  return c?.buyerUserId ? [String(c.buyerUserId)] : procurementUserIds();
}
const bodyOf = (d: Doc, extra?: string) => `${d.number} — ${d.items?.[0]?.description?.slice(0, 80) ?? ''}${extra ? ` — ${extra}` : ''}`;
const linkOf = (d: Doc) => `/purchase-requests/${d._id}`;
const caseLinkOf = (d: Doc) => `/procurement/requests/prc_request/${d._id}`;

/** The department's steps: «إرسال» (manager), «الرد على طلب الاستكمال» (manager or delegate), «سحب الطلب» (manager). */
export async function requestAction(req: AuthedRequest, id: string, input: PrcRequestActionInput) {
  const { r, d } = await loadRequest(req, id);
  const me = r.userId;
  const now = new Date();
  const others = (ids: string[]) => [...new Set(ids)].filter((u) => u !== me);
  switch (input.action) {
    case 'send': {
      if (side(r, d) !== 'manager') throw forbidden('يرسل الطلب مدير القسم؛ الموظف المفوض يعدّ المسودة فقط');
      const missing = await missingForSend(d);
      if (missing.length) throw refuse(missing, 'الطلب غير مكتمل');
      await move(req, r, d, 'send', { note: input.note, set: { sentByUserId: req.auth.user._id, sentByName: req.auth.user.displayNameAr, sentAt: now } });
      await notify({ userIds: others(await procurementUserIds()), type: 'procurement.request.received', bodyAr: bodyOf(d), link: caseLinkOf(d), data: { sourceType: 'prc_request', sourceId: id } });
      break;
    }
    case 'answer': {
      if (d.state !== 'needs_info' || d.completion?.askedBy !== 'procurement') throw badRequest('لا يوجد طلب استكمال من المشتريات بانتظار الرد');
      if (!input.note?.trim() && !input.attachmentIds?.length) throw badRequest('اكتب الرد أو أرفق المستند المطلوب', [{ path: 'note', message: 'مطلوب' }]);
      await move(req, r, d, 'answer', {
        note: input.note,
        set: { 'completion.answeredAt': now, 'completion.answerNote': input.note?.trim() || null },
        addToSet: { answeredByUserIds: req.auth.user._id, ...(input.attachmentIds?.length ? { attachmentIds: { $each: input.attachmentIds } } : {}) },
        attachments: input.attachmentIds,
      });
      await notify({ userIds: others(await buyerOrProcurement(d)), type: 'procurement.request.answered', bodyAr: bodyOf(d, input.note?.trim()), link: caseLinkOf(d), data: { sourceType: 'prc_request', sourceId: id } });
      break;
    }
    case 'withdraw': {
      if (side(r, d) !== 'manager') throw forbidden('يسحب الطلب مدير القسم');
      await move(req, r, d, 'withdraw', { reason: input.reason, set: { withdrawal: { reason: input.reason?.trim(), ...by(req, now) } } });
      await notify({ userIds: others(await buyerOrProcurement(d)), type: 'procurement.request.withdrawn', bodyAr: bodyOf(d, input.reason?.trim()), link: caseLinkOf(d), data: { sourceType: 'prc_request', sourceId: id } });
      break;
    }
  }
  return getRequest(req, id);
}

/**
 * Procurement's steps on its own request, called by the inbox through the port: «استلام الطلب للمراجعة», «طلب استكمال
 * بيانات من القسم» and «رفض الطلب» (the Procurement manager). Nobody takes a step on a request he raised or sent.
 */
export async function procurementStep(req: AuthedRequest, id: string, input: PrcCaseActionInput) {
  const { r, d } = await loadRequest(req, id);
  if (!(PRC_REQUEST_PROCUREMENT_ACTIONS as readonly string[]).includes(input.action)) throw badRequest('إجراء غير معروف');
  if (!r.staff) throw forbidden('هذا الإجراء لقسم المشتريات');
  if (ownRequest(r, d)) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
  const now = new Date();
  const me = r.userId;
  const others = (ids: string[]) => [...new Set(ids)].filter((u) => u !== me);
  switch (input.action) {
    case 'take':
      await move(req, r, d, 'take', { note: input.note });
      break;
    case 'ask_department':
      await move(req, r, d, 'ask_department', {
        reason: input.reason,
        set: { completion: { askedBy: 'procurement', reason: input.reason?.trim(), askedByUserId: req.auth.user._id, askedByName: req.auth.user.displayNameAr, askedAt: now } },
      });
      await notify({ userIds: others(await departmentSide(d)), type: 'procurement.request.returned', bodyAr: bodyOf(d, input.reason?.trim()), link: linkOf(d), data: { requestId: id } });
      break;
    case 'procurement_reject':
      await move(req, r, d, 'procurement_reject', { reason: input.reason, set: { rejection: { reason: input.reason?.trim(), ...by(req, now) } } });
      await notify({ userIds: others(await departmentSide(d)), type: 'procurement.request.rejected', bodyAr: bodyOf(d, input.reason?.trim()), link: linkOf(d), data: { requestId: id } });
      break;
  }
}

/** The actions of the Procurement relation open to the caller now (the port's descriptors). */
export async function procurementActionsFor(r: PrcReach, d: Doc) {
  if (!r.staff || ownRequest(r, d)) return [];
  const def = await getWorkflow(PRC_REQUEST_WORKFLOW);
  return availableTransitions(def, d.state, relationsFor(r, d))
    .filter((t) => (PRC_REQUEST_PROCUREMENT_ACTIONS as readonly string[]).includes(t.code))
    .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason, fields: [] }));
}
