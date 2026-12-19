/**
 * OR9 [OPS §2.2, §8.2; DECISIONS §44 Q38 (c)]: where each scrap request sits on «خدمة بيع السكراب» — one place per state.
 */
/** Steps of OPS §2.2 as the Sales scrap workflow names them, in order. */
export const STEPS: { key: string; states: string[] }[] = [
  {
    key: 'inspection',
    states: ['ops_new', 'ops_review', 'ops_scheduled', 'ops_in_progress', 'ops_postponed'],
  },
  { key: 'price', states: ['assessed'] },
  { key: 'pickup', states: ['price_agreed', 'pickup_scheduled'] },
  { key: 'collected', states: ['collected'] },
];
/**
 * OR9 (Q38 (c)): «المتابعة المالية» — past «تم الاستلام», the Finance stage of SAL §6.1, a purchase's approval and
 * «تم التحويل» (DECISIONS §30 Q8), as Sales' port names them (`scrapMoney`); every other state is a closed one
 * (closed by Sales, or cancelled / refused by Operations), so each request has one place.
 */
export const MONEY_STATES = new Set([
  'at_finance',
  'finance_needs_info',
  'finance_rejected',
  'transfer_approved',
  'transferred',
]);
export type ScrapPlace = 'inspection' | 'price' | 'pickup' | 'collected' | 'money' | 'closed';
/** The one place of a scrap request on the board, by its state: a step, «المتابعة المالية», or the closed ones. */
export function scrapPlace(state: string): ScrapPlace {
  const step = STEPS.find((s) => s.states.includes(state));
  if (step) return step.key as ScrapPlace;
  return MONEY_STATES.has(state) ? 'money' : 'closed';
}
