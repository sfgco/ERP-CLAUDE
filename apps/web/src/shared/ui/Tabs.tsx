import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '@/shared/ui';

export interface TabItem<K extends string> {
  key: K;
  label: ReactNode;
}

/**
 * A row of tabs inside a page [DECISIONS §46 M1]. From the `md` width up it is the bar the pages drew by hand: the
 * tabs on a bottom line, the open one underlined. When the tabs do not fit, the row scrolls sideways inside itself and
 * never widens the page; the open tab is kept in view. On a phone each tab is 44px high. The arrow keys, Home and End
 * move between the tabs (right to left in this app).
 */
export function Tabs<K extends string>({
  items,
  value,
  onChange,
  label,
  className = 'mb-4',
}: {
  items: readonly TabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  /** The tab row's accessible name, when the page has more than one. */
  label?: string;
  /** Spacing around the row; `mb-4` as the hand-drawn bars had. */
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);

  // Scroll the row itself, never the page, so the open tab is fully visible.
  useEffect(() => {
    const row = list.current;
    const tab = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return;
    const r = row.getBoundingClientRect();
    const b = tab.getBoundingClientRect();
    const delta = b.left < r.left ? b.left - r.left : b.right > r.right ? b.right - r.right : 0;
    if (delta) row.scrollBy({ left: delta });
  }, [value]);

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = items.findIndex((x) => x.key === value);
    if (i < 0 || !items.length) return;
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const next = { ArrowLeft: rtl ? 1 : -1, ArrowRight: rtl ? -1 : 1 }[e.key as 'ArrowLeft' | 'ArrowRight'];
    let to: number | undefined;
    if (next) to = (i + next + items.length) % items.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = items.length - 1;
    if (to === undefined) return;
    e.preventDefault();
    onChange(items[to].key);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      onKeyDown={move}
      className={cx(
        'flex min-w-0 max-w-full gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 max-md:overscroll-x-contain',
        className,
      )}
    >
      {items.map((x) => {
        const on = x.key === value;
        return (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(x.key)}
            className={cx(
              'shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium max-md:min-h-11',
              on
                ? 'border-brand-700 text-brand-800'
                : 'border-transparent text-slate-600 hover:text-slate-900',
            )}
          >
            {x.label}
          </button>
        );
      })}
    </div>
  );
}
