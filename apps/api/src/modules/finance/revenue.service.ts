import { Types, type FilterQuery } from 'mongoose';
import {
  COLLECTION_STATE_AR,
  FIN_REVENUE_KIND_AR,
  INVOICE_SOURCE_AR,
  SALES_SERVICE_TYPE_AR,
  type FinRevenueKind,
  type FinRevenueQuery,
  type InvoiceSource,
  type SalesServiceType,
} from '@eayni/shared';
import { forbidden } from '../../core/http/errors';
import type { AuthedRequest } from '../../core/http/context';
import { customerLabels } from '../crm/service';
import { ISSUED, Invoice } from './invoices.model';
import { FinReceipt } from './receipts.model';

/**
 * «الإيرادات» [FIN §7 أ: العميل، رقم العميل، العقد أو المشروع، نوع الخدمة، تاريخ الفاتورة، المبلغ قبل الضريبة، الضريبة،
 * الإجمالي، تاريخ الاستحقاق، المبلغ المحصل، المتبقي، حالة التحصيل; DECISIONS §30 Q7, Q9] — F7. One register read over
 * what already exists: issued invoices and notes (a credit note counts negative) and the receipts that are revenue
 * without an invoice (grants, donations, initiative revenue). Nothing is typed twice and there is no record of its own.
 * Finance and the executive read it [FIN §12].
 */
const riyadhDay = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const CAP = 5000;

export interface RevenueRow {
  key: string;
  kind: FinRevenueKind;
  kindAr: string;
  id: string;
  link: string;
  number: string;
  externalNumber: string;
  date: string;
  customerId: string | null;
  customerNumber: string;
  customerName: string;
  reference: string;
  serviceAr: string;
  subtotalHalalas: number;
  vatHalalas: number;
  totalHalalas: number;
  dueDate: string | null;
  collectedHalalas: number;
  remainingHalalas: number;
  stateAr: string;
  reversed: boolean;
}

/**
 * `scope` narrows the invoices to what the caller's `finance.invoices` reach allows (the reports of F8 — a Sales manager
 * their department's); `other: false` leaves out the money without an invoice, which only Finance and the executive read.
 */
export async function revenueRows(q: Omit<FinRevenueQuery, 'page' | 'limit'>, opts: { scope?: FilterQuery<unknown>; other?: boolean } = {}): Promise<RevenueRow[]> {
  const rows: RevenueRow[] = [];
  const wantInvoices = q.side !== 'other' && (!q.kind || ['invoice', 'credit_note', 'debit_note'].includes(q.kind));
  const wantOther = opts.other !== false && q.side !== 'invoiced' && (!q.kind || ['grant', 'donation', 'initiative'].includes(q.kind));
  const rx = q.q ? new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
  if (wantInvoices) {
    const f: FilterQuery<unknown> = { deletedAt: null, ...ISSUED, ...(opts.scope ?? {}) };
    if (q.kind) f.docType = q.kind === 'invoice' ? { $in: ['invoice', null] } : q.kind;
    if (q.customerId) f.customerId = new Types.ObjectId(q.customerId);
    if (q.from || q.to) f.issueDateTime = { ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } : {}) };
    if (rx) (f.$and ??= []).push({ $or: [{ number: rx }, { externalNumber: rx }, { 'customer.nameAr': rx }, { 'customer.legalNameAr': rx }, { sourceNumber: rx }] });
    const inv = await Invoice.find(f)
      .select('number externalNumber docType customerId customer issueDateTime dueDate subtotalHalalas vatTotalHalalas totalHalalas collectedHalalas remainingHalalas collectionState serviceType source sourceNumber originalNumber')
      .sort({ issueDateTime: -1 })
      .limit(CAP)
      .lean();
    const customers = await customerLabels(inv.map((i) => i.customerId));
    for (const i of inv) {
      const kind = (i.docType ?? 'invoice') as FinRevenueKind;
      const sign = kind === 'credit_note' ? -1 : 1;
      const c = customers.get(String(i.customerId));
      rows.push({
        key: `inv:${i._id}`,
        kind,
        kindAr: FIN_REVENUE_KIND_AR[kind],
        id: String(i._id),
        link: `/finance/invoices/${i._id}`,
        number: i.number,
        externalNumber: i.externalNumber,
        date: riyadhDay(i.issueDateTime),
        customerId: String(i.customerId),
        customerNumber: c?.number ?? '',
        customerName: i.customer?.legalNameAr || i.customer?.nameAr || c?.nameAr || '',
        reference: kind === 'credit_note' || kind === 'debit_note' ? (i.originalNumber ?? '') : (i.sourceNumber ?? ''),
        serviceAr: i.serviceType ? (SALES_SERVICE_TYPE_AR[i.serviceType as SalesServiceType] ?? i.serviceType) : INVOICE_SOURCE_AR[i.source as InvoiceSource] ?? '',
        subtotalHalalas: sign * i.subtotalHalalas,
        vatHalalas: sign * i.vatTotalHalalas,
        totalHalalas: sign * i.totalHalalas,
        dueDate: kind === 'credit_note' ? null : riyadhDay(i.dueDate),
        collectedHalalas: kind === 'credit_note' ? 0 : i.collectedHalalas,
        remainingHalalas: kind === 'credit_note' ? 0 : i.remainingHalalas,
        stateAr: kind === 'credit_note' ? '—' : (COLLECTION_STATE_AR[i.collectionState as keyof typeof COLLECTION_STATE_AR] ?? ''),
        reversed: false,
      });
    }
  }
  if (wantOther && !q.customerId) {
    const f: FilterQuery<unknown> = { kind: 'receipt', 'allocations.targetType': q.kind && q.kind !== 'invoice' ? q.kind : { $in: ['grant', 'donation', 'initiative'] } };
    if (q.from || q.to) f.receivedAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
    if (rx) f.$or = [{ number: rx }, { payerName: rx }, { reference: rx }, { 'allocations.number': rx }, { 'donation.purpose': rx }];
    const recs = await FinReceipt.find(f).sort({ receivedAt: -1 }).limit(CAP).lean();
    const reversed = new Set((await FinReceipt.find({ kind: 'reversal', 'reverses.receiptId': { $in: recs.map((r) => r._id) } }).select('reverses').lean()).map((r) => String(r.reverses?.receiptId)));
    for (const r of recs) {
      const a = r.allocations[0];
      const kind = a.targetType as FinRevenueKind;
      const gone = reversed.has(String(r._id));
      rows.push({
        key: `rct:${r._id}`,
        kind,
        kindAr: FIN_REVENUE_KIND_AR[kind],
        id: String(r._id),
        link: `/finance/receipts/${r._id}`,
        number: r.number,
        externalNumber: '',
        date: r.receivedAt,
        customerId: null,
        customerNumber: '',
        customerName: r.payerName,
        reference: kind === 'donation' ? [r.donation?.purpose, r.donation?.initiativeLabel].filter(Boolean).join(' — ') : `${a.number} — ${a.externalNumber}`,
        serviceAr: FIN_REVENUE_KIND_AR[kind],
        // The tax category of grants and donations is the owner's (Q9, «مؤقت»): the amount is shown whole, no VAT split.
        subtotalHalalas: gone ? 0 : r.amountHalalas,
        vatHalalas: 0,
        totalHalalas: gone ? 0 : r.amountHalalas,
        dueDate: null,
        collectedHalalas: gone ? 0 : r.amountHalalas,
        remainingHalalas: 0,
        stateAr: gone ? 'معكوس' : 'محصل',
        reversed: gone,
      });
    }
  }
  return rows.sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
}

export async function listRevenue(req: AuthedRequest, q: FinRevenueQuery) {
  if (!req.auth.roleCodes.some((c) => ['finance_staff', 'finance_manager', 'executive'].includes(c))) throw forbidden('سجل الإيرادات للقسم المالي والإدارة التنفيذية');
  const all = await revenueRows(q);
  return { items: all.slice((q.page - 1) * q.limit, q.page * q.limit), total: all.length, page: q.page, limit: q.limit, totals: revenueTotals(all) };
}

/**
 * «الإيرادات» in numbers (Q4): **before VAT** — invoices and debit notes less credit notes, by issue date — with the money
 * that came without an invoice on its own line; VAT, collected and remaining beside them, never inside them.
 */
export function revenueTotals(all: RevenueRow[]) {
  const by = (k: FinRevenueKind) => all.filter((r) => r.kind === k).reduce((s, r) => s + r.subtotalHalalas, 0);
  return {
    count: all.length,
    invoicedHalalas: by('invoice') + by('debit_note'),
    creditedHalalas: -by('credit_note'),
    otherHalalas: by('grant') + by('donation') + by('initiative'),
    netHalalas: all.reduce((s, r) => s + r.subtotalHalalas, 0),
    vatHalalas: all.reduce((s, r) => s + r.vatHalalas, 0),
    collectedHalalas: all.reduce((s, r) => s + r.collectedHalalas, 0),
    remainingHalalas: all.reduce((s, r) => s + r.remainingHalalas, 0),
  };
}
