import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal, X } from 'lucide-react';
import { Button, cx } from '@/shared/ui';
import { PHONE_QUERY } from './mobile';

/**
 * A list page's filters [DECISIONS §46 M1]. From the `md` width up the fields stay where the page put them, in the
 * element and classes it gives (`as`, `className`) — nothing changes there. On a phone they fold behind one «تصفية»
 * button that says how many filters are set (`active`, see `activeFilterCount`), and open as a sheet from the bottom;
 * «عرض النتائج», Escape, a tap outside or a search (a `form`'s submit) close it, and the focus goes back to «تصفية».
 * The sheet also closes when the screen grows to the `md` width (a phone turned, a window widened), so the desktop row
 * never keeps the sheet's dialog role. The fields are drawn once, so their state is the same on both.
 */
export function FilterBar({
  children,
  className,
  active = 0,
  onClear,
  as = 'div',
  onSubmit,
}: {
  children: ReactNode;
  /** The classes of the fields' row, as the page had them (its grid or flex, its margin). */
  className?: string;
  /** How many filters are set: the badge on the phone's button. */
  active?: number;
  /** Clears every filter: a «مسح التصفية» button beside «تصفية» on a phone while one is set. */
  onClear?: () => void;
  /** `form` when the fields submit (a search box); the sheet closes on submit. */
  as?: 'div' | 'form';
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const sheet = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (!open) {
      // Back to «تصفية» when the sheet closes — on a phone only: from the `md` width up the button is not shown.
      if (wasOpen.current && window.matchMedia?.(PHONE_QUERY).matches)
        trigger.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const phone = window.matchMedia?.(PHONE_QUERY);
    const onWidth = () => {
      if (!phone?.matches) setOpen(false);
    };
    phone?.addEventListener?.('change', onWidth);
    if (phone && !phone.matches) setOpen(false);
    else sheet.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKey);
      phone?.removeEventListener?.('change', onWidth);
    };
  }, [open]);

  const body = (
    <>
      <div className="ui-filter-bar-head flex items-center justify-between gap-2 py-2 md:hidden">
        <h2 className="text-base font-semibold text-slate-900">{t('filters.title')}</h2>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label={t('actions.close')}
          className="inline-flex size-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      {children}
      <div className="ui-filter-bar-foot pt-3 md:hidden">
        <Button type="button" className="w-full" onClick={() => setOpen(false)}>
          {t('filters.show')}
        </Button>
      </div>
    </>
  );
  const shared = {
    id,
    className: cx(className, 'ui-filter-bar', open && 'ui-filter-bar-open'),
    role: open ? 'dialog' : undefined,
    'aria-modal': open || undefined,
    'aria-label': open ? t('filters.title') : undefined,
    tabIndex: open ? -1 : undefined,
  } as const;

  return (
    <>
      <div ref={trigger} className="mb-3 flex flex-wrap items-center gap-2 md:hidden">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          aria-controls={id}
        >
          <SlidersHorizontal className="size-4" aria-hidden />
          {t('filters.open')}
          {active > 0 && (
            <span className="min-w-5 rounded-full bg-brand-700 px-1.5 text-center text-xs leading-5 text-white">
              {active}
            </span>
          )}
        </Button>
        {active > 0 && onClear && (
          <Button type="button" variant="ghost" onClick={onClear}>
            {t('filters.clear')}
          </Button>
        )}
      </div>
      {open && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 md:hidden"
          onClick={() => setOpen(false)}
          aria-hidden
        />
      )}
      {as === 'form' ? (
        <form
          {...shared}
          ref={(el) => {
            sheet.current = el;
          }}
          onSubmit={(e) => {
            onSubmit?.(e);
            setOpen(false);
          }}
        >
          {body}
        </form>
      ) : (
        <div
          {...shared}
          ref={(el) => {
            sheet.current = el;
          }}
        >
          {body}
        </div>
      )}
    </>
  );
}
