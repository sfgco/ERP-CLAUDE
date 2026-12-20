import { Types } from 'mongoose';
import type { AuthedRequest } from '../../core/http/context';
import { revenueFacts } from './invoices.service';
import { revenueRows, revenueTotals } from './revenue.service';
import { duesFilter, expenseFilter, moneyTotals } from './payments.service';
import { syncCases } from './cases.service';
import { FinCase } from './cases.model';
import { ISSUED, Invoice } from './invoices.model';
import { FinReceipt } from './receipts.model';
import { scrapPlacesOf } from '../sales/scrapFinance';
import { customerPlacesOf } from '../crm/service';
import type { FinReach } from './access';

/** The Finance custodies an employee holds — read by HR for the employee's own «العهدة» (DECISIONS §40 Q14). */
export { custodiesHeldBy } from './custody.service';
/**
 * «البيانات الرسمية للجمعية» for a document another module prints — Sales' quotation (SAL §7.3; DECISIONS §42 Q14, R6):
 * the name, tax number, national address, mobile and logo, read live; the reader keeps no copy.
 */
export { sellerForDocuments, SELLER_DOCUMENT_FIELDS, type SellerDocumentField, type SellerForDocuments } from './seller';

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

/** One place's sales in a period (FIN-a): revenue before VAT and the invoiced weight, totals only. */
export interface SoldByPlaceRow {
  /** «السكراب»: scrap the cooperative sold; «الكرتون والورق»: the material sales of the items asked for. */
  kind: 'scrap' | 'material';
  region: string;
  city: string;
  revenueHalalas: number;
  weightKg: number;
  /** Finance's documents behind the figure, for «موقع الشاهد». */
  invoiceIds: string[];
}

const KG_PER_UNIT: Record<string, number> = { ton: 1000, kg: 1 };
const riyadhBounds = (fromDay: string, toDay: string) => ({ $gte: new Date(`${fromDay}T00:00:00+03:00`), $lte: new Date(`${toDay}T23:59:59.999+03:00`) });

/**
 * FIN-a [OPS §5 «مبيعات السكراب والورق»; DECISIONS §44 Q25, Q26, O8]: what Operations' monthly report reads of Finance —
 * revenue and invoiced weight in a period, totals only, by the region and city of the invoice's source. The revenue is the
 * one rule of «الإيرادات» (§30 Q4): issued invoices and notes by issue date (Riyadh), before VAT, a credit note negative.
 * - «السكراب»: the invoices of sold scrap requests; the place is where the load left (the request's region, else the
 *   customer's), the weight the invoice lines' tons or kilograms.
 * - «الكرتون والورق»: the lines of the price-list items given (`materialItemIds` — Operations' setting, empty until the owner
 *   gives it; nothing is read while it is empty); until a material sale has an Operations step its place is the buyer's.
 * The weight counts the invoices only — a note changes the money, not what left. A sale with no place keeps empty strings.
 */
export async function soldRevenueByPlace(fromDay: string, toDay: string, opts: { materialItemIds?: readonly string[] } = {}): Promise<{ rows: SoldByPlaceRow[]; totals: Record<'scrap' | 'material', { revenueHalalas: number; weightKg: number }> }> {
  const items = (opts.materialItemIds ?? []).filter((x) => /^[0-9a-f]{24}$/i.test(x));
  const base = { deletedAt: null, ...ISSUED, issueDateTime: riyadhBounds(fromDay, toDay) };
  const [scrap, material] = await Promise.all([
    Invoice.find({ ...base, source: 'scrap' }).select('docType subtotalHalalas lines sourceRef customerId').lean(),
    items.length ? Invoice.find({ ...base, source: { $ne: 'scrap' }, 'lines.itemId': { $in: items.map((x) => new Types.ObjectId(x)) } }).select('docType lines customerId').lean() : [],
  ]);
  const [scrapPlaces, buyerPlaces] = await Promise.all([scrapPlacesOf(scrap.map((i) => i.sourceRef?.id)), customerPlacesOf(material.map((i) => i.customerId))]);
  const byPlace = new Map<string, SoldByPlaceRow>();
  const add = (kind: SoldByPlaceRow['kind'], place: { region: string; city: string } | undefined, id: unknown, revenue: number, weight: number) => {
    const p = place ?? { region: '', city: '' };
    const key = `${kind}|${p.region}|${p.city}`;
    const row = byPlace.get(key) ?? { kind, region: p.region, city: p.city, revenueHalalas: 0, weightKg: 0, invoiceIds: [] };
    row.revenueHalalas += revenue;
    row.weightKg += weight;
    if (!row.invoiceIds.includes(String(id))) row.invoiceIds.push(String(id));
    byPlace.set(key, row);
  };
  const sign = (d?: string | null) => (d === 'credit_note' ? -1 : 1);
  const kgOf = (l: { unit?: string | null; quantity?: number | null }) => Math.round((l.quantity ?? 0) * (KG_PER_UNIT[l.unit ?? ''] ?? 0));
  const wanted = new Set(items);
  for (const i of scrap) {
    const weight = (i.docType ?? 'invoice') === 'invoice' ? i.lines.reduce((s, l) => s + kgOf(l), 0) : 0;
    const place = scrapPlaces.get(String(i.sourceRef?.id));
    // SAL-c [DECISIONS §44 Q25, Q40 (a)]: a material sale («بيع مواد») is billed on the scrap path, and counts with the
    // materials asked for, at the site the load left from; a material sale of another item is in neither row.
    if (place?.type === 'materialSale') {
      if (place.priceItemId && wanted.has(place.priceItemId)) add('material', place, i._id, sign(i.docType) * i.subtotalHalalas, weight);
      continue;
    }
    add('scrap', place, i._id, sign(i.docType) * i.subtotalHalalas, weight);
  }
  for (const i of material) {
    const lines = i.lines.filter((l) => l.itemId && wanted.has(String(l.itemId)));
    const weight = (i.docType ?? 'invoice') === 'invoice' ? lines.reduce((s, l) => s + kgOf(l), 0) : 0;
    add('material', buyerPlaces.get(String(i.customerId)), i._id, sign(i.docType) * lines.reduce((s, l) => s + (l.lineTotalHalalas ?? 0), 0), weight);
  }
  const rows = [...byPlace.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.region.localeCompare(b.region, 'ar') || a.city.localeCompare(b.city, 'ar'));
  const total = (k: SoldByPlaceRow['kind']) => rows.filter((r) => r.kind === k).reduce((t, r) => ({ revenueHalalas: t.revenueHalalas + r.revenueHalalas, weightKg: t.weightKg + r.weightKg }), { revenueHalalas: 0, weightKg: 0 });
  return { rows, totals: { scrap: total('scrap'), material: total('material') } };
}
