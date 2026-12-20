import { PRC_KPIS, PRC_NOT_SUPPLIED_PHASES, PRC_NOT_SUPPLIED_STATES, PRC_PENDING_PHASES, PRC_PENDING_STATES, type KpiDayRange, type PrcKpiCode, type SetPrcTargetInput } from '@eayni/shared';
import { recordAudit } from '../../core/audit/service';
import { businessDaysBetween, loadHolidaySet, riyadhDayStartOf } from '../../core/dates/businessDays';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { kpiStatus, periodDays, riyadhPeriod } from '../../core/kpi/service';
import { compareKpi, freshness, previousWindow } from '../../core/kpi/compare';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { sentPurchaseInvoiceTotals } from '../finance/share';
import { prcReach } from './access';
import { caseFilter, lateOrderKeys, syncCases } from './cases.service';
import { withTransaction } from '../../db';
import { currentModuleValue, kpiCell, kpiTargetRows, moduleTarget, moduleValue, setModuleTarget } from '../../core/targets/modules';
import { PrcCase, PrcRequest } from './model';
import { PrcOrder, PrcReceipt } from './orders.model';
import { requestListFilter } from './requests.service';
import { portOf } from './sources';

/**
 * «لوحة التحكم» [PRC §7; plan §7.9] and «مؤشرات الأداء» [PRC §8; plan §7.10]. Computed on read, never stored. Every card
 * is counted with the filter builder of the list it opens, so the card equals the list's total. Procurement and the
 * executive read every source; a department manager reads his own department's purchase requests, opening his own
 * list. KPI targets are monthly append-only versions set by the Procurement manager; none is seeded (Q21).
 */
type Num = number | null;
const csv = (xs: readonly string[]) => xs.join(',');
const avg = (xs: number[]): Num => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const pct = (num: number, den: number): Num => (den ? Math.round((num * 1000) / den) / 10 : null);

export async function dashboard(req: AuthedRequest) {
  const r = await prcReach(req);
  const now = new Date();
  const answer = r.reader ? await procurementDashboard(req) : r.managed.length ? await departmentDashboard(req) : null;
  if (!answer) throw forbidden('لوحة المشتريات لقسم المشتريات والإدارة التنفيذية ومديري الأقسام');
  // The dashboard has no period [INSIGHTS_PLAN §3.2]: every line counts what stands «الآن» — «لقطة حالية», no arrow
  // (DECISIONS §45 Q2 (a)) — and «آخر تحديث» is the server's read time. The KPI page has a period and compares.
  const cards = Object.fromEntries(Object.entries(answer.cards).map(([k, c]) => [k, { ...c, snapshot: true as const }])) as {
    [K in keyof typeof answer.cards]: (typeof answer.cards)[K] & { snapshot: true };
  };
  return { ...answer, cards, ...freshness(null, now) };
}

async function procurementDashboard(req: AuthedRequest) {
  await syncCases();
  const me = String(req.auth.user._id);
  const count = (q: Parameters<typeof caseFilter>[0]) => PrcCase.countDocuments(caseFilter(q, me));
  const liveOrders = { supplyState: { $ne: 'cancelled' } };
  const [total, fresh, pending, atFinance, approved, rejected, notSupplied, received, partial, value, invoices] = await Promise.all([
    count({}),
    count({ phase: 'new' }),
    count({ phases: csv(PRC_PENDING_PHASES) }),
    count({ phase: 'at_finance' }),
    count({ decision: 'approved' }),
    count({ decision: 'rejected' }),
    count({ phases: csv(PRC_NOT_SUPPLIED_PHASES) }),
    PrcOrder.countDocuments({ supplyState: 'received' }),
    PrcOrder.countDocuments({ supplyState: 'partially_received' }),
    PrcOrder.aggregate<{ n: number; total: number }>([{ $match: liveOrders }, { $group: { _id: null, n: { $sum: 1 }, total: { $sum: '$totalHalalas' } } }]),
    sentPurchaseInvoiceTotals(),
  ]);
  return {
    scope: 'procurement' as const,
    cards: {
      total: { value: total, link: '/procurement/requests' },
      new: { value: fresh, link: '/procurement/requests?phase=new' },
      pending: { value: pending, link: `/procurement/requests?phases=${csv(PRC_PENDING_PHASES)}` },
      at_finance: { value: atFinance, link: '/procurement/requests?phase=at_finance' },
      approved: { value: approved, link: '/procurement/requests?decision=approved' },
      rejected: { value: rejected, link: '/procurement/requests?decision=rejected' },
      not_supplied: { value: notSupplied, link: `/procurement/requests?phases=${csv(PRC_NOT_SUPPLIED_PHASES)}` },
      received: { value: received, link: '/procurement/supply?view=received' },
      partial: { value: partial, link: '/procurement/supply?view=partially_received' },
      // «إجمالي قيمة طلبات الشراء»: the issued orders' totals with VAT, cancelled ones excluded — the list «كل الأوامر».
      value: { value: value[0]?.total ?? 0, count: value[0]?.n ?? 0, link: '/procurement/supply?view=all' },
      invoices: { value: invoices.sent, amountHalalas: invoices.sentHalalas, link: '/procurement/invoices?view=sent' },
    },
  };
}

async function departmentDashboard(req: AuthedRequest) {
  const r = await prcReach(req);
  // Counted with the list's own filter: what the manager's «طلبات الشراء» shows, nothing wider (golden rule 1).
  const count = async (q: Parameters<typeof requestListFilter>[1]) => PrcRequest.countDocuments(await requestListFilter(r, q));
  const mine = await PrcRequest.find(await requestListFilter(r, {})).select('_id').lean();
  const [total, fresh, pending, atFinance, approved, rejected, notSupplied, received, partial, invoiced, value] = await Promise.all([
    count({}),
    count({ state: 'new' }),
    count({ states: csv(PRC_PENDING_STATES) }),
    count({ state: 'at_finance' }),
    count({ decision: 'approved' }),
    count({ decision: 'rejected' }),
    count({ states: csv(PRC_NOT_SUPPLIED_STATES) }),
    count({ state: 'received' }),
    count({ state: 'partially_received' }),
    count({ invoiced: 'true' }),
    PrcOrder.aggregate<{ n: number; total: number }>([{ $match: { sourceType: 'prc_request', sourceId: { $in: mine.map((m) => m._id) }, supplyState: { $ne: 'cancelled' } } }, { $group: { _id: null, n: { $sum: 1 }, total: { $sum: '$totalHalalas' } } }]),
  ]);
  const ordered = 'awaiting_supply,in_supply,partially_received,received';
  return {
    scope: 'department' as const,
    cards: {
      total: { value: total, link: '/purchase-requests' },
      new: { value: fresh, link: '/purchase-requests?state=new' },
      pending: { value: pending, link: `/purchase-requests?states=${csv(PRC_PENDING_STATES)}` },
      at_finance: { value: atFinance, link: '/purchase-requests?state=at_finance' },
      approved: { value: approved, link: '/purchase-requests?decision=approved' },
      rejected: { value: rejected, link: '/purchase-requests?decision=rejected' },
      not_supplied: { value: notSupplied, link: `/purchase-requests?states=${csv(PRC_NOT_SUPPLIED_STATES)}` },
      received: { value: received, link: '/purchase-requests?state=received' },
      partial: { value: partial, link: '/purchase-requests?state=partially_received' },
      value: { value: value[0]?.total ?? 0, count: value[0]?.n ?? 0, link: `/purchase-requests?states=${ordered}` },
      // The department follows the invoices on its orders: the requests with at least one invoice sent to Finance.
      invoices: { value: invoiced, link: '/purchase-requests?invoiced=true' },
    },
  };
}

// ---- KPIs --------------------------------------------------------------------------------------------------------
async function assertKpiReader(req: AuthedRequest) {
  const r = await prcReach(req);
  if (!r.reader) throw forbidden('مؤشرات المشتريات لقسم المشتريات والإدارة التنفيذية');
  return r;
}

/**
 * The six measures of plan §7.10 for one month (Riyadh). A full receipt counts in the month of its last receipt day;
 * a Finance decision in the month it was taken. «عدد الطلبات المتأخرة» is the inbox's «متأخر» list as it stands now.
 */
/** When each file was last handed to Finance — read from the source's own log through its port. */
async function sentAtOf(rows: { sourceType: string; sourceId: unknown }[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  for (const type of ['prc_request', 'sales_request', 'mkt_ticket'] as const) {
    const ids = rows.filter((c) => c.sourceType === type).map((c) => String(c.sourceId));
    if (!ids.length) continue;
    for (const [id, at] of (await portOf(type).financeSentAt?.(ids)) ?? new Map<string, Date>()) out.set(`${type}:${id}`, at);
  }
  return out;
}
const keyOf = (c: { sourceType: string; sourceId: unknown }) => `${c.sourceType}:${String(c.sourceId)}`;

type KpiPart = { labelAr: string; actual: Num };
type KpiActuals = Record<PrcKpiCode, { actual: Num; basis: number; note?: string; drill?: string; parts?: KpiPart[] }>;
export async function kpiActuals(period: string): Promise<KpiActuals> {
  return kpiActualsBetween(periodDays(period));
}

/** The six measures over any run of Riyadh days — a month, or the window a KPI is compared with [DECISIONS §45 Q1]. */
export async function kpiActualsBetween(days: KpiDayRange): Promise<KpiActuals> {
  const holidays = await loadHolidaySet();
  // Orders received in full whose last receipt day falls in the month.
  const done = await PrcOrder.find({ supplyState: 'received' }).select('sourceType sourceId expectedDeliveryDate').lean();
  const rows = await PrcReceipt.find({ orderId: { $in: done.map((o) => o._id) } }).select('orderId kind day lines').lean();
  const finished = done
    .map((o) => {
      const mine = rows.filter((x) => String(x.orderId) === String(o._id));
      const lastDay = mine.filter((x) => x.kind === 'receipt').reduce((m, x) => (x.day > m ? x.day : m), '');
      const clean = !mine.some((x) => x.kind === 'return') && !mine.some((x) => x.lines.some((l) => (l.rejected ?? 0) > 0));
      return { o, lastDay, clean };
    })
    .filter((x) => x.lastDay >= days.from && x.lastDay <= days.to);
  const cases = await PrcCase.find({ $or: finished.length ? finished.map((x) => ({ sourceType: x.o.sourceType, sourceId: x.o.sourceId })) : [{ _id: null }] }).select('sourceType sourceId arrivedAt neededBy financeAt').lean();
  const caseOf = (o: { sourceType: string; sourceId: unknown }) => cases.find((c) => c.sourceType === o.sourceType && String(c.sourceId) === String(o.sourceId));
  const processing: number[] = [];
  // Plan §7.10: the three parts beside the average — to Finance, at Finance, supply — where all three times are known.
  const finishedSent = await sentAtOf(cases);
  const parts = { toFinance: [] as number[], atFinance: [] as number[], supply: [] as number[] };
  let withNeed = 0;
  let onNeed = 0;
  for (const x of finished) {
    const c = caseOf(x.o);
    if (c?.arrivedAt) processing.push(businessDaysBetween(c.arrivedAt, riyadhDayStartOf(x.lastDay), holidays));
    const sent = c ? finishedSent.get(keyOf(c)) : undefined;
    if (c?.arrivedAt && sent && c.financeAt) {
      parts.toFinance.push(businessDaysBetween(c.arrivedAt, sent, holidays));
      parts.atFinance.push(businessDaysBetween(sent, c.financeAt, holidays));
      parts.supply.push(businessDaysBetween(c.financeAt, riyadhDayStartOf(x.lastDay), holidays));
    }
    if (c?.neededBy) {
      withNeed++;
      if (x.lastDay <= c.neededBy) onNeed++;
    }
  }
  const onExpected = finished.filter((x) => x.o.expectedDeliveryDate && x.lastDay <= x.o.expectedDeliveryDate).length;
  // Finance decisions taken in the month: from the last hand-over before the decision.
  const decided = await PrcCase.find({ financeDecision: { $ne: null }, financeAt: { $gte: riyadhDayStartOf(days.from), $lt: new Date(riyadhDayStartOf(days.to).getTime() + 86_400_000) } }).select('sourceType sourceId financeAt').lean();
  const sentAt = await sentAtOf(decided);
  const approval: number[] = [];
  for (const c of decided) {
    const sent = sentAt.get(keyOf(c));
    if (sent && sent <= (c.financeAt as Date)) approval.push(businessDaysBetween(sent, c.financeAt as Date, holidays));
  }
  const late = await PrcCase.countDocuments(caseFilter({ late: 'true' }, '', new Date(), await lateOrderKeys()));
  return {
    'prc.processing_days': { actual: avg(processing), basis: processing.length, note: 'أيام عمل من وصول الطلب إلى المشتريات حتى الاستلام الكامل', drill: '/procurement/supply?view=received', parts: [{ labelAr: 'حتى التحويل للمالية', actual: avg(parts.toFinance) }, { labelAr: 'لدى المالية', actual: avg(parts.atFinance) }, { labelAr: 'من الاعتماد حتى الاستلام', actual: avg(parts.supply) }] },
    'prc.on_time_requests': { actual: pct(onNeed, withNeed), basis: withNeed, note: 'الاستلام الكامل في «تاريخ الحاجة» أو قبله؛ الطلب بلا تاريخ حاجة لا يُحتسب', drill: '/procurement/supply?view=received' },
    'prc.supplier_on_time': { actual: pct(onExpected, finished.length), basis: finished.length, note: 'آخر استلام في «تاريخ التوريد المتوقع» أو قبله', drill: '/procurement/supply?view=received' },
    'prc.late_requests': { actual: late, basis: late, note: 'الآن: تجاوز تاريخ الحاجة أو مهلة القسم أو المدة المستهدفة أو موعد التوريد', drill: '/procurement/requests?late=true' },
    'prc.full_receipt_rate': { actual: pct(finished.filter((x) => x.clean).length, finished.length), basis: finished.length, note: 'بلا كميات مرفوضة عند الاستلام ولا إرجاع', drill: '/procurement/supply?view=received' },
    'prc.finance_approval_days': { actual: avg(approval), basis: approval.length, note: 'أيام عمل من التحويل إلى المالية حتى قرارها', drill: '/procurement/to-finance?view=decided' },
  };
}

/** The current target of a KPI for a month, read from the one target store [GOV §1.4; answer a]. */
export async function currentTarget(kpiCode: string, period: string): Promise<Num> {
  return currentModuleValue(kpiCell('procurement', kpiCode, period));
}

/**
 * «عدد الطلبات المتأخرة» is the inbox's «متأخر» list as it stands now (plan §7.10): «لقطة حالية», no arrow (DECISIONS §45
 * Q2 (a)). The five others happened in the month and compare with the same days of the month before (Q1), coloured by
 * the direction PRC_KPIS declares (Q20).
 */
const NOW_KPIS: readonly PrcKpiCode[] = ['prc.late_requests'];

/**
 * «مؤشرات الأداء» for one week — what «الملخص الأسبوعي» compares with the week before [INSIGHTS_PLAN §3.6; DECISIONS §45
 * Q30]: the five KPIs that happened in the days, with PRC_KPIS' names, units and directions (Q20), each opening the list
 * its card opens. «عدد الطلبات المتأخرة» counts now («لقطة حالية»), so it is not compared and not said. Procurement has no
 * period cards on its dashboard (I4), so its KPI page is the source.
 */
export async function weeklyFigures(days: KpiDayRange): Promise<SummaryFigureInput[]> {
  await syncCases();
  const actuals = await kpiActualsBetween(days);
  return PRC_KPIS.filter((k) => !NOW_KPIS.includes(k.code)).map((k) => ({
    key: k.code,
    labelAr: k.nameAr,
    unit: k.unit,
    value: actuals[k.code].actual,
    direction: k.direction,
    link: actuals[k.code].drill ?? null,
  }));
}

export async function kpiCards(req: AuthedRequest, period = riyadhPeriod()) {
  await assertKpiReader(req);
  await syncCases();
  const now = new Date();
  const days = periodDays(period);
  const cmp = previousWindow(days.from, days.to, now);
  const [actuals, previous] = await Promise.all([kpiActuals(period), cmp ? kpiActualsBetween(cmp.previous) : null]);
  // The current side of a comparison is the month cut at today: a need date later this month is not compared with a past one.
  const current = cmp && cmp.current.to !== days.to ? await kpiActualsBetween(cmp.current) : actuals;
  return {
    period,
    ...freshness(cmp, now),
    items: await Promise.all(
      PRC_KPIS.map(async (k) => {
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

/** A new version of a month's KPI target in the one target store [PRC §8; GOV §1.4; answer a]. */
export async function setTarget(req: AuthedRequest, input: SetPrcTargetInput) {
  const r = await prcReach(req);
  if (!r.manager) throw forbidden('مستهدفات مؤشرات المشتريات لمدير المشتريات');
  if ((PRC_KPIS.find((k) => k.code === input.kpiCode)?.unit === 'percent') && input.value > 100) throw badRequest('النسبة لا تتجاوز 100', [{ path: 'value', message: 'النسبة لا تتجاوز 100' }]);
  const cell = kpiCell('procurement', input.kpiCode, input.period);
  const last = await moduleTarget(cell);
  const lastValue = last ? moduleValue(last) : null;
  if (last && lastValue === input.value) throw badRequest('القيمة مطابقة للمستهدف الحالي', [{ path: 'value', message: 'القيمة مطابقة للمستهدف الحالي' }]);
  if (last && !input.reason?.trim()) throw badRequest('اكتب سبب تعديل المستهدف', [{ path: 'reason', message: 'سبب التعديل مطلوب' }]);
  return withTransaction(async (session) => {
    const { version: v } = await setModuleTarget(cell, input.value, { userId: String(req.auth.user._id), name: req.auth.user.displayNameAr }, input.reason?.trim() ?? '', { expectedVersion: last?.version ?? null, session });
    await recordAudit(actorFrom(req), { action: last ? 'update' : 'create', resource: 'procurement.kpi', resourceId: v._id, before: last ? { value: lastValue } : undefined, after: { kpiCode: input.kpiCode, period: input.period, value: input.value, version: v.version } }, session);
    return { _id: v._id, version: v.version };
  });
}

export async function listTargets(req: AuthedRequest) {
  await assertKpiReader(req);
  return { items: await kpiTargetRows('procurement') };
}
