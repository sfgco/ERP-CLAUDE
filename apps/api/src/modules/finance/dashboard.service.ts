import { Types } from 'mongoose';
import { FIN_DASHBOARD_CARD_AR, FIN_REQUEST_STATES, FIN_REQUEST_STATE_AR, type FinDashboardCard, type FinDashboardQuery, type FinRequestListQuery, type KpiComparison, type KpiComparisonWindow, type RoleAssignment } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { riyadhDate } from '../../core/dates/businessDays';
import { compareKpi, freshness, previousWindow } from '../../core/kpi/compare';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { effectivePermission } from '../../core/rbac/service';
import { departmentNames, finReach, type FinReach } from './access';
import { FinCase } from './cases.model';
import { caseFilter, syncCases } from './cases.service';
import { ageing, listReceipts } from './receipts.service';
import { revenueRows, revenueTotals } from './revenue.service';
import { PAID_EXPR, duesFilter, expenseFilter, moneyTotals, soonDaysOf } from './payments.service';
import { listRequests } from './requests.service';

/**
 * «لوحة التحكم المالية» [FIN §2, §14.1; DECISIONS §29 Q18]: the ten indicators of the spec, computed on read. Every
 * card is counted with the filter of the list it opens — the number on the card is the total of that list, for the
 * role that is looking. Since F8 the revenue side reads Finance's own registers (DECISIONS §30 Q4, Q15): «إجمالي
 * الإيرادات» is «سجل الإيرادات» before VAT, with the money that came without an invoice and the receipts of the period
 * as lines of their own; «المستحقات — على العملاء» is «أعمار الذمم». A department manager gets the same idea for their
 * own department only, and never a customer's figure.
 */
const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const s = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return s ? `?${s}` : '';
};
/** A list page with its filters — the card's number is that list's total. */
const listLink = (path: string, params: Parameters<typeof qs>[0] = {}) => `${path}${qs(params)}`;
const monthStart = (day: string) => `${day.slice(0, 8)}01`;

interface Card {
  code: FinDashboardCard | string;
  labelAr: string;
  count: number | null;
  amountHalalas: number | null;
  link: string | null;
  /** A second figure of the same card, with its own list. */
  parts?: { labelAr: string; count: number | null; amountHalalas: number | null; link: string | null }[];
  /** Where the number comes from when it is not Finance phase 1's own data. */
  noteAr?: string;
  /** Against the same days of the previous period [DECISIONS §45 Q1]; on the amount when the card has one. */
  compare?: KpiComparison | null;
  /** «لقطة حالية» (Q2 (a)): the card counts what is waiting now and has no past value. */
  snapshot?: true;
}

/**
 * The figures of the reader's side that happened in a window — what a period card compares with its previous window
 * [DECISIONS §45 Q1, Q2]. The same filters and the same reach as the cards.
 */
async function readerPeriod(req: AuthedRequest, r: FinReach, revenue: boolean, q: { from: string; to: string; department?: string }) {
  const { from, to, department } = q;
  const period = { from, to, department };
  const [incoming, approved, paid, invoiced, other, receipts] = await Promise.all([
    FinCase.countDocuments(caseFilter(req, { queue: 'all', department, from, to })),
    moneyTotals(expenseFilter(r, period)),
    moneyTotals(expenseFilter(r, { ...period, paymentState: 'paid' })),
    revenue ? revenueRows({ from, to, side: 'invoiced' }) : null,
    revenue ? revenueRows({ from, to, side: 'other' }) : null,
    revenue ? listReceipts(req, { from, to, page: 1, limit: 1 }) : null,
  ]);
  return {
    incoming,
    approved,
    paid,
    invoiced: invoiced ? { count: invoiced.length, amount: revenueTotals(invoiced).netHalalas } : null,
    other: other ? { count: other.length, amount: revenueTotals(other).netHalalas } : null,
    collected: receipts ? { count: receipts.total, amount: receipts.totals.netHalalas } : null,
  };
}
type ReaderPeriod = Awaited<ReturnType<typeof readerPeriod>>;
/** The figure of a period card that is compared: its amount when it has one, else its count. Finance declares no
 * direction for these cards, so the arrows are grey (Q20). */
const READER_FIGURE: Record<string, (p: ReaderPeriod) => number | null> = {
  incoming: (p) => p.incoming,
  approved: (p) => p.approved.count,
  paid: (p) => p.paid.paidHalalas,
  revenue: (p) => p.invoiced?.amount ?? null,
  expenses: (p) => p.approved.approvedHalalas,
};
const READER_UNIT: Record<string, 'count' | 'halalas'> = { incoming: 'count', approved: 'count', paid: 'halalas', revenue: 'halalas', expenses: 'halalas' };
const READER_SNAPSHOTS = new Set(['review', 'incomplete', 'awaiting_payment', 'dues']);

/**
 * The executive's view of Finance's dashboard, for «الملخص الأسبوعي» — a job with no caller, whose summary the executive
 * reads beside the Finance manager [INSIGHTS_PLAN §3.6; DECISIONS §45 «I9 built — part 3a»]: a reader without a Finance
 * role, as `reads.ts` reads Finance for Governance. HR's sources (payroll runs, final settlements, advances) are left out
 * of the counts and the amounts — those are Finance's alone (FIN §13), and no salary is read (§41.2).
 */
const EXECUTIVE_READER = {
  auth: {
    user: { _id: new Types.ObjectId('000000000000000000000000'), roles: [{ role: 'executive' }], departmentId: null, displayNameAr: '' },
    roleCodes: ['executive'],
    ip: '',
    userAgent: 'weekly-summary',
    requestId: 'weekly-summary',
  },
} as unknown as AuthedRequest;
const EXECUTIVE_REACH: FinReach = { userId: '', finance: false, financeManager: false, executive: true, reader: true, managed: [], delegated: [], raise: [] };

/**
 * The dashboard's period cards for one week — what «الملخص الأسبوعي» compares with the week before [INSIGHTS_PLAN §3.6;
 * DECISIONS §45 Q30]: the five reader cards that compare (I3), read with `readerPeriod` as the cards are, every department,
 * with the cards' labels, units and lists. Finance declares no direction for them, so every change is grey (Q20).
 */
export async function weeklyFigures(days: { from: string; to: string }): Promise<SummaryFigureInput[]> {
  await syncCases();
  const { from, to } = days;
  const p = await readerPeriod(EXECUTIVE_READER, EXECUTIVE_REACH, true, { from, to });
  const AR = FIN_DASHBOARD_CARD_AR;
  const card = (code: 'incoming' | 'approved' | 'paid' | 'revenue' | 'expenses', link: string): SummaryFigureInput => ({
    key: code,
    labelAr: AR[code],
    unit: READER_UNIT[code],
    value: READER_FIGURE[code](p),
    link,
  });
  return [
    card('incoming', listLink('/finance/inbox', { queue: 'all', from, to })),
    card('approved', listLink('/finance/expenses', { from, to })),
    card('paid', listLink('/finance/expenses', { from, to, paymentState: 'paid' })),
    card('revenue', listLink('/finance/revenue', { from, to, side: 'invoiced' })),
    card('expenses', listLink('/finance/expenses', { from, to })),
  ];
}

async function invoiceReach(req: AuthedRequest) {
  const u = req.auth.user;
  return effectivePermission(u.roles as RoleAssignment[], u.departmentId ? String(u.departmentId) : undefined, 'finance.invoices', 'view', String(u._id));
}

async function readerCards(req: AuthedRequest, r: FinReach, q: Required<Pick<FinDashboardQuery, 'from' | 'to'>> & { department?: string }, cmp: KpiComparisonWindow | null): Promise<Card[]> {
  const { from, to, department } = q;
  const today = riyadhDate(new Date());
  const count = (queue: 'all' | 'review' | 'completion') => FinCase.countDocuments(caseFilter(req, { queue, department }));
  const period = { from, to, department };
  const invEff = await invoiceReach(req);
  // The revenue side reads Finance's registers through the reader's own `finance.invoices` reach; a department filter does
  // not apply to it (an issued invoice belongs to a customer, not to a department's expenses).
  const [shown, review, incomplete, due, overdue, aged, previous] = await Promise.all([
    readerPeriod(req, r, !!invEff, period),
    count('review'),
    count('completion'),
    moneyTotals(duesFilter(r, { department }, today, await soonDaysOf())),
    moneyTotals(duesFilter(r, { view: 'overdue', department }, today, await soonDaysOf())),
    invEff ? ageing(req, { groupBy: 'customer' }) : null,
    cmp ? readerPeriod(req, r, !!invEff, { ...cmp.previous, department }) : null,
  ]);
  const current = cmp && cmp.current.to !== to ? await readerPeriod(req, r, !!invEff, { ...cmp.current, department }) : shown;
  const { incoming, approved, paid } = shown;
  const register =
    invEff && shown.invoiced && shown.other && shown.collected && aged
      ? {
          // «إجمالي الإيرادات» is before VAT (DECISIONS §30 Q4): the Sales revenue KPI reads the same figure (`revenueFacts`).
          invoiced: shown.invoiced,
          other: shown.other,
          collected: shown.collected,
          due: { count: aged.totals.count, amount: aged.totals.totalHalalas },
          late: { count: null, amount: aged.totals.buckets.reduce((s, b) => s + b, 0) },
        }
      : null;
  const withCompare = (cards: Card[]): Card[] =>
    cards.map((c) =>
      READER_SNAPSHOTS.has(String(c.code))
        ? { ...c, snapshot: true as const }
        : READER_FIGURE[String(c.code)]
          ? { ...c, compare: previous ? compareKpi(READER_FIGURE[String(c.code)](current), READER_FIGURE[String(c.code)](previous), { unit: READER_UNIT[String(c.code)] }) : null }
          : c,
    );
  const AR = FIN_DASHBOARD_CARD_AR;
  const revenueNote = 'قبل ضريبة القيمة المضافة — الإشعار الدائن يُخصم والمدين يُضاف؛ المنح والتبرعات سطر مستقل';
  return withCompare([
    { code: 'incoming', labelAr: AR.incoming, count: incoming, amountHalalas: null, link: listLink('/finance/inbox', { queue: 'all', from, to, department }) },
    { code: 'review', labelAr: AR.review, count: review, amountHalalas: null, link: listLink('/finance/inbox', { queue: 'review', department }) },
    { code: 'incomplete', labelAr: AR.incomplete, count: incomplete, amountHalalas: null, link: listLink('/finance/inbox', { queue: 'completion', department }) },
    { code: 'approved', labelAr: AR.approved, count: approved.count, amountHalalas: null, link: listLink('/finance/expenses', period) },
    { code: 'awaiting_payment', labelAr: AR.awaiting_payment, count: due.count, amountHalalas: due.remainingHalalas, link: listLink('/finance/payables', { department }) },
    { code: 'paid', labelAr: AR.paid, count: paid.count, amountHalalas: paid.paidHalalas, link: listLink('/finance/expenses', { ...period, paymentState: 'paid' }) },
    {
      code: 'revenue',
      labelAr: AR.revenue,
      count: register?.invoiced.count ?? null,
      amountHalalas: register?.invoiced.amount ?? null,
      link: register ? listLink('/finance/revenue', { from, to, side: 'invoiced' }) : null,
      parts: register
        ? [
            { labelAr: 'منح وتبرعات وإيرادات بلا فاتورة', count: register.other.count, amountHalalas: register.other.amount, link: listLink('/finance/revenue', { from, to, side: 'other' }) },
            { labelAr: 'المحصل في الفترة (سندات القبض)', count: register.collected.count, amountHalalas: register.collected.amount, link: listLink('/finance/receipts', { from, to }) },
          ]
        : undefined,
      noteAr: revenueNote,
    },
    { code: 'expenses', labelAr: AR.expenses, count: approved.count, amountHalalas: approved.approvedHalalas, link: listLink('/finance/expenses', period) },
    {
      code: 'dues',
      labelAr: AR.dues,
      count: null,
      amountHalalas: null,
      link: null,
      parts: [
        { labelAr: 'للموردين', count: due.count, amountHalalas: due.remainingHalalas, link: listLink('/finance/payables', { department }) },
        { labelAr: 'منها متأخر عن موعد الاستحقاق', count: overdue.count, amountHalalas: overdue.remainingHalalas, link: listLink('/finance/payables', { view: 'overdue', department }) },
        { labelAr: 'على العملاء', count: register?.due.count ?? null, amountHalalas: register?.due.amount ?? null, link: register ? '/finance/ageing' : null },
        { labelAr: 'منها متأخر على العملاء', count: null, amountHalalas: register?.late.amount ?? null, link: register ? '/finance/ageing' : null },
      ],
      noteAr: 'على العملاء: المتبقي على الفواتير والإشعارات المدينة الصادرة كما في «أعمار الذمم»',
    },
    { code: 'reports', labelAr: AR.reports, count: null, amountHalalas: null, link: listLink('/finance/reports', { from, to, department }) },
  ]);
}

/**
 * A department's own side [FIN §12 «متابعة طلبات قسمه»]: its requests by state — each count is the total of the list it
 * opens, taken from that list's own filter (a delegate counts only what they may see) — and what was approved and paid
 * for the department in the period.
 */
/** What was approved and paid for the departments in a window (FIN §12). */
async function departmentSpent(ids: Types.ObjectId[], q: { from: string; to: string }) {
  const rows = await FinCase.aggregate<{ approved: number; paid: number; count: number }>([
      {
        $match: {
          sourceType: 'fin_request',
          departmentId: { $in: ids },
          kind: 'payable',
          approvedHalalas: { $ne: null },
          finState: { $in: ['approved', 'awaiting_payment', 'paid', 'closed'] },
          requestTypeCode: { $ne: 'custody' },
          approvedAt: { $gte: new Date(`${q.from}T00:00:00+03:00`), $lte: new Date(`${q.to}T23:59:59.999+03:00`) },
        },
      },
      { $group: { _id: null, approved: { $sum: '$approvedHalalas' }, paid: { $sum: PAID_EXPR }, count: { $sum: 1 } } },
  ]);
  return rows[0] ?? { approved: 0, paid: 0, count: 0 };
}

async function departmentCards(req: AuthedRequest, r: FinReach, q: { from: string; to: string }, cmp: KpiComparisonWindow | null): Promise<Card[]> {
  // An aggregation does not cast: the ids are given as the ids they are.
  const ids = r.raise.map((d) => new Types.ObjectId(d));
  const [totals, s, previous] = await Promise.all([
    Promise.all(FIN_REQUEST_STATES.map((state) => listRequests(req, { state, view: 'department', page: 1, limit: 1 } as FinRequestListQuery).then((x) => x.total))),
    departmentSpent(ids, q),
    cmp ? departmentSpent(ids, cmp.previous) : null,
  ]);
  const current = cmp && cmp.current.to !== q.to ? await departmentSpent(ids, cmp.current) : s;
  return [
    // A request's state is where it is now: «لقطة حالية» (Q2 (a)).
    ...FIN_REQUEST_STATES.map((state, i) => ({ code: `state:${state}`, labelAr: FIN_REQUEST_STATE_AR[state], count: totals[i], amountHalalas: null, link: listLink('/financial-requests', { state, view: 'department' }), snapshot: true as const })).filter((c) => (c.count ?? 0) > 0),
    { code: 'expenses', labelAr: 'المعتمد لقسمك في الفترة', count: s.count, amountHalalas: s.approved, link: null, parts: [{ labelAr: 'المدفوع منه', count: null, amountHalalas: s.paid, link: null }, { labelAr: 'المتبقي', count: null, amountHalalas: s.approved - s.paid, link: null }], compare: previous ? compareKpi(current.approved, previous.approved, { unit: 'halalas' }) : null },
  ];
}

export async function financeDashboard(req: AuthedRequest, q: FinDashboardQuery) {
  const r = await finReach(req);
  if (!r.reader && !r.raise.length) throw forbidden('لوحة التحكم المالية للمالية والإدارة التنفيذية ومديري الأقسام');
  const today = riyadhDate(new Date());
  const from = q.from ?? monthStart(today);
  const to = q.to ?? today;
  if (from > to) throw badRequest('بداية الفترة بعد نهايتها', [{ path: 'from', message: 'بعد النهاية' }]);
  await syncCases();
  const depts = await departmentNames();
  // The previous period [DECISIONS §45 Q1]: 1–19 December against 1–19 November; a free range against the days before it.
  const cmp = previousWindow(from, to);
  if (r.reader) {
    return {
      side: 'finance' as const,
      from,
      to,
      ...freshness(cmp),
      department: q.department ?? '',
      cards: await readerCards(req, r, { from, to, department: q.department }, cmp),
      departments: [...depts].map(([, d]) => ({ code: d.code, nameAr: d.nameAr })),
      finance: r.finance,
      executive: r.executive,
    };
  }
  return {
    side: 'department' as const,
    from,
    to,
    ...freshness(cmp),
    department: '',
    cards: await departmentCards(req, r, { from, to }, cmp),
    departments: r.raise.map((id) => ({ code: depts.get(id)?.code ?? '', nameAr: depts.get(id)?.nameAr ?? '' })),
    finance: false,
    executive: false,
  };
}
