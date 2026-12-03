import { Types } from 'mongoose';
import { FIN_DASHBOARD_CARD_AR, FIN_REQUEST_STATES, FIN_REQUEST_STATE_AR, type FinDashboardCard, type FinDashboardQuery, type FinRequestListQuery, type RoleAssignment } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { riyadhDate } from '../../core/dates/businessDays';
import { effectivePermission } from '../../core/rbac/service';
import { departmentNames, finReach, type FinReach } from './access';
import { FinCase } from './cases.model';
import { caseFilter, syncCases } from './cases.service';
import { invoiceFacts, revenueFacts } from './invoices.service';
import { PAID_EXPR, duesFilter, expenseFilter, moneyTotals, soonDaysOf } from './payments.service';
import { listRequests } from './requests.service';

/**
 * «لوحة التحكم المالية» [FIN §2, §14.1; DECISIONS §29 Q18]: the ten indicators of the spec, computed on read. Every
 * card is counted with the filter of the list it opens — the number on the card is the total of that list, for the
 * role that is looking. The two revenue-side cards read the phase-0 invoice register and say so; revenue and
 * collection are managed in phase 2. A department manager gets the same idea for their own department only.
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
}

async function invoiceReach(req: AuthedRequest) {
  const u = req.auth.user;
  return effectivePermission(u.roles as RoleAssignment[], u.departmentId ? String(u.departmentId) : undefined, 'finance.invoices', 'view', String(u._id));
}

async function readerCards(req: AuthedRequest, r: FinReach, q: Required<Pick<FinDashboardQuery, 'from' | 'to'>> & { department?: string }): Promise<Card[]> {
  const { from, to, department } = q;
  const today = riyadhDate(new Date());
  const count = (queue: 'all' | 'review' | 'completion', window = false) => FinCase.countDocuments(caseFilter(req, { queue, department, ...(window ? { from, to } : {}) }));
  const period = { from, to, department };
  const [incoming, review, incomplete, approved, paid, due, overdue, invEff] = await Promise.all([
    count('all', true),
    count('review'),
    count('completion'),
    moneyTotals(expenseFilter(r, period)),
    moneyTotals(expenseFilter(r, { ...period, paymentState: 'paid' })),
    moneyTotals(duesFilter(r, { department }, today, await soonDaysOf())),
    moneyTotals(duesFilter(r, { view: 'overdue', department }, today, await soonDaysOf())),
    invoiceReach(req),
  ]);
  // The revenue side is the phase-0 invoice register, read through its own permission; a department filter does not
  // apply to it (an issued invoice belongs to a customer, not to a department's expenses).
  const register = invEff
    ? await Promise.all([revenueFacts(req, invEff, { issuedFrom: from, issuedTo: to }), invoiceFacts(req, invEff, { unpaid: true })]).then(([issued, unpaid]) => ({
        // «إجمالي الإيرادات» is before VAT (DECISIONS §30 Q4) — the same function the Sales KPIs read.
        issued: { count: issued.count, amount: issued.revenueHalalas },
        unpaid: { count: unpaid.length, amount: unpaid.reduce((s, i) => s + (i.remainingHalalas ?? 0), 0) },
      }))
    : null;
  const AR = FIN_DASHBOARD_CARD_AR;
  const registerNote = 'الفواتير الصادرة المسجلة — المبلغ قبل ضريبة القيمة المضافة';
  return [
    { code: 'incoming', labelAr: AR.incoming, count: incoming, amountHalalas: null, link: listLink('/finance/inbox', { queue: 'all', from, to, department }) },
    { code: 'review', labelAr: AR.review, count: review, amountHalalas: null, link: listLink('/finance/inbox', { queue: 'review', department }) },
    { code: 'incomplete', labelAr: AR.incomplete, count: incomplete, amountHalalas: null, link: listLink('/finance/inbox', { queue: 'completion', department }) },
    { code: 'approved', labelAr: AR.approved, count: approved.count, amountHalalas: null, link: listLink('/finance/expenses', period) },
    { code: 'awaiting_payment', labelAr: AR.awaiting_payment, count: due.count, amountHalalas: due.remainingHalalas, link: listLink('/finance/payables', { department }) },
    { code: 'paid', labelAr: AR.paid, count: paid.count, amountHalalas: paid.paidHalalas, link: listLink('/finance/expenses', { ...period, paymentState: 'paid' }) },
    { code: 'revenue', labelAr: AR.revenue, count: register?.issued.count ?? null, amountHalalas: register?.issued.amount ?? null, link: register ? listLink('/finance/invoices', { issuedFrom: from, issuedTo: to }) : null, noteAr: registerNote },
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
        { labelAr: 'على العملاء', count: register?.unpaid.count ?? null, amountHalalas: register?.unpaid.amount ?? null, link: register ? listLink('/finance/invoices', { unpaid: true }) : null },
      ],
      noteAr: registerNote,
    },
    { code: 'reports', labelAr: AR.reports, count: null, amountHalalas: null, link: listLink('/finance/reports', { from, to, department }) },
  ];
}

/**
 * A department's own side [FIN §12 «متابعة طلبات قسمه»]: its requests by state — each count is the total of the list it
 * opens, taken from that list's own filter (a delegate counts only what they may see) — and what was approved and paid
 * for the department in the period.
 */
async function departmentCards(req: AuthedRequest, r: FinReach, q: { from: string; to: string }): Promise<Card[]> {
  // An aggregation does not cast: the ids are given as the ids they are.
  const ids = r.raise.map((d) => new Types.ObjectId(d));
  const [totals, spent] = await Promise.all([
    Promise.all(FIN_REQUEST_STATES.map((state) => listRequests(req, { state, view: 'department', page: 1, limit: 1 } as FinRequestListQuery).then((x) => x.total))),
    FinCase.aggregate<{ approved: number; paid: number; count: number }>([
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
    ]),
  ]);
  const s = spent[0] ?? { approved: 0, paid: 0, count: 0 };
  return [
    ...FIN_REQUEST_STATES.map((state, i) => ({ code: `state:${state}`, labelAr: FIN_REQUEST_STATE_AR[state], count: totals[i], amountHalalas: null, link: listLink('/financial-requests', { state, view: 'department' }) })).filter((c) => (c.count ?? 0) > 0),
    { code: 'expenses', labelAr: 'المعتمد لقسمك في الفترة', count: s.count, amountHalalas: s.approved, link: null, parts: [{ labelAr: 'المدفوع منه', count: null, amountHalalas: s.paid, link: null }, { labelAr: 'المتبقي', count: null, amountHalalas: s.approved - s.paid, link: null }] },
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
  if (r.reader) {
    return {
      side: 'finance' as const,
      from,
      to,
      department: q.department ?? '',
      cards: await readerCards(req, r, { from, to, department: q.department }),
      departments: [...depts].map(([, d]) => ({ code: d.code, nameAr: d.nameAr })),
      finance: r.finance,
      executive: r.executive,
    };
  }
  return {
    side: 'department' as const,
    from,
    to,
    department: '',
    cards: await departmentCards(req, r, { from, to }),
    departments: r.raise.map((id) => ({ code: depts.get(id)?.code ?? '', nameAr: depts.get(id)?.nameAr ?? '' })),
    finance: false,
    executive: false,
  };
}
