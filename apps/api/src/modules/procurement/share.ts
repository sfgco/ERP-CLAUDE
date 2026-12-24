import type { ClientSession, Types } from 'mongoose';
import { normalizeArabic, type PrcSourceType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { logPrcEvent } from './access';
import { PrcCase } from './model';
import { PrcQuote, type PrcQuoteDoc } from './quotes.model';
import { partyNames, resolveSuppliers } from './resolve';

/**
 * What other modules read of Procurement's file [docs/PRC_PLAN.md §3.7, §7.5]: the recommended quote and its amount
 * (Sales' Finance row, Finance's facts), and who entered quotes (segregation of duties, plan §5.3 rule 3). Only model
 * reads — no service of another module is loaded from here.
 */
type Quote = PrcQuoteDoc & { _id: Types.ObjectId };

/** Quotes not replaced by a later correction (append-only: a correction is a new row naming the old one). */
export function activeQuotes<T extends { _id: unknown; supersedesId?: unknown }>(quotes: T[]): T[] {
  const replaced = new Set(quotes.map((q) => (q.supersedesId ? String(q.supersedesId) : '')).filter(Boolean));
  return quotes.filter((q) => !replaced.has(String(q._id)));
}

/**
 * The comparison as the requesting department reads it [PRC §9 «الأقسام: … متابعة حالته»; plan §5.2]: the active
 * quotes with supplier, value, delivery and validity, which one Procurement recommends and which one Finance approved —
 * no files and nothing to edit.
 */
export async function comparisonOf(type: PrcSourceType, sourceId: string, approvedQuoteId?: string | null) {
  const [quotes, c] = await Promise.all([PrcQuote.find({ sourceType: type, sourceId }).sort({ at: 1, _id: 1 }).lean(), PrcCase.findOne({ sourceType: type, sourceId }).select('recommendation.quoteId').lean()]);
  const active = activeQuotes(quotes as unknown as Quote[]);
  const resolved = await resolveSuppliers(active.map((q) => q.supplier ?? {}));
  const names = await partyNames(resolved);
  const rec = c?.recommendation?.quoteId ? String(c.recommendation.quoteId) : null;
  return active.map((q, i) => ({
    supplierName: (resolved[i] && names.get(resolved[i]!)) || q.supplierName,
    totalHalalas: q.totalHalalas ?? null,
    deliveryDays: q.deliveryDays ?? null,
    validUntil: q.validUntil ?? null,
    recommended: rec === String(q._id),
    approved: !!approvedQuoteId && approvedQuoteId === String(q._id),
  }));
}
/** The recommended quote of a file and its amount (Sales' Finance row, Finance's facts, the hand-over page). */
export async function recommendationOf(type: PrcSourceType, sourceId: string) {
  const c = await PrcCase.findOne({ sourceType: type, sourceId }).select('recommendation costCentreId').lean();
  if (!c?.recommendation?.quoteId) return null;
  const q = (await PrcQuote.findById(c.recommendation.quoteId).lean()) as unknown as Quote | null;
  if (!q) return null;
  const [partyId] = await resolveSuppliers([q.supplier ?? {}]);
  const name = partyId ? ((await partyNames([partyId])).get(partyId) ?? q.supplierName) : q.supplierName;
  return {
    quoteId: String(q._id),
    supplierName: name,
    partyId,
    totalHalalas: q.totalHalalas ?? null,
    attachmentIds: [String(q.attachmentId), ...(q.attachmentIds ?? []).map(String)],
    reason: c.recommendation.reason ?? '',
    justification: c.recommendation.justification ?? '',
    minQuotes: c.recommendation.minQuotes ?? null,
    quotesCount: c.recommendation.quotesCount ?? 0,
    byUserId: c.recommendation.byUserId ? String(c.recommendation.byUserId) : null,
    costCentreId: c.recommendation.costCentreId ? String(c.recommendation.costCentreId) : c.costCentreId ? String(c.costCentreId) : null,
  };
}
/** P3: the supplier of a quote as it resolves now (a proposed name links once Finance adds the party — Q8). */
export async function quoteSupplierOf(quoteId: string): Promise<{ partyId: string | null; supplierName: string } | null> {
  const q = (await PrcQuote.findById(quoteId).select('supplier supplierName').lean()) as unknown as Quote | null;
  if (!q) return null;
  const [partyId] = await resolveSuppliers([q.supplier ?? {}]);
  const name = partyId ? ((await partyNames([partyId])).get(partyId) ?? q.supplierName) : q.supplierName;
  return { partyId: partyId ?? null, supplierName: name };
}
/** Whoever entered a quote or the recommendation on a file: none of them decides it at Finance (plan §5.3 rule 3). */
export async function quotePeopleOf(type: PrcSourceType, sourceId: string): Promise<string[]> {
  const [quotes, c] = await Promise.all([PrcQuote.find({ sourceType: type, sourceId }).select('addedByUserId').lean(), PrcCase.findOne({ sourceType: type, sourceId }).select('recommendation.byUserId').lean()]);
  return [...new Set([...quotes.map((q) => (q.addedByUserId ? String(q.addedByUserId) : '')), c?.recommendation?.byUserId ? String(c.recommendation.byUserId) : ''].filter(Boolean))];
}

/**
 * The quote a source module writes through Procurement's store (Marketing's own «إضافة عرض سعر» page, P2): the same
 * row as from Procurement's page; the caller keeps its read copy with the same id.
 */
export async function recordSourceQuote(
  req: AuthedRequest,
  type: PrcSourceType,
  sourceId: string,
  q: { _id: Types.ObjectId; supplierName: string; totalHalalas: number; deliveryDays?: number | null; attachmentId: string; notes?: string },
  session?: ClientSession,
): Promise<void> {
  await PrcQuote.create(
    [
      {
        _id: q._id,
        sourceType: type,
        sourceId,
        supplier: { partyId: null, proposedName: q.supplierName, normalizedName: normalizeArabic(q.supplierName) },
        supplierName: q.supplierName,
        totalHalalas: q.totalHalalas,
        deliveryDays: q.deliveryDays ?? null,
        attachmentId: q.attachmentId,
        notes: q.notes ?? '',
        addedByUserId: req.auth.user._id,
        addedByName: req.auth.user.displayNameAr,
        at: new Date(),
      },
    ],
    { session },
  );
  await logPrcEvent(req, { sourceType: type, sourceId, type: 'quote_added', note: `${q.supplierName} — ${(q.totalHalalas / 100).toFixed(2)}` }, session);
}

// P4 [PRC §6; plan §7.5]: Finance reads the match and the payment door through here.
export { orderHasAccepted, purchaseFactsFor } from './match';
