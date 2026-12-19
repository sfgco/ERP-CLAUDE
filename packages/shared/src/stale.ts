import { z } from 'zod';

/**
 * «الطلبات الواقفة» [DECISIONS §45 Q6–Q9, Q26–Q28; INSIGHTS_PLAN §3.5]: a record in a non-final state whose state has not
 * changed for X business days (`insights.stale.businessDays`; Fri–Sat and the holidays skipped). While X is empty nothing
 * is stuck and the card is hidden. The rows are computed in the API (`apps/api/src/core/insights/stale.ts`).
 */
export interface StaleRow {
  /** The registered source, e.g. `sales_request`. */
  source: string;
  id: string;
  number: string;
  /** What the record is («طلب بيع حاويات», «تذكرة»). */
  typeAr: string;
  stateAr: string;
  /** When the record entered its state. */
  enteredAt: string;
  /** Whole business days since then. */
  businessDays: number;
  /** The person by name, or «غير مسند — <القسم>» (Q27). */
  responsibleAr: string;
  /** The department that holds it now (its dashboard counts it) and the one that owns it (Q8). */
  holder: string;
  /** The holder's name, for «عند <القسم>». */
  holderAr: string;
  owner: string;
  /** The record's page in the web app. */
  link: string;
}
export interface StaleAnswer {
  enabled: boolean;
  /** X, or null while the owner has not given it. */
  businessDays: number | null;
  /** Held by the department asked for (or by anyone, with no department) — the card's number. */
  count: number;
  /** Owned by the department asked for and held by another one, marked «عند <القسم>». */
  elsewhere: number;
  items: StaleRow[];
  page: number;
  limit: number;
  computedAt: string;
}
/** Governance's gathering: the same page, plus the count per holding department (Legal left out — Q9). */
export interface StaleGovernanceAnswer extends StaleAnswer {
  byDepartment: { code: string; nameAr: string; count: number }[];
}
export const STALE_PAGE = 50;
export const staleQuerySchema = z.object({
  department: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
});
