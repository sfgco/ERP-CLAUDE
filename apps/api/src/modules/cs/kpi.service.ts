import { CS_KPIS, type CsChannel, type CsKpiCode, type KpiDayRange, type SetCsTargetInput, type WeekHourHeatmap } from '@eayni/shared';
import { foldHeatmap, heatmapRange, heatmapStages } from '../../core/insights/heatmap';
import { badRequest, forbidden } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { elapsedShare, kpiStatus, periodDays, riyadhPeriod } from '../../core/kpi/service';
import { compareKpi, dayRangeBounds, freshness, previousWindow } from '../../core/kpi/compare';
import { getSetting } from '../../core/settings/service';
import { csCustomerCounts, csReferredLeadsFilter, countLeads } from '../crm/service';
import { csDepartmentId, wide } from './access';
import { loadClock, workingMinutesBetween } from './clock';
import { conversationFilter, reach } from './conversations.service';
import { inactiveFilter } from './inactivity.service';
import { CsConversation, CsInactivity, CsTransfer } from './model';
import { withTransaction } from '../../db';
import { currentModuleValue, kpiCell, kpiTargetRows, moduleTarget, moduleValue, setModuleTarget } from '../../core/targets/modules';
import { transferFilter } from './transfers.service';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';

/**
 * Customer Service KPIs [CS §6.11] and dashboard [CS §6.10]. Computed on read, never stored, so a card is always live.
 * Every dashboard figure is counted with the filter builder of the list it opens (card value = list total). Targets are
 * monthly, append-only versions set by the manager; none is seeded. A figure whose basis does not exist yet (no target
 * time set, no rating) says so instead of showing zero.
 */
type Num = number | null;
const avg = (xs: number[]): Num => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x: Num): Num => (x === null ? null : Math.round(x * 10) / 10);
const pct = (num: number, den: number): Num => (den ? Math.round((num * 1000) / den) / 10 : null);

export async function kpiActuals(period: string): Promise<Record<CsKpiCode, { actual: Num; note?: string; drill?: string }>> {
  return kpiActualsBetween(periodDays(period));
}

/** The KPIs over any run of Riyadh days — a month, or the window a dashboard card is compared with [DECISIONS §45 Q1]. */
export async function kpiActualsBetween(days: KpiDayRange): Promise<Record<CsKpiCode, { actual: Num; note?: string; drill?: string }>> {
  const { from, to } = dayRangeBounds(days);
  const departmentId = await csDepartmentId();
  const clock = await loadClock();
  const satisfied = (await getSetting('cs.satisfiedFromScore')) as number;
  const received = await CsConversation.find({ deletedAt: null, receivedAt: { $gte: from, $lt: to } }).select('receivedAt firstResponseAt').lean();
  const completed = await CsConversation.find({ deletedAt: null, completedAt: { $gte: from, $lt: to } }).select('receivedAt completedAt waitedMs hadResolveTarget resolveDueAt').lean();
  const rated = await CsConversation.find({ deletedAt: null, 'rating.at': { $gte: from, $lt: to } }).select('rating').lean();
  const transfers = await CsTransfer.countDocuments({ deletedAt: null, transferredAt: { $gte: from, $lt: to } });
  const misrouted = await CsTransfer.countDocuments({ deletedAt: null, transferredAt: { $gte: from, $lt: to }, 'misrouted.at': { $exists: true } });
  const leadWindow = { departmentId, from: days.from, to: days.to };
  const [referred, converted] = await Promise.all([countLeads(csReferredLeadsFilter(leadWindow)), countLeads(csReferredLeadsFilter({ ...leadWindow, converted: true }))]);
  const response = received.filter((c) => c.firstResponseAt).map((c) => workingMinutesBetween(c.receivedAt, c.firstResponseAt as Date, clock.hours) / 60);
  const resolution = completed.map((c) => Math.max(0, workingMinutesBetween(c.receivedAt, c.completedAt as Date, clock.hours) - (c.waitedMs ?? 0) / 60_000) / 60);
  const targeted = completed.filter((c) => c.hadResolveTarget);
  const onTime = targeted.filter((c) => c.resolveDueAt && (c.completedAt as Date) <= c.resolveDueAt).length;
  const scores = rated.map((c) => c.rating?.score as number);
  return {
    'cs.response_time': { actual: round1(avg(response)), note: clock.hours ? 'بساعات العمل' : 'بالوقت التقويمي', drill: `/cs/inbox?from=${days.from}&to=${days.to}` },
    'cs.resolution_time': { actual: round1(avg(resolution)), note: 'دون مدة انتظار رد العميل', drill: `/cs/inbox?state=completed&from=${days.from}&to=${days.to}` },
    'cs.within_target': { actual: pct(onTime, targeted.length), note: targeted.length ? undefined : 'لم تُحدد المدة المستهدفة', drill: '/cs/inbox?overdue=resolution' },
    'cs.satisfaction': { actual: pct(scores.filter((s) => s >= satisfied).length, scores.length), note: `${satisfied} من 5 فأعلى (مؤقت)`, drill: `/cs/inbox?rated=true` },
    'cs.new_customers': { actual: await csCustomerCounts({ createdAt: { $gte: from, $lt: to } }), drill: `/cs/customers?from=${days.from}&to=${days.to}` },
    'cs.leads_referred': { actual: referred, drill: `/cs/leads?from=${days.from}&to=${days.to}` },
    'cs.lead_conversion': { actual: pct(converted, referred), drill: `/cs/leads?converted=true&from=${days.from}&to=${days.to}` },
    'cs.reactivated': { actual: await CsInactivity.countDocuments(inactiveFilter({ reactivatedFrom: days.from, reactivatedTo: days.to })), drill: `/cs/inactive?open=false&reactivatedFrom=${days.from}&reactivatedTo=${days.to}` },
    'cs.repeat_complaints': { actual: await CsConversation.countDocuments(conversationFilter({ type: 'complaint', repeated: 'true', from: days.from, to: days.to }, '')), drill: `/cs/inbox?type=complaint&repeated=true&from=${days.from}&to=${days.to}` },
    'cs.first_time_right': { actual: pct(transfers - misrouted, transfers), drill: `/cs/transfers?misrouted=true&from=${days.from}&to=${days.to}` },
  };
}

/** The current target of a KPI for a month, read from the one target store [GOV §1.4; answer a]. */
export async function currentTarget(kpiCode: string, period: string): Promise<Num> {
  return currentModuleValue(kpiCell('cs', kpiCode, period));
}
export async function kpiCards(req: AuthedRequest, period = riyadhPeriod()) {
  if (!(await wide(req, 'cs.kpi', 'view'))) throw forbidden('مؤشرات خدمة العملاء');
  const actuals = await kpiActuals(period);
  const share = elapsedShare(period);
  return {
    period,
    items: await Promise.all(
      CS_KPIS.map(async (k) => {
        const a = actuals[k.code];
        const target = await currentTarget(k.code, period);
        const status = kpiStatus(a.actual, target, k.direction);
        return { ...k, ...a, target, status: status === 'below' && share < 1 && k.unit === 'count' && k.direction === 'higher' ? 'in_progress' : status };
      }),
    ),
  };
}

/** A new version of a month's KPI target in the one target store [CS §6.11; GOV §1.4; answer a]. */
export async function setTarget(req: AuthedRequest, input: SetCsTargetInput) {
  if (!(await wide(req, 'cs.kpi', 'edit'))) throw forbidden('مستهدفات المؤشرات لمدير خدمة العملاء');
  const cell = kpiCell('cs', input.kpiCode, input.period);
  const last = await moduleTarget(cell);
  const lastValue = last ? moduleValue(last) : null;
  if (last && lastValue === input.value) throw badRequest('القيمة مطابقة للمستهدف الحالي');
  if (last && !input.reason?.trim()) throw badRequest('اكتب سبب تعديل المستهدف', [{ path: 'reason', message: 'سبب التعديل مطلوب' }]);
  return withTransaction(async (session) => {
    const { version: v } = await setModuleTarget(cell, input.value, { userId: String(req.auth.user._id), name: req.auth.user.displayNameAr }, input.reason?.trim() ?? '', { expectedVersion: last?.version ?? null, session });
    await recordAudit(actorFrom(req), { action: last ? 'update' : 'create', resource: 'cs.kpi', resourceId: v._id, before: last ? { value: lastValue } : undefined, after: { kpiCode: input.kpiCode, period: input.period, value: input.value, version: v.version } }, session);
    return { _id: v._id, version: v.version };
  });
}
export async function listTargets(req: AuthedRequest, kpiCode?: string) {
  if (!(await wide(req, 'cs.kpi', 'view'))) throw forbidden();
  return { items: await kpiTargetRows('cs', kpiCode) };
}

/**
 * The figures of the dashboard that happened in a run of days — what a card compares with its previous window
 * [DECISIONS §45 Q1, Q2]. Counted with the same filters, and the same caller, as the cards.
 */
async function periodFigures(me: string, d: KpiDayRange, departmentId: Awaited<ReturnType<typeof csDepartmentId>>) {
  const { from, to } = dayRangeBounds(d);
  const count = (q: Parameters<typeof conversationFilter>[0]) => CsConversation.countDocuments(conversationFilter(q, me));
  const [newCustomers, incoming, complaints, transferred, leads, converted, rated, actuals] = await Promise.all([
    csCustomerCounts({ createdAt: { $gte: from, $lt: to } }),
    count({ from: d.from, to: d.to }),
    count({ type: 'complaint', from: d.from, to: d.to }),
    CsTransfer.countDocuments(transferFilter({ from: d.from, to: d.to }, '')),
    countLeads(csReferredLeadsFilter({ departmentId, from: d.from, to: d.to })),
    countLeads(csReferredLeadsFilter({ departmentId, from: d.from, to: d.to, converted: true })),
    CsConversation.find({ deletedAt: null, 'rating.at': { $gte: from, $lt: to } }).select('rating.score').lean(),
    kpiActualsBetween(d),
  ]);
  return {
    new_customers: newCustomers,
    incoming,
    complaints,
    transferred,
    leads,
    lead_conversion: converted,
    satisfaction: round1(avg(rated.map((c) => c.rating?.score as number))),
    response_time: actuals['cs.response_time'].actual,
    rated: rated.length,
    actuals,
  };
}
type CsFigures = Awaited<ReturnType<typeof periodFigures>>;
type CsFigureKey = Exclude<keyof CsFigures, 'rated' | 'actuals'>;
/**
 * The KPI each period card reports, for its declared direction (Q20): the direction comes from CS §6.11's list, never
 * from the figure. «الطلبات الواردة», «الشكاوى» and «الطلبات المحالة» report no KPI, so their arrows are grey.
 */
const CARD_KPI: Partial<Record<CsFigureKey, CsKpiCode>> = {
  new_customers: 'cs.new_customers',
  leads: 'cs.leads_referred',
  lead_conversion: 'cs.lead_conversion',
  satisfaction: 'cs.satisfaction',
  response_time: 'cs.response_time',
};
const cardDirection = (k: CsFigureKey) => CS_KPIS.find((x) => x.code === CARD_KPI[k])?.direction ?? null;

/**
 * The dashboard's period cards for one week — what «الملخص الأسبوعي» compares with the week before [INSIGHTS_PLAN §3.6;
 * DECISIONS §45 Q30]: the same figures, labels, lists and declared directions as the cards (Q20). The counts read the
 * department's inbox, as the dashboard's reader does (§27 Q11).
 */
export async function weeklyFigures(d: KpiDayRange): Promise<SummaryFigureInput[]> {
  const f = await periodFigures('', d, await csDepartmentId());
  const range = `from=${d.from}&to=${d.to}`;
  const row = (key: CsFigureKey, labelAr: string, link: string | null): SummaryFigureInput => ({
    key,
    labelAr,
    unit: key === 'response_time' ? 'hours' : 'count',
    value: f[key],
    direction: cardDirection(key),
    link,
  });
  return [
    row('new_customers', 'العملاء الجدد', `/cs/customers?${range}`),
    row('incoming', 'الطلبات الواردة', `/cs/inbox?${range}`),
    row('complaints', 'الشكاوى', `/cs/inbox?type=complaint&${range}`),
    row('transferred', 'الطلبات المحالة', `/cs/transfers?${range}`),
    row('leads', 'العملاء المحتملون', `/cs/leads?${range}`),
    row('lead_conversion', 'تحويل العملاء المحتملين', `/cs/leads?converted=true&${range}`),
    row('satisfaction', 'رضا العملاء', '/cs/inbox?rated=true'),
    row('response_time', 'متوسط وقت الاستجابة', f.actuals['cs.response_time'].drill ?? null),
  ];
}

/** «لوحة التحكم» — the twelve rows of CS §6.10; each card opens the list it counts. */
export async function dashboard(req: AuthedRequest, period = riyadhPeriod()) {
  if (!(await wide(req, 'cs.dashboard', 'view'))) throw forbidden('لوحة خدمة العملاء');
  const d = periodDays(period);
  const departmentId = await csDepartmentId();
  const me = String(req.auth.user._id);
  const count = (q: Parameters<typeof conversationFilter>[0]) => CsConversation.countDocuments(conversationFilter(q, me));
  // The previous period [DECISIONS §45 Q1]: the month cut at today, against the same days of the month before.
  const cmp = previousWindow(d.from, d.to);
  const [shown, individuals, organizations, open, complaintsOpen, late, inactive, previous] = await Promise.all([
    periodFigures(me, d, departmentId),
    csCustomerCounts({ kind: 'individual' }),
    csCustomerCounts({ kind: 'organization' }),
    count({ open: 'true' }),
    count({ type: 'complaint', open: 'true' }),
    count({ overdue: 'any' }),
    CsInactivity.countDocuments(inactiveFilter({ open: 'true' })),
    cmp ? periodFigures(me, cmp.previous, departmentId) : null,
  ]);
  const current = cmp && cmp.current.to !== d.to ? await periodFigures(me, cmp.current, departmentId) : shown;
  const compare = (k: CsFigureKey) => (previous ? compareKpi(current[k], previous[k], { direction: cardDirection(k), unit: k === 'response_time' ? 'hours' : 'count' }) : null);
  const { actuals, newCustomers, incoming, complaints, transferred, leads, converted, avgRating } = {
    ...shown,
    newCustomers: shown.new_customers,
    converted: shown.lead_conversion,
    avgRating: shown.satisfaction,
  };
  const targetsSet = Object.values(((await loadClock()).response)).some(Boolean);
  // «لقطة حالية» (Q2 (a)): what is open, late or inactive now has no past value and no arrow.
  const snap = { snapshot: true as const };
  return {
    period,
    ...freshness(cmp),
    cards: [
      { key: 'customers', labelAr: 'إجمالي العملاء', value: individuals + organizations, detail: { individuals, organizations }, drill: '/cs/customers', ...snap },
      { key: 'new_customers', labelAr: 'العملاء الجدد', value: newCustomers, drill: `/cs/customers?from=${d.from}&to=${d.to}`, compare: compare('new_customers') },
      { key: 'incoming', labelAr: 'الطلبات الواردة', value: incoming, drill: `/cs/inbox?from=${d.from}&to=${d.to}`, compare: compare('incoming') },
      { key: 'open', labelAr: 'المحادثات المفتوحة', value: open, drill: '/cs/inbox?open=true', ...snap },
      { key: 'complaints', labelAr: 'الشكاوى', value: complaints, detail: { open: complaintsOpen }, drill: `/cs/inbox?type=complaint&from=${d.from}&to=${d.to}`, compare: compare('complaints') },
      { key: 'transferred', labelAr: 'الطلبات المحالة', value: transferred, drill: `/cs/transfers?from=${d.from}&to=${d.to}`, compare: compare('transferred') },
      { key: 'late', labelAr: 'الطلبات المتأخرة', value: late, note: targetsSet ? undefined : 'لم تُحدد المدة المستهدفة', drill: '/cs/inbox?overdue=any', ...snap },
      { key: 'leads', labelAr: 'العملاء المحتملون', value: leads, drill: `/cs/leads?from=${d.from}&to=${d.to}`, compare: compare('leads') },
      { key: 'lead_conversion', labelAr: 'تحويل العملاء المحتملين', value: converted, detail: { percent: actuals['cs.lead_conversion'].actual }, drill: `/cs/leads?converted=true&from=${d.from}&to=${d.to}`, compare: compare('lead_conversion') },
      { key: 'inactive', labelAr: 'العملاء غير النشطين', value: inactive, drill: '/cs/inactive', ...snap },
      { key: 'satisfaction', labelAr: 'رضا العملاء', value: avgRating, unit: 'من 5', note: shown.rated ? undefined : 'لا توجد تقييمات في الفترة', drill: '/cs/inbox?rated=true', compare: compare('satisfaction') },
      { key: 'response_time', labelAr: 'متوسط وقت الاستجابة', value: actuals['cs.response_time'].actual, unit: 'ساعة', note: actuals['cs.response_time'].note, drill: actuals['cs.response_time'].drill, compare: compare('response_time') },
    ],
  };
}

/**
 * When conversations arrive, by Riyadh weekday and hour [CS §6.10; DECISIONS §45 Q23]: `receivedAt` — the message time a
 * channel sets, or the time an agent typed — for one channel or all, the last four full weeks by default. Whoever may read
 * the conversations reads their counts: every agent reads the department inbox (§27 Q11), so an agent's grid is the
 * manager's. Counts only, nothing about a customer.
 */
export async function arrivalHeatmap(
  req: AuthedRequest,
  q: { from?: string; to?: string; channel?: CsChannel },
  now = new Date(),
): Promise<WeekHourHeatmap> {
  if (!(await reach(req)).view) throw forbidden('خريطة أوقات المحادثات لموظفي خدمة العملاء');
  return conversationHeatmap(heatmapRange(q, now), q.channel, String(req.auth.user._id), now);
}

/** The grid of a range of Riyadh days, counted with the inbox's own filter — also «الملخص الأسبوعي»'s busiest hours. */
export async function conversationHeatmap(
  range: { from: string; to: string },
  channel: CsChannel | undefined,
  me: string,
  now = new Date(),
): Promise<WeekHourHeatmap> {
  const rows = await CsConversation.aggregate<{ _id: { d: number; h: number }; n: number }>([
    { $match: conversationFilter({ from: range.from, to: range.to, channel }, me, now) },
    ...heatmapStages('receivedAt'),
  ]);
  return foldHeatmap(rows, range, now);
}
