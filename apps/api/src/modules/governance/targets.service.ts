import {
  BD_DEPARTMENT_CODE,
  DEPARTMENT_NAMES_AR,
  TARGET_CLASSIFICATION_AR,
  TARGET_EDITOR_ROLE_AR,
  TARGET_PERIOD_KIND_AR,
  TARGET_STATUS_AR,
  targetPeriodAr,
  type TargetChange,
  type TargetClassificationKind,
  type TargetEditorRole,
  type TargetInput,
  type TargetListQuery,
  type TargetSource,
  type TargetStatus,
} from '@eayni/shared';
import type { FilterQuery } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { Department, Site } from '../../core/org/model';
import { User } from '../../core/auth/model';
import { campaignNames, metricNames } from '../marketing/analysis.service';
import { Target, type TargetDoc } from '../../core/targets/model';
import { changeTarget, createTarget, missingBound, targetPeriodBounds, targetStatus, targetVersions } from '../../core/targets/service';
import { OID, departmentMemberIds, departmentNames, governanceUserIds, govReach, requireMember, type GovReach } from './access';
import { actualOf, measureOf, measures, serviceClassifications, systemReader } from './actuals';
import { refuse } from './errors';

/**
 * «توزيع المستهدفات» and «الربط التلقائي بين المستهدفات والنتائج الفعلية» [GOV §1.4, §1.5, §1.6; answers a, c; plan §8;
 * DECISIONS §34 Q16–Q19]. Governance distributes and edits; the manager of the target's department changes his own
 * department's bounds with a reason (answer a); Governance is told of every change made by someone else. Actuals are
 * read from the owning module (actuals.ts), never typed.
 */
const display = (r: GovReach) => r.member || r.executive;

/**
 * The screen a target is read and written through (port P1 of docs/BD_PLAN.md, bd-b2): Governance's, or Business
 * Development's — BD creates and edits the same records through the same core service, never a second copy (DECISIONS §35
 * answer a). The desk decides who is a member there, the editor role written on a version, the link and the audit
 * resource; the store, the cell rule, the actual and the history stay one.
 */
export interface TargetsDesk {
  reach: (req: AuthedRequest) => GovReach;
  requireMember: (req: AuthedRequest, step: string) => GovReach;
  source: TargetSource;
  role: Extract<TargetEditorRole, 'governance' | 'business_development'>;
  link: (id: string) => string;
  auditResource: string;
  readersAr: string;
}
export const GOV_TARGETS_DESK: TargetsDesk = {
  reach: govReach,
  requireMember,
  source: 'governance',
  role: 'governance',
  link: (id) => `/governance/targets/${id}`,
  auditResource: 'governance.targets',
  readersAr: 'لقسم الحوكمة والرقابة والإدارة التنفيذية',
};

/** Who reads a target: the desk's members and the executive all of them; a department manager his department's. */
function circle(r: GovReach): FilterQuery<unknown> | null {
  if (display(r)) return null;
  return { departmentId: { $in: r.managedDepartmentIds } };
}
async function loadVisible(req: AuthedRequest, id: string, desk: TargetsDesk = GOV_TARGETS_DESK) {
  if (!OID.test(id)) throw notFound('المستهدف غير موجود');
  const r = desk.reach(req);
  const c = circle(r);
  if (c && !r.managedDepartmentIds.length) throw forbidden(`المستهدفات ${desk.readersAr} ولمدير الإدارة في مستهدفات إدارته`);
  const t = (await Target.findOne({ _id: id, ...(c ?? {}) }).lean()) as unknown as TargetDoc | null;
  if (!t) throw notFound('المستهدف غير موجود');
  return { t, r };
}

/** Who may change a target (403 before 400): the desk's members, or the manager of the target's department (answer a). */
export async function requireTargetEditor(req: AuthedRequest, id: string, desk: TargetsDesk = GOV_TARGETS_DESK) {
  const r = desk.reach(req);
  if (r.executive && !r.member) throw forbidden('الإدارة التنفيذية تطّلع على المستهدفات ولا تعدّلها');
  if (!r.member && !r.managedDepartmentIds.length) throw forbidden(`تعديل المستهدفات ${desk.readersAr.replace(' والإدارة التنفيذية', '')} ولمدير الإدارة في مستهدفات إدارته`);
  const { t } = await loadVisible(req, id, desk);
  return { r, t };
}
export function requireTargetsReader(req: AuthedRequest, desk: TargetsDesk = GOV_TARGETS_DESK) {
  const r = desk.reach(req);
  if (!display(r) && !r.managedDepartmentIds.length) throw forbidden(`المستهدفات ${desk.readersAr} ولمدير الإدارة في مستهدفات إدارته`);
  return r;
}

/**
 * Who hears of a target's change or low performance besides the department's manager: Governance and Business Development
 * (GOV answer a; DECISIONS §35 Q10, Q28), each with the link to its own screen.
 */
async function watchers(exceptUserId?: string, only?: TargetsDesk['role']): Promise<{ userIds: string[]; link: (id: string) => string }[]> {
  const gov = (await governanceUserIds()).filter((u) => u !== exceptUserId);
  const bd = (await departmentMemberIds(BD_DEPARTMENT_CODE)).filter((u) => u !== exceptUserId && !gov.includes(u));
  return [
    { role: 'governance', userIds: gov, link: (id: string) => `/governance/targets/${id}` },
    { role: 'business_development', userIds: bd, link: (id: string) => `/bd/targets/${id}` },
  ].filter((w) => w.userIds.length && (!only || w.role === only));
}

async function siteNames(ids: unknown[]) {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  if (!uniq.length) return new Map<string, string>();
  const rows = await Site.find({ _id: { $in: uniq } }).select('nameAr').lean();
  return new Map(rows.map((s) => [String(s._id), (s as { nameAr?: string }).nameAr ?? '']));
}

type Names = { sites: Map<string, string>; users: Map<string, string>; campaigns: Map<string, string>; metrics: Map<string, string> };
/** A Marketing analysis metric that is not one of Marketing's KPIs is not in the registry: Marketing names it. */
const unregisteredMkt = (code: string) => code.startsWith('mkt.') && !measureOf(code);
function measureNameAr(code: string, names: Pick<Names, 'metrics'>): string {
  return measureOf(code)?.nameAr ?? names.metrics.get(code.slice(4)) ?? code;
}

/** The rep, campaign and platform of a module's own cell (g6) — or the department-wide cell carries none of them. */
async function scopeNames(all: TargetDoc[]): Promise<Names> {
  const userIds = [...new Set(all.map((t) => t.scope?.userId).filter(Boolean).map(String))];
  const [sites, users, campaigns, metrics] = await Promise.all([
    siteNames(all.map((t) => t.siteId)),
    userIds.length ? User.find({ _id: { $in: userIds } }).select('displayNameAr').lean() : Promise.resolve([]),
    campaignNames(all.map((t) => t.scope?.campaignId).filter(Boolean).map(String)),
    all.some((t) => unregisteredMkt(t.measure)) ? metricNames() : Promise.resolve(new Map<string, string>()),
  ]);
  return { sites, users: new Map(users.map((u) => [String(u._id), (u as { displayNameAr?: string }).displayNameAr ?? ''])), campaigns, metrics };
}
function scopeAr(t: TargetDoc, names: Names): string | null {
  const parts = [
    t.scope?.userId ? `المندوب: ${names.users.get(String(t.scope.userId)) || 'موظف غير معروف'}` : null,
    t.scope?.campaignId ? `الحملة: ${names.campaigns.get(String(t.scope.campaignId)) || 'حملة غير معروفة'}` : null,
    t.scope?.platform ? `المنصة: ${t.scope.platform}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

async function rowOf(req: AuthedRequest, t: TargetDoc, depts: Map<string, string>, names: Names, now = new Date()) {
  const sites = names.sites;
  const m = measureOf(t.measure);
  const read = await actualOf(req, t as never, now);
  const computed = read.source === 'none' ? { status: 'no_source' as TargetStatus, achievementBp: null, gap: null } : targetStatus(read.actual, t.minValue ?? null, t.maxValue ?? null, t.direction as 'higher' | 'lower');
  const { from, to } = targetPeriodBounds(t.period);
  const running = from <= now && now < to;
  // Pace for the running period (Q17): the elapsed share of the bound the direction looks at.
  const share = running ? (now.getTime() - from.getTime()) / (to.getTime() - from.getTime()) : null;
  const bound = t.direction === 'higher' ? (t.minValue ?? null) : (t.maxValue ?? null);
  const expectedNow = share !== null && bound !== null && m?.cumulative ? Math.round(bound * share) : null;
  return {
    _id: String(t._id),
    number: t.number,
    year: t.year,
    periodKind: t.periodKind,
    periodKindAr: TARGET_PERIOD_KIND_AR[t.periodKind as keyof typeof TARGET_PERIOD_KIND_AR],
    period: t.period,
    periodAr: targetPeriodAr(t.period),
    departmentId: t.departmentId ? String(t.departmentId) : null,
    departmentCode: t.departmentCode,
    departmentNameAr: depts.get(String(t.departmentId)) ?? DEPARTMENT_NAMES_AR[t.departmentCode as keyof typeof DEPARTMENT_NAMES_AR] ?? t.departmentCode,
    siteId: t.siteId ? String(t.siteId) : null,
    siteNameAr: t.siteId ? (sites.get(String(t.siteId)) ?? '') : 'كل الجمعية',
    scopeAr: scopeAr(t, names),
    classification: t.classification?.kind ? { kind: t.classification.kind, kindAr: TARGET_CLASSIFICATION_AR[t.classification.kind as TargetClassificationKind], ref: t.classification.ref, labelAr: t.classification.labelAr } : null,
    measure: t.measure,
    measureAr: measureNameAr(t.measure, names),
    unit: t.unit,
    direction: t.direction,
    minValue: t.minValue ?? null,
    maxValue: t.maxValue ?? null,
    developmentActions: t.developmentActions ?? '',
    actual: read.actual,
    actualNoteAr: read.noteAr ?? null,
    achievementBp: computed.achievementBp,
    gap: computed.gap,
    status: computed.status,
    statusAr: TARGET_STATUS_AR[computed.status],
    expectedNow,
    pace: expectedNow === null || read.actual === null ? null : (t.direction === 'higher' ? read.actual >= expectedNow : read.actual <= expectedNow) ? 'ahead' : 'behind',
    version: t.version,
    source: t.source,
    updatedByName: t.updatedByName ?? '',
    updatedAt: t.updatedAt ?? null,
  };
}

/** The catalogue a form needs: measures with their unit and direction, the classifications and the sites (answer c). */
export async function targetsMeta(req: AuthedRequest, desk: TargetsDesk = GOV_TARGETS_DESK) {
  const r = requireTargetsReader(req, desk);
  const sites = await Site.find({ deletedAt: null }).select('nameAr').sort({ nameAr: 1 }).lean();
  return {
    canCreate: r.member,
    measures: measures().map((m) => ({ code: m.code, nameAr: m.nameAr, unit: m.unit, direction: m.direction, module: m.module, sourced: m.sourced, cumulative: m.cumulative, byService: m.byService })),
    sites: sites.map((s) => ({ id: String(s._id), nameAr: (s as { nameAr?: string }).nameAr ?? '' })),
    classifications: { service: serviceClassifications() },
    managedDepartmentIds: r.managedDepartmentIds,
  };
}

async function cellFrom(input: TargetInput, source: TargetSource = 'governance') {
  const problems: { path: string; message: string }[] = [];
  const dept = await Department.findOne({ _id: input.departmentId, deletedAt: null }).select('code nameAr').lean();
  if (!dept) problems.push({ path: 'departmentId', message: 'الإدارة غير موجودة' });
  const m = measureOf(input.measure);
  if (!m) problems.push({ path: 'measure', message: 'المؤشر غير معروف: اختره من القائمة' });
  if (input.siteId && !(await Site.exists({ _id: input.siteId, deletedAt: null }))) problems.push({ path: 'siteId', message: 'المنطقة غير موجودة' });
  let labelAr = input.classificationRef ?? '';
  if (input.classificationKind === 'service') {
    const s = serviceClassifications().find((x) => x.ref === input.classificationRef);
    if (!s) problems.push({ path: 'classificationRef', message: 'الخدمة غير معروفة: اخترها من القائمة' });
    else labelAr = s.labelAr;
  }
  if (m) {
    const miss = missingBound(m.direction, { minValue: input.minValue ?? null, maxValue: input.maxValue ?? null });
    if (miss) problems.push(miss);
  }
  if (problems.length) throw refuse(problems);
  return {
    cell: {
      source,
      year: input.year,
      periodKind: input.periodKind,
      period: input.period,
      siteId: input.siteId ?? null,
      departmentId: input.departmentId,
      departmentCode: (dept as { code: string }).code,
      classification: input.classificationKind ? { kind: input.classificationKind, ref: input.classificationRef as string, labelAr } : null,
      measure: m!.code,
      unit: m!.unit,
      direction: m!.direction,
    },
    deptName: (dept as { nameAr: string }).nameAr,
  };
}

export async function createGovTarget(req: AuthedRequest, input: TargetInput, desk: TargetsDesk = GOV_TARGETS_DESK) {
  const r = desk.requireMember(req, 'توزيع المستهدفات');
  const { cell } = await cellFrom(input, desk.source);
  const doc = await withTransaction(async (session) => {
    const t = await createTarget(cell, { minValue: input.minValue ?? null, maxValue: input.maxValue ?? null, developmentActions: input.developmentActions ?? '' }, { userId: r.userId, name: r.nameAr, role: desk.role }, input.reason ?? '', session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'create', resource: desk.auditResource, resourceId: String(t._id), after: { number: t.number, key: t.key, minValue: t.minValue, maxValue: t.maxValue } }, session ?? undefined);
    return t;
  });
  // A new cell is news for the other oversight department (DECISIONS §35 Q10); its own members see it in the list.
  for (const w of await watchers(r.userId, desk.role === 'governance' ? 'business_development' : 'governance'))
    await notify({ userIds: w.userIds, type: 'target.changed', bodyAr: `${doc.number} — ${measureOf(doc.measure)?.nameAr ?? doc.measure} — ${targetPeriodAr(doc.period)} — ${r.nameAr} (${TARGET_EDITOR_ROLE_AR[desk.role]})`, link: w.link(String(doc._id)), data: { targetId: String(doc._id), version: 1 } });
  return getGovTarget(req, String(doc._id), desk);
}

/**
 * A new version (answer a): Governance changes any target; the manager of the target's department changes his own
 * department's bounds and actions, with a reason. Governance (and Business Development, when it exists) is told of
 * every change made by someone else.
 */
export async function changeGovTarget(req: AuthedRequest, id: string, input: TargetChange, desk: TargetsDesk = GOV_TARGETS_DESK) {
  const { r, t } = await requireTargetEditor(req, id, desk);
  const role: TargetEditorRole = r.member ? desk.role : 'department_manager';
  if (!r.member && !r.managedDepartmentIds.includes(String(t.departmentId))) throw forbidden('يعدّل مدير الإدارة مستهدفات إدارته فقط');
  const miss = missingBound(t.direction as 'higher' | 'lower', { minValue: input.minValue ?? null, maxValue: input.maxValue ?? null });
  if (miss) throw refuse([miss]);
  const out = await withTransaction(async (session) => {
    const res = await changeTarget(id, input.version, { minValue: input.minValue ?? null, maxValue: input.maxValue ?? null, developmentActions: input.developmentActions ?? t.developmentActions ?? '' }, { userId: r.userId, name: r.nameAr, role }, input.reason, session ?? undefined);
    if (!res) throw notFound('المستهدف غير موجود');
    await recordAudit(actorFrom(req), { action: 'update', resource: desk.auditResource, resourceId: id, before: { version: res.before.version, minValue: res.before.minValue, maxValue: res.before.maxValue }, after: { version: res.after.version, minValue: res.after.minValue, maxValue: res.after.maxValue, reason: input.reason, by: role } }, session ?? undefined);
    return res;
  });
  // Governance and Business Development are told of every change made by someone else (GOV answer a; DECISIONS §35 Q10).
  const bodyAr = `${t.number} — ${measureNameAr(t.measure, await scopeNames([t as TargetDoc]))} — ${targetPeriodAr(t.period)} — ${r.nameAr} (${TARGET_EDITOR_ROLE_AR[role]}): ${input.reason}`;
  for (const w of await watchers(r.userId))
    await notify({ userIds: w.userIds, type: 'target.changed', bodyAr, link: w.link(id), data: { targetId: id, version: out.after.version } });
  return getGovTarget(req, id, desk);
}

export async function listGovTargets(req: AuthedRequest, q: TargetListQuery, desk: TargetsDesk = GOV_TARGETS_DESK) {
  const r = requireTargetsReader(req, desk);
  const filter: FilterQuery<unknown> = { withdrawn: { $ne: true } };
  const c = circle(r);
  if (c) Object.assign(filter, c);
  if (q.mine) filter.departmentId = { $in: r.managedDepartmentIds };
  if (q.year) filter.year = q.year;
  if (q.periodKind) filter.periodKind = q.periodKind;
  if (q.period) filter.period = q.period;
  if (q.departmentId) filter.departmentId = c || q.mine ? { $in: r.managedDepartmentIds.filter((d) => d === q.departmentId) } : q.departmentId;
  if (q.siteId) filter.siteId = q.siteId;
  if (q.measure) filter.measure = q.measure;
  const all = (await Target.find(filter).sort({ year: -1, period: -1, number: -1 }).limit(1000).lean()) as unknown as TargetDoc[];
  const depts = await departmentNames(all.map((t) => t.departmentId));
  const names = await scopeNames(all);
  // The status is computed, so a status filter reads every row of the other filters first (at most 1000).
  const rows = await Promise.all(all.map((t) => rowOf(req, t, depts, names)));
  const kept = q.status ? rows.filter((x) => x.status === q.status) : rows;
  const counts = Object.fromEntries((['below', 'achieved', 'exceeded', 'no_source', 'no_data'] as TargetStatus[]).map((s) => [s, rows.filter((x) => x.status === s).length]));
  return { items: kept.slice((q.page - 1) * q.limit, q.page * q.limit), total: kept.length, page: q.page, limit: q.limit, counts, canCreate: r.member };
}

export async function getGovTarget(req: AuthedRequest, id: string, desk: TargetsDesk = GOV_TARGETS_DESK) {
  const { t, r } = await loadVisible(req, id, desk);
  const depts = await departmentNames([t.departmentId]);
  const names = await scopeNames([t]);
  const versions = await targetVersions(id);
  return {
    ...(await rowOf(req, t, depts, names)),
    canEdit: r.member || r.managedDepartmentIds.includes(String(t.departmentId)),
    versions: versions.map((v) => ({
      version: v.version,
      minValue: v.minValue ?? null,
      maxValue: v.maxValue ?? null,
      previousMin: v.previousMin ?? null,
      previousMax: v.previousMax ?? null,
      developmentActions: v.developmentActions ?? '',
      reason: v.reason ?? '',
      byName: v.byName ?? '',
      byRoleAr: TARGET_EDITOR_ROLE_AR[v.byRole as TargetEditorRole] ?? '',
      at: v.at,
    })),
  };
}

/**
 * «تنبيهات تلقائية عند انخفاض الأداء عن المستهدف» [GOV §1.6; plan §8.5; Q19] — job `gov.lowPerformance` (daily). When a
 * period has ended and the actual is below target, Governance and the department's manager are told once per target. During
 * the period only when the owner sets `gov.lowPerformancePaceBp` (empty — silent): told once when the actual is under that
 * share of the expected pace.
 */
export async function runLowPerformance(now = new Date()): Promise<{ alerted: number }> {
  const paceBp = (await getSetting('gov.lowPerformancePaceBp')) as number | null;
  const req = systemReader();
  const open = (await Target.find({ withdrawn: { $ne: true }, lowAlertedAt: null }).lean()) as unknown as TargetDoc[];
  const governance = await governanceUserIds();
  let alerted = 0;
  for (const t of open) {
    const { from, to } = targetPeriodBounds(t.period);
    if (from > now) continue;
    const ended = to <= now;
    if (!ended && !paceBp) continue;
    const read = await actualOf(req, t as never, now);
    if (read.source === 'none' || read.actual === null) continue;
    let low = false;
    if (ended) low = targetStatus(read.actual, t.minValue ?? null, t.maxValue ?? null, t.direction as 'higher' | 'lower').status === 'below';
    else if (t.direction === 'higher' && t.minValue !== null && t.minValue !== undefined && measureOf(t.measure)?.cumulative) {
      const share = (now.getTime() - from.getTime()) / (to.getTime() - from.getTime());
      low = read.actual < Math.round((t.minValue * share * (paceBp as number)) / 10_000);
    }
    if (!low) continue;
    const claimed = await Target.updateOne({ _id: t._id, lowAlertedAt: null, version: t.version }, { $set: { lowAlertedAt: now } });
    if (claimed.modifiedCount !== 1) continue;
    const managers = t.departmentId ? await departmentManagerUserIds(String(t.departmentId)) : [];
    const names = await scopeNames([t as TargetDoc]);
    const cell = scopeAr(t as TargetDoc, names);
    await notify({
      userIds: [...new Set([...governance, ...managers])],
      type: 'gov.target.low',
      bodyAr: `${t.number} — ${measureNameAr(t.measure, names)}${cell ? ` (${cell})` : ''} — ${targetPeriodAr(t.period)}${ended ? '' : ' (أثناء الفترة)'}`,
      link: `/governance/targets/${t._id}`,
      data: { targetId: String(t._id) },
    });
    // bd-b2 [BD §1.5, §5 «المبيعات — انخفاض الإيرادات عن المستهدف»; DECISIONS §35 Q28; port P4]: Business Development is
    // told of the same target once, with the link to its own screen — the same claim, never a second alert job.
    const bdOnly = (await departmentMemberIds(BD_DEPARTMENT_CODE)).filter((u) => !governance.includes(u) && !managers.includes(u));
    if (bdOnly.length)
      await notify({
        userIds: bdOnly,
        type: 'gov.target.low',
        bodyAr: `${t.number} — ${measureNameAr(t.measure, names)}${cell ? ` (${cell})` : ''} — ${targetPeriodAr(t.period)}${ended ? '' : ' (أثناء الفترة)'}`,
        link: `/bd/targets/${t._id}`,
        data: { targetId: String(t._id) },
      });
    alerted++;
  }
  return { alerted };
}
