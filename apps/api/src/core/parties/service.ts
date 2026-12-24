import type { ClientSession, Types } from 'mongoose';
import { normalizeArabic } from '@eayni/shared';
import { Party, type PartyDoc } from './model';

export interface PartyIdentity {
  legalNameAr: string;
  crNumber?: string;
  unifiedNumber?: string;
  vatNumber?: string;
  nationalAddress?: string;
  email?: string;
  phone?: string;
}

/** A party already registered under the same CR / unified / VAT number, if any (FIN §8 duplicate block). */
export async function findPartyByNumbers(id: PartyIdentity, session?: ClientSession) {
  const or: Record<string, string>[] = [];
  if (id.crNumber) or.push({ crNumber: id.crNumber });
  if (id.unifiedNumber) or.push({ unifiedNumber: id.unifiedNumber });
  if (id.vatNumber) or.push({ vatNumber: id.vatNumber });
  if (!or.length) return null;
  return Party.findOne({ deletedAt: null, $or: or }).session(session ?? null);
}

/**
 * Reuse the party that carries the same official numbers, or create one with the `customer` role (golden rule 2:
 * one master record; the customer file references it). An existing supplier gains the customer role.
 */
export async function ensureCustomerParty(
  id: PartyIdentity,
  session?: ClientSession,
): Promise<PartyDoc & { _id: Types.ObjectId }> {
  const existing = await findPartyByNumbers(id, session);
  if (existing) {
    if (!existing.roles.includes('customer')) {
      existing.roles.push('customer');
      await existing.save({ session: session ?? undefined });
    }
    return existing;
  }
  const [doc] = await Party.create(
    [{ ...id, normalizedName: normalizeArabic(id.legalNameAr), roles: ['customer'] }],
    { session: session ?? undefined },
  );
  return doc;
}

/** Parties that carry exactly this name once normalized (the FIN §8 «تحذير تشابه الاسم»). */
export async function findPartiesByName(legalNameAr: string, session?: ClientSession) {
  return Party.find({ deletedAt: null, normalizedName: normalizeArabic(legalNameAr) })
    .select('legalNameAr crNumber unifiedNumber roles')
    .limit(5)
    .session(session ?? null)
    .lean();
}

/**
 * The party of a Sustainability partner / beneficiary entity [SUS §2.2, §6.1; DECISIONS §26 Q9]: reuse the party that
 * carries the same official numbers and give it the `partner` role, or create one. Without numbers, a party of the same
 * name is reported back (`sameName`) instead of silently creating a second record, unless the caller confirmed.
 */
export async function ensurePartnerParty(
  id: PartyIdentity,
  opts: { confirmSameName?: boolean } = {},
  session?: ClientSession,
): Promise<{ party: (PartyDoc & { _id: Types.ObjectId }) | null; sameName: { _id: unknown; legalNameAr: string }[] }> {
  const existing = await findPartyByNumbers(id, session);
  if (existing) {
    if (!existing.roles.includes('partner')) {
      existing.roles.push('partner');
      await existing.save({ session: session ?? undefined });
    }
    return { party: existing, sameName: [] };
  }
  if (!opts.confirmSameName) {
    const sameName = await findPartiesByName(id.legalNameAr, session);
    if (sameName.length) return { party: null, sameName };
  }
  const [doc] = await Party.create([{ ...id, normalizedName: normalizeArabic(id.legalNameAr), roles: ['partner'] }], {
    session: session ?? undefined,
  });
  return { party: doc, sameName: [] };
}

/** Give an existing party the `partner` role (the profile links to a party picked from the master). */
export async function addPartnerRole(partyId: string, session?: ClientSession) {
  const party = await Party.findOne({ _id: partyId, deletedAt: null }).session(session ?? null);
  if (party && !party.roles.includes('partner')) {
    party.roles.push('partner');
    await party.save({ session: session ?? undefined });
  }
  return party;
}
