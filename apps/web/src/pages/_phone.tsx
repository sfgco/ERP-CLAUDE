import type { ReactNode } from 'react';

/**
 * The phone helpers of the pages outside a department's own folder (M9: the profile, the team board, the department
 * financial requests, employee reports, discussions, insights, sign-in and the administration) [CLAUDE.md golden rule 9;
 * DECISIONS §46 M9]. They are the same classes Operations' `_ui` has since M2; every one is `max-md:` only, so nothing
 * changes from the `md` width up.
 */

/** A link or a small button outside running text (a record number, «رجوع», «فتح»): a 44px touch target on a phone. */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/** A button whose own classes make it smaller than 44px (`min-h-9`, `py-1`): 44px high on a phone. */
export const TAP_BUTTON = 'max-md:min-h-11';
/**
 * A card that only holds a list page's filters: on a phone it steps aside (no border, no padding), so the «تصفية»
 * button of `FilterBar` stands on the page as on the other list pages; from `md` up the card it always was.
 */
export const FILTER_CARD = 'max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0';
/**
 * A filter field with no visible label on the desktop row (a date of a range): in the phone's filter sheet its words
 * show above it, so the two date boxes are told apart. From `md` up the field alone, as it was.
 */
export function SheetLabel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-slate-700 md:hidden">{label}</span>
      {children}
    </label>
  );
}
