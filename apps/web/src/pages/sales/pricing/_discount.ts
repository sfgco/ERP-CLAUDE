import type { DiscountApprovalState, QuoteApprovalLevel } from '@eayni/shared';

/**
 * «الخصم والاعتماد» [SAL §7.2, §7.3; DECISIONS §52 أ — قرار المالك]: every discount, whatever its size, is approved by
 * the executive management. This is the summary the API serves on a quote (`discountApproval`, read from the quote —
 * never copied onto the request), and the small rules the quote form and the direct sale follow before the API does.
 */
export interface DiscountApproval {
  hasDiscount: boolean;
  maxDiscountBp: number;
  discountTotalHalalas: number;
  reason: string | null;
  state: DiscountApprovalState;
  requiredLevel: QuoteApprovalLevel;
  requestedAt: string | null;
  approvedByName: string | null;
  approvedLevel: QuoteApprovalLevel | null;
  approvedAt: string | null;
  note: string | null;
  refused: { byName: string | null; at: string; note: string | null } | null;
}

export const DISCOUNT_STATE_TONE: Record<DiscountApprovalState, 'slate' | 'green' | 'red' | 'amber'> = {
  none: 'slate',
  draft: 'slate',
  awaiting_executive: 'amber',
  approved: 'green',
  cancelled: 'red',
};

/** A form line: `itemId` is empty on a line with no item yet, which `linesPayload` drops before sending. */
type DraftLine = { discountPercent: string; itemId?: string };
/**
 * A line of the form asks for a discount when it has an item (a line with none is never sent) and its percentage,
 * rounded to basis points as `linesPayload` sends it, is above zero.
 */
export const draftsHaveDiscount = (lines: readonly DraftLine[]): boolean =>
  lines.some((l) => l.itemId !== '' && Math.round(Number(l.discountPercent) * 100) > 0);
/** Saving waits for the reason while a line carries a discount (the API refuses it too). */
export const needsDiscountReason = (lines: readonly DraftLine[], reason: string): boolean =>
  draftsHaveDiscount(lines) && !reason.trim();
/**
 * «إرسال للاعتماد» or «نسخة جديدة» on a quote whose discount has no reason (priced before the owner's rule): the reason
 * is asked on the quote page and sent with the action (DECISIONS §52 أ).
 */
export const quoteLacksReason = (a: Pick<DiscountApproval, 'hasDiscount' | 'reason'> | undefined): boolean =>
  !!a?.hasDiscount && !a.reason?.trim();

/**
 * Who approved the discount, as the block names it: the approver with the level they acted at and the time; a discount
 * approved within the rep's limit before the owner's rule has no approver (`legacyAuto`); `null` while undecided.
 */
export type ApproverLine =
  | { kind: 'approved'; name: string; level: QuoteApprovalLevel | null; at: string | null }
  | { kind: 'legacyAuto'; at: string | null }
  | null;
export function approverLine(a: DiscountApproval): ApproverLine {
  if (!a.hasDiscount || !(a.state === 'approved' || (a.state === 'cancelled' && a.approvedAt))) return null;
  if (a.approvedByName)
    return { kind: 'approved', name: a.approvedByName, level: a.approvedLevel, at: a.approvedAt };
  return { kind: 'legacyAuto', at: a.approvedAt };
}
