import type { ClientSession, Types } from 'mongoose';
import { PRC_LATE_AR, PRC_SOURCE_AR, PRC_SUPPLY_OPEN_STATES, PRC_SUPPLY_STATE_AR, type PrcSourceType, type PrcSupplyState } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest } from '../../core/http/errors';
import { publish } from '../../core/outbox/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { logPrcEvent } from './access';
import { PrcOrder, PrcReceipt, type PrcOrderDoc, type PrcReceiptDoc } from './orders.model';
import type { Id } from '../../db';

/**
 * What the rest of the module and other modules read of an order [PRC §5; plan §3.5, §3.6, §4.2]: the quantities summed
 * from the append-only receipt rows, the supply state they give, «متأخر» computed from «تاريخ التوريد المتوقع», and
 * the cancellation that follows the source's own. Only model reads and writes — no service is loaded from here.
 */
export type Doc = PrcOrderDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export type Line = Doc['lines'][number] & { _id: Types.ObjectId };
export type Row = PrcReceiptDoc & { _id: Types.ObjectId };

export const today = () => riyadhDate(new Date());
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const isOpen = (s: string) => (PRC_SUPPLY_OPEN_STATES as string[]).includes(s);
/** «متأخر» [PRC §5]: shown in place of the open state once the expected day has passed with something remaining. */
export const isLate = (o: Pick<Doc, 'supplyState' | 'expectedDeliveryDate'>, day = today()) => isOpen(o.supplyState) && o.expectedDeliveryDate < day;

export interface LineSums {
  received: number;
  accepted: number;
  rejected: number;
  returned: number;
  /** Accepted less returned: what the cooperative holds from this line. */
  net: number;
  remaining: number;
}
export function sumsOf(o: Pick<Doc, 'lines'>, rows: Pick<Row, 'lines'>[]): Map<string, LineSums> {
  const m = new Map<string, LineSums>();
  for (const l of o.lines as Line[]) m.set(String(l._id), { received: 0, accepted: 0, rejected: 0, returned: 0, net: 0, remaining: l.quantity });
  for (const r of rows)
    for (const x of r.lines ?? []) {
      const s = m.get(String(x.lineId));
      if (!s) continue;
      s.received += x.received ?? 0;
      s.accepted += x.accepted ?? 0;
      s.rejected += x.rejected ?? 0;
      s.returned += x.returned ?? 0;
    }
  for (const l of o.lines as Line[]) {
    const s = m.get(String(l._id))!;
    for (const k of ['received', 'accepted', 'rejected', 'returned'] as const) s[k] = round2(s[k]);
    s.net = round2(s.accepted - s.returned);
    s.remaining = round2(Math.max(0, l.quantity - s.net));
  }
  return m;
}
/** Every line held in full → «تم الاستلام»; anything received → «استلام جزئي»; otherwise where supply stands. */
export function stateOf(o: Pick<Doc, 'lines' | 'supplyState' | 'inSupplyAt'>, rows: Pick<Row, 'lines' | 'kind'>[]): PrcSupplyState {
  if (o.supplyState === 'cancelled') return 'cancelled';
  const sums = sumsOf(o, rows);
  if ((o.lines as Line[]).every((l) => sums.get(String(l._id))!.net >= l.quantity)) return 'received';
  if (rows.some((r) => r.kind === 'receipt')) return 'partially_received';
  return o.inSupplyAt ? 'in_supply' : 'awaiting_supply';
}
export async function rowsOf(orderId: Id, session?: ClientSession): Promise<Row[]> {
  return (await PrcReceipt.find({ orderId }).sort({ seq: 1 }).session(session ?? null).lean()) as unknown as Row[];
}

export function cardOf(o: Doc, rows: Row[], buyerName: string) {
  const sums = sumsOf(o, rows);
  const ordered = (o.lines as Line[]).reduce((s, l) => s + l.quantity, 0);
  const held = (o.lines as Line[]).reduce((s, l) => s + Math.min(sums.get(String(l._id))!.net, l.quantity), 0);
  const late = isLate(o);
  const stateAr = PRC_SUPPLY_STATE_AR[o.supplyState as PrcSupplyState];
  return {
    _id: String(o._id),
    number: o.number,
    version: o.version,
    sourceType: o.sourceType as PrcSourceType,
    sourceId: String(o.sourceId),
    sourceNumber: o.sourceNumber,
    sourceAr: PRC_SOURCE_AR[o.sourceType as PrcSourceType],
    title: o.title ?? '',
    supplierName: o.supplier?.legalNameAr ?? '',
    totalHalalas: o.totalHalalas,
    expectedDeliveryDate: o.expectedDeliveryDate,
    supplyState: o.supplyState as PrcSupplyState,
    stateAr,
    late,
    displayAr: late ? PRC_LATE_AR : stateAr,
    receivedPercent: ordered ? Math.min(100, Math.round((held / ordered) * 100)) : 0,
    buyerName,
    issuedAt: o.issuedAt,
    link: `/procurement/orders/${String(o._id)}`,
  };
}
export type PrcOrderCard = ReturnType<typeof cardOf>;

/** The order of a source, if one was issued — for the inbox file and the source's own page. */
export async function orderSummaryOf(sourceType: PrcSourceType, sourceId: string): Promise<PrcOrderCard | null> {
  const o = (await PrcOrder.findOne({ sourceType, sourceId }).lean()) as unknown as Doc | null;
  if (!o) return null;
  return cardOf(o, await rowsOf(o._id), '');
}

/** Cancelling the source cancels its order — only before anything was received (plan §4.1). */
export async function cancelOrderOf(req: AuthedRequest, sourceType: PrcSourceType, sourceId: string, reason: string, session?: ClientSession) {
  const o = (await PrcOrder.findOne({ sourceType, sourceId }).session(session ?? null).lean()) as unknown as Doc | null;
  if (!o || o.supplyState === 'cancelled') return;
  if (await PrcReceipt.exists({ orderId: o._id }).session(session ?? null)) throw badRequest('استُلم شيء من أمر الشراء؛ عدّل الأمر إلى المستلم بدلاً من الإلغاء');
  await PrcOrder.updateOne({ _id: o._id }, { $set: { supplyState: 'cancelled', stateAt: new Date(), cancelledAt: new Date(), cancelReason: reason } }, { session });
  await logPrcEvent(req, { sourceType, sourceId, type: 'order_cancelled', to: o.number, note: reason }, session);
  await publish({ type: 'procurement.order.cancelled', aggregateType: 'prc_order', aggregateId: String(o._id), actorUserId: String(req.auth.user._id), payload: { orderId: String(o._id), number: o.number, reason } }, session);
}
