import { useTranslation } from 'react-i18next';
import { isForbidden, queryErrorMessage } from '@/lib/errors';
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TdHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { ChevronDown, Loader2, X } from 'lucide-react';
import { PHONE_QUERY, cardLayout, isStatusLabel, rowPlan, textOf, type CardLayout } from './mobile';

export { activeFilterCount, cardLayout, rowPlan, PHONE_BELOW_PX } from './mobile';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-brand-700/50',
  secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50',
  ghost: 'text-slate-700 hover:bg-slate-100',
  danger: 'bg-red-600 text-white hover:bg-red-700',
};

export function Button({
  variant = 'primary',
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed min-h-11',
        variants[variant],
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/**
 * What a Field tells the control inside it (QA ERP-030): whether its value was refused, and the id of the message under
 * it (the error, or else the hint), so a screen reader announces both with the control.
 */
const FieldContext = createContext<{ invalid: boolean; describedBy?: string }>({ invalid: false });

/** The aria attributes a control takes from its Field, merged with its own. */
function useFieldAria(own: { invalid?: boolean; describedBy?: string }) {
  const field = useContext(FieldContext);
  const invalid = own.invalid ?? field.invalid;
  const describedBy = [own.describedBy, field.describedBy].filter(Boolean).join(' ') || undefined;
  return { invalid, aria: { 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy } };
}

/** The date and time types: on a phone their value reads left to right (styles.css `.ui-date`). */
const DATE_TYPES = new Set(['date', 'datetime-local', 'month', 'week', 'time']);

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }
>(function Input({ className, invalid: ownInvalid, ...rest }, ref) {
  const { invalid, aria } = useFieldAria({ invalid: ownInvalid, describedBy: rest['aria-describedby'] });
  return (
    <input
      ref={ref}
      {...rest}
      {...aria}
      className={cx(
        'w-full rounded-lg border bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 min-h-11',
        invalid ? 'border-red-400' : 'border-slate-300',
        !!rest.type && DATE_TYPES.has(rest.type) && 'ui-date',
        className,
      )}
    />
  );
});

/**
 * A date field [DECISIONS §46 M1]: the browser's own picker (`type="date"` by default, or `datetime-local`, `month`,
 * `time`), 44px high, its value left to right as most of the app's date fields already are; `min`, `max` and every other
 * attribute pass through. The calendar's Hijri toggle is not part of it.
 */
export const DateInput = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
    type?: 'date' | 'datetime-local' | 'month' | 'time';
    invalid?: boolean;
  }
>(function DateInput({ type = 'date', ...rest }, ref) {
  return <Input ref={ref} type={type} dir="ltr" {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...rest },
  ref,
) {
  const { invalid, aria } = useFieldAria({ describedBy: rest['aria-describedby'] });
  return (
    <select
      ref={ref}
      {...rest}
      {...aria}
      className={cx(
        'w-full rounded-lg border bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 min-h-11',
        invalid ? 'border-red-400' : 'border-slate-300',
        className,
      )}
    >
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    const { invalid, aria } = useFieldAria({ describedBy: rest['aria-describedby'] });
    return (
      <textarea
        ref={ref}
        {...rest}
        {...aria}
        className={cx(
          'w-full rounded-lg border bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500',
          invalid ? 'border-red-400' : 'border-slate-300',
          className,
        )}
      />
    );
  },
);

export function Field({
  label,
  error,
  hint,
  children,
  required,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
  required?: boolean;
}) {
  const id = useId();
  const messageId = error || hint ? `${id}-message` : undefined;
  // `ui-field`: a grid of fields is one column on a phone (styles.css, DECISIONS §46 M1).
  return (
    <label className="ui-field block space-y-1.5">
      <span className="text-sm font-medium text-slate-700">
        {label}
        {required && <span className="text-red-500 ms-1">*</span>}
      </span>
      <FieldContext.Provider value={{ invalid: !!error, describedBy: messageId }}>
        {children}
      </FieldContext.Provider>
      {hint && !error && (
        <span id={messageId} className="block text-xs text-slate-500">
          {hint}
        </span>
      )}
      {error && (
        <span id={messageId} className="block text-xs text-red-600">
          {error}
        </span>
      )}
    </label>
  );
}

export function Card({
  title,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('rounded-xl border border-slate-200 bg-white shadow-sm', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 max-md:flex-wrap">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  // On a phone the actions take their own row, each button or link growing to fill it; a badge keeps its size
  // (DECISIONS §46 M1).
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>a]:grow max-md:[&>button]:grow">
          {actions}
        </div>
      )}
    </div>
  );
}

export function Alert({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'error' | 'success' | 'warning';
  children: ReactNode;
}) {
  const styles = {
    info: 'bg-sky-50 text-sky-900 border-sky-200',
    error: 'bg-red-50 text-red-900 border-red-200',
    success: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    warning: 'bg-amber-50 text-amber-900 border-amber-200',
  }[kind];
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={cx('rounded-lg border px-3 py-2.5 text-sm', styles)}
    >
      {children}
    </div>
  );
}

export function Badge({
  children,
  tone = 'slate',
}: {
  children: ReactNode;
  tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';
}) {
  const t = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-100 text-emerald-800',
    red: 'bg-red-100 text-red-800',
    amber: 'bg-amber-100 text-amber-800',
    blue: 'bg-sky-100 text-sky-800',
    brand: 'bg-brand-100 text-brand-800',
  }[tone];
  return (
    <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', t)}>
      {children}
    </span>
  );
}

/**
 * A technical code shown beside its Arabic name on the system admin's screens (QA ADM-1, ADM-2 — owner 2026-12-24): small,
 * left to right, broken anywhere so a long code never widens a phone screen. `data-tech-code` tells the QA sweep the code
 * is shown on purpose.
 */
export function TechCode({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  /** The full value when the code shows a short form of it (a database id). */
  title?: string;
}) {
  return (
    <code
      dir="ltr"
      data-tech-code=""
      title={title}
      className={cx('break-all font-mono text-[11px] font-normal text-slate-500', className)}
    >
      {children}
    </code>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-slate-500">
      <Loader2 className="size-5 animate-spin" aria-hidden />
      {label && <span className="text-sm">{label}</span>}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center">
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

/** What a shared table tells its cells: the phone card's columns and the words of «عرض التفاصيل». */
const TableContext = createContext<{ layout: CardLayout; show: string; hide: string } | null>(null);

/** The classes of the shared table, of its cell, and of the cell that holds a row's «عرض التفاصيل» (styles.css). */
const TABLE_CARDS = 'ui-table';
const TD_CELL = 'ui-td';
const TOGGLE_CELL = 'ui-td-toggle';

/**
 * The shared table. From the `md` width up it is the table it always was. On a phone each row becomes a card
 * (styles.css `.ui-table`, DECISIONS §46 M1): the first titled column heads the card, the next ones show with their
 * labels, untitled and «إجراءات» columns (checkboxes, buttons) stay, and the rest open with «عرض التفاصيل». `primary`
 * names the titled columns a page wants on the card instead (by index in `head`); `cards={false}` keeps the sideways
 * scroll on a phone, for a matrix that a card cannot show.
 */
export function Table({
  head,
  children,
  primary,
  cards = true,
}: {
  head: ReactNode[];
  children: ReactNode;
  primary?: readonly number[];
  cards?: boolean;
}) {
  const { t } = useTranslation();
  const headRow = useRef<HTMLTableRowElement>(null);
  // A heading whose words come from inside a component (no text to read from `head`): its rendered text is used.
  const [rendered, setRendered] = useState<string[] | null>(null);
  const given = head.map(textOf);
  const labels = rendered ? given.map((l, i) => (l.trim() ? l : (rendered[i] ?? ''))) : given;
  const actionsLabel = t('common.actions');
  const status = t('common.status');
  const statusWord = t('table.statusWord');
  const signature = [...labels, primary?.join(','), actionsLabel, status, statusWord].join('\u0000');
  const show = t('table.showDetails');
  const hide = t('table.hideDetails');
  const ctx = useMemo(
    () => ({
      layout: cardLayout(labels, {
        primary,
        actionsLabel,
        isStatus: (l) => isStatusLabel(l, { status, word: statusWord }),
      }),
      show,
      hide,
    }),
    // The layout depends on the headings' text, not on the array's identity, which is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature, show, hide],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!cards || !headRow.current) return;
    const texts = Array.from(headRow.current.cells, (c) => c.textContent ?? '');
    const next = given.some((l, i) => !l.trim() && !!texts[i]?.trim()) ? texts : null;
    setRendered((prev) => (prev?.join('\u0000') === next?.join('\u0000') ? prev : next));
  });
  return (
    <div className={cards ? 'overflow-x-auto' : '-mx-4 overflow-x-auto sm:mx-0'}>
      <table className={cx('w-full min-w-[560px] text-sm', cards && TABLE_CARDS)}>
        <thead>
          <tr
            ref={headRow}
            className="border-b border-slate-200 text-start text-xs font-semibold uppercase tracking-wide text-slate-500"
          >
            {head.map((h, i) => (
              <th key={i} className="px-3 py-2 text-start font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {cards ? <TableContext.Provider value={ctx}>{children}</TableContext.Provider> : children}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A cell of the shared table. On a phone it finds its own column (after the cells before it, merged cells counted)
 * and marks itself for the card: its role and its label (`data-col`, `data-label`, set on the element, not by React).
 * The last cell the card shows (its heading or a primary column) also draws the row's «عرض التفاصيل» button, in a cell
 * of its own just after it that is never shown from the `md` width up; the button opens the row (`data-expanded` on the
 * `tr`) [DECISIONS §46 M1, M4].
 */
export function Td({ children, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  const ctx = useContext(TableContext);
  const ref = useRef<HTMLTableCellElement>(null);
  const [toggle, setToggle] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // Every render: a cell before this one may have come or gone. `setToggle` settles at once (the same value bails out).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const td = ref.current;
    const tr = td?.parentElement;
    // A cell of a table nested in a card's cell belongs to that table, not to this one.
    if (!ctx || !td || !tr || !td.closest('table')?.classList.contains(TABLE_CARDS)) return;
    const cells = Array.from(tr.children).filter(
      (c): c is HTMLTableCellElement =>
        (c.tagName === 'TD' || c.tagName === 'TH') && !c.classList.contains(TOGGLE_CELL),
    );
    const mine = rowPlan(
      cells.map((c) => ({ span: c.colSpan || 1, managed: c.classList.contains(TD_CELL) })),
      ctx.layout,
    )[cells.indexOf(td)];
    if (!mine) return;
    td.dataset.col = mine.role;
    if (mine.label) td.dataset.label = mine.label;
    else delete td.dataset.label;
    setToggle(mine.toggle);
  });

  useLayoutEffect(() => {
    if (!toggle) return;
    const tr = ref.current?.parentElement;
    tr?.toggleAttribute('data-expanded', expanded);
    return () => tr?.removeAttribute('data-expanded');
  }, [toggle, expanded]);

  return (
    <>
      <td
        ref={ref}
        {...rest}
        onClick={(e) => {
          rest.onClick?.(e);
          // On a phone a row's checkbox cell is a 44px target: a tap beside the box ticks it (DECISIONS §46 M1).
          const td = e.currentTarget;
          if (e.defaultPrevented || e.target !== td || td.dataset.col !== 'lead') return;
          if (!window.matchMedia?.(PHONE_QUERY).matches) return;
          const boxes = td.querySelectorAll<HTMLInputElement>('input[type="checkbox"], input[type="radio"]');
          if (boxes.length === 1 && !boxes[0].disabled) boxes[0].click();
        }}
        className={cx(TD_CELL, 'px-3 py-2.5 align-middle text-slate-800', className)}
      >
        {children}
      </td>
      {toggle && ctx && (
        <td className={TOGGLE_CELL}>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={(e) => {
              // A row may open its record on a click; this button only opens the card.
              e.stopPropagation();
              setExpanded((x) => !x);
            }}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg font-medium text-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            {expanded ? ctx.hide : ctx.show}
            <ChevronDown
              className={cx('size-4 transition-transform', expanded && 'rotate-180')}
              aria-hidden
            />
          </button>
        </td>
      )}
    </>
  );
}

/** Inside a dialog, FormActions sticks to the dialog's bottom; on a page, above the phone's bottom bar. */
const DialogContext = createContext(false);

/** The dialogs open now, innermost last: Escape closes only the innermost one. */
const openDialogs: symbol[] = [];

/**
 * A modal dialog. From the `md` width up it is the centred box it always was. On a phone it fills the screen
 * (DECISIONS §46 M1): a header with the title and a 44px «إغلاق», then the content, which scrolls; the safe areas of
 * the screen are kept clear. Escape closes it, as a click outside does.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const me = Symbol('dialog');
    openDialogs.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || openDialogs[openDialogs.length - 1] !== me) return;
      e.preventDefault();
      close.current();
    };
    document.addEventListener('keydown', onKey);
    // Into the dialog, unless a field inside already took the focus (autoFocus).
    if (panel.current && !panel.current.contains(document.activeElement))
      panel.current.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKey);
      openDialogs.splice(openDialogs.indexOf(me), 1);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-slate-900/40 p-0 md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="flex h-dvh w-full flex-col bg-white outline-none md:block md:h-auto md:max-h-[92dvh] md:max-w-lg md:overflow-y-auto md:rounded-2xl md:p-5 md:shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 ps-4 pe-2 pb-1 pt-[max(0.25rem,env(safe-area-inset-top))] md:mb-4 md:block md:border-0 md:p-0">
          <h2 className="min-w-0 flex-1 text-lg font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('actions.close')}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 md:hidden"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 md:contents">
          <DialogContext.Provider value={true}>{children}</DialogContext.Provider>
        </div>
      </div>
    </div>
  );
}

/**
 * A form's buttons (save, cancel) [DECISIONS §46 M1]. From the `md` width up the row it always was, at the end. On a
 * phone a bar fixed at the bottom while the form scrolls — of the dialog, or of the page above its bottom bar — with
 * the buttons sharing its width.
 */
export function FormActions({ children, className }: { children: ReactNode; className?: string }) {
  const inDialog = useContext(DialogContext);
  return (
    <div
      className={cx(
        'ui-form-actions flex justify-end gap-2',
        inDialog ? 'ui-form-actions-dialog' : 'ui-form-actions-page',
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Failed-query state (review C19): says "no permission" / "not found" / "error" instead of "no data", with a retry —
 * except after a refusal (403), which a retry does not change (QA ERP-020).
 */
export function QueryError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <Alert kind="error">{queryErrorMessage(error)}</Alert>
      {onRetry && !isForbidden(error) && (
        <Button variant="secondary" onClick={onRetry}>
          {t('actions.retry')}
        </Button>
      )}
    </div>
  );
}
