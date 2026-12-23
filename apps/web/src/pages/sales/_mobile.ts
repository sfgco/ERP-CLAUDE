/**
 * Phone classes of the Sales screens [CLAUDE.md golden rule 9; SAL §16; DECISIONS §46 M4]. Every one is `max-md:`
 * only: from the `md` width up the screens are what they were. The names are the ones Operations uses (M2).
 */

/** A link or a small button outside running text (a record number, «تعديل», «عرض الكل»): a 44px target on a phone. */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/**
 * A link of several lines in a list row (a record's number, type and dates): a 44px block on a phone, its lines
 * centred in it.
 */
export const TAP_BLOCK = 'max-md:block max-md:min-h-11 max-md:content-center';
/** A lone checkbox (a row's): its label is a 44px square on a phone. */
export const TAP_BOX = 'max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center';
/** A checkbox with its words on one line: the label is 44px high on a phone. */
export const TAP_ROW = 'max-md:min-h-11';
/** A small button or switch that has its own height class (`min-h-8`, `min-h-9`, `min-h-10`): 44px on a phone. */
export const TAP_H = 'max-md:min-h-11';
/**
 * A small switch between two or three views of a list («القسم / المسندون إليّ», «لوحة مراحل / جدول»): on a phone the
 * box takes the row and reads at the body's size, and each option is a 44px target sharing its width. The few switches of Sales keep these
 * local classes; there is no second switch component (DECISIONS §46 M4).
 */
export const SWITCH_BOX = 'max-md:w-full max-md:text-sm';
export const SWITCH = 'max-md:min-h-11 max-md:flex-1 max-md:px-3.5';
