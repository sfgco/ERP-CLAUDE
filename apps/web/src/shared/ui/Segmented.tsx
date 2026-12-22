import { useEffect, useRef, type ReactNode } from 'react';
import { cx } from '@/shared/ui';

export interface SegmentedItem<K extends string> {
  key: K;
  label: ReactNode;
}

/**
 * A small switch between a few views of the same page — «يوم / أسبوع / شهر», «لوحة / جدول», «هذا الشهر / آخر 30 يوماً»
 * [DECISIONS §46 M3]. From the `md` width up it is the box the pages drew by hand: the options side by side in a thin
 * border, the chosen one filled. On a phone each option is a 44px target. The options are buttons in a named group,
 * the chosen one `aria-pressed` — one of them is always chosen. When the options do not fit a phone's width, the box
 * scrolls sideways inside itself and never widens the page; the chosen option is kept in view, as `Tabs` does.
 */
export function Segmented<K extends string>({
  items,
  value,
  onChange,
  label,
  className,
}: {
  items: readonly SegmentedItem<K>[];
  value: K;
  onChange: (key: K) => void;
  /** The group's accessible name («طريقة العرض»). */
  label?: string;
  /** Classes added to the box (its margin, or `grow` to fill a row). */
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);

  // Scroll the box itself, never the page, so the chosen option is fully visible (the same as `Tabs`).
  useEffect(() => {
    const row = box.current;
    const chosen = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chosen || row.scrollWidth <= row.clientWidth) return;
    const r = row.getBoundingClientRect();
    const b = chosen.getBoundingClientRect();
    const delta = b.left < r.left ? b.left - r.left : b.right > r.right ? b.right - r.right : 0;
    if (delta) row.scrollBy({ left: delta });
  }, [value]);

  return (
    <div
      ref={box}
      role="group"
      aria-label={label}
      // The text size sits on the box: the global `button { font: inherit }` outranks a button's own classes.
      // On a phone a row of many options scrolls inside the box, never the page.
      className={cx(
        'flex rounded-lg border border-slate-200 p-0.5 text-xs max-md:min-w-0 max-md:max-w-full max-md:overflow-x-auto max-md:text-sm',
        className,
      )}
    >
      {items.map((x) => {
        const on = x.key === value;
        return (
          <button
            key={x.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(x.key)}
            className={cx(
              'rounded-md px-2.5 py-1.5 max-md:min-h-11 max-md:flex-1 max-md:shrink-0 max-md:whitespace-nowrap max-md:px-3.5',
              on ? 'bg-brand-700 text-white' : 'text-slate-600',
            )}
          >
            {x.label}
          </button>
        );
      })}
    </div>
  );
}
