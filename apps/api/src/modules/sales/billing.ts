import { Types, type FilterQuery } from 'mongoose';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { User } from '../../core/auth/model';
import { customerLabels, permissionOn } from '../crm/service';
import { SalesOrder } from './quotes.model';
import { SalesContract } from './contracts.model';
import { SalesRequest } from './requests.model';

/**
 * What Finance reads of Sales to build «جاهز للفوترة», and the «طلب فوترة» mark Sales puts on its own order or contract
 * [FIN §7 «يفضل ربطه بالمبيعات والعقود حتى لا يعيد الموظف إدخال البيانات»; SAL §7.3; DECISIONS §30 Q3]. Sales owns these
 * collections; Finance only reads them through this file (golden rule 2).
 */
export interface OrderAwaitingInvoice {
  _id: string;
  number: string;
  customerId: string;
  ownerUserId: string;
  departmentId: string;
  requestId: string | null;
  totalHalalas: number;
  invoicedHalalas: number;
  remainingHalalas: number;
  createdAt: Date;
  hasWeighedLines: boolean;
  billingRequest: { at: Date; byName: string; note: string } | null;
}
/** Approved orders with an un-invoiced remainder. */
export async function ordersAwaitingInvoice(): Promise<OrderAwaitingInvoice[]> {
  const rows = await SalesOrder.find({ deletedAt: null, state: { $in: ['open', 'partially_invoiced'] }, $expr: { $lt: [{ $ifNull: ['$invoicedHalalas', 0] }, '$totalHalalas'] } })
    .sort({ createdAt: 1 })
    .limit(500)
    .lean();
  return rows.map((o) => ({
    _id: String(o._id),
    number: o.number,
    customerId: String(o.customerId),
    ownerUserId: String(o.ownerUserId),
    departmentId: String(o.departmentId),
    requestId: o.requestId ? String(o.requestId) : null,
    totalHalalas: o.totalHalalas,
    invoicedHalalas: o.invoicedHalalas ?? 0,
    remainingHalalas: o.totalHalalas - (o.invoicedHalalas ?? 0),
    createdAt: o.createdAt,
    hasWeighedLines: o.lines.some((l) => l.unit === 'ton' || l.unit === 'kg'),
    billingRequest: o.billingRequest?.at ? { at: o.billingRequest.at, byName: o.billingRequest.byName ?? '', note: o.billingRequest.note ?? '' } : null,
  }));
}
export interface ContractAwaitingInvoice {
  _id: string;
  number: string;
  customerId: string;
  ownerUserId: string;
  departmentId: string;
  requestId: string | null;
  entries: { _id: string; at: Date; hasQuantities: boolean }[];
  billingRequest: { at: Date; byName: string; note: string } | null;
}
/** Contracts with schedule entries marked «تم» and not covered by an invoice yet. */
export async function contractsAwaitingInvoice(): Promise<ContractAwaitingInvoice[]> {
  const rows = await SalesContract.find({ deletedAt: null, state: { $ne: 'draft' }, schedule: { $elemMatch: { status: 'done', invoiceId: null } } })
    .sort({ startDate: 1 })
    .limit(500)
    .lean();
  return rows.map((c) => ({
    _id: String(c._id),
    number: c.number,
    customerId: String(c.customerId),
    ownerUserId: String(c.ownerUserId),
    departmentId: String(c.departmentId),
    requestId: c.requestId ? String(c.requestId) : null,
    entries: c.schedule.filter((e) => e.status === 'done' && !e.invoiceId).map((e) => ({ _id: String(e._id), at: e.doneAt ?? e.plannedAt, hasQuantities: !!e.quantities?.length })),
    billingRequest: c.billingRequest?.at ? { at: c.billingRequest.at, byName: c.billingRequest.byName ?? '', note: c.billingRequest.note ?? '' } : null,
  }));
}
/** The Sales request behind an operations job, with the order and the contract made from it (the queue's join, plan §2.1 item 2). */
export async function salesLinksOfRequests(requestIds: readonly string[]): Promise<Map<string, { number: string; type: string; customerId: string | null; orderIds: string[]; contractIds: string[] }>> {
  const ids = [...new Set(requestIds)].filter((x) => Types.ObjectId.isValid(x)).map((x) => new Types.ObjectId(x));
  if (!ids.length) return new Map();
  const [requests, orders, contracts] = await Promise.all([
    SalesRequest.find({ _id: { $in: ids } }).select('number type customerId').lean(),
    SalesOrder.find({ requestId: { $in: ids }, deletedAt: null, state: { $ne: 'cancelled' } }).select('requestId').lean(),
    SalesContract.find({ requestId: { $in: ids }, deletedAt: null }).select('requestId').lean(),
  ]);
  return new Map(
    requests.map((r) => [
      String(r._id),
      {
        number: r.number,
        type: r.type,
        customerId: r.customerId ? String(r.customerId) : null,
        orderIds: orders.filter((o) => String(o.requestId) === String(r._id)).map((o) => String(o._id)),
        contractIds: contracts.filter((c) => String(c.requestId) === String(r._id)).map((c) => String(c._id)),
      },
    ]),
  );
}

const ownScope = (req: AuthedRequest, eff: { scope: string; departmentIds: string[] }): FilterQuery<unknown> =>
  eff.scope === 'all' ? {} : eff.scope === 'department' ? { $or: [{ departmentId: { $in: eff.departmentIds.map((d) => new Types.ObjectId(d)) } }, { ownerUserId: req.auth.user._id }] } : { ownerUserId: req.auth.user._id };

/**
 * «طلب فوترة» — the owner or a Sales manager tells Finance the order or contract is ready; a notification and a mark on
 * the queue row, never a record and never an amount (golden rule 5).
 */
export async function requestBilling(req: AuthedRequest, kind: 'order' | 'contract', id: string, note?: string) {
  const eff = await permissionOn(req, kind === 'order' ? 'sales.quotes' : 'sales.contracts', 'edit');
  if (!eff) throw forbidden();
  if (!Types.ObjectId.isValid(id)) throw notFound();
  const Model = (kind === 'order' ? SalesOrder : SalesContract) as unknown as typeof SalesOrder;
  const doc = await Model.findOne({ _id: id, deletedAt: null, ...ownScope(req, eff) }).lean();
  if (!doc) throw notFound();
  if (kind === 'order' && !['open', 'partially_invoiced'].includes(doc.state)) throw badRequest('أمر البيع مفوتر بالكامل أو مغلق');
  if (kind === 'contract' && (doc as unknown as { state: string }).state === 'draft') throw badRequest('العقد ما زال مسودة');
  const mark = { at: new Date(), byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, note: note?.trim() ?? '' };
  await Model.updateOne({ _id: id }, { $set: { billingRequest: mark } });
  await recordAudit(actorFrom(req), { action: 'update', resource: kind === 'order' ? 'sales.orders' : 'sales.contracts', resourceId: id, after: { billingRequest: { at: mark.at, note: mark.note } } });
  const finance = (await User.find({ status: 'active', deletedAt: null, 'roles.role': { $in: ['finance_staff', 'finance_manager'] } }).select('_id').lean()).map((u) => String(u._id));
  const customer = (await customerLabels([doc.customerId])).get(String(doc.customerId));
  await notify({ userIds: finance, type: 'finance.invoice.billing_requested', bodyAr: `${doc.number} — ${customer?.nameAr ?? ''}${mark.note ? ` — ${mark.note}` : ''}`, link: '/finance/invoices/ready', data: { kind, id } });
  return { ok: true, billingRequest: { at: mark.at, byName: mark.byName, note: mark.note } };
}
