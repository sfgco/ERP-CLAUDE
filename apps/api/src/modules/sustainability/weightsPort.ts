import type { ClientSession } from 'mongoose';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest } from '../../core/http/errors';
import type { ReceiptSource } from '../ops/weights/receipts';
import { OID, perm } from './access';
import { SusDestruction, SusEntity, SusInitiative } from './model';
import { entityNames, logEvent } from './service';
import type { Id } from '../../db';

/**
 * What the Operations weights store needs from Sustainability's records [SUS §6.2.4, §10; DECISIONS §28 Q8]: the
 * entities, initiatives and destruction requests a receipt may belong to, and the read copy `receivedKg` on them.
 * Sustainability owns those records, so it writes them; Operations owns the receipts.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const requestModel = (type: 'initiative' | 'destruction'): any => (type === 'initiative' ? SusInitiative : SusDestruction);

/** Records Operations can receive for: an appointment is set, execution started, or finished (a second pickup). */
export const RECEIVABLE_STATES = ['ops_scheduled', 'ops_in_progress', 'done'] as const;

export async function receivableSources() {
  const [entities, initiatives, destruction] = await Promise.all([
    SusEntity.find({ deletedAt: null }).select('region partyId').lean(),
    SusInitiative.find({ deletedAt: null, state: { $in: RECEIVABLE_STATES } }).sort({ createdAt: -1 }).limit(300).select('number nameAr entityId region materialCodes state').lean(),
    SusDestruction.find({ deletedAt: null, state: { $in: RECEIVABLE_STATES } }).sort({ createdAt: -1 }).limit(300).select('number entityId region materialCodes state').lean(),
  ]);
  const names = await entityNames([...entities.map((e) => e._id), ...initiatives.map((i) => i.entityId), ...destruction.map((d) => d.entityId)]);
  return {
    entities: entities.map((e) => ({ _id: String(e._id), nameAr: names.get(String(e._id)) ?? '', region: e.region })).sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar')),
    initiatives: initiatives.map((i) => ({ _id: String(i._id), number: i.number, label: `${i.number} — ${i.nameAr}`, entityName: names.get(String(i.entityId)) ?? '', region: i.region, materialCodes: i.materialCodes, open: i.state !== 'done' })),
    destruction: destruction.map((d) => ({ _id: String(d._id), number: d.number, label: `${d.number} — ${names.get(String(d.entityId)) ?? ''}`, entityName: names.get(String(d.entityId)) ?? '', region: d.region, materialCodes: d.materialCodes, open: d.state !== 'done' })),
  };
}

/** The receipt's source as the form names it; refuses what the picker does not offer (golden rule 1). */
export async function resolveSource(input: { sourceType: 'initiative' | 'destruction' | 'entity'; sourceId?: string; entityId?: string }): Promise<ReceiptSource> {
  if (input.sourceType === 'entity') {
    const e = OID.test(input.entityId ?? '') ? await SusEntity.findOne({ _id: input.entityId, deletedAt: null }).lean() : null;
    if (!e) throw badRequest('الجهة غير موجودة', [{ path: 'entityId', message: 'اختر جهة مسجلة' }]);
    return { type: 'entity', entityId: e._id, region: e.region, label: (await entityNames([e._id])).get(String(e._id)) };
  }
  const r = OID.test(input.sourceId ?? '') ? await requestModel(input.sourceType).findOne({ _id: input.sourceId, deletedAt: null }).lean() : null;
  if (!r) throw badRequest('السجل غير موجود', [{ path: 'sourceId', message: 'اختر مبادرة أو طلباً قائماً' }]);
  if (!(RECEIVABLE_STATES as readonly string[]).includes(r.state)) throw badRequest('لا تُسجل أوزان على طلب لم يُحدد موعده أو رُفض أو أُلغي', [{ path: 'sourceId', message: 'اختر طلباً مجدولاً أو قيد التنفيذ أو منجزاً' }]);
  return { type: input.sourceType, id: r._id, number: r.number, label: r.nameAr ?? (await entityNames([r.entityId])).get(String(r.entityId)), entityId: r.entityId, region: r.region };
}

/** A receipt was added to (or corrected on) an initiative or a destruction request: the read copy and the log. */
/**
 * Another module's side of a receipt on its own record [DECISIONS §44, finding 4 of OPS_REVIEW_PLAN §3.6]: Sales keeps
 * the weight copied onto a scrap request, so a correction reaches it as it reaches an initiative. The module registers
 * its handler at start; Sustainability writes only its own records.
 */
export type ReceiptChange = { addKg: number; photoIds?: string[]; note: string; corrected?: boolean };
type ReceiptHandler = (req: AuthedRequest, sourceId: unknown, change: ReceiptChange, session?: ClientSession) => Promise<void>;
const handlers = new Map<string, ReceiptHandler>();
export function registerReceiptHandler(sourceType: string, fn: ReceiptHandler): void {
  handlers.set(sourceType, fn);
}

export async function onReceipt(req: AuthedRequest, source: { type: string; id?: Id | null }, change: { addKg: number; photoIds?: string[]; note: string; corrected?: boolean }, session?: ClientSession): Promise<void> {
  if (source.type !== 'initiative' && source.type !== 'destruction') {
    const handler = handlers.get(source.type);
    if (handler && source.id) await handler(req, source.id, change, session);
    return;
  }
  if (!source.id) return;
  await requestModel(source.type).updateOne({ _id: source.id }, { $inc: { receivedKg: change.addKg }, ...(change.photoIds?.length ? { $addToSet: { 'ops.photoAttachmentIds': { $each: change.photoIds } } } : {}) }, { session });
  await logEvent(req, { recordType: source.type, recordId: source.id, type: change.corrected ? 'receipt_corrected' : 'receipt_added', note: change.note }, session);
}

/**
 * QA-f FLW-11 [SUS §6.2.4; DECISIONS §26 Q17]: whether an initiative already carries a documentation photo on its record
 * (from an earlier receipt) — Operations asks before the last visit is finished without one.
 */
export async function initiativeHasPhoto(id: unknown): Promise<boolean> {
  if (!OID.test(String(id ?? ''))) return false;
  return !!(await SusInitiative.exists({ _id: id, deletedAt: null, 'ops.photoAttachmentIds.0': { $exists: true } }));
}

/** Who reads weights in Sustainability: the grant `sustainability.receipts:view`. */
export async function canReadSusWeights(req: AuthedRequest): Promise<boolean> {
  return !!(await perm(req, 'sustainability.receipts', 'view'));
}
export { entityNames };
