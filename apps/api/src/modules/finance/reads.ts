import type { AuthedRequest } from '../../core/http/context';
import { revenueFacts } from './invoices.service';
import { revenueRows, revenueTotals } from './revenue.service';
import { duesFilter, expenseFilter, moneyTotals } from './payments.service';
import { syncCases } from './cases.service';
import { FinCase } from './cases.model';
import { Invoice } from './invoices.model';
import { FinReceipt } from './receipts.model';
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

/** One line of initiative revenue as Finance's register counts it (FIN-s). */
export interface InitiativeRevenueRow {
  /** An invoice or note drafted from an initiative, or a receipt of initiative revenue without an invoice. */
  kind: 'invoice' | 'credit_note' | 'debit_note' | 'initiative';
  id: string;
  /** Finance's document number; `externalNumber` is the accounting program's number of an invoice or note. */
  number: string;
  externalNumber: string;
  /** A Riyadh day: an invoice's or note's issue date, a receipt's date. */
  date: string;
  initiativeNumber: string;
  /** Before VAT: a credit note negative, a reversed receipt nothing — exactly the register's line. */
  amountHalalas: number;
  reversed: boolean;
}

/**
 * FIN-s [SUS §3.5 N5; DECISIONS §43 Q9 (a), §30 Q4]: initiative revenue in a period, read from Finance's own register
 * («الإيرادات», `revenueRows`) so Sustainability's «المحقق» is the figure Finance and the executive see. An invoice drafted
 * from an initiative — and its notes — counts on its issue date, before VAT; initiative revenue without an invoice counts
 * on the date Finance recorded its receipt; a reversed receipt counts nothing. An initiative's revenue is either invoiced
 * or received without an invoice, never both (§30 Q9), so nothing is counted twice. Days are Riyadh days, both included.
 */
export async function initiativeRevenue(fromDay: string, toDay: string): Promise<{ rows: InitiativeRevenueRow[]; totalHalalas: number }> {
  const [invoiced, received] = await Promise.all([
    revenueRows({ from: fromDay, to: toDay, side: 'invoiced' }, { scope: { source: 'initiative' } }),
    revenueRows({ from: fromDay, to: toDay, kind: 'initiative' }),
  ]);
  const [invoices, receipts] = await Promise.all([
    invoiced.length ? Invoice.find({ _id: { $in: invoiced.map((r) => r.id) } }).select('sourceRef').lean() : [],
    received.length ? FinReceipt.find({ _id: { $in: received.map((r) => r.id) } }).select('allocations').lean() : [],
  ]);
  const initiativeOf = new Map<string, string>([
    ...invoices.map((i) => [String(i._id), i.sourceRef?.number ?? ''] as [string, string]),
    ...receipts.map((r) => [String(r._id), r.allocations.find((a) => a.targetType === 'initiative')?.number ?? ''] as [string, string]),
  ]);
  const rows: InitiativeRevenueRow[] = [...invoiced, ...received]
    .map((r) => ({
      kind: r.kind as InitiativeRevenueRow['kind'],
      id: r.id,
      number: r.number,
      externalNumber: r.externalNumber,
      date: r.date,
      initiativeNumber: initiativeOf.get(r.id) ?? '',
      amountHalalas: r.subtotalHalalas,
      reversed: r.reversed,
    }))
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.number.localeCompare(y.number)));
  return { rows, totalHalalas: rows.reduce((s, r) => s + r.amountHalalas, 0) };
}
