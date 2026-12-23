/** Small phone helpers of the IT screens [CLAUDE.md golden rule 9; DECISIONS §46 M7], the same as Operations' (M2). */

/**
 * A link or a small button outside running text (a record number, «فتح السجل الأصلي»): a 44px touch target on a phone,
 * as it was from the `md` width up.
 */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/** A checkbox with its words on one line: the label is 44px high on a phone; nothing changes from `md` up. */
export const TAP_ROW = 'max-md:min-h-11';
/**
 * A card that only holds a list page's filters: on a phone it steps aside (no border, no padding), so the «تصفية»
 * button of `FilterBar` stands on the page as on the other list pages; from `md` up the card it always was.
 */
export const FILTER_CARD = 'max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0';
