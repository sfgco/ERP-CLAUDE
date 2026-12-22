import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ZodTypeAny } from 'zod';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Spinner } from '@/shared/ui';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { STATUS_TONE, useGovMeta, type GovFile, type GovTaskRow } from './_data';
import { bannerAfter, keepUnfixed, snapshotOf } from './_form';

// ---- On a phone [CLAUDE.md golden rule 9; DECISIONS §46 M8] -----------------------------------------------------------
// Governance's and Business Development's screens (BD re-exports these): phone-only classes, nothing changes from `md` up.
/** A link or a small button outside running text and outside a table card: a 44px touch target on a phone (M2's). */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/** A checkbox or a switch row with its words: the row is 44px high on a phone (M2's). */
export const TAP_ROW = 'max-md:min-h-11';
/**
 * A card that only holds a list page's filters: on a phone it steps aside (no border, no padding), so the «تصفية»
 * button of `FilterBar` stands on the page as on the other list pages; from `md` up the card it always was (M2's).
 */
export const FILTER_CARD = 'max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0';
/**
 * A filter field without a visible label on the desktop row: in the phone's filter sheet its words show above it.
 * From `md` up the field alone, as it was (M2's `SheetLabel`).
 */
export function SheetLabel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-slate-700 md:hidden">{label}</span>
      {children}
    </label>
  );
}

/** A Governance refusal says why: the server's own Arabic words (the rule of every module since the IT walk). */
export function reason(e: unknown): string {
  return e instanceof ApiError && e.message ? e.message : errorMessage(e);
}

/** A record number: left to right, isolated from the Arabic around it, never cut across two lines. */
export function GovNumber({ value, to }: { value: string; to?: string }) {
  const cls = 'whitespace-nowrap font-mono';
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
export function When({ at }: { at: string | Date | null | undefined }) {
  const { formatDateTime } = usePrefs();
  if (!at) return <>—</>;
  return <bdi className="whitespace-nowrap">{formatDateTime(at)}</bdi>;
}
export function Day({ at }: { at: string | Date | null | undefined }) {
  const { formatDate } = usePrefs();
  if (!at) return <>—</>;
  return <bdi className="whitespace-nowrap">{formatDate(typeof at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T12:00:00+03:00` : at)}</bdi>;
}
export function StatusBadges({ r }: { r: Pick<GovTaskRow, 'status' | 'statusAr' | 'priority' | 'priorityAr'> }) {
  return (
    <span className="flex flex-wrap gap-1">
      {r.priority === 'urgent' && <Badge tone="red">{r.priorityAr}</Badge>}
      <Badge tone={STATUS_TONE[r.status]}>{r.statusAr}</Badge>
    </span>
  );
}
export function FileList({ files }: { files: GovFile[] }) {
  const { t } = useTranslation();
  if (!files.length) return <p className="text-sm text-slate-500">{t('gov.common.noFiles')}</p>;
  return (
    <ul className="space-y-1">
      {files.map((f, i) => (
        <li key={f.attachmentId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="min-w-0 break-words text-slate-800">{f.fileName || t('gov.common.file', { n: i + 1 })}</span>
          <Button variant="secondary" className="min-h-9 px-3 py-1 max-md:min-h-11" onClick={() => downloadAttachment(f.attachmentId)}>
            {t('gov.common.download')}
          </Button>
        </li>
      ))}
    </ul>
  );
}
/** The registers are Governance's and the executive's; anyone else reads the server's reason. */
export function ReaderOnly({ children }: { children: ReactNode }) {
  const meta = useGovMeta();
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.reader) return <Alert kind="warning">{meta.data?.noPlaceAr ?? ''}</Alert>;
  return <>{children}</>;
}

// ---- Refusals on a form (owner's walk 2026-12-09, point 4 — Legal's rule, DECISIONS §33 point 6) -------------------
/**
 * The field messages and the banner of a refused send: each message goes as soon as its field is fixed (checked with the
 * shared schema the API uses, plus `stillWrong` for a rule outside it), and the banner goes when no message is left.
 * `value` is what the form sends, keyed as the API names the fields.
 */
export function useGovRefusal(value: Record<string, unknown>, schema: ZodTypeAny | null, stillWrong?: (value: Record<string, unknown>) => string[]) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState('');
  const refusedWith = useRef<Record<string, string>>({});
  const refusedAt = useRef('');
  const key = JSON.stringify(value);
  useEffect(() => {
    if (!Object.keys(errors).length) {
      // A refusal that names no field goes with the first edit.
      if (refusal && key !== refusedAt.current) setRefusal('');
      return;
    }
    const left = keepUnfixed(errors, refusedWith.current, value, schema, stillWrong);
    if (Object.keys(left).length === Object.keys(errors).length) return;
    setErrors(left);
    // The banner follows the fields: the next one still wrong, or nothing [owner's approval 2026-12-09, point 1].
    setRefusal((r) => bannerAfter(r, left));
    // Re-checked when the form's values change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return {
    errors,
    refusal,
    refused: (e: unknown) => {
      const found = fieldErrorsFrom(e);
      refusedWith.current = snapshotOf(found, value);
      refusedAt.current = key;
      setErrors(found);
      setRefusal(reason(e));
    },
    clear: () => {
      setErrors({});
      setRefusal('');
    },
  };
}

/**
 * R13 «مقروء — تم الاطلاع» [DECISIONS §42 Q45, Q46]: who of the department's managers signed that they have seen a task,
 * a note or a corrective action, and the button for a manager who has not yet. Opening the page signs nothing.
 */
export function Acknowledgments({ acks, canAck, onAck, pending }: { acks: { nameAr: string; at: string }[]; canAck: boolean; onAck: () => void; pending?: boolean }) {
  const { t } = useTranslation();
  if (!acks.length && !canAck) return null;
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      {acks.map((a, i) => (
        <p key={i} className="text-slate-700">
          {t('gov.ack.by', { name: a.nameAr })} <When at={a.at} />
        </p>
      ))}
      {canAck && (
        <div className="flex flex-wrap items-center gap-2">
          <Button loading={pending} onClick={onAck}>
            {t('gov.ack.button')}
          </Button>
          <span className="text-xs text-slate-500">{t('gov.ack.hint')}</span>
        </div>
      )}
    </div>
  );
}
