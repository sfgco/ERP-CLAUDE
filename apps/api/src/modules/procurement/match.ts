import type { Types } from 'mongoose';
import { getSetting } from '../../core/settings/service';
import { PrcOrder, PrcReceipt } from './orders.model';
import { sumsOf, type Doc, type Line, type Row } from './supply.share';

/**
 * «المطابقة» of order, receipts and invoices [PRC §6; docs/PRC_PLAN.md §7.5; DECISIONS §31 Q13]: ordered against
 * accepted quantities, and what was invoiced against the order's value of what was accepted. «مطابق» or «غير مطابق»
 * with each difference named; exact while `procurement.matchToleranceHalalas` is empty. Model reads only — Finance reads
 * it for its review page and its payment refusal, Procurement for the order page and the hand-over form.
 */
const sar = (h: number) => `${(h / 100).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;

export interface PurchaseMatch {
  matched: boolean;
  differences: string[];
  orderedHalalas: number;
  acceptedHalalas: number;
  invoicedHalalas: number;
  /** Something accepted on the order (net of returns): the condition of an ordinary payment. */
  anyAccepted: boolean;
}

/** The order's value of what it holds now: per line the accepted net of returns × unit price, plus VAT at its rate. */
export function acceptedValueOf(o: Doc, rows: Row[]) {
  const sums = sumsOf(o, rows);
  const net = (o.lines as Line[]).reduce((s, l) => s + Math.round(sums.get(String(l._id))!.net * l.unitPriceHalalas), 0);
  const vat = Math.round((net * o.vatRatePercent) / 100);
  return { netHalalas: net, vatHalalas: vat, totalHalalas: net + vat, anyAccepted: [...sums.values()].some((s) => s.net > 0), sums };
}

export function matchOf(o: Doc, rows: Row[], invoicedHalalas: number, toleranceHalalas: number): PurchaseMatch {
  const a = acceptedValueOf(o, rows);
  const differences: string[] = [];
  if (o.supplyState !== 'cancelled')
    for (const l of o.lines as Line[]) {
      const s = a.sums.get(String(l._id))!;
      if (s.net < l.quantity) differences.push(`الكمية المقبولة أقل من المطلوبة: ${l.description} (${s.net} من ${l.quantity} ${l.unit})`);
    }
  const diff = invoicedHalalas - a.totalHalalas;
  if (Math.abs(diff) > toleranceHalalas) differences.push(diff > 0 ? `قيمة الفواتير أعلى من قيمة المقبول بـ ${sar(diff)}` : `قيمة الفواتير أقل من قيمة المقبول بـ ${sar(-diff)}`);
  if (invoicedHalalas > o.totalHalalas + toleranceHalalas) differences.push(`قيمة الفواتير أعلى من قيمة أمر الشراء بـ ${sar(invoicedHalalas - o.totalHalalas)}`);
  for (const l of o.lines as Line[]) {
    const s = a.sums.get(String(l._id))!;
    if (s.returned > 0 && differences.length) differences.push(`أُرجع ${s.returned} ${l.unit} من ${l.description}`);
  }
  return { matched: differences.length === 0, differences, orderedHalalas: o.totalHalalas, acceptedHalalas: a.totalHalalas, invoicedHalalas, anyAccepted: a.anyAccepted };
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
export async function purchaseFactsFor(orderId: unknown, invoicedHalalas: number): Promise<{ number: string; sourceNumber: string; supplierName: string; match: PurchaseMatch; receipts: { _id: string; seq: number; day: string; kind: string; documentAttachmentIds: string[] }[] } | null> {
  const x = await orderWithRows(orderId);
  if (!x) return null;
  return {
    number: x.o.number,
    sourceNumber: x.o.sourceNumber,
    supplierName: x.o.supplier?.legalNameAr ?? '',
    match: matchOf(x.o, x.rows, invoicedHalalas, await matchTolerance()),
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
