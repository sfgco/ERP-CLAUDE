import type { ClientSession } from 'mongoose';
import { SusEntity, SusInitiative, SusRevenue } from './model';
import { Party } from '../../core/parties/model';

/**
 * What Finance reads and writes of Sustainability's initiative revenue [SUS §6.2, §13; FIN §7, §11; DECISIONS §30 Q9].
 * The approved entry stays Sustainability's record of the figure; Finance invoices it and links the issued invoice here,
 * once. Finance never copies the entry (golden rule 2).
 */
export interface RevenueForInvoicing {
  _id: string;
  initiativeId: string;
  initiativeNumber: string;
  initiativeName: string;
  amountHalalas: number;
  basis: string;
  decidedAt: Date | null;
  receivedKg: number;
  entityPartyId: string | null;
  entityName: string;
  invoiceId: string | null;
}
async function shape(rows: { _id: unknown; initiativeId: unknown; initiativeNumber?: string | null; amountHalalas: number; basis: string; decidedAt?: Date | null; invoiceId?: unknown }[]): Promise<RevenueForInvoicing[]> {
  const inits = await SusInitiative.find({ _id: { $in: rows.map((r) => r.initiativeId) } }).select('number nameAr entityId receivedKg').lean();
  const entities = await SusEntity.find({ _id: { $in: inits.map((i) => i.entityId) } }).select('partyId').lean();
  const parties = await Party.find({ _id: { $in: entities.map((e) => e.partyId) } }).select('legalNameAr').lean();
  return rows.map((r) => {
    const i = inits.find((x) => String(x._id) === String(r.initiativeId));
    const e = entities.find((x) => String(x._id) === String(i?.entityId));
    const p = parties.find((x) => String(x._id) === String(e?.partyId));
    return { _id: String(r._id), initiativeId: String(r.initiativeId), initiativeNumber: r.initiativeNumber ?? i?.number ?? '', initiativeName: i?.nameAr ?? '', amountHalalas: r.amountHalalas, basis: r.basis, decidedAt: r.decidedAt ?? null, receivedKg: i?.receivedKg ?? 0, entityPartyId: e?.partyId ? String(e.partyId) : null, entityName: p?.legalNameAr ?? '', invoiceId: r.invoiceId ? String(r.invoiceId) : null };
  });
}
/** Approved initiative revenue with no invoice yet — a row of «جاهز للفوترة». */
export async function revenueAwaitingInvoice(): Promise<RevenueForInvoicing[]> {
  return shape(await SusRevenue.find({ state: 'approved', invoiceId: null }).sort({ decidedAt: 1 }).limit(500).lean());
}
export async function revenueForInvoicing(id: string): Promise<RevenueForInvoicing | null> {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const r = await SusRevenue.findOne({ _id: id, state: 'approved' }).lean();
  return r ? (await shape([r]))[0] : null;
}
/** Conditional: one revenue entry is invoiced once (a second Finance user gets false → 409). */
export async function linkRevenueInvoice(id: string, invoice: { _id: unknown; number: string; externalNumber: string }, session?: ClientSession): Promise<boolean> {
  const r = await SusRevenue.updateOne({ _id: id, state: 'approved', invoiceId: null }, { $set: { invoiceId: invoice._id, invoiceNumber: `${invoice.externalNumber} (${invoice.number})` } }, { session });
  return r.modifiedCount === 1;
}
