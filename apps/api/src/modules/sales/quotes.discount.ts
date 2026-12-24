import {
  DISCOUNT_EXECUTIVE_ONLY_AR,
  DISCOUNT_REASON_REQUIRED_AR,
  linesHaveDiscount,
  type DiscountApprovalState,
  type QuoteApprovalLevel,
} from '@eayni/shared';
import { badRequest, forbidden } from '../../core/http/errors';
import { Quote, type QuoteDoc } from './quotes.model';

/**
 * «كل الخصومات تمر على الإدارة التنفيذية» [SAL §7.2, §15; DECISIONS §52 أ — قرار المالك]: any discount on a quote,
 * whatever its size, needs the approval of the executive management (the role `executive`, never a person); the limits
 * of `sales.discountLimitBp` no longer lower the level (amends DECISIONS §20 Q1, Q2, «change 7»). A quote with no discount
 * keeps `sales.quoteApprovalMode`. The discount carries its reason (`discountReason`, internal: never on the customer's
 * document or DTO — SAL §7.3); who approved it and when stay on `approval` and in the append-only `QuoteEvent` log.
 */

type DiscountFacts = Pick<QuoteDoc, 'maxDiscountBp' | 'discountTotalHalalas'> & {
  lines?: { discountPercentBp?: number | null; discountHalalas?: number | null }[] | null;
};
/** A quote carries a discount when any line has one — a percentage or an amount, however small. */
export function quoteHasDiscount(q: Partial<DiscountFacts>): boolean {
  return (q.maxDiscountBp ?? 0) > 0 || (q.discountTotalHalalas ?? 0) > 0 || linesHaveDiscount(q.lines ?? []);
}

/** The level a quote needs: any discount → the executive; none → `sales.quoteApprovalMode` (unchanged). */
export function discountApprovalLevel(maxDiscountBp: number, mode: string): QuoteApprovalLevel {
  if (maxDiscountBp > 0) return 'executive';
  return mode === 'always' ? 'manager' : 'none';
}

const reasonOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const missingReason = () =>
  badRequest(DISCOUNT_REASON_REQUIRED_AR, [{ path: 'discountReason', message: DISCOUNT_REASON_REQUIRED_AR }]);

/**
 * The reason a new quote keeps: the one given, or — for a new version (`reviseQuote`) — its previous version's. A
 * discount without one is refused (400); with no discount nothing is kept.
 */
export async function discountReasonForNew(
  computed: Partial<DiscountFacts>,
  given: string | undefined,
  previousQuoteId?: string,
): Promise<string | undefined> {
  if (!quoteHasDiscount(computed)) return undefined;
  let reason = reasonOf(given);
  if (!reason && previousQuoteId)
    reason = reasonOf(
      (await Quote.findById(previousQuoteId).select('discountReason').lean())?.discountReason,
    );
  if (!reason) throw missingReason();
  return reason;
}

/**
 * The `$set` an edit of a draft adds: the reason given, refused (400) when the quote keeps a discount with no reason;
 * cleared when the lines no longer carry a discount.
 */
export function discountReasonOnEdit(
  q: Pick<QuoteDoc, 'discountReason'> & Partial<DiscountFacts>,
  set: Record<string, unknown>,
  input: { discountReason?: string },
): Record<string, unknown> {
  const after: Partial<DiscountFacts> = set.lines
    ? {
        maxDiscountBp: set.maxDiscountBp as number,
        discountTotalHalalas: set.discountTotalHalalas as number,
        lines: set.lines as DiscountFacts['lines'],
      }
    : q;
  const given = input.discountReason === undefined ? undefined : reasonOf(input.discountReason);
  if (!quoteHasDiscount(after)) return q.discountReason || given ? { discountReason: null } : {};
  if (!(given ?? reasonOf(q.discountReason))) throw missingReason();
  return given !== undefined ? { discountReason: given } : {};
}

/** At the submit: a discount needs its reason (a draft made before the rule may lack one) and goes to the executive. */
export function submitLevelFor(
  q: Pick<QuoteDoc, 'discountReason'> & Partial<DiscountFacts>,
  level: QuoteApprovalLevel,
): QuoteApprovalLevel {
  if (!quoteHasDiscount(q)) return level;
  if (!reasonOf(q.discountReason)) throw missingReason();
  return 'executive';
}

/**
 * Approve or refuse a discounted quote: the executive's alone, whatever level it was sent at — a quote sent before the
 * rule at the manager's level included (403 for anyone else).
 */
export function assertExecutiveDecides(q: Partial<DiscountFacts>, roleCodes: readonly string[]): void {
  if (quoteHasDiscount(q) && !roleCodes.includes('executive')) throw forbidden(DISCOUNT_EXECUTIVE_ONLY_AR);
}

/** The discount's facts kept on the approval's event and audit row. */
export function discountFacts(q: Pick<QuoteDoc, 'discountReason'> & Partial<DiscountFacts>) {
  return quoteHasDiscount(q)
    ? {
        maxDiscountBp: q.maxDiscountBp ?? 0,
        discountTotalHalalas: q.discountTotalHalalas ?? 0,
        discountReason: q.discountReason ?? undefined,
      }
    : {};
}

/** «خصم 2.5% بقيمة 150.00 ر.س» — the percentage and the amount, so the smallest discount is never «0.0%»; «بلا خصم». */
export function discountSummaryAr(q: Partial<DiscountFacts>): string {
  if (!quoteHasDiscount(q)) return 'بلا خصم';
  const pct = ((q.maxDiscountBp ?? 0) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const amount = ((q.discountTotalHalalas ?? 0) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `خصم ${pct}% بقيمة ${amount} ر.س`;
}

/** The approvers' notice: «خصم X% — السبب: …», the discount always named as the executive's. */
export function discountNoticeAr(q: Pick<QuoteDoc, 'discountReason'> & Partial<DiscountFacts>): string {
  if (!quoteHasDiscount(q)) return '';
  const reason = reasonOf(q.discountReason);
  return ` — يحتاج اعتماد الإدارة التنفيذية${reason ? ` — السبب: ${reason}` : ''}`;
}

/** «الخصم والاعتماد» of one quote: what the quote page and the request page show, read from the quote itself. */
export interface DiscountApproval {
  hasDiscount: boolean;
  maxDiscountBp: number;
  discountTotalHalalas: number;
  reason: string | null;
  state: DiscountApprovalState;
  requiredLevel: QuoteApprovalLevel;
  requestedAt: Date | null;
  approvedByName: string | null;
  approvedLevel: QuoteApprovalLevel | null;
  approvedAt: Date | null;
  /** The executive's note with the approval. */
  note: string | null;
  /** The last refusal while the quote is back in its draft (from its events, when they are read). */
  refused: { byName: string | null; at: Date; note: string | null } | null;
}
const AFTER_APPROVAL = ['approved', 'sent', 'accepted', 'rejected', 'negotiating'];
type QuoteForSummary = Pick<QuoteDoc, 'state' | 'discountReason'> &
  Partial<DiscountFacts> & {
    approval?: {
      requiredLevel?: string | null;
      requestedAt?: Date | null;
      approvedByName?: string | null;
      approvedLevel?: string | null;
      approvedAt?: Date | null;
      note?: string | null;
    } | null;
  };
export function discountApprovalOf(
  q: QuoteForSummary,
  events?: { type: string; at: Date; note?: string | null; byName?: string }[],
): DiscountApproval {
  const hasDiscount = quoteHasDiscount(q);
  const a = q.approval ?? {};
  const state: DiscountApprovalState = !hasDiscount
    ? 'none'
    : AFTER_APPROVAL.includes(q.state)
      ? 'approved'
      : q.state === 'pending_approval'
        ? 'awaiting_executive'
        : q.state === 'cancelled'
          ? 'cancelled'
          : 'draft';
  const decided = AFTER_APPROVAL.includes(q.state) || (q.state === 'cancelled' && !!a.approvedAt);
  const lastDecision = [...(events ?? [])]
    .reverse()
    .find((e) => ['approval_requested', 'approved', 'approval_rejected'].includes(e.type));
  return {
    hasDiscount,
    maxDiscountBp: q.maxDiscountBp ?? 0,
    discountTotalHalalas: q.discountTotalHalalas ?? 0,
    reason: reasonOf(q.discountReason) || null,
    state,
    requiredLevel: (a.requiredLevel ?? 'none') as QuoteApprovalLevel,
    requestedAt: a.requestedAt ?? null,
    approvedByName: decided ? (a.approvedByName ?? null) : null,
    approvedLevel: decided ? ((a.approvedLevel ?? null) as QuoteApprovalLevel | null) : null,
    approvedAt: decided ? (a.approvedAt ?? null) : null,
    note: decided ? (a.note ?? null) : null,
    refused:
      q.state === 'draft' && lastDecision?.type === 'approval_rejected'
        ? { byName: lastDecision.byName ?? null, at: lastDecision.at, note: lastDecision.note ?? null }
        : null,
  };
}

/**
 * What `getQuote` adds: the summary, and `canApprove` off for whoever is not the executive on a discounted quote (a
 * quote sent before the rule at the manager's level shows no button the API would refuse).
 */
export function discountView(
  q: QuoteForSummary,
  roleCodes: readonly string[],
  events: { type: string; at: Date; note?: string | null; byName?: string }[],
): { discountApproval: DiscountApproval; canApprove?: boolean } {
  const discountApproval = discountApprovalOf(q, events);
  return discountApproval.hasDiscount && !roleCodes.includes('executive')
    ? { discountApproval, canApprove: false }
    : { discountApproval };
}
