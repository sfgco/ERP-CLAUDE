import {
  IT_ASSET_STATUSES,
  IT_CONTRACT_STATES,
  IT_KPIS,
  IT_PRIORITIES,
  IT_PRIORITY_AR,
  IT_PROJECT_STATES,
  IT_SEC_SEVERITIES,
  IT_STATUSES,
  itAssetListQuerySchema,
  itSupportListQuerySchema,
  type ItKpiCode,
  type KpiComparison,
  type KpiDayRange,
  type SetItTargetInput,
  type SettingKey,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { kpiStatus, periodBounds, periodDays, riyadhPeriod } from '../../core/kpi/service';
import { compareKpi, dayRangeBounds, freshness, previousWindow } from '../../core/kpi/compare';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { getSetting } from '../../core/settings/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { Task } from '../../core/tasks/model';
import { spentFacts } from '../finance/share';
import { ItCase } from './model';
import { ItAsset, ItMaintenance } from './assets.model';
import { listAssets, receivedQueue } from './assets.service';
import { ItContract, ItOutage, ItSystem, ItSystemRelease } from './infra.model';
import { infrastructure, listContracts, listOutages, listSystems } from './infra.service';
import { ItProject } from './projects.model';
import { listProjects } from './projects.service';
import { ItAccessReview, ItSecurityItem } from './security.model';
import { withTransaction } from '../../db';
import { currentModuleValue, kpiCell, kpiTargetRows, moduleTarget, moduleValue, setModuleTarget } from '../../core/targets/modules';
import { backupsBySystem, listSecurityItems, secReach, securityFacts } from './security.service';
import { listSupport, supportRows } from './service';

/**
 * IT it5 — «لوحة التحكم» [IT §7.5; plan §7.1] and the KPIs [IT §7.1, §7.2, §7.4; plan §7.2; DECISIONS §32 Q29].
 * Computed on read, never stored. Every card is counted by calling the list it opens with the same filter, so the
 * card equals that list's total for the same viewer. Targets are monthly append-only versions set by the IT manager;
 * none is seeded. A KPI that needs an owner's value (target times, preventive intervals) is empty while it is empty.
 */
type Num = number | null;
const HOUR = 3_600_000;
const avg = (xs: number[]): Num => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
/** Hours kept to the minute (the owner's walk 2026-12-07, point 5): a request solved in minutes is not «0 ساعة». */
const avgHours = (xs: number[]): Num => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 60) / 60 : null);
const pct = (num: number, den: number): Num => (den ? Math.round((num * 1000) / den) / 10 : null);
const inRange = (d: Date | string | null | undefined, from: Date, to: Date) => !!d && new Date(d) >= from && new Date(d) <= to;
const addDays = (day: string, n: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const card = (value: number | null, link: string, extra: Record<string, unknown> = {}) => ({ value, link, ...extra });
/** A figure that counts what stands «الآن»: no past value, no arrow — «لقطة حالية» (DECISIONS §45 Q2 (a)). */
const nowCard = (value: number | null, link: string, extra: Record<string, unknown> = {}) => card(value, link, { ...extra, snapshot: true });
/** The KPIs that count the open projects as they stand now (plan §7.2): «لقطة حالية» on the dashboard and the KPI page. */
const NOW_KPIS: readonly ItKpiCode[] = ['it.p1_off_schedule', 'it.p2_late_tasks', 'it.p3_missing_requirements'];
const kpiDef = (code: ItKpiCode) => IT_KPIS.find((k) => k.code === code)!;
const support = (req: AuthedRequest, q: Record<string, unknown>) => listSupport(req, itSupportListQuerySchema.parse({ ...q, limit: 1 }));
const assets = (req: AuthedRequest, q: Record<string, unknown>) => listAssets(req, itAssetListQuerySchema.parse({ ...q, limit: 1 }));
const qs = (q: Record<string, string>) => `?${new URLSearchParams(q)}`;

function requireDashboard(req: AuthedRequest) {
  const r = secReach(req);
  if (!r.reader && !r.admin) throw forbidden('لوحة التقنية لقسم التقنية والإدارة التنفيذية ومدير النظام');
  return r;
}

// ---- KPIs ----------------------------------------------------------------------------------------------------------
/** A part says its unit, so the page writes «٪» or the minutes beside it (point 5). */
type KpiPart = { labelAr: string; actual: Num; unit: 'hours' | 'percent' | 'count' | 'rating' };
type KpiActual = { actual: Num; basis: number; note: string; drill?: string; parts?: KpiPart[]; list?: { labelAr: string; n: number }[] };

/** Plan §7.2 — the sixteen measures for one Riyadh month (the current month runs to now). */
export async function kpiActuals(period: string): Promise<Record<ItKpiCode, KpiActual>> {
  return kpiActualsBetween(periodDays(period));
}

/** The sixteen measures over any run of Riyadh days — a month, or the window it is compared with [DECISIONS §45 Q1]. */
export async function kpiActualsBetween(days: KpiDayRange, now = new Date()): Promise<Record<ItKpiCode, KpiActual>> {
  const { from, to: end } = dayRangeBounds(days);
  const to = new Date(Math.min(end.getTime(), now.getTime()));
  const { rows: all, targets } = await supportRows();
  // The support KPIs read the employees' tickets to IT (plan §7.2 «tickets to IT»).
  const tickets = all.filter((r) => r.sourceType === 'ticket');
  const resolved = tickets.filter((r) => inRange(r.resolvedAt, from, to));
  const received = tickets.filter((r) => inRange(r.createdAt, from, to));
  const closed = tickets.filter((r) => inRange(r.closedAt, from, to));
  const hoursOf = (a: Date | string, b: Date | string) => (new Date(b).getTime() - new Date(a).getTime()) / HOUR;

  // K2 / K6: the device on IT's file of each request.
  const files = await ItCase.find({ sourceType: 'ticket', sourceId: { $in: received.map((r) => r.sourceId) } }).select('sourceId assetIds').lean();
  const devicesOf = new Map(files.map((f) => [String(f.sourceId), (f.assetIds ?? []).map(String)]));
  const assetRows = await ItAsset.find({ _id: { $in: files.flatMap((f) => f.assetIds ?? []) } }).select('number typeCode').lean();
  const assetById = new Map(assetRows.map((a) => [String(a._id), a]));
  const top = (keys: string[]) => {
    const m = new Map<string, number>();
    for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([labelAr, n]) => ({ labelAr, n }));
  };
  const byType = top(received.map((r) => r.typeAr || r.typeCode));
  const byDevice = top(received.flatMap((r) => (devicesOf.get(r.sourceId) ?? []).map((id) => assetById.get(id)?.number ?? id)));

  // K3: only priorities whose target the owner set count; with none set the KPI is empty.
  const withTarget = resolved.filter((r) => r.priority && targets[r.priority]);
  const anyTarget = IT_PRIORITIES.some((p) => !!targets[p]);
  const tookLonger = withTarget.filter((r) => hoursOf(r.createdAt, r.resolvedAt!) > (targets[r.priority!] as number)).length;

  // K6: a fault on a device that had another fault in the same period.
  const faults = received.filter((r) => r.typeCode === 'fault');
  const faultDevices = faults.flatMap((r) => devicesOf.get(r.sourceId) ?? []);
  const repeatIds = new Set(faultDevices.filter((id, i) => faultDevices.indexOf(id) !== i));
  const linked = faults.filter((r) => (devicesOf.get(r.sourceId) ?? []).length);
  const repeated = linked.filter((r) => (devicesOf.get(r.sourceId) ?? []).some((id) => repeatIds.has(id)));

  // Projects.
  const projects = await ItProject.find({}).lean();
  const due = projects.filter((p) => p.dueDate >= days.from && p.dueDate <= days.to && p.state !== 'cancelled');
  const onTime = due.filter((p) => p.state === 'completed' && p.completedAt && riyadhDate(p.completedAt) <= p.dueDate);
  const completedIn = projects.filter((p) => p.state === 'completed' && inRange(p.completedAt, from, to));
  const testedBefore = completedIn.filter((p) => (p.tests ?? []).some((t) => t.result === 'passed' && t.day <= riyadhDate(p.completedAt!)));
  const delivered = completedIn.filter((p) => (p.deliverables ?? []).length && (p.deliverables ?? []).every((d) => d.state === 'approved'));
  const live = projects.filter((p) => p.state !== 'completed' && p.state !== 'cancelled');
  const lateTasks = await Task.countDocuments({ 'source.type': 'it_project', 'source.id': { $in: live.map((p) => String(p._id)) }, deletedAt: null, status: { $nin: ['done', 'cancelled'] }, $or: [{ status: 'late' }, { dueAt: { $lt: new Date() } }] });
  const missing = live.reduce((n, p) => n + (p.items ?? []).filter((i) => i.kind === 'requirement' && i.open).length, 0);

  // K8: the critical systems' minutes without an outage inside the period.
  const critical = await ItSystem.find({ critical: true, deletedAt: null }).select('_id').lean();
  const span = Math.max(0, (to.getTime() - from.getTime()) / 60_000);
  const outages = critical.length ? await ItOutage.find({ systemIds: { $in: critical.map((s) => s._id) }, startedAt: { $lte: to }, $or: [{ endedAt: null }, { endedAt: { $gte: from } }] }).select('systemIds startedAt endedAt').lean() : [];
  let down = 0;
  for (const s of critical) {
    // Overlapping outages of one system are counted once.
    const spans = outages
      .filter((o) => o.systemIds.some((id) => String(id) === String(s._id)))
      .map((o) => [Math.max(o.startedAt.getTime(), from.getTime()), Math.min((o.endedAt ?? to).getTime(), to.getTime())] as [number, number])
      .filter(([a, b]) => b > a)
      .sort((a, b) => a[0] - b[0]);
    let cur: [number, number] | null = null;
    for (const sp of spans) {
      if (cur && sp[0] <= cur[1]) cur[1] = Math.max(cur[1], sp[1]);
      else {
        if (cur) down += (cur[1] - cur[0]) / 60_000;
        cur = [sp[0], sp[1]];
      }
    }
    if (cur) down += (cur[1] - cur[0]) / 60_000;
  }
  const totalMinutes = span * critical.length;

  // K9: vulnerabilities closed in the period ÷ open at its start plus opened in it.
  const vulns = await ItSecurityItem.find({ kind: 'vulnerability' }).select('createdAt closedAt state').lean();
  const vCreated = (v: (typeof vulns)[number]) => (v as unknown as { createdAt: Date }).createdAt;
  const openAtStart = vulns.filter((v) => vCreated(v) < from && (!v.closedAt || v.closedAt >= from)).length;
  const openedIn = vulns.filter((v) => inRange(vCreated(v), from, to)).length;
  const closedIn = vulns.filter((v) => inRange(v.closedAt, from, to)).length;

  // K10: ratings of requests closed by the requester.
  const rated = closed.filter((r) => !r.autoClosed && r.rating);

  // K11: preventive maintenance due in the period and done by its due date — only for types with an interval.
  const intervals = ((await getSetting('it.assets.preventiveIntervalDays' as SettingKey)) ?? {}) as Record<string, number | null>;
  const anyInterval = Object.values(intervals).some((v) => !!v);
  let pmDue = 0;
  let pmOnTime = 0;
  if (anyInterval) {
    const lastDay = days.to < riyadhDate(new Date()) ? days.to : riyadhDate(new Date());
    const devices = await ItAsset.find({ retiredAt: null, typeCode: { $in: Object.keys(intervals).filter((k) => !!intervals[k]) } }).select('typeCode receivedAt').lean();
    const pm = await ItMaintenance.find({ kind: 'preventive', assetId: { $in: devices.map((d) => d._id) } }).select('assetId day supersedesId').lean();
    const superseded = new Set(pm.map((m) => (m.supersedesId ? String(m.supersedesId) : '')).filter(Boolean));
    for (const d of devices) {
      const every = intervals[d.typeCode] as number;
      const doneDays = pm.filter((m) => String(m.assetId) === String(d._id) && !superseded.has(String(m._id))).map((m) => m.day).sort();
      let anchor = d.receivedAt;
      let next = addDays(anchor, every);
      // Dues up to today only: a due day later in the current month is not yet missed.
      for (let guard = 0; next <= lastDay && guard < 400; guard++) {
        const done = doneDays.find((x) => x > anchor && x <= next);
        if (next >= days.from) {
          pmDue++;
          if (done) pmOnTime++;
        }
        anchor = done ?? doneDays.find((x) => x > next) ?? next;
        next = addDays(anchor, every);
      }
    }
  }

  return {
    'it.k1_resolution_hours': {
      actual: avgHours(resolved.map((r) => hoursOf(r.createdAt, r.resolvedAt!))),
      basis: resolved.length,
      note: 'ساعات من إنشاء الطلب حتى «تم الحل» للطلبات المحلولة في الشهر',
      drill: '/it/support?status=done',
      parts: [{ labelAr: 'حتى بدء المعالجة', actual: avgHours(resolved.filter((r) => r.processingStartedAt).map((r) => hoursOf(r.createdAt, r.processingStartedAt!))), unit: 'hours' }],
    },
    'it.k2_top_faults': { actual: byType[0]?.n ?? null, basis: received.length, note: 'طلبات الشهر حسب نوع الطلب، والأجهزة الأكثر طلبات', drill: '/it/support', list: [...byType, ...byDevice.map((d) => ({ labelAr: `جهاز ${d.labelAr}`, n: d.n }))] },
    'it.k3_late_rate': {
      actual: anyTarget ? pct(tookLonger, withTarget.length) : null,
      basis: withTarget.length,
      note: anyTarget ? 'المحلولة في الشهر بعد المدة المستهدفة لأولويتها ÷ المحلولة التي لأولويتها مدة' : 'فارغ حتى يحدد المالك المدة المستهدفة لكل أولوية',
      drill: '/it/support?late=true',
      parts: anyTarget ? [{ labelAr: 'المتأخرة المفتوحة الآن', actual: tickets.filter((r) => r.late).length, unit: 'count' }] : [],
    },
    'it.k4_confirmed_close': {
      actual: pct(closed.filter((r) => !r.autoClosed).length, closed.length),
      basis: closed.length,
      note: 'أغلقها مقدم الطلب بعد التأكد ÷ المغلقة في الشهر',
      drill: '/it/support?status=done',
      parts: [{ labelAr: 'أُغلقت تلقائياً', actual: closed.filter((r) => r.autoClosed).length, unit: 'count' }],
    },
    'it.k5_closure_rate': { actual: pct(received.filter((r) => r.status === 'done').length, received.length), basis: received.length, note: 'طلبات الشهر التي بلغت «مكتمل» ÷ طلبات الشهر', drill: '/it/support' },
    'it.k6_repeat_faults': {
      actual: pct(repeated.length, linked.length),
      basis: linked.length,
      note: 'أعطال على جهاز تكرر عطله في الشهر ÷ الأعطال المربوطة بجهاز',
      drill: '/it/support?type=fault',
      list: [...repeatIds].map((id) => ({ labelAr: assetById.get(id)?.number ?? id, n: faultDevices.filter((x) => x === id).length })),
    },
    'it.k7_project_completion': {
      actual: pct(onTime.length, due.length),
      basis: due.length,
      note: 'المكتملة في موعدها ÷ المشاريع التي حلّ موعد تسليمها في الشهر',
      drill: '/it/projects',
      parts: [{ labelAr: 'متوسط نسبة إنجاز المشاريع المفتوحة', actual: null, unit: 'percent' }],
    },
    'it.k8_availability': {
      actual: critical.length && totalMinutes ? Math.round(((totalMinutes - down) / totalMinutes) * 10000) / 100 : null,
      basis: critical.length,
      note: 'دقائق الأنظمة الحرجة دون عطل ÷ دقائق الشهر',
      // The critical systems the figure counts (QA-e IT-2: the list filters on them).
      drill: '/it/systems?critical=true',
    },
    'it.k9_vuln_closure': { actual: pct(closedIn, openAtStart + openedIn), basis: openAtStart + openedIn, note: 'المغلقة في الشهر ÷ المفتوحة في بدايته والمفتوحة خلاله', drill: '/it/security?kind=vulnerability' },
    'it.k10_satisfaction': {
      actual: pct(rated.filter((r) => (r.rating ?? 0) >= 4).length, rated.length),
      basis: rated.length,
      note: 'نسبة التقييمات 4 أو 5 للطلبات التي أغلقها مقدموها في الشهر',
      drill: '/it/support?status=done',
      parts: [{ labelAr: 'متوسط التقييم (من 5)', actual: avg(rated.map((r) => r.rating as number)), unit: 'rating' }],
    },
    'it.k11_preventive': {
      actual: anyInterval ? pct(pmOnTime, pmDue) : null,
      basis: pmDue,
      note: anyInterval ? 'الصيانة الوقائية المنجزة في موعدها ÷ المستحقة في الشهر' : 'فارغ حتى يحدد المالك فترة الصيانة الوقائية لكل نوع',
      drill: '/it/assets',
    },
    'it.p1_off_schedule': { actual: null, basis: live.length, note: 'المشاريع المفتوحة خارج الجدول الزمني الآن', drill: '/it/projects?offSchedule=true' },
    'it.p2_late_tasks': { actual: lateTasks, basis: live.length, note: 'مهام المشاريع المفتوحة التي مضى موعدها ولم تكتمل', drill: '/it/projects' },
    'it.p3_missing_requirements': { actual: missing, basis: live.length, note: 'متطلبات المشاريع المفتوحة «لم يتم توفيره»', drill: '/it/projects' },
    'it.p4_tested': { actual: pct(testedBefore.length, completedIn.length), basis: completedIn.length, note: 'المكتملة في الشهر باختبار ناجح قبل الإكمال ÷ المكتملة في الشهر', drill: '/it/projects?state=completed' },
    'it.p5_delivered': { actual: delivered.length, basis: completedIn.length, note: 'المشاريع التي سُلّمت واعتُمدت كل مخرجاتها في الشهر', drill: '/it/projects?state=completed' },
  };
}

/** The current target of a KPI for a month, read from the one target store [GOV §1.4; answer a]. */
async function currentTarget(kpiCode: string, period: string): Promise<Num> {
  return currentModuleValue(kpiCell('it', kpiCode, period));
}

export async function kpiCards(req: AuthedRequest, period = riyadhPeriod()) {
  const r = secReach(req);
  if (!r.reader) throw forbidden('مؤشرات التقنية لقسم التقنية والإدارة التنفيذية');
  const now = new Date();
  const days = periodDays(period);
  // The previous period [DECISIONS §45 Q1]: the month cut at today against the same days of the month before, read with
  // the same function; the open-project KPIs count now and are «لقطة حالية» (Q2 (a)).
  const cmp = previousWindow(days.from, days.to, now);
  const [actuals, previous] = await Promise.all([kpiActuals(period), cmp ? kpiActualsBetween(cmp.previous, now) : null]);
  const current = cmp && cmp.current.to !== days.to ? await kpiActualsBetween(cmp.current, now) : actuals;
  // P1 and K7's part read the project cards (the same figures as the projects list).
  const projects = await listProjects(req, {});
  actuals['it.p1_off_schedule'].actual = projects.counts.offSchedule;
  const open = projects.items.filter((p) => p.state !== 'completed' && p.state !== 'cancelled' && p.progress.value !== null);
  actuals['it.k7_project_completion'].parts = [{ labelAr: 'متوسط نسبة إنجاز المشاريع المفتوحة', actual: avg(open.map((p) => p.progress.value as number)), unit: 'percent' }];
  return {
    period,
    ...freshness(cmp, now),
    canSetTargets: r.manager,
    items: await Promise.all(
      IT_KPIS.map(async (k) => {
        const a = actuals[k.code];
        const target = await currentTarget(k.code, period);
        const mark = NOW_KPIS.includes(k.code)
          ? { snapshot: true as const }
          : { compare: previous ? compareKpi(current[k.code].actual, previous[k.code].actual, { direction: k.direction, unit: k.unit }) : null };
        return { ...k, ...a, target, status: kpiStatus(a.actual, target, k.direction), ...mark };
      }),
    ),
  };
}

/**
 * The figures of the dashboard that happened in a run of days [IT §7.5] — what a card compares with its previous window
 * [DECISIONS §45 Q1]: the KPIs behind «متوسط مدة المعالجة», «متوسط التقييم» and «جاهزية الأنظمة», the maintenance and
 * the releases recorded, the outages that started (the rule of «أعطال هذا الشهر») and what Finance approved on IT's
 * contracts (read from Finance's function — golden rule 5). Counted the way the cards are.
 */
async function itPeriodFigures(range: KpiDayRange, now: Date) {
  const { from, to } = dayRangeBounds(range);
  const itContracts = await ItContract.find({}).select('_id').lean();
  const [k, maintenance, releases, outages, spend] = await Promise.all([
    kpiActualsBetween(range, now),
    ItMaintenance.countDocuments({ day: { $gte: range.from, $lte: range.to } }),
    ItSystemRelease.countDocuments({ day: { $gte: range.from, $lte: range.to } }),
    ItOutage.countDocuments({ startedAt: { $gte: from, $lt: to } }),
    Promise.all(itContracts.map((c) => spentFacts({ projectRef: { type: 'it_contract', id: String(c._id) }, from: range.from, to: range.to }))).then((xs) => xs.reduce((n, s) => n + (s?.approvedHalalas ?? 0), 0)),
  ]);
  return { k, maintenance, releases, outages, spend };
}

/**
 * The dashboard's period cards for one week — what «الملخص الأسبوعي» compares with the week before [INSIGHTS_PLAN §3.6;
 * DECISIONS §45 Q30]: the seven cards that compare (I4), read with `itPeriodFigures` as the cards are, with the cards'
 * lists and IT_KPIS' directions (Q20); the counts and Finance's amount declare none. The labels drop «هذا الشهر», since
 * the figure is the week's.
 */
export async function weeklyFigures(range: KpiDayRange, now = new Date()): Promise<SummaryFigureInput[]> {
  const f = await itPeriodFigures(range, now);
  const kpi = (code: ItKpiCode) => ({ unit: kpiDef(code).unit, direction: kpiDef(code).direction });
  return [
    { key: 'averageHours', labelAr: 'متوسط ساعات الحل', value: f.k['it.k1_resolution_hours'].actual, ...kpi('it.k1_resolution_hours'), link: '/it/reports' },
    // The average rating is a part of «رضا الموظفين» and takes that KPI's direction, as on the card.
    { key: 'averageRating', labelAr: 'متوسط تقييم الخدمة', unit: 'rating', value: f.k['it.k10_satisfaction'].parts?.[0]?.actual ?? null, direction: kpiDef('it.k10_satisfaction').direction, link: '/it/reports' },
    { key: 'maintenance', labelAr: 'أعمال الصيانة المسجلة', unit: 'count', value: f.maintenance, link: '/it/assets' },
    { key: 'releases', labelAr: 'تحديثات الأنظمة', unit: 'count', value: f.releases, link: '/it/systems' },
    { key: 'availability', labelAr: 'جاهزية الأنظمة الحرجة', value: f.k['it.k8_availability'].actual, ...kpi('it.k8_availability'), link: '/it/reports' },
    { key: 'outages', labelAr: 'الأعطال', unit: 'count', value: f.outages, link: '/it/outages' },
    { key: 'financeApproved', labelAr: 'ما اعتمدته المالية على عقود التقنية', unit: 'halalas', value: f.spend, link: '/it/contracts' },
  ];
}

/** Targets are the IT manager's (plan §5.2); checked before the body is read. */
export function assertTargetSetter(req: AuthedRequest): void {
  const r = secReach(req);
  if (!r.manager) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على المؤشرات؛ المستهدفات لمدير التقنية' : 'مستهدفات مؤشرات التقنية لمدير التقنية');
}

/** A new version of a month's KPI target in the one target store [plan §7.2; GOV §1.4; answer a]. */
export async function setTarget(req: AuthedRequest, input: SetItTargetInput) {
  assertTargetSetter(req);
  if (IT_KPIS.find((k) => k.code === input.kpiCode)?.unit === 'percent' && input.value > 100) throw badRequest('النسبة لا تتجاوز 100', [{ path: 'value', message: 'النسبة لا تتجاوز 100' }]);
  const cell = kpiCell('it', input.kpiCode, input.period);
  const last = await moduleTarget(cell);
  const lastValue = last ? moduleValue(last) : null;
  if (last && lastValue === input.value) throw badRequest('القيمة مطابقة للمستهدف الحالي', [{ path: 'value', message: 'القيمة مطابقة للمستهدف الحالي' }]);
  if (last && !input.reason?.trim()) throw badRequest('اكتب سبب تعديل المستهدف', [{ path: 'reason', message: 'سبب التعديل مطلوب' }]);
  return withTransaction(async (session) => {
    const { version: v } = await setModuleTarget(cell, input.value, { userId: String(req.auth.user._id), name: req.auth.user.displayNameAr }, input.reason?.trim() ?? '', { expectedVersion: last?.version ?? null, session });
    await recordAudit(actorFrom(req), { action: last ? 'update' : 'create', resource: 'it.kpi', resourceId: v._id, before: last ? { value: lastValue } : undefined, after: { kpiCode: input.kpiCode, period: input.period, value: input.value, version: v.version } }, session);
    return { _id: v._id, version: v.version };
  });
}

export async function listTargets(req: AuthedRequest) {
  if (!secReach(req).reader) throw forbidden('مؤشرات التقنية لقسم التقنية والإدارة التنفيذية');
  return { items: await kpiTargetRows('it') };
}

// ---- The dashboard: a summary and eight panels (plan §7.1) -----------------------------------------------------------
async function securityPanel(req: AuthedRequest) {
  const r = secReach(req);
  const [items, backups, lastReview] = await Promise.all([listSecurityItems(req, {}), backupsBySystem(), ItAccessReview.findOne({}).sort({ day: -1, at: -1 }).select('day').lean()]);
  // Account facts: counts for the IT manager, the system admin and the executive; none for IT staff (Q27).
  const facts = r.manager || r.admin || r.executive ? (await securityFacts(req)).counts : null;
  return {
    accountFacts: facts
      ? {
          failedSignIns: nowCard(facts.failedSignIns, '/it/security?tab=facts'),
          lockedAccounts: nowCard(facts.lockedAccounts, '/it/security?tab=facts'),
          withoutSecondFactor: nowCard(facts.withoutSecondFactor, '/it/security?tab=facts'),
          endedServiceActive: nowCard(facts.endedServiceActive, '/it/security?tab=facts'),
          // The same figure as «حقائق الحسابات» for the executive (point 3): one count, read in one place.
          failedEvents: nowCard(facts.failedEvents, '/it/security?tab=facts'),
        }
      : null,
    openVulnerabilities: nowCard(items.counts.vulnerabilities, '/it/security?kind=vulnerability&open=true'),
    bySeverity: Object.fromEntries(IT_SEC_SEVERITIES.map((s) => [s, nowCard(items.counts.bySeverity[s] ?? 0, `/it/security${qs({ severity: s, open: 'true' })}`)])),
    incidents: nowCard(items.counts.incidents, '/it/security?kind=incident&open=true'),
    backups: backups.map((b) => ({ systemId: b.systemId, nameAr: b.nameAr, lastDay: b.lastDay, lastSuccess: b.lastSuccess, missed: b.missed })),
    missedBackups: nowCard(backups.filter((b) => b.missed).length, '/it/security?tab=backups'),
    lastAccessReview: lastReview?.day ?? null,
  };
}

export async function dashboard(req: AuthedRequest) {
  const r = requireDashboard(req);
  // The system admin reads the security panel only (plan §7.1).
  if (!r.reader) return { scope: 'admin' as const, security: await securityPanel(req), ...freshness(null) };
  const now = new Date();
  const period = riyadhPeriod(now);
  const { from, to } = periodBounds(period);
  const days = periodDays(period);
  const [open, late, unassigned, allSupport, needsMaint, held, free, warrantySoon, warrantyExpired, received, outages, projects, systems, contracts, infra, security] = await Promise.all([
    support(req, { open: 'true' }),
    support(req, { late: 'true' }),
    support(req, { unassigned: 'true' }),
    supportRows(),
    assets(req, { status: 'needs_maintenance' }),
    assets(req, { holder: 'held' }),
    assets(req, { holder: 'free' }),
    assets(req, { warranty: 'soon' }),
    assets(req, { warranty: 'expired' }),
    receivedQueue(req),
    listOutages(req, {}),
    listProjects(req, {}),
    listSystems(req, {}),
    listContracts(req, {}),
    infrastructure(req),
    securityPanel(req),
  ]);
  const byStatus = await Promise.all(IT_STATUSES.map(async (s) => [s, nowCard((await support(req, { status: s })).total, `/it/support?status=${s}`)] as const));
  const byPriority = await Promise.all(IT_PRIORITIES.map(async (p) => [p, nowCard((await support(req, { priority: p, open: 'true' })).total, `/it/support${qs({ priority: p, open: 'true' })}`, { labelAr: IT_PRIORITY_AR[p] })] as const));
  const types = [...new Map(allSupport.rows.filter((x) => x.typeCode).map((x) => [x.typeCode, x.typeAr])).entries()];
  const byType = await Promise.all(types.map(async ([code, labelAr]) => [code, nowCard((await support(req, { type: code })).total, `/it/support?type=${encodeURIComponent(code)}`, { labelAr })] as const));
  const k = await kpiActuals(period);
  k['it.p1_off_schedule'].actual = projects.counts.offSchedule;
  // The previous period [DECISIONS §45 Q1]: this month cut at today against the same days of the month before. The
  // directions are IT_KPIS' (Q20); the counts of maintenance, releases and outages and Finance's amount declare none.
  const cmp = previousWindow(days.from, days.to, now);
  const [cur, prev] = cmp ? await Promise.all([itPeriodFigures(cmp.current, now), itPeriodFigures(cmp.previous, now)]) : [null, null];
  const versus = (pick: (f: Awaited<ReturnType<typeof itPeriodFigures>>) => number | null, opts: { direction?: 'higher' | 'lower'; unit?: string } = {}): { compare: KpiComparison | null } => ({
    compare: cur && prev ? compareKpi(pick(cur), pick(prev), opts) : null,
  });
  const kpiVersus = (code: ItKpiCode, pick = (f: Awaited<ReturnType<typeof itPeriodFigures>>) => f.k[code].actual, unit: string = kpiDef(code).unit) => versus(pick, { direction: kpiDef(code).direction, unit });
  const assetStatus = await Promise.all(IT_ASSET_STATUSES.map(async (s) => [s, nowCard((await assets(req, { status: s })).total, `/it/assets?status=${s}`)] as const));
  const typeCodes = [...new Set((await ItAsset.find({ retiredAt: null }).select('typeCode').lean()).map((a) => a.typeCode))];
  const typeLabels = new Map((((await getSetting('it.assetTypes' as SettingKey)) ?? []) as { code: string; labelAr: string }[]).map((x) => [x.code, x.labelAr]));
  const assetType = await Promise.all(typeCodes.map(async (t) => [t, nowCard((await assets(req, { typeCode: t })).total, `/it/assets?typeCode=${encodeURIComponent(t)}`, { labelAr: typeLabels.get(t) ?? t })] as const));
  const maintenanceThisMonth = await ItMaintenance.countDocuments({ day: { $gte: days.from, $lte: days.to } });
  const releases = await ItSystemRelease.countDocuments({ day: { $gte: days.from, $lte: days.to } });
  const warrantyDays = await getSetting('it.assets.warrantyAlertDays' as SettingKey);
  const renewalDays = await getSetting('it.contracts.renewalAlertDays' as SettingKey);
  const activeContracts = contracts.items.filter((c) => c.state !== 'expired');
  const itContracts = await ItContract.find({}).select('_id').lean();
  const spend = (await Promise.all(itContracts.map((c) => spentFacts({ projectRef: { type: 'it_contract', id: String(c._id) }, from: days.from, to: days.to })))).reduce((n, s) => n + (s?.approvedHalalas ?? 0), 0);
  const systemKinds = [...new Set(systems.items.map((s) => s.kindCode))];
  return {
    scope: 'it' as const,
    period,
    summary: {
      openRequests: nowCard(open.total, '/it/support?open=true'),
      // «متأخر» only with the owner's target times (Q3).
      lateRequests: nowCard(late.total, '/it/support?late=true', { targetsSet: late.targetsSet }),
      openOutages: nowCard(outages.counts.ongoing, '/it/outages?state=ongoing'),
      projectsInProgress: nowCard(projects.counts.in_progress, '/it/projects?state=in_progress'),
      devicesNeedingMaintenance: nowCard(needsMaint.total, '/it/assets?status=needs_maintenance'),
      openSecurityItems: nowCard(security.openVulnerabilities.value! + security.incidents.value!, '/it/security?open=true'),
    },
    support: {
      byStatus: Object.fromEntries(byStatus),
      byType: Object.fromEntries(byType),
      byPriority: Object.fromEntries(byPriority),
      unassigned: nowCard(unassigned.total, '/it/support?unassigned=true'),
      averageHours: card(k['it.k1_resolution_hours'].actual, '/it/reports', kpiVersus('it.k1_resolution_hours')),
      // The average rating is a part of «رضا الموظفين» and takes that KPI's direction.
      averageRating: card(k['it.k10_satisfaction'].parts?.[0]?.actual ?? null, '/it/reports', kpiVersus('it.k10_satisfaction', (f) => f.k['it.k10_satisfaction'].parts?.[0]?.actual ?? null, 'rating')),
      maintenanceThisMonth: card(maintenanceThisMonth, '/it/assets', versus((f) => f.maintenance)),
    },
    assets: {
      byStatus: Object.fromEntries(assetStatus),
      byType: Object.fromEntries(assetType),
      held: nowCard(held.total, '/it/assets?holder=held'),
      inStock: nowCard(free.total, '/it/assets?holder=free'),
      // «ينتهي الضمان قريباً» needs the owner's days (Q16).
      warrantySoon: nowCard(warrantyDays ? warrantySoon.total : null, '/it/assets?warranty=soon'),
      warrantyExpired: nowCard(warrantyExpired.total, '/it/assets?warranty=expired'),
      waitingRegistration: nowCard(received.items.reduce((n, i) => n + i.remaining, 0), '/it/assets/received'),
    },
    systems: {
      byState: { up: nowCard(systems.counts.total - systems.counts.down, '/it/systems?state=up'), down: nowCard(systems.counts.down, '/it/systems?state=down') },
      byKind: Object.fromEntries(systemKinds.map((kc) => [kc, nowCard(systems.items.filter((s) => s.kindCode === kc).length, `/it/systems?kindCode=${encodeURIComponent(kc)}`, { labelAr: systems.items.find((s) => s.kindCode === kc)?.kindAr ?? kc })])),
      releasesThisMonth: card(releases, '/it/systems', versus((f) => f.releases)),
      availability: card(k['it.k8_availability'].actual, '/it/reports', kpiVersus('it.k8_availability')),
    },
    projects: {
      byState: Object.fromEntries(IT_PROJECT_STATES.map((s) => [s, nowCard(projects.counts[s] ?? 0, `/it/projects?state=${s}`)])),
      offSchedule: nowCard(projects.counts.offSchedule, '/it/projects?offSchedule=true'),
      lateTasks: nowCard(k['it.p2_late_tasks'].actual, '/it/projects'),
      missingRequirements: nowCard(k['it.p3_missing_requirements'].actual, '/it/projects'),
      waitingApproval: nowCard(projects.items.reduce((n, p) => n + p.health.deliverables.waiting, 0), '/it/projects'),
    },
    networks: {
      sites: infra.cards.map((c) => ({ key: c.key, nameAr: c.nameAr, branchNameAr: c.branchNameAr, internet: c.internet.length, networkDevices: c.network.count + c.wifi.count, servers: c.servers.count, openOutages: c.outages.open.length, outagesThisMonth: c.outages.thisMonth })),
      // The outages of the Riyadh month, the list «هذا الشهر» opens (QA-e).
      outagesThisMonth: card(outages.counts.thisMonth, `/it/outages?from=${riyadhDate(new Date()).slice(0, 8)}01`, versus((f) => f.outages)),
      link: '/it/infrastructure',
    },
    security,
    vendors: {
      byState: Object.fromEntries(IT_CONTRACT_STATES.map((s) => [s, nowCard(contracts.items.filter((c) => c.state === s).length, `/it/contracts?state=${s}`)])),
      endingSoon: nowCard(renewalDays ? contracts.items.filter((c) => c.state === 'needs_renewal').length : null, '/it/contracts?state=needs_renewal'),
      activeValueHalalas: nowCard(activeContracts.reduce((n, c) => n + (c.valueHalalas ?? 0), 0), '/it/contracts', { count: activeContracts.length }),
      financeApprovedThisMonthHalalas: card(spend, '/it/contracts', versus((f) => f.spend, { unit: 'halalas' })),
    },
    reports: { link: '/it/reports', kpis: IT_KPIS.map((x) => ({ code: x.code, nameAr: x.nameAr, unit: x.unit, actual: k[x.code].actual, ...(NOW_KPIS.includes(x.code) ? { snapshot: true as const } : kpiVersus(x.code)) })) },
    window: { from, to },
    ...freshness(cmp, now),
  };
}
