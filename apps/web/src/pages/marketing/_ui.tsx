/**
 * The phone classes of the Marketing screens [CLAUDE.md golden rule 9; DECISIONS §46 M6]. Each is a `max-md:` class
 * only: below the `md` width (a phone) a link, a small button or a checkbox row is a 44px touch target; from `md` up
 * nothing changes. The same helpers as Operations' and Sustainability's (M2, M6).
 */

/** A link or a small button outside running text (a project's name, «الكل», a record number): 44 by 44 at least. */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/**
 * A link cut to one line with an ellipsis (`truncate`), a list's title: a block 44px high on a phone, so the ellipsis
 * still shows (a flex box would drop it).
 */
export const TAP_LINE = 'max-md:block max-md:py-3';
/** A checkbox, a chip or a row button with its words on one line: 44px high. */
export const TAP_ROW = 'max-md:min-h-11';
/** A small toggle button in a row («يوم / أسبوع / شهر»): 44px high, a little wider. */
export const TAP_TOGGLE = 'max-md:min-h-11 max-md:px-3.5';
