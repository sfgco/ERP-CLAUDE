import { SusCertificate, SusEntity } from './model';
import { aggregateReceipts, findReceipts } from '../ops/weights/receipts';
import { materialNames } from './service';
import { perm } from './access';
import type { AuthedRequest } from '../../core/http/context';
import type { Id } from '../../db';

/**
 * What Sustainability lets Customer Service see of an organization [CS §6.6 «الأوزان والكميات المسجلة»، «الشهادات
 * والتقارير السابقة القابلة للمشاركة»]: the receipts of the entity that shares the customer's party (FIN §8), totals by
 * material and date, and the certificates issued to it. Called by `modules/cs` only, after its policy check.
 */
async function entityOfParty(partyId: Id | null | undefined) {
  return partyId ? SusEntity.findOne({ partyId, deletedAt: null }).select('_id').lean() : null;
}
export async function weightsForShare(partyId: Id | null | undefined) {
  const entity = await entityOfParty(partyId);
  if (!entity) return [];
  const [rows, names] = await Promise.all([findReceipts({ entityId: entity._id, supersededById: null }, { sort: { receivedOn: -1 }, limit: 50 }), materialNames()]);
  return rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    receivedOn: r.receivedOn,
    sourceLabel: r.sourceLabel ?? r.sourceNumber ?? '',
    totalKg: r.totalKg,
    lines: r.lines.map((l) => ({ materialName: names.get(l.materialCode) ?? l.materialCode, weightKg: l.weightKg })),
  }));
}
/** QA-f: the kilograms of every live receipt of the entity, not only of the 50 `weightsForShare` lists. */
export async function weightsTotalForShare(partyId: Id | null | undefined): Promise<number> {
  const entity = await entityOfParty(partyId);
  if (!entity) return 0;
  const [row] = await aggregateReceipts<{ kg: number }>([{ $match: { entityId: entity._id, supersededById: null } }, { $group: { _id: null, kg: { $sum: '$totalKg' } } }]);
  return row?.kg ?? 0;
}
export async function certificatesForShare(partyId: Id | null | undefined) {
  const entity = await entityOfParty(partyId);
  if (!entity) return [];
  const rows = await SusCertificate.find({ entityId: entity._id }).sort({ issuedAt: -1 }).limit(20).lean();
  // NUM2 [POL-ADM-001; DECISIONS §47]: the number shared is the official code printed on the certificate (the record's
  // `CRT-…` for one issued before the policy).
  return rows.map((c) => ({ _id: String(c._id), number: c.code ?? c.number, kindAr: 'شهادة مبادرة', issuedAt: c.issuedAt, attachmentId: String(c.attachmentId), weightKg: c.weightKg }));
}

/**
 * «مستندات العميل» in the Sales customer file [DECISIONS §52 ح]: the certificates issued to the entity that shares the
 * customer's party (FIN §8), as references for «سجل الترميز» — the id, the record's number and the page that lists them.
 * Only for a reader who may read Sustainability's certificates (`sustainability.certificates` view, as the list's own
 * route); null for anyone else, so the file adds nothing of them.
 */
export async function certificatesForCustomerFile(
  req: AuthedRequest,
  partyId: Id | null | undefined,
): Promise<{ id: string; number: string; link: string }[] | null> {
  if (!(await perm(req, 'sustainability.certificates', 'view'))) return null;
  const entity = await entityOfParty(partyId);
  if (!entity) return [];
  const rows = await SusCertificate.find({ entityId: entity._id }).select('_id number').lean();
  return rows.map((c) => ({ id: String(c._id), number: c.number, link: '/sustainability/certificates' }));
}

/** The latest receipt of each party's entity — «أوزان مسجلة للعميل» [CS §6.2; DECISIONS §27 Q8]. */
export async function weightsActivity(partyIds: readonly Id[]): Promise<{ partyId: string; at: Date }[]> {
  if (!partyIds.length) return [];
  const entities = await SusEntity.find({ partyId: { $in: partyIds }, deletedAt: null }).select('_id partyId').lean();
  if (!entities.length) return [];
  const byEntity = new Map(entities.map((e) => [String(e._id), String(e.partyId)]));
  const rows = await aggregateReceipts<{ _id: unknown; at: Date }>([{ $match: { entityId: { $in: entities.map((e) => e._id) }, supersededById: null } }, { $group: { _id: '$entityId', at: { $max: '$at' } } }]);
  return rows.map((r) => ({ partyId: byEntity.get(String(r._id)) ?? '', at: r.at })).filter((r) => r.partyId);
}
