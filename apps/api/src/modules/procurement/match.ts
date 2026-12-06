import type { Types } from 'mongoose';
import { PRC_MATCH_AR, type PrcMatchState } from '@eayni/shared';
import { getSetting } from '../../core/settings/service';
import { PrcOrder, PrcReceipt } from './orders.model';
import { sumsOf, type Doc, type Line, type Row } from './supply.share';

/**
 * «المطابقة» of order, receipts and invoices [PRC §6; docs/PRC_PLAN.md §7.5; DECISIONS §31 Q13; the owner's walk
 * 2026-12-06 point 1]: what was invoiced against the order's value of what was accepted, and each invoice against the
 * receipts it covers at the order's prices. An order still partly received whose invoices equal what was accepted is
 * «مطابق للمستلم — أمر الشراء مفتوح» (no reason); «غير مطابق» names each difference — invoices above the accepted value,
 * returned quantities invoiced, prices or VAT unlike the order. Exact while `procurement.matchToleranceHalalas` is empty. Model reads only — Finance reads
 * it for its review page and its payment refusal, Procurement for the order page and the hand-over form.
 */
const sar = (h: number) => `${(h / 100).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;

export interface PurchaseMatch {
  /** «مطابق», «مطابق للمستلم — أمر الشراء مفتوح», «غير مطابق», or no invoice yet. */
  state: PrcMatchState;
  labelAr: string;
  /** No reason is asked: «مطابق» either way (or nothing invoiced). */
  matched: boolean;
  differences: string[];
  orderedHalalas: number;
  acceptedHalalas: number;
  invoicedHalalas: number;
  /** Something accepted on the order (net of returns): the condition of an ordinary payment. */
  anyAccepted: boolean;
}
/** One invoice on the order, as the match reads it: its total, the receipts it names, its VAT rate. */
export interface MatchInvoice {
  number?: string;
  totalHalalas: number;
  receiptIds: string[];
  vatRateBp?: number | null;
}

/** The order's value of what it holds now: per line the accepted net of returns × unit price, plus VAT at its rate. */
export function acceptedValueOf(o: Doc, rows: Row[]) {
  const sums = sumsOf(o, rows);
  const net = (o.lines as Line[]).reduce((s, l) => s + Math.round(sums.get(String(l._id))!.net * l.unitPriceHalalas), 0);
  const vat = Math.round((net * o.vatRatePercent) / 100);
  return { netHalalas: net, vatHalalas: vat, totalHalalas: net + vat, anyAccepted: [...sums.values()].some((s) => s.net > 0), sums };
}

/**
 * What the receipts the invoices name are worth at the order's prices and VAT — as accepted, and less the returns on
 * those lines (an invoice may follow a return). Invoices below the accepted value are priced as the order when they
 * equal either: the rest of what was accepted is simply not invoiced yet.
 */
function coveredValuesOf(o: Doc, rows: Row[], receiptIds: string[]): [number, number] {
  const ids = new Set(receiptIds.map(String));
  const sums = sumsOf(o, rows);
  let gross = 0;
  let kept = 0;
  for (const l of o.lines as Line[]) {
    const q = rows.filter((r) => r.kind === 'receipt' && ids.has(String(r._id))).reduce((s, r) => s + (r.lines.find((x) => String(x.lineId) === String(l._id))?.accepted ?? 0), 0);
    gross += Math.round(q * l.unitPriceHalalas);
    kept += Math.round(Math.max(0, q - sums.get(String(l._id))!.returned) * l.unitPriceHalalas);
  }
  const withVat = (n: number) => n + Math.round((n * o.vatRatePercent) / 100);
  return [withVat(gross), withVat(kept)];
}

export function matchOf(o: Doc, rows: Row[], invoices: MatchInvoice[], toleranceHalalas: number): PurchaseMatch {
  const a = acceptedValueOf(o, rows);
  const invoicedHalalas = invoices.reduce((s, i) => s + i.totalHalalas, 0);
  const differences: string[] = [];
  // More invoiced than the order holds now: too much, or returned quantities invoiced.
  const over = invoicedHalalas - a.totalHalalas;
  if (over > toleranceHalalas) {
    differences.push(`قيمة الفواتير أعلى من قيمة المقبول بـ ${sar(over)}`);
    for (const l of o.lines as Line[]) {
      const returned = a.sums.get(String(l._id))!.returned;
      if (returned > 0) differences.push(`فواتير تشمل كميات مرتجعة: أُرجع ${returned} ${l.unit} من ${l.description}`);
    }
  }
  if (invoicedHalalas > o.totalHalalas + toleranceHalalas) differences.push(`قيمة الفواتير أعلى من قيمة أمر الشراء بـ ${sar(invoicedHalalas - o.totalHalalas)}`);
  for (const inv of invoices)
    if (typeof inv.vatRateBp === 'number' && inv.vatRateBp !== Math.round(o.vatRatePercent * 100))
      differences.push(`نسبة الضريبة في ${inv.number ? `الفاتورة ${inv.number}` : 'الفاتورة'} ${inv.vatRateBp / 100}% وفي أمر الشراء ${o.vatRatePercent}%`);
  // Less invoiced than accepted: priced as the order only when it equals what the named receipts are worth.
  if (invoices.length && -over > toleranceHalalas) {
    const named = [...new Set(invoices.flatMap((i) => i.receiptIds.map(String)))];
    const [gross, kept] = coveredValuesOf(o, rows, named);
    if (!named.length) differences.push(`قيمة الفواتير أقل من قيمة المقبول بـ ${sar(-over)} ولم تُحدَّد محاضر الاستلام التي تغطيها`);
    else if (Math.abs(invoicedHalalas - gross) > toleranceHalalas && Math.abs(invoicedHalalas - kept) > toleranceHalalas)
      differences.push(`أسعار الفواتير تختلف عن أمر الشراء: ${sar(invoicedHalalas)} مقابل ${sar(gross)} لمحاضر الاستلام التي تغطيها`);
  }
  // Open: the order is still partly received, or part of what was accepted is not invoiced yet.
  const open = (o.supplyState !== 'cancelled' && (o.lines as Line[]).some((l) => a.sums.get(String(l._id))!.net < l.quantity)) || -over > toleranceHalalas;
  const state: PrcMatchState = differences.length ? 'unmatched' : !invoices.length ? 'none' : open ? 'matched_open' : 'matched';
  return { state, labelAr: PRC_MATCH_AR[state], matched: state !== 'unmatched', differences, orderedHalalas: o.totalHalalas, acceptedHalalas: a.totalHalalas, invoicedHalalas, anyAccepted: a.anyAccepted };
}

export async function matchTolerance(): Promise<number> {
  return ((await getSetting('procurement.matchToleranceHalalas')) as number | null) ?? 0;
}

/** An order with its receipt rows, or null. */
export async function orderWithRows(orderId: unknown): Promise<{ o: Doc; rows: Row[] } | null> {
  const o = (await PrcOrder.findById(orderId).lean()) as unknown as Doc | null;
  if (!o) return null;
  const rows = (await PrcReceipt.find({ orderId: o._id }).sort({ seq: 1 }).lean()) as unknown as Row[];
  return { o, rows };
}

/** What Finance shows of an order on a supplier invoice's review page, and what its payment door checks. */
export async function purchaseFactsFor(orderId: unknown, invoices: MatchInvoice[]): Promise<{ number: string; sourceNumber: string; supplierName: string; match: PurchaseMatch; receipts: { _id: string; seq: number; day: string; kind: string; documentAttachmentIds: string[] }[] } | null> {
  const x = await orderWithRows(orderId);
  if (!x) return null;
  return {
    number: x.o.number,
    sourceNumber: x.o.sourceNumber,
    supplierName: x.o.supplier?.legalNameAr ?? '',
    match: matchOf(x.o, x.rows, invoices, await matchTolerance()),
    receipts: x.rows.map((r) => ({ _id: String(r._id), seq: r.seq, day: r.day, kind: r.kind, documentAttachmentIds: (r.documentAttachmentIds ?? []).map(String) })),
  };
}

/** Finance's payment door [Q13]: something accepted on the order, net of returns. */
export async function orderHasAccepted(orderId: unknown): Promise<boolean> {
  const x = await orderWithRows(orderId);
  return !!x && acceptedValueOf(x.o, x.rows).anyAccepted;
}

/** The order's party, for the «same supplier only» rule of linking. */
export async function orderParty(orderId: unknown): Promise<{ partyId: string; number: string; sourceType: string; sourceId: string; departmentId: string | null; supplierName: string } | null> {
  const o = await PrcOrder.findById(orderId).select('partyId number sourceType sourceId departmentId supplier').lean();
  if (!o) return null;
  return { partyId: String(o.partyId), number: o.number, sourceType: o.sourceType, sourceId: String(o.sourceId), departmentId: o.departmentId ? String(o.departmentId) : null, supplierName: o.supplier?.legalNameAr ?? '' };
}
export type OrderId = Types.ObjectId | string;
