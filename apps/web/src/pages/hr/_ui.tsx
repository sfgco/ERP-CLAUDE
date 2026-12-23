/**
 * Phone-only class helpers of the Human Resources screens [CLAUDE.md golden rule 9; HR §3.4; DECISIONS §46 M5]: every
 * class is `max-md:`, so nothing changes from the `md` width (768px) up. The same helpers as Operations' (M2).
 */

/**
 * A link or a small button outside running text («رجوع», a record's name, «إضافة بند»): a 44px touch target on a
 * phone.
 */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/** A lone checkbox or an icon button (the org chart's fold arrow): a 44px square on a phone. */
export const TAP_BOX = 'max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center';
/** A checkbox with its words on one line: the label is 44px high on a phone. */
export const TAP_ROW = 'max-md:min-h-11';
/**
 * A pressed-or-not button of a small switch row («هذا الشهر», «العقود», «٣٠ يوماً»): 44px high on a phone, a little
 * wider apart; from `md` up the row it always was.
 */
export const TAP_PILL = 'max-md:min-h-11 max-md:px-3.5';
/**
 * A card that only holds a list page's filters: on a phone it steps aside (no border, no padding), so the «تصفية»
 * button of `FilterBar` stands on the page; from `md` up the card it always was.
 */
export const FILTER_CARD = 'max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0';
/** A long value that has no space to wrap at (an e-mail, an IBAN, a number): it breaks inside the line on a phone. */
export const WRAP_ANY = 'max-md:min-w-0 max-md:[overflow-wrap:anywhere]';
