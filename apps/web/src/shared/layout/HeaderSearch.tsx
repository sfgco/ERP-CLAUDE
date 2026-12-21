import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Loader2, Search, X } from 'lucide-react';
import { get } from '@/lib/api';
import { queryErrorMessage } from '@/lib/errors';
import { numberResultLink, type NumberSearchResponse } from '@/lib/links';
import { cx } from '@/shared/ui';

/** Ask the server once; the chooser page receives the answer, so a search is never run (or audited) twice. */
export async function searchNumber(raw: string): Promise<NumberSearchResponse> {
  return get<NumberSearchResponse>(`/records/by-number?n=${encodeURIComponent(raw)}`);
}

/**
 * Search by document number in the top bar [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §3.1]. One result opens directly;
 * several open the chooser (`/search`); none says «لا توجد نتيجة لهذا الرقم» — the same answer whether the number does
 * not exist or the caller may not open it. On a phone the bar shows an icon that opens a full-width field over the page.
 * The field is left-to-right inside the RTL page, because numbers are.
 */
export function HeaderSearch() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const messageId = useId();
  const sheetInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sheet) sheetInput.current?.focus();
  }, [sheet]);

  const done = () => {
    setValue('');
    setMessage(null);
    setSheet(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const raw = value.trim();
    if (!raw || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = await searchNumber(raw);
      if (r.number === null) setMessage(t('search.needsPrefix'));
      else if (r.results.length === 0) setMessage(t('search.notFound'));
      else {
        const only = r.results.length === 1 ? numberResultLink(r.results[0]) : undefined;
        if (only) navigate(only);
        else navigate(`/search?n=${encodeURIComponent(raw)}`, { state: { search: r, raw } });
        done();
      }
    } catch (err) {
      setMessage(queryErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const field = (className: string, ref?: Ref<HTMLInputElement>) => (
    <input
      ref={ref}
      type="search"
      dir="ltr"
      autoCapitalize="characters"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      inputMode="text"
      enterKeyHint="search"
      value={value}
      onChange={(e) => {
        setValue(e.target.value);
        if (message) setMessage(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') done();
      }}
      placeholder={t('search.placeholder')}
      aria-label={t('search.open')}
      aria-describedby={message ? messageId : undefined}
      className={cx(
        'min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-end focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100',
        className,
      )}
    />
  );
  const icon = busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />;
  const note = message && (
    <p id={messageId} role="status" className="text-xs text-slate-600">
      {message}
    </p>
  );

  return (
    <>
      {/* Wide screens: the field in the bar. */}
      <form onSubmit={submit} role="search" className="relative hidden md:block">
        <div className="flex items-center gap-1">
          {field('w-56 lg:w-64')}
          <button
            type="submit"
            className="rounded-md p-2 text-slate-600 hover:bg-slate-100"
            aria-label={busy ? t('search.searching') : t('search.submit')}
          >
            {icon}
          </button>
        </div>
        {note && (
          <div className="absolute end-0 top-full z-40 mt-1 w-72 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-lg">
            {note}
          </div>
        )}
      </form>
      {/* Phones: an icon that opens a full-width field over the page; the bottom bar stays. */}
      <button
        type="button"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 md:hidden"
        onClick={() => setSheet(true)}
        aria-label={t('search.open')}
        aria-expanded={sheet}
      >
        <Search className="size-5" />
      </button>
      {sheet && (
        <div className="fixed inset-x-0 top-0 z-50 border-b border-slate-200 bg-white px-3 py-2 shadow-lg md:hidden">
          <form onSubmit={submit} role="search" className="flex items-center gap-2">
            {field('min-h-11 flex-1 py-2 text-base', sheetInput)}
            <button
              type="submit"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100"
              aria-label={busy ? t('search.searching') : t('search.submit')}
            >
              {icon}
            </button>
            <button
              type="button"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100"
              onClick={done}
              aria-label={t('search.close')}
            >
              <X className="size-5" />
            </button>
          </form>
          {note && <div className="px-1 pt-2">{note}</div>}
        </div>
      )}
    </>
  );
}
