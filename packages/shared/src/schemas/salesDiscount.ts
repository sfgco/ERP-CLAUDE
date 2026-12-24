import { z } from 'zod';

/**
 * «كل الخصومات تمر على الإدارة التنفيذية» [SAL §7.2, §15; DECISIONS §52 أ — قرار المالك]: every discount on a quote,
 * whatever its size, is approved by the executive management — the role `executive`, never a named person. The limits
 * of `sales.discountLimitBp` no longer lower the level to the representative or the Sales manager (this amends
 * DECISIONS §20 Q1, Q2 and «change 7»). A discount carries its reason; the reason is internal like the discount itself,
 * so neither reaches the customer's document or DTO [SAL §7.3].
 */
export const DISCOUNT_REASON_MAX = 500;
export const discountReasonSchema = z.string().trim().max(DISCOUNT_REASON_MAX);
export const DISCOUNT_REASON_REQUIRED_AR = 'سبب الخصم مطلوب: كل خصم تعتمده الإدارة التنفيذية';
export const DISCOUNT_EXECUTIVE_ONLY_AR = 'كل خصم مهما كان حجمه تعتمده الإدارة التنفيذية وحدها';
/**
 * The body of «إرسال للاعتماد» (`POST /sales/quotes/:id/submit`) and «نسخة جديدة» (`/revise`): a quote priced before
 * the rule — or refused and sent again — may carry a discount without a reason, and the reason is given here. Optional:
 * a quote that has its reason sends nothing.
 */
export const quoteDiscountReasonBodySchema = z.object({ discountReason: discountReasonSchema.optional() });

interface DiscountLine {
  discountPercentBp?: number | null;
  discountHalalas?: number | null;
}
/** A line asks for a discount when its percentage or its amount is above zero. */
export const lineHasDiscount = (l: DiscountLine): boolean =>
  (l.discountPercentBp ?? 0) > 0 || (l.discountHalalas ?? 0) > 0;
export const linesHaveDiscount = (lines: readonly DiscountLine[]): boolean => lines.some(lineHasDiscount);

/** The rule of a body that makes a quote (`POST /sales/quotes`, the direct sale): a discount needs its reason. */
export function requireDiscountReason(
  v: { lines: readonly DiscountLine[]; discountReason?: string },
  ctx: z.RefinementCtx,
): void {
  if (linesHaveDiscount(v.lines) && !v.discountReason?.trim())
    ctx.addIssue({ code: 'custom', path: ['discountReason'], message: DISCOUNT_REASON_REQUIRED_AR });
}

/**
 * Where a quote's discount stands, as «الخصم والاعتماد» shows it on the quote and on its request: `none` — no discount;
 * `draft` — not sent to the executive yet; `awaiting_executive`; `approved` (by whom and when); `cancelled`.
 */
export const DISCOUNT_APPROVAL_STATES = [
  'none',
  'draft',
  'awaiting_executive',
  'approved',
  'cancelled',
] as const;
export type DiscountApprovalState = (typeof DISCOUNT_APPROVAL_STATES)[number];
