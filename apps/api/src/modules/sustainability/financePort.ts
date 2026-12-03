import type { ClientSession } from 'mongoose';
import { SusEntity, SusGrant, SusInitiative, SusRevenue } from './model';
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
  return shape(await SusRevenue.find({ state: 'approved', invoiceId: null, receivedHalalas: { $in: [null, 0] } }).sort({ decidedAt: 1 }).limit(500).lean());
}
export async function revenueForInvoicing(id: string): Promise<RevenueForInvoicing | null> {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  // Collected without an invoice (a receipt) → it is not invoiced afterwards (Q9).
  const r = await SusRevenue.findOne({ _id: id, state: 'approved', receivedHalalas: { $in: [null, 0] } }).lean();
  return r ? (await shape([r]))[0] : null;
}
/** Conditional: one revenue entry is invoiced once (a second Finance user gets false → 409). */
export async function linkRevenueInvoice(id: string, invoice: { _id: unknown; number: string; externalNumber: string }, session?: ClientSession): Promise<boolean> {
  const r = await SusRevenue.updateOne({ _id: id, state: 'approved', invoiceId: null }, { $set: { invoiceId: invoice._id, invoiceNumber: `${invoice.externalNumber} (${invoice.number})` } }, { session });
  return r.modifiedCount === 1;
}

// ---- F7 [DECISIONS §30 Q9]: money that arrives without an invoice ------------------------------------------------------
/** Approved initiative revenue with no invoice, for a receipt; `receivedHalalas` is the read copy of the receipts. */
export async function revenueForReceipt(id: string): Promise<(RevenueForInvoicing & { receivedHalalas: number }) | null> {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const r = await SusRevenue.findOne({ _id: id, state: 'approved', invoiceId: null }).lean();
  if (!r) return null;
  return { ...(await shape([r]))[0], receivedHalalas: r.receivedHalalas ?? 0 };
}
/** Conditional: never above the approved amount (a race gets false → 409). A negative amount is a reversal. */
export async function addRevenueReceived(id: string, amountHalalas: number, session?: ClientSession): Promise<boolean> {
  const r = await SusRevenue.findOne({ _id: id }).select('amountHalalas receivedHalalas').session(session ?? null).lean();
  if (!r) return false;
  const res = await SusRevenue.updateOne(
    { _id: id, state: 'approved', invoiceId: null, ...(amountHalalas > 0 ? { $expr: { $lte: [{ $add: [{ $ifNull: ['$receivedHalalas', 0] }, amountHalalas] }, '$amountHalalas'] } } : {}) },
    { $inc: { receivedHalalas: amountHalalas } },
    { session },
  );
  return res.modifiedCount === 1;
}
export interface GrantForReceipt {
  _id: string;
  number: string;
  programName: string;
  state: string;
  awardedHalalas: number | null;
  funderPartyId: string | null;
  funderName: string;
}
/** A grant as Finance needs it to receive its money: only an accepted grant with its awarded amount (SUS §2.2; Q9). */
export async function grantForReceipt(id: string): Promise<GrantForReceipt | null> {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const g = await SusGrant.findOne({ _id: id, deletedAt: null }).lean();
  if (!g) return null;
  const e = await SusEntity.findById(g.funderEntityId).select('partyId').lean();
  const p = e?.partyId ? await Party.findById(e.partyId).select('legalNameAr').lean() : null;
  return { _id: String(g._id), number: g.number, programName: g.programName, state: g.state, awardedHalalas: g.awardedHalalas ?? null, funderPartyId: e?.partyId ? String(e.partyId) : null, funderName: p?.legalNameAr ?? '' };
}
/** Accepted grants whose award has not all arrived — the picker of «سند قبض — منحة». */
export async function acceptedGrants(): Promise<GrantForReceipt[]> {
  const rows = await SusGrant.find({ deletedAt: null, state: 'accepted', awardedHalalas: { $gt: 0 } }).sort({ updatedAt: -1 }).limit(300).select('_id').lean();
  return (await Promise.all(rows.map((r) => grantForReceipt(String(r._id))))).filter(Boolean) as GrantForReceipt[];
}
/** Approved initiative revenue without an invoice and not fully received — the picker of «سند قبض — إيراد مبادرة». */
export async function revenueOpenForReceipt(): Promise<(RevenueForInvoicing & { receivedHalalas: number })[]> {
  const rows = await SusRevenue.find({ state: 'approved', invoiceId: null, $expr: { $lt: [{ $ifNull: ['$receivedHalalas', 0] }, '$amountHalalas'] } }).sort({ decidedAt: 1 }).limit(300).lean();
  const shaped = await shape(rows);
  return shaped.map((s, i) => ({ ...s, receivedHalalas: rows[i].receivedHalalas ?? 0 }));
}
/** The initiatives a donation may name (optional, Q9). */
export async function initiativeLabel(id: string): Promise<{ _id: string; number: string; nameAr: string } | null> {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const i = await SusInitiative.findById(id).select('number nameAr').lean();
  return i ? { _id: String(i._id), number: i.number ?? '', nameAr: i.nameAr ?? '' } : null;
}

/**
 * Finance F8 «تقرير المشاريع» [FIN §9 «الإيرادات والمصروفات لكل مشروع»]: the initiative each revenue entry belongs to,
 * so its invoice and its receipts sit on the same row as the expenses Finance filed against that initiative.
 */
export async function revenueInitiatives(revenueIds: readonly unknown[]): Promise<Map<string, { initiativeId: string; label: string }>> {
  const ids = [...new Set(revenueIds.filter(Boolean).map(String))].filter((id) => /^[0-9a-f]{24}$/i.test(id));
  if (!ids.length) return new Map();
  const rows = await SusRevenue.find({ _id: { $in: ids } }).select('initiativeId').lean();
  const inits = await SusInitiative.find({ _id: { $in: rows.map((r) => r.initiativeId) } }).select('number nameAr').lean();
  const label = new Map(inits.map((i) => [String(i._id), [i.number, i.nameAr].filter(Boolean).join(' — ')]));
  return new Map(rows.map((r) => [String(r._id), { initiativeId: String(r.initiativeId), label: label.get(String(r.initiativeId)) ?? '' }]));
}
/** The label of a grant for the same report: programme and funder are Sustainability's own words. */
export async function grantLabels(grantIds: readonly unknown[]): Promise<Map<string, string>> {
  const ids = [...new Set(grantIds.filter(Boolean).map(String))].filter((id) => /^[0-9a-f]{24}$/i.test(id));
  if (!ids.length) return new Map();
  const rows = await SusGrant.find({ _id: { $in: ids } }).select('number programName').lean();
  return new Map(rows.map((g) => [String(g._id), [g.number, g.programName].filter(Boolean).join(' — ')]));
}
