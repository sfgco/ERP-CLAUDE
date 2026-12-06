import { PrcRequest } from './model';
import { PrcOrder, PrcReceipt } from './orders.model';
import { sumsOf, type Doc, type Line, type Row } from './supply.share';

/**
 * Receipts read by IT's register [PRC §5; IT §7.3; DECISIONS §31 Q18, §32 Q13] — the way containers enter the
 * Operations registry, without touching Procurement's receipt. Every received line that is not a container line, with
 * the department that requested it and its purchase-request type: IT decides which of them are its devices (the
 * owner's walk 2026-12-07, point 4 — what IT requested, or a type the owner names; the rest under «كل الاستلامات»).
 * Read-only.
 */
export interface ReceivedDeviceLine {
  orderId: string;
  orderNumber: string;
  sourceNumber: string;
  supplierName: string;
  /** The department that raised the order's source (the requesting department). */
  departmentId: string | null;
  /** The purchase request's type (`procurement.requestTypes`); null for a source that is not a purchase request. */
  requestTypeCode: string | null;
  lineId: string;
  description: string;
  unit: string;
  unitPriceHalalas: number;
  /** Accepted less returned, in whole units. */
  accepted: number;
  lastReceiptDay: string | null;
}

export async function receivedDeviceLines(): Promise<ReceivedDeviceLine[]> {
  const orders = (await PrcOrder.find({ supplyState: { $ne: 'cancelled' } }).sort({ issuedAt: -1 }).limit(500).lean()) as unknown as Doc[];
  if (!orders.length) return [];
  const [receipts, requests] = await Promise.all([
    PrcReceipt.find({ orderId: { $in: orders.map((o) => o._id) } }).lean() as unknown as Promise<Row[]>,
    PrcRequest.find({ _id: { $in: orders.filter((o) => o.sourceType === 'prc_request').map((o) => o.sourceId) } }).select('typeCode').lean(),
  ]);
  const typeOf = new Map(requests.map((r) => [String(r._id), r.typeCode as string]));
  const out: ReceivedDeviceLine[] = [];
  for (const o of orders) {
    const rows = receipts.filter((r) => String(r.orderId) === String(o._id));
    if (!rows.length) continue;
    const sums = sumsOf(o, rows);
    const last = rows.filter((r) => r.kind === 'receipt').map((r) => r.day).sort().at(-1) ?? null;
    for (const l of o.lines as Line[]) {
      if (l.registryType) continue;
      const net = Math.floor(sums.get(String(l._id))?.net ?? 0);
      if (net <= 0) continue;
      out.push({
        orderId: String(o._id),
        orderNumber: o.number,
        sourceNumber: o.sourceNumber,
        supplierName: o.supplier?.legalNameAr ?? '',
        departmentId: o.departmentId ? String(o.departmentId) : null,
        requestTypeCode: o.sourceType === 'prc_request' ? (typeOf.get(String(o.sourceId)) ?? null) : null,
        lineId: String(l._id),
        description: l.description,
        unit: l.unit,
        unitPriceHalalas: l.unitPriceHalalas,
        accepted: net,
        lastReceiptDay: last,
      });
    }
  }
  return out;
}
