import { Types, type ClientSession } from 'mongoose';
import { SALES_REQUEST_STATE_AR, type SalesServiceType, type ScrapDirection } from '@eayni/shared';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { SalesRequest, SalesRequestAction } from './requests.model';
import { customerPlacesOf } from '../crm/service';
import type { Id } from '../../db';

/**
 * Scrap money through Finance [SAL §5.6 «حالة تحويل المبلغ»; OPS §2.2 step 8; DECISIONS §30 Q8]. The owner: scrap goes
 * both ways. `buy` — the cooperative pays the customer: the request's Finance stage (approve, then a payment in the
 * ledger). `sell` — the customer pays: an invoice from «جاهز للفوترة», then a receipt. Either way Finance alone types the
 * amount, and the request keeps a read copy («تم التحويل», the amount, the proof, the date). Sales owns the collection;
 * Finance reaches it only through these functions.
 */
/**
 * The Sales types sold by weight on this path: scrap, and «بيع مواد» (SAL-c, DECISIONS §44 Q40 (a)), which follows the
 * scrap sale's «بيع» steps — invoiced from «جاهز للفوترة», then a receipt.
 */
const SOLD_BY_WEIGHT: readonly SalesServiceType[] = ['scrap', 'materialSale'];
export interface ScrapForInvoicing {
  _id: string;
  /** The Sales type, and the words Finance's row and invoice line start from. */
  type: string;
  kindAr: string;
  lineAr: string;
  number: string;
  title: string;
  customerId: string;
  ownerUserId: string | null;
  departmentId: string | null;
  agreedPriceHalalas: number | null;
  actualWeightKg: number | null;
  collectedAt: Date | null;
  invoiceId: string | null;
}
const shape = (
  r: Record<string, unknown> & { _id: unknown; scrap?: Record<string, unknown> | null; materialSale?: Record<string, unknown> | null; updatedAt?: Date },
): ScrapForInvoicing => ({
  _id: String(r._id),
  type: String(r.type ?? 'scrap'),
  kindAr: r.type === 'materialSale' ? 'بيع مواد' : 'سكراب',
  lineAr: r.type === 'materialSale' ? `بيع مواد — ${String(r.materialSale?.priceItemNameAr ?? r.title ?? '')}` : `سكراب — ${String(r.title ?? '')}`,
  number: String(r.number),
  title: String(r.title ?? ''),
  customerId: String(r.customerId),
  ownerUserId: r.ownerUserId ? String(r.ownerUserId) : null,
  departmentId: r.departmentId ? String(r.departmentId) : null,
  agreedPriceHalalas: typeof r.scrap?.agreedPriceHalalas === 'number' ? (r.scrap.agreedPriceHalalas as number) : null,
  actualWeightKg: typeof r.scrap?.actualWeightKg === 'number' ? (r.scrap.actualWeightKg as number) : null,
  collectedAt: r.updatedAt ?? null,
  invoiceId: r.scrap?.invoiceId ? String(r.scrap.invoiceId) : null,
});

/** «جاهز للفوترة»: scrap the cooperative sells, collected with its actual weight, not invoiced yet. */
export async function scrapAwaitingInvoice(): Promise<ScrapForInvoicing[]> {
  const rows = await SalesRequest.find({ deletedAt: null, type: { $in: SOLD_BY_WEIGHT }, 'scrap.direction': 'sell', state: 'collected', 'scrap.invoiceId': null }).sort({ updatedAt: 1 }).limit(500).lean();
  return rows.map((r) => shape(r as never));
}
export async function scrapForInvoicing(id: string): Promise<ScrapForInvoicing | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  const r = await SalesRequest.findOne({ _id: id, deletedAt: null, type: { $in: SOLD_BY_WEIGHT }, 'scrap.direction': 'sell', state: 'collected' }).lean();
  return r ? shape(r as never) : null;
}
/** The invoice issued on a sold scrap request — once: a second issue on the same request gets false (→ 409). */
export async function linkScrapInvoice(id: string, inv: { _id: unknown; number: string }, session?: ClientSession): Promise<boolean> {
  const res = await SalesRequest.updateOne({ _id: id, type: { $in: SOLD_BY_WEIGHT }, 'scrap.invoiceId': null }, { $set: { 'scrap.invoiceId': inv._id, 'scrap.invoiceNumber': inv.number } }, { session });
  return res.modifiedCount === 1;
}

/** The direction of a scrap request, for Finance's file (buy → payable). */
export async function scrapDirection(id: string): Promise<ScrapDirection | null> {
  const r = await SalesRequest.findById(id).select('type scrap.direction').lean();
  return r && SOLD_BY_WEIGHT.includes(r.type) ? ((r.scrap?.direction as ScrapDirection | undefined) ?? null) : null;
}

/**
 * The money moved: the ledger paid the customer (buy) or a receipt collected the invoice in full (sell). The request
 * moves to «تم التحويل» with Finance's figures as its read copy; Sales and Operations are told. Idempotent.
 */
export async function markScrapTransferred(
  id: string,
  money: { amountHalalas: number; proofAttachmentId?: Id; at: Date; byUserId?: Id; via: 'payment' | 'receipt'; number: string },
  session?: ClientSession,
): Promise<boolean> {
  const r = await SalesRequest.findOne({ _id: id, type: { $in: SOLD_BY_WEIGHT } }).session(session ?? null).lean();
  if (!r || !r.scrap?.direction || r.state === 'transferred') return false;
  const from = r.scrap.direction === 'buy' ? 'transfer_approved' : 'collected';
  const res = await SalesRequest.updateOne(
    { _id: id, state: from },
    {
      $set: {
        state: 'transferred',
        holder: 'sales',
        lastActivityAt: new Date(),
        'scrap.transferStatus': 'transferred',
        'scrap.transferredHalalas': money.amountHalalas,
        'scrap.transferredAt': money.at,
        'scrap.transferredByUserId': money.byUserId,
        ...(money.proofAttachmentId ? { 'scrap.transferProofAttachmentId': money.proofAttachmentId } : {}),
      },
    },
    { session },
  );
  if (!res.modifiedCount) return false;
  await SalesRequestAction.create([{ requestId: r._id, action: 'record_transfer', fromState: from, toState: 'transferred', holderFrom: r.holder, holderTo: 'sales', actorUserId: money.byUserId, actorRelations: ['finance'], note: `${money.via === 'payment' ? 'سداد من دفتر المدفوعات' : 'تحصيل بسند قبض'} ${money.number}`, data: { amountHalalas: money.amountHalalas, via: money.via, number: money.number }, at: new Date() }], { session });
  await publish({ type: 'sales.scrap.transferred', aggregateType: 'sales_request', aggregateId: String(r._id), payload: { number: r.number, amountHalalas: money.amountHalalas, via: money.via, reference: money.number } }, session);
  const tell = [r.ownerUserId].filter(Boolean).map(String);
  if (tell.length) await notify({ userIds: tell, type: 'sales.scrap.transfer', bodyAr: `${r.number} — ${SALES_REQUEST_STATE_AR.transferred}`, link: `/sales/requests/${r._id}`, data: { requestId: String(r._id) } });
  return true;
}

/** A reversal took the money back: the request returns to where it waited, and its read copy is cleared. */
export async function unmarkScrapTransferred(id: string, why: { number: string; byUserId?: Id; reason: string }, session?: ClientSession): Promise<boolean> {
  const r = await SalesRequest.findOne({ _id: id, type: { $in: SOLD_BY_WEIGHT }, state: 'transferred' }).session(session ?? null).lean();
  if (!r?.scrap?.direction) return false;
  const to = r.scrap.direction === 'buy' ? 'transfer_approved' : 'collected';
  const res = await SalesRequest.updateOne(
    { _id: id, state: 'transferred' },
    { $set: { state: to, holder: r.scrap.direction === 'buy' ? 'finance' : 'sales', lastActivityAt: new Date(), 'scrap.transferStatus': 'not_transferred' }, $unset: { 'scrap.transferredHalalas': 1, 'scrap.transferredAt': 1, 'scrap.transferredByUserId': 1, 'scrap.transferProofAttachmentId': 1 } },
    { session },
  );
  if (!res.modifiedCount) return false;
  await SalesRequestAction.create([{ requestId: r._id, action: 'reverse_transfer', fromState: 'transferred', toState: to, holderFrom: 'sales', holderTo: r.scrap.direction === 'buy' ? 'finance' : 'sales', actorUserId: why.byUserId, actorRelations: ['finance'], note: `عُكس ${why.number}: ${why.reason}`, at: new Date() }], { session });
  return true;
}

/** Of these Sales request ids, the scrap requests with a direction — billed or paid through their own row, never as an operations job. */
export async function scrapWithDirection(ids: string[]): Promise<Set<string>> {
  const valid = ids.filter((i) => Types.ObjectId.isValid(i));
  if (!valid.length) return new Set();
  const rows = await SalesRequest.find({ _id: { $in: valid }, type: { $in: SOLD_BY_WEIGHT }, 'scrap.direction': { $in: ['buy', 'sell'] } }).select('_id').lean();
  return new Set(rows.map((r) => String(r._id)));
}

/**
 * Where each scrap request's load left from — FIN-a [DECISIONS §44 Q25 «جميع ما سبق»]: the request's own region, else its
 * customer's; the customer's city. The same reading as Operations' intake (`opsPort`).
 */
export async function scrapPlacesOf(
  ids: readonly unknown[],
): Promise<Map<string, { region: string; city: string; type: string; priceItemId: string | null }>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((x) => Types.ObjectId.isValid(x));
  if (!unique.length) return new Map();
  const rows = await SalesRequest.find({ _id: { $in: unique } }).select('type customerId details.region details.priceItemId').lean();
  const customers = await customerPlacesOf(rows.map((r) => r.customerId));
  return new Map(
    rows.map((r) => {
      const c = customers.get(String(r.customerId));
      const own = (r.details as { region?: unknown } | undefined)?.region;
      // SAL-c: a material sale says what it sold (its price-list item), so Finance counts it with the materials, not scrap.
      const item = (r.details as { priceItemId?: unknown } | undefined)?.priceItemId;
      return [String(r._id), { region: (typeof own === 'string' && own.trim()) || c?.region || '', city: c?.city ?? '', type: String(r.type), priceItemId: item ? String(item) : null }];
    }),
  );
}
