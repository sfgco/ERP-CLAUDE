import {
  IT_MANAGER_SETTINGS,
  IT_PRIORITIES,
  IT_PRIORITY_AR,
  IT_REQUEST_TYPE_AR,
  IT_SOURCE_AR,
  IT_SOURCE_TYPES,
  IT_STATUSES,
  IT_STATUS_AR,
  IT_OPEN_STATUSES,
  SETTING_DEFINITIONS,
  type ItCaseActionInput,
  type ItCaseUpdateInput,
  type ItChecklistItem,
  type ItSourceType,
  type ItSupportListQuery,
  type ItTargetHours,
  type SettingKey,
  zodIssues,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { getSetting, getSettingMeta, setSetting } from '../../core/settings/service';
import { recordAudit } from '../../core/audit/service';
import { withTransaction } from '../../db';
import { normalizeArabic } from '@eayni/shared';
import { departmentNames, itEventsOf, itPeople, itReach, logItEvent, userNames } from './access';
import { refuse } from './errors';
import { ItCase } from './model';
import { ItAsset } from './assets.model';
import { ItOutage, ItSystem } from './infra.model';
import type { ItSourceRow } from './ports';
import { portOf } from './sources';

/**
 * «طلبات الدعم الفني» [IT §7.1; docs/IT_PLAN.md §4, §6.1; DECISIONS §32 Q1–Q4] — one inbox over the three records that
 * already carry IT's work, read live through their ports. IT adds its own file (notes, the closing checklist) and its
 * own log; every step goes through the source's workflow.
 */
const isType = (t: string): t is ItSourceType => (IT_SOURCE_TYPES as readonly string[]).includes(t);
const HOUR = 3_600_000;

/** «متأخر» [Q3]: open past the owner's target for its priority, or past a date its source set. Never on an empty rule. */
export function lateOf(row: ItSourceRow, targets: ItTargetHours, now = new Date()): { late: boolean; dueAt: Date | null; dueLabelAr: string } {
  const hours = row.priority ? targets[row.priority] : null;
  const byTarget = hours ? new Date(row.createdAt.getTime() + hours * HOUR) : null;
  const candidates = [
    ...(byTarget ? [{ at: byTarget, labelAr: `المدة المستهدفة للأولوية «${IT_PRIORITY_AR[row.priority!]}» (${hours} ساعة)` }] : []),
    ...(row.sourceDueAt ? [{ at: row.sourceDueAt, labelAr: row.sourceDueLabelAr }] : []),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const due = candidates[0] ?? null;
  const open = IT_OPEN_STATUSES.includes(row.status);
  return { late: !!due && open && due.at.getTime() < now.getTime(), dueAt: due?.at ?? null, dueLabelAr: due?.labelAr ?? '' };
}

async function targetHours(): Promise<ItTargetHours> {
  return ((await getSetting('it.support.targetHours' as SettingKey)) ?? {}) as ItTargetHours;
}

/**
 * What each IT list is called in a refusal (the owner's walk 2026-12-07, point 2): a list, a step or a manager-only
 * action names itself — never «وارد التقنية» on the devices or «إعدادات التقنية» on a device's retirement.
 */
export const IT_AREA_AR = {
  support: 'وارد التقنية',
  settings: 'إعدادات التقنية',
  assets: 'الأجهزة والأصول',
  received: 'الأجهزة المستلمة بانتظار التسجيل',
  subscriptions: 'الاشتراكات التقنية',
  contracts: 'العقود التقنية',
  systems: 'الأنظمة والمنصات',
  outages: 'الأعطال والانقطاعات',
  infrastructure: 'الشبكات والبنية التحتية',
  projects: 'المشاريع التقنية',
} as const;
export type ItArea = keyof typeof IT_AREA_AR;
/** The step IT staff take on each list, for the refusal of someone outside IT. */
const STAFF_STEP_AR: Partial<Record<ItArea, string>> = {
  support: 'إجراءات وارد التقنية',
  assets: 'تسجيل الأجهزة وتسليمها وصيانتها',
  received: 'تسجيل الأجهزة المستلمة',
  subscriptions: 'تسجيل الاشتراكات التقنية',
};

export function requireReader(req: AuthedRequest, area: ItArea = 'support') {
  const r = itReach(req);
  if (!r.reader) throw forbidden(area === 'support' ? 'وارد التقنية لموظفي التقنية ومديرها والإدارة التنفيذية' : `${IT_AREA_AR[area]} لقسم التقنية والإدارة التنفيذية`);
  return r;
}
/** Who may act in the inbox or a register — checked before the body is read (403 before 400). */
export function requireItStaff(req: AuthedRequest, area: ItArea = 'support') {
  const r = itReach(req);
  if (!r.staff) {
    if (r.executive) throw forbidden(area === 'support' ? 'الإدارة التنفيذية تطّلع على وارد التقنية ولا تعمل عليه' : `الإدارة التنفيذية تطّلع على ${IT_AREA_AR[area]} ولا تعدّلها`);
    throw forbidden(`${STAFF_STEP_AR[area] ?? IT_AREA_AR[area]} لموظفي التقنية ومديرها`);
  }
  return r;
}
/** A manager-only step names itself: «استبعاد الأجهزة لمدير التقنية». */
export function requireItManager(req: AuthedRequest, step = 'إعدادات التقنية') {
  const r = itReach(req);
  if (!r.manager) throw forbidden(`${step} لمدير التقنية`);
  return r;
}

export async function itMeta(req: AuthedRequest) {
  const r = itReach(req);
  const [people, ticketFields] = await Promise.all([
    r.reader ? itPeople() : [],
    getSetting('tickets.departmentFields') as Promise<Record<string, { fields?: { key: string; options?: { value: string; labelAr: string; active?: boolean }[] }[] }>>,
  ]);
  const opts = ticketFields.it?.fields?.find((f) => f.key === 'itType')?.options ?? [];
  return {
    staff: r.staff,
    manager: r.manager,
    executive: r.executive,
    reader: r.reader,
    // it5 [Q27]: the system admin opens «الأمن والصلاحيات» (and the dashboard's security panel) without being in IT.
    admin: req.auth.roleCodes.includes('system_admin'),
    sources: IT_SOURCE_TYPES.map((code) => ({ code, labelAr: IT_SOURCE_AR[code] })),
    statuses: IT_STATUSES.map((code) => ({ code, labelAr: IT_STATUS_AR[code] })),
    priorities: IT_PRIORITIES.map((code) => ({ code, labelAr: IT_PRIORITY_AR[code] })),
    types: opts.length ? opts.filter((o) => o.active !== false).map((o) => ({ code: o.value, labelAr: o.labelAr })) : Object.entries(IT_REQUEST_TYPE_AR).map(([code, labelAr]) => ({ code, labelAr })),
    people,
  };
}

async function allRows(source?: ItSourceType): Promise<ItSourceRow[]> {
  const types = source ? [source] : [...IT_SOURCE_TYPES];
  return (await Promise.all(types.map((t) => portOf(t).rows({})))).flat();
}

async function present(rows: ItSourceRow[], targets: ItTargetHours) {
  const [people, depts] = await Promise.all([userNames(rows.map((r) => r.assigneeUserId)), departmentNames(rows.map((r) => r.departmentId))]);
  const now = new Date();
  return rows.map((r) => {
    const l = lateOf(r, targets, now);
    return {
      sourceType: r.sourceType,
      sourceAr: IT_SOURCE_AR[r.sourceType],
      sourceId: r.sourceId,
      number: r.number,
      title: r.title,
      typeCode: r.typeCode,
      typeAr: r.typeAr,
      requesterName: r.requesterName,
      departmentAr: r.departmentId ? (depts.get(r.departmentId) ?? '') : '',
      priority: r.priority,
      priorityAr: r.priority ? IT_PRIORITY_AR[r.priority] : '',
      status: r.status,
      statusAr: IT_STATUS_AR[r.status],
      state: r.state,
      stateAr: r.stateAr,
      assigneeUserId: r.assigneeUserId,
      assigneeName: r.assigneeUserId ? (people.get(r.assigneeUserId) ?? '') : '',
      createdAt: r.createdAt,
      processingStartedAt: r.processingStartedAt,
      resolvedAt: r.resolvedAt,
      closedAt: r.closedAt,
      rating: r.rating,
      autoClosed: r.autoClosed,
      late: l.late,
      dueAt: l.dueAt,
      dueLabelAr: l.dueLabelAr,
    };
  });
}

/** it5: every row of the inbox as the list shows it (late flags included) — for the dashboard and the KPIs. */
export async function supportRows() {
  const targets = await targetHours();
  return { rows: await present(await allRows(), targets), targets };
}

export async function listSupport(req: AuthedRequest, q: ItSupportListQuery) {
  const r = requireReader(req);
  const targets = await targetHours();
  const rows = await present(await allRows(q.source), targets);
  const needle = q.q ? normalizeArabic(q.q) : '';
  const filtered = rows.filter(
    (x) =>
      (!q.status || x.status === q.status) &&
      (!q.priority || x.priority === q.priority) &&
      (!q.type || x.typeCode === q.type) &&
      (!q.assigneeUserId || x.assigneeUserId === q.assigneeUserId) &&
      (!q.open || IT_OPEN_STATUSES.includes(x.status)) &&
      (!q.late || x.late) &&
      (!q.mine || x.assigneeUserId === r.userId) &&
      (!q.unassigned || (!x.assigneeUserId && IT_OPEN_STATUSES.includes(x.status) && x.sourceType !== 'offboarding')) &&
      (!needle || normalizeArabic(`${x.number} ${x.title} ${x.requesterName} ${x.typeAr}`).includes(needle)),
  );
  filtered.sort((a, b) => Number(b.late) - Number(a.late) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const counts = Object.fromEntries(IT_STATUSES.map((s) => [s, rows.filter((x) => x.status === s).length])) as Record<string, number>;
  return {
    items: filtered.slice((q.page - 1) * q.limit, q.page * q.limit),
    total: filtered.length,
    page: q.page,
    limit: q.limit,
    counts: { ...counts, late: rows.filter((x) => x.late).length, unassigned: rows.filter((x) => !x.assigneeUserId && IT_OPEN_STATUSES.includes(x.status) && x.sourceType !== 'offboarding').length },
    targetsSet: Object.values(targets).some((v) => !!v),
  };
}

async function checklistSetting(): Promise<ItChecklistItem[]> {
  return ((await getSetting('it.offboarding.checklist' as SettingKey)) ?? []) as ItChecklistItem[];
}

export async function getSupport(req: AuthedRequest, type: string, id: string) {
  const r = requireReader(req);
  if (!isType(type)) throw notFound();
  const detail = await portOf(type).detail(req, id);
  const [file, events, targets, list] = await Promise.all([ItCase.findOne({ sourceType: type, sourceId: id }).lean(), itEventsOf(type, id), targetHours(), type === 'offboarding' ? checklistSetting() : []]);
  const [row] = await present([detail.row], targets);
  const done = new Map((file?.checklist ?? []).map((c) => [c.code, c]));
  // Each active item of the list, plus any item already ticked that was later removed from the list (kept, never lost).
  const codes = [...list.filter((x) => x.active).map((x) => x.code), ...[...done.keys()].filter((c) => !list.some((x) => x.code === c && x.active))];
  const labels = new Map(list.map((x) => [x.code, x.labelAr]));
  const names = await userNames((file?.checklist ?? []).map((c) => c.byUserId));
  const [assets, systems, outage] = await Promise.all([
    file?.assetIds?.length ? ItAsset.find({ _id: { $in: file.assetIds } }).select('number typeCode brand model').lean() : [],
    file?.systemIds?.length ? ItSystem.find({ _id: { $in: file.systemIds } }).select('nameAr').lean() : [],
    file?.outageId ? ItOutage.findById(file.outageId).select('number title endedAt').lean() : null,
  ]);
  const self = detail.row.excludedUserIds.includes(r.userId);
  return {
    ...row,
    facts: detail.facts,
    attachmentIds: detail.attachmentIds,
    sourceLog: detail.log,
    sourceLink: detail.sourceLink,
    // The executive reads; the requester never works his own request (plan §5.3 rule 1).
    actions: r.staff && !self ? detail.actions : [],
    canEdit: r.staff && !self,
    notes: file?.notes ?? '',
    assets: assets.map((a) => ({ _id: String(a._id), number: a.number, label: [a.brand, a.model].filter(Boolean).join(' ') })),
    systems: systems.map((x) => ({ _id: String(x._id), nameAr: x.nameAr })),
    outage: outage ? { _id: String(outage._id), number: outage.number, title: outage.title, ongoing: !outage.endedAt } : null,
    checklist:
      type === 'offboarding'
        ? codes.map((code) => {
            const c = done.get(code);
            return { code, labelAr: labels.get(code) ?? c?.labelAr ?? code, done: !!c?.done, note: c?.note ?? '', at: c?.at ?? null, byName: c?.byUserId ? (names.get(String(c.byUserId)) ?? '') : '' };
          })
        : [],
    log: events,
  };
}

/** IT's notes and the closing checklist (Q31) — IT's own file, never the source. */
export async function updateSupport(req: AuthedRequest, type: string, id: string, input: ItCaseUpdateInput) {
  const r = requireItStaff(req);
  if (!isType(type)) throw notFound();
  const detail = await portOf(type).detail(req, id);
  if (detail.row.excludedUserIds.includes(r.userId)) throw forbidden('لا يعمل الموظف على طلبه أو إنهاء خدمته بنفسه');
  if (input.checklist && type !== 'offboarding') throw refuse([{ path: 'checklist', message: 'قائمة إغلاق الحسابات لإنهاء الخدمة فقط' }]);
  const before = await ItCase.findOne({ sourceType: type, sourceId: id }).lean();
  const set: Record<string, unknown> = {};
  const changes: { type: string; note: string }[] = [];
  if (input.notes !== undefined && input.notes !== (before?.notes ?? '')) {
    set.notes = input.notes;
    changes.push({ type: 'notes', note: input.notes });
  }
  if (input.assetIds) {
    const ids = [...new Set(input.assetIds)];
    const found = await ItAsset.find({ _id: { $in: ids } }).select('number').lean();
    if (found.length !== ids.length) throw refuse([{ path: 'assetIds', message: 'جهاز غير موجود في السجل' }]);
    const prev = (before?.assetIds ?? []).map(String).sort().join(',');
    if (prev !== [...ids].sort().join(',')) {
      set.assetIds = ids;
      changes.push({ type: 'assets', note: found.length ? `الأجهزة: ${found.map((a) => a.number).join('، ')}` : 'بلا جهاز' });
    }
  }
  if (input.systemIds) {
    const ids = [...new Set(input.systemIds)];
    const found = await ItSystem.find({ _id: { $in: ids }, deletedAt: null }).select('nameAr').lean();
    if (found.length !== ids.length) throw refuse([{ path: 'systemIds', message: 'نظام غير موجود في سجل الأنظمة' }]);
    if ((before?.systemIds ?? []).map(String).sort().join(',') !== [...ids].sort().join(',')) {
      set.systemIds = ids;
      changes.push({ type: 'systems', note: found.length ? `الأنظمة: ${found.map((x) => x.nameAr).join('، ')}` : 'بلا نظام' });
    }
  }
  if (input.outageId !== undefined && String(input.outageId ?? '') !== String(before?.outageId ?? '')) {
    const o = input.outageId ? await ItOutage.findById(input.outageId).select('number').lean() : null;
    if (input.outageId && !o) throw refuse([{ path: 'outageId', message: 'العطل غير موجود في سجل الأعطال' }]);
    set.outageId = input.outageId ?? null;
    changes.push({ type: 'outage', note: o ? `العطل: ${o.number}` : 'بلا عطل' });
  }
  if (input.checklist) {
    if (detail.row.status === 'done') throw refuse([{ path: 'checklist', message: 'أُكِّد إغلاق الحسابات؛ القائمة لا تتغير بعده' }]);
    const list = await checklistSetting();
    const known = new Map(list.filter((x) => x.active).map((x) => [x.code, x.labelAr]));
    const unknown = input.checklist.map((c, i) => ({ c, i })).filter(({ c }) => !known.has(c.code));
    if (unknown.length) throw refuse(unknown.map(({ c, i }) => ({ path: `checklist.${i}.code`, message: `البند «${c.code}» ليس في قائمة الحسابات` })));
    const prev = new Map((before?.checklist ?? []).map((c) => [c.code, c]));
    const now = new Date();
    set.checklist = input.checklist.map((c) => {
      const p = prev.get(c.code);
      const same = p && !!p.done === c.done && (p.note ?? '') === (c.note ?? '');
      return same ? p : { code: c.code, labelAr: known.get(c.code), done: c.done, note: c.note ?? '', at: now, byUserId: req.auth.user._id };
    });
    const ticked = input.checklist.filter((c) => c.done).map((c) => known.get(c.code));
    changes.push({ type: 'checklist', note: ticked.length ? `أُغلق: ${ticked.join('، ')}` : 'لا بند مؤشَّر' });
  }
  if (!changes.length) return getSupport(req, type, id);
  await withTransaction(async (session) => {
    await ItCase.updateOne({ sourceType: type, sourceId: id }, { $set: set, $setOnInsert: { sourceType: type, sourceId: id } }, { upsert: true, session });
    for (const c of changes) await logItEvent(req, { sourceType: type, sourceId: id, type: c.type, note: c.note }, session);
    await recordAudit(actorFrom(req), { action: before ? 'update' : 'create', resource: 'it_case', resourceId: `${type}:${id}`, before: before ? { notes: before.notes, checklist: before.checklist, assetIds: before.assetIds, systemIds: before.systemIds, outageId: before.outageId } : undefined, after: set }, session);
  });
  return getSupport(req, type, id);
}

/** One IT step through the source's own workflow (Q1). */
export async function actOnSupport(req: AuthedRequest, type: string, id: string, input: ItCaseActionInput) {
  const r = requireItStaff(req);
  if (!isType(type)) throw notFound();
  const detail = await portOf(type).detail(req, id);
  if (detail.row.excludedUserIds.includes(r.userId)) throw forbidden(type === 'ticket' ? 'مقدم الطلب لا يعالج طلبه؛ يغلقه بعد التأكد من الحل' : 'لا يعمل الموظف على طلبه أو إنهاء خدمته بنفسه');
  const offered = detail.actions.find((a) => a.code === input.action);
  if (!offered) throw forbidden(`الإجراء غير متاح لك الآن على ${detail.row.number} (${detail.row.stateAr})`);
  if (offered.requireReason && !input.reason) throw refuse([{ path: 'reason', message: `اذكر السبب لـ«${offered.labelAr}»` }]);
  const missing = offered.fields.filter((f) => f.required && f.kind !== 'boolean' && !(typeof input.values[f.key] === 'string' && (input.values[f.key] as string).trim()));
  if (missing.length) throw refuse(missing.map((f) => ({ path: `values.${f.key}`, message: `${f.labelAr} مطلوب` })));
  if (type === 'offboarding' && input.action === 'confirm') {
    // Q31: every account on the list is ticked, or the note says why one stays open.
    const file = await ItCase.findOne({ sourceType: type, sourceId: id }).lean();
    const ticked = new Set((file?.checklist ?? []).filter((c) => c.done).map((c) => c.code));
    const open = (await checklistSetting()).filter((x) => x.active && !ticked.has(x.code));
    if (open.length && !input.note?.trim())
      throw refuse([{ path: 'note', message: `لم تؤشَّر: ${open.map((x) => x.labelAr).join('، ')} — أغلقها في القائمة أو اذكر السبب في الملاحظة` }]);
  }
  await portOf(type).act(req, id, input);
  await logItEvent(req, { sourceType: type, sourceId: id, type: 'source_action', from: detail.row.stateAr, to: offered.labelAr, note: input.reason ?? input.note });
  return getSupport(req, type, id);
}

// ---- «إعدادات التقنية» (plan §3.11) -------------------------------------------------------------------------
const KEYS = IT_MANAGER_SETTINGS as readonly string[];
/** Procurement's purchase-request types, read for the choice of the ones that count as IT devices (Q13). */
async function prcRequestTypes(): Promise<{ code: string; nameAr: string; active: boolean }[]> {
  return ((await getSetting('procurement.requestTypes' as SettingKey)) ?? []) as { code: string; nameAr: string; active: boolean }[];
}
export async function listItSettings(req: AuthedRequest) {
  const r = requireReader(req, 'settings');
  return {
    canEdit: r.manager,
    priorities: IT_PRIORITIES.map((code) => ({ code, labelAr: IT_PRIORITY_AR[code] })),
    requestTypes: (await prcRequestTypes()).map((x) => ({ code: x.code, nameAr: x.nameAr, active: x.active !== false })),
    items: await Promise.all(
      KEYS.map(async (key) => {
        const d = SETTING_DEFINITIONS[key as SettingKey];
        const meta = await getSettingMeta(key as SettingKey);
        return { key, labelAr: d.labelAr, descriptionAr: d.descriptionAr ?? '', value: meta.value, provisional: !!meta.provisional };
      }),
    ),
  };
}
export async function setItSetting(req: AuthedRequest, key: string, value: unknown) {
  requireItManager(req);
  if (!KEYS.includes(key)) throw notFound();
  if (value === undefined) throw refuse([{ path: 'value', message: 'القيمة مطلوبة' }]);
  const parsed = SETTING_DEFINITIONS[key as SettingKey].schema.safeParse(value);
  if (!parsed.success) throw refuse(zodIssues(parsed.error.issues).map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })), 'القيمة غير صحيحة');
  if (key === 'it.assets.deviceRequestTypes') {
    const known = new Set((await prcRequestTypes()).map((x) => x.code));
    const bad = (parsed.data as string[]).findIndex((c) => !known.has(c));
    if (bad >= 0) throw refuse([{ path: `value.${bad}`, message: `«${(parsed.data as string[])[bad]}» ليس من أنواع طلبات الشراء` }]);
  }
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  return listItSettings(req);
}
