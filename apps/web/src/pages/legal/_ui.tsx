import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { ZodTypeAny } from 'zod';
import { ApiError } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Table } from '@/shared/ui';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { TAP, TAP_BUTTON } from '../_phone';
import { DELIVERY_TONE, STATE_TONE, type LegalFile, type LegalRow } from './_data';
import { keepUnfixed, snapshotOf, splitNumbers } from './_form';

/** A Legal refusal says why: the server's own Arabic words, not a generic line (DECISIONS §33). */
export function reason(e: unknown): string {
  return e instanceof ApiError && e.message ? e.message : errorMessage(e);
}

// ---- Numbers, addresses and times inside Arabic lines (owner's walk 2026-12-07, points 3 and 4) ------------------
/** A request number: left to right, isolated from the Arabic around it, never cut across two lines. */
export function LegalNumber({ value, to, className = '' }: { value: string; to?: string; className?: string }) {
  const cls = `whitespace-nowrap font-mono ${className}`;
  return to ? (
    <Link to={to} className={`${cls} text-brand-700 hover:underline ${TAP}`}>
      <bdi dir="ltr">{value}</bdi>
    </Link>
  ) : (
    <bdi dir="ltr" className={cls}>
      {value}
    </bdi>
  );
}
/** A left-to-right piece (an email address, a list of addresses) isolated inside an Arabic line. */
export function Ltr({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={className}>
      {children}
    </bdi>
  );
}
/** The one date-time format of Legal (the calendar the user chose), isolated and on one line. */
export function When({ at }: { at: string | Date | null | undefined }) {
  const { formatDateTime } = usePrefs();
  if (!at) return <>—</>;
  return <bdi className="whitespace-nowrap">{formatDateTime(at)}</bdi>;
}
/** A date without its time (the «تاريخ …» columns), isolated and on one line. */
export function Day({ at }: { at: string | Date | null | undefined }) {
  const { formatDate } = usePrefs();
  if (!at) return <>—</>;
  return <bdi className="whitespace-nowrap">{formatDate(at)}</bdi>;
}
/** «النسخة n» as its own isolated piece of a line. */
export function VersionTag({ n }: { n: number }) {
  const { t } = useTranslation();
  return <bdi className="whitespace-nowrap">{t('legal.fields.versionN', { n })}</bdi>;
}
/** A text (a subject, a mail body) with every request number in it kept on one line. */
export function WithNumbers({ text }: { text: string }) {
  return (
    <>
      {splitNumbers(text).map((p, i) => (p.number ? <LegalNumber key={i} value={p.text} /> : <span key={i}>{p.text}</span>))}
    </>
  );
}
/**
 * A Legal table: it scrolls inside its card and never widens the page (the register preview pushed the whole page
 * sideways and cut its header). `w-0 min-w-full` gives the box no say in the layout's width while it fills its card.
 */
export function LegalTable(props: ComponentProps<typeof Table>) {
  return (
    <div className="w-0 min-w-full" data-legal-table>
      <Table {...props} />
    </div>
  );
}

// ---- Refusals on a form (owner's walk, point 6) ------------------------------------------------------------------
/**
 * The field messages and the banner of a refused send: each message goes as soon as its field becomes valid (checked
 * with the same shared schema the API uses), and the banner goes when no message is left.
 */
export function useLegalRefusal(schema: ZodTypeAny | null, value: Record<string, unknown>) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState('');
  const refusedWith = useRef<Record<string, string>>({});
  const key = JSON.stringify(value);
  useEffect(() => {
    if (!schema || !Object.keys(errors).length) return;
    const left = keepUnfixed(errors, refusedWith.current, value, schema);
    if (Object.keys(left).length === Object.keys(errors).length) return;
    setErrors(left);
    if (!Object.keys(left).length) setRefusal('');
    // Re-checked when the form's values change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return {
    errors,
    refusal,
    refused: (e: unknown) => {
      const found = fieldErrorsFrom(e);
      refusedWith.current = snapshotOf(found, value);
      setErrors(found);
      setRefusal(reason(e));
    },
    clearBanner: () => setRefusal(''),
    clear: () => {
      setErrors({});
      setRefusal('');
    },
  };
}

export function StateBadges({ r }: { r: Pick<LegalRow, 'state' | 'stateAr' | 'priority' | 'priorityAr'> }) {
  return (
    <span className="flex flex-wrap gap-1">
      {r.priority === 'urgent' && <Badge tone="red">{r.priorityAr}</Badge>}
      <Badge tone={STATE_TONE[r.state]}>{r.stateAr}</Badge>
    </span>
  );
}
export function DeliveryBadge({ delivery, label }: { delivery: string; label: string }) {
  return <Badge tone={DELIVERY_TONE[delivery] ?? 'slate'}>{label}</Badge>;
}

/** The files of a version, a mail or a reply, by name; each opens through the platform's files (audited download). */
export function FileList({ files }: { files: LegalFile[] }) {
  const { t } = useTranslation();
  if (!files.length) return <p className="text-sm text-slate-500">{t('legal.common.noFiles')}</p>;
  return (
    <ul className="space-y-1">
      {files.map((f, i) => (
        <li key={f.attachmentId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="min-w-0 break-words text-slate-800">{f.fileName || t('legal.common.file', { n: i + 1 })}</span>
          <Button variant="secondary" className={`min-h-9 px-3 py-1 ${TAP_BUTTON}`} onClick={() => downloadAttachment(f.attachmentId)}>
            {t('legal.common.download')}
          </Button>
        </li>
      ))}
    </ul>
  );
}
