import type { AuthedRequest } from '../../core/http/context';
import { revenueFacts } from './invoices.service';
import { revenueRows, revenueTotals } from './revenue.service';
import { duesFilter, expenseFilter, moneyTotals } from './payments.service';
import { syncCases } from './cases.service';
import { FinCase } from './cases.model';
import type { FinReach } from './access';

/** The Finance custodies an employee holds — read by HR for the employee's own «العهدة» (DECISIONS §40 Q14). */
export { custodiesHeldBy } from './custody.service';

/**
 * Finance's read functions for other modules [FIN §2, §9; CLAUDE.md «Architecture» and golden rule 5: financial figures
 * outside Finance are read-only and come from Finance]. Finance decides what a reader outside it sees: the executive's
 * view — issued records only, no personal or bank field (FIN §12). Read by Governance (GOV §1.2, §1.5).
 */
const EXECUTIVE_VIEW: FinReach = { userId: '', finance: false, financeManager: false, executive: true, reader: true, managed: [], delegated: [], raise: [] };
/** A reader with no Finance role: the invoice register then holds issued documents only. */
const OUTSIDE_READER = { auth: { user: { _id: '000000000000000000000000', roles: [] }, roleCodes: [], ip: '', userAgent: 'finance-read', requestId: 'finance-read' } } as unknown as AuthedRequest;

/** Approved revenue before VAT (issued invoices net of credit notes) in a period, optionally for one service type. */
export async function approvedRevenueHalalas(fromDay: string, toDay: string, serviceType?: string): Promise<number> {
  const facts = await revenueFacts(OUTSIDE_READER, { scope: 'all', departmentIds: [] }, { issuedFrom: fromDay, issuedTo: toDay, serviceType });
  return facts.revenueHalalas;
}

/** «الأداء المالي» as the executive reads it: the period's revenue and expenses; receivables and payables as of today. */
export async function executiveFinanceSummary(fromDay: string, toDay: string, today: string) {
  await syncCases();
  const [revenueHalalas, expenses, receivable, payable, overdue] = await Promise.all([
    approvedRevenueHalalas(fromDay, toDay),
    moneyTotals(expenseFilter(EXECUTIVE_VIEW, { from: fromDay, to: toDay } as never)),
    revenueRows({ side: 'invoiced' } as never).then((rows) => revenueTotals(rows).remainingHalalas),
    moneyTotals(duesFilter(EXECUTIVE_VIEW, {}, today, null)),
    moneyTotals(duesFilter(EXECUTIVE_VIEW, { view: 'overdue' }, today, null)),
  ]);
  return {
    revenueHalalas,
    expensesApprovedHalalas: expenses.approvedHalalas,
    expensesPaidHalalas: expenses.paidHalalas,
    receivableHalalas: receivable,
    payableHalalas: payable.remainingHalalas,
    payableOverdueHalalas: overdue.remainingHalalas,
  };
}

/** Supplier invoices approved by Finance in the period (Business Development's «ارتفاع تكلفة التوريد» [BD §5; BD Q33]). */
export async function approvedSupplierInvoicesHalalas(fromDay: string, toDay: string): Promise<number> {
  await syncCases();
  const [t] = await FinCase.aggregate<{ total: number }>([
    { $match: { kind: 'payable', requestTypeCode: 'supplier_invoice', approvedHalalas: { $ne: null }, finState: { $in: ['approved', 'awaiting_payment', 'paid', 'closed'] }, approvedAt: { $gte: new Date(`${fromDay}T00:00:00+03:00`), $lte: new Date(`${toDay}T23:59:59.999+03:00`) } } },
    { $group: { _id: null, total: { $sum: '$approvedHalalas' } } },
  ]);
  return t?.total ?? 0;
}

/**
 * Approved revenue before VAT of given customers, each in its own day range (BD §6 «الإيرادات الناتجة عن الفرص الجديدة» —
 * BD Q34: the period, cut to the window after the customer came from Business Development's hand-over).
 */
export async function approvedRevenueOfCustomers(rows: readonly { customerId: string; fromDay: string; toDay: string }[]): Promise<number> {
  let total = 0;
  for (const r of rows) if (r.fromDay <= r.toDay) total += (await revenueFacts(OUTSIDE_READER, { scope: 'all', departmentIds: [] }, { issuedFrom: r.fromDay, issuedTo: r.toDay, customerId: r.customerId })).revenueHalalas;
  return total;
}
