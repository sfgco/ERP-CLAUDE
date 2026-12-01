import { SusCertificate, SusEntity, SusReceipt } from './model';
import { materialNames } from './service';

/**
 * What Sustainability lets Customer Service see of an organization [CS §6.6 «الأوزان والكميات المسجلة»، «الشهادات
 * والتقارير السابقة القابلة للمشاركة»]: the receipts of the entity that shares the customer's party (FIN §8), totals by
 * material and date, and the certificates issued to it. Called by `modules/cs` only, after its policy check.
 */
async function entityOfParty(partyId: unknown) {
  return partyId ? SusEntity.findOne({ partyId, deletedAt: null }).select('_id').lean() : null;
}
export async function weightsForShare(partyId: unknown) {
  const entity = await entityOfParty(partyId);
  if (!entity) return [];
  const [rows, names] = await Promise.all([SusReceipt.find({ entityId: entity._id, supersededById: null }).sort({ receivedOn: -1 }).limit(50).lean(), materialNames()]);
  return rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    receivedOn: r.receivedOn,
    sourceLabel: r.sourceLabel ?? r.sourceNumber ?? '',
    totalKg: r.totalKg,
    lines: r.lines.map((l) => ({ materialName: names.get(l.materialCode) ?? l.materialCode, weightKg: l.weightKg })),
  }));
}
export async function certificatesForShare(partyId: unknown) {
  const entity = await entityOfParty(partyId);
  if (!entity) return [];
  const rows = await SusCertificate.find({ entityId: entity._id }).sort({ issuedAt: -1 }).limit(20).lean();
  return rows.map((c) => ({ _id: String(c._id), number: c.number, kindAr: 'شهادة مبادرة', issuedAt: c.issuedAt, attachmentId: String(c.attachmentId), weightKg: c.weightKg }));
}
