import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/lib/preferences';
import { Alert, Button, Dialog, Field, FormActions, Input, Textarea } from '@/shared/ui';
import { fromHalalas, sar, toHalalas, type DuplicateMatch, type FinLogRow } from './_data';

/** Small building blocks of the Finance screens — phone-first, like every screen a department manager uses [FIN §16]. */

/**
 * Phone-only class helpers [CLAUDE.md golden rule 9; DECISIONS §46 M5]: every class is `max-md:`, so nothing changes from
 * the `md` width (768px) up. A link or a small button outside running text (a record number, «فتح», «حذف»): a 44px
 * touch target on a phone.
 */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/** A checkbox with its words on one line: the label is 44px high on a phone (M5). */
export const TAP_ROW = 'max-md:min-h-11';
/** A dashboard line that opens its list (a card's part): 44px high on a phone, its content centred (M5). */
export const TAP_LINE = 'max-md:flex max-md:min-h-11 max-md:flex-col max-md:justify-center';
/**
 * A filter field with no visible label on the desktop row (a date of a range): in the phone's filter sheet its words
 * show above it, so «من» and «إلى» are told apart — Operations' `SheetLabel` (M2). From `md` up the field alone.
 */
export function SheetLabel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-slate-700 md:hidden">{label}</span>
      {children}
    </label>
  );
}
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-slate-100 py-1.5 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-slate-900">{children}</span>
    </div>
  );
}
export function Money({ halalas, strong }: { halalas?: number | null; strong?: boolean }) {
  const { t } = useTranslation();
  return (
    <span className={`tabular ${strong ? 'font-semibold' : ''}`} dir="ltr">
      {sar(halalas)}
      {typeof halalas === 'number' && <span className="ms-1 text-xs text-slate-500">{t('common.currency')}</span>}
    </span>
  );
}
/** An amount typed in riyals and kept in halalas; `null` while the box is empty or not a number. */
export function MoneyInput({ value, onChange, invalid, disabled }: { value: number | null; onChange: (next: number | null) => void; invalid?: boolean; disabled?: boolean }) {
  const [text, setText] = useState(fromHalalas(value));
  const [seen, setSeen] = useState(value);
  // The parent changed the amount (a computed VAT, a loaded draft): show it.
  if (value !== seen) {
    setSeen(value);
    if (toHalalas(text) !== value) setText(fromHalalas(value));
  }
  return (
    <Input
      dir="ltr"
      inputMode="decimal"
      disabled={disabled}
      invalid={invalid}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const next = toHalalas(e.target.value);
        setSeen(next);
        onChange(next);
      }}
    />
  );
}
export function LogList({ items }: { items: FinLogRow[] }) {
  const { formatDateTime } = usePrefs();
  if (!items.length) return null;
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e, i) => (
        <li key={i} className="border-s-2 border-slate-200 ps-3">
          <div className="font-medium text-slate-800">
            {e.labelAr}
            {e.toStateAr && <span className="ms-2 text-xs font-normal text-slate-500">{e.toStateAr}</span>}
          </div>
          <div className="text-xs text-slate-500">
            {e.byName} — {formatDateTime(e.at)}
          </div>
          {e.note && <div className="text-slate-700">{e.note}</div>}
        </li>
      ))}
    </ol>
  );
}
/** A dialog that asks for one sentence (a reason) before an action. */
export function ReasonDialog({ open, title, label, hint, confirm, loading, error, onClose, onSubmit, children }: { open: boolean; title: string; label: string; hint?: string; confirm: string; loading?: boolean; error?: string; onClose: () => void; onSubmit: (reason: string) => void; children?: ReactNode }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(reason.trim());
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        {children}
        <Field label={label} hint={hint} required>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} required />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={loading} disabled={reason.trim().length < 2}>
            {confirm}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
/** «نفس المورد ونفس المبلغ» [FIN §13]: the requests the warning is about. */
export function MatchList({ matches }: { matches: DuplicateMatch[] }) {
  const { formatDate } = usePrefs();
  return (
    <ul className="space-y-1 text-sm">
      {matches.map((m) => (
        <li key={m._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
          <span className="font-mono text-xs" dir="ltr">
            {m.number}
          </span>
          <span dir="ltr">{m.supplierInvoiceNumber}</span>
          <span className="text-xs text-slate-600">{m.invoiceDate ? formatDate(m.invoiceDate) : '—'}</span>
          <Money halalas={m.totalHalalas} />
        </li>
      ))}
    </ul>
  );
}
