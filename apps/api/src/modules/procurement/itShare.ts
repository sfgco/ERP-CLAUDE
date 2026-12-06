import { Department } from '../../core/org/model';
import { PrcRequest } from './model';
import { PrcOrder, PrcReceipt } from './orders.model';
import { sumsOf, type Doc, type Line, type Row } from './supply.share';

/**
 * Devices received through Procurement, read by IT's register [PRC §5; IT §7.3; DECISIONS §31 Q18, §32 Q13] — the way
 * containers enter the Operations registry, without touching Procurement's receipt. A device line is a line (not a
 * container line) of an order whose purchase request is of the type «أجهزة», or that IT itself requested. Read-only.
 */
export interface ReceivedDeviceLine {
  orderId: string;
  orderNumber: string;
  sourceNumber: string;
  supplierName: string;
  lineId: string;
  description: string;
  unit: string;
  unitPriceHalalas: number;
  /** Accepted less returned, in whole units. */
  accepted: number;
  lastReceiptDay: string | null;
}

export async function receivedDeviceLines(): Promise<ReceivedDeviceLine[]> {
  const [itDept, deviceRequests] = await Promise.all([
    Department.findOne({ code: 'it' }).select('_id').lean(),
    PrcRequest.find({ typeCode: 'devices' }).select('_id').lean(),
  ]);
  const or: Record<string, unknown>[] = [{ sourceType: 'prc_request', sourceId: { $in: deviceRequests.map((r) => r._id) } }];
  if (itDept) or.push({ departmentId: itDept._id });
  const orders = (await PrcOrder.find({ $or: or, supplyState: { $ne: 'cancelled' } }).sort({ issuedAt: -1 }).limit(500).lean()) as unknown as Doc[];
  if (!orders.length) return [];
  const receipts = (await PrcReceipt.find({ orderId: { $in: orders.map((o) => o._id) } }).lean()) as unknown as Row[];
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
