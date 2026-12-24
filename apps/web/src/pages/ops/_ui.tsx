import { useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { isoDatesInText } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { useCanOpen } from '@/shared/layout/guards';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Badge, Button, Input, Select } from '@/shared/ui';
import { PHASE_TONE, jobPath, kg, type JobCard, type LogRow, type OpsMeta } from './_data';

/** Small building blocks shared by the Operations screens (phone-first: OPS §7 «واجهة متوافقة مع الكمبيوتر والجوال»). */

/**
 * A link or a small button outside running text (a record number, «فتح», «حذف»): a 44px touch target on a phone, as it
 * was from the `md` width up [CLAUDE.md golden rule 9; DECISIONS §46 M2].
 */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/** A lone checkbox (a table row's): its label is a 44px square on a phone; nothing changes from `md` up (M2). */
export const TAP_BOX = 'max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center';
/** A checkbox with its words on one line: the label is 44px high on a phone (M2). */
export const TAP_ROW = 'max-md:min-h-11';
/**
 * A card that only holds a list page's filters: on a phone it steps aside (no border, no padding), so the «تصفية»
 * button of `FilterBar` stands on the page as on the other list pages; from `md` up the card it always was (M2).
 */
export const FILTER_CARD = 'max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0';
/**
 * A filter field that has no visible label on the desktop row (a date range): in the phone's filter sheet its words
 * show above it, so two date boxes are told apart. From `md` up the field alone, as it was (M2).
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
export function Stat({ label, value, tone, footer }: { label: string; value: ReactNode; tone?: 'red' | 'amber'; footer?: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-bold tabular ${tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : ''}`}>{value}</div>
      {footer}
    </div>
  );
}
export function Attachments({ ids }: { ids: string[] }) {
  const { t } = useTranslation();
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((a, i) => (
        <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
          {t('ops.common.attachment', { n: i + 1 })}
        </Button>
      ))}
    </div>
  );
}
export interface Picked {
  attachmentId: string;
  fileName: string;
}
export function FilesInput({
  files,
  onChange,
  label,
  camera,
  imagesOnly,
  multiple,
}: {
  files: Picked[];
  onChange: (next: Picked[]) => void;
  label?: string;
  camera?: boolean;
  /** Image files only: the picker offers images, and the camera on a phone, and refuses any other file. */
  imagesOnly?: boolean;
  multiple?: boolean;
}) {
  const { t } = useTranslation();
  // Several files picked at once arrive one by one: each is added to the list as it stands, not to the list of the render.
  const latest = useRef(files);
  latest.current = files;
  return (
    <div className="space-y-1">
      <FileUploader
        label={label}
        camera={camera}
        imagesOnly={imagesOnly}
        multiple={multiple}
        onUploaded={(a) => {
          latest.current = [...latest.current, a];
          onChange(latest.current);
        }}
      />
      {files.map((x) => (
        <div key={x.attachmentId} className="flex items-center justify-between gap-2 text-xs text-slate-600">
          <span className="min-w-0 truncate">{x.fileName}</span>
          <button type="button" className={`shrink-0 text-red-700 hover:underline ${TAP}`} onClick={() => onChange(files.filter((f) => f.attachmentId !== x.attachmentId))}>
            {t('actions.remove')}
          </button>
        </div>
      ))}
    </div>
  );
}
/**
 * DECISIONS §52 و: a result's photos (image files, several at once) under a heading. A group, not a `<label>`: a tap on
 * the heading opens no camera on a phone; the picker's own buttons do.
 */
export function PhotosGroup({
  label,
  required,
  error,
  hint,
  files,
  onChange,
}: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  files: Picked[];
  onChange: (next: Picked[]) => void;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="space-y-1.5">
      <div id={id} className="text-sm font-medium text-slate-700">
        {label}
        {required && <span className="text-red-500 ms-1">*</span>}
      </div>
      <FilesInput files={files} onChange={onChange} imagesOnly multiple />
      {error ? <div className="text-xs text-red-600">{error}</div> : hint && <div className="text-xs text-slate-500">{hint}</div>}
    </div>
  );
}
export function LogList({ items }: { items: LogRow[] }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  if (!items.length) return null;
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e, i) => {
        // A date in an older row's text is shown in the reader's format; the rows themselves are never rewritten (QA-e SUS-2).
        const note = [e.note && isoDatesInText(e.note, formatDateTime), e.scheduledAt ? t('common.appointmentAt', { at: formatDateTime(e.scheduledAt) }) : ''].filter(Boolean).join(' — ');
        return (
          <li key={i} className="border-s-2 border-slate-200 ps-3">
            <div className="font-medium text-slate-800">{e.labelAr}</div>
            <div className="text-xs text-slate-500">
              {e.byName} — {formatDateTime(e.at)}
            </div>
            {note && <div className="text-slate-700">{note}</div>}
          </li>
        );
      })}
    </ol>
  );
}
/**
 * One intake row as a phone-friendly card. It opens the request for Operations' readers only; field staff read their
 * jobs here and work them from their visits (QA-c OPS-2 [OPS §7]).
 */
export function JobItem({ j }: { j: JobCard }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const canOpen = useCanOpen();
  const body = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-sm" dir="ltr">
          {j.number}
        </span>
        <span className="flex flex-wrap gap-1">
          <Badge tone={PHASE_TONE[j.phase] ?? 'slate'}>{j.stateAr}</Badge>
          {j.late && <Badge tone="red">{t('ops.jobs.late')}</Badge>}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
        {j.beneficiaryName || '—'}
        {j.customerKind && <Badge>{t(`ops.jobs.kinds.${j.customerKind}`)}</Badge>}
      </div>
      <div className="text-xs text-slate-500">
        {j.departmentAr} — {j.serviceAr}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-600">
        {(j.region || j.city) && <span>{[j.region, j.city].filter(Boolean).join(' — ')}</span>}
        <span>
          {t('ops.jobs.referredAt')}: {formatDate(j.referredAt)}
        </span>
        {j.assigneeName && (
          <span>
            {t('ops.jobs.assignee')}: {j.assigneeName}
          </span>
        )}
      </div>
    </>
  );
  return canOpen(jobPath(j)) ? (
    <Link to={jobPath(j)} className="block rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
      {body}
    </Link>
  ) : (
    <div className="block rounded-lg border border-slate-200 p-3">{body}</div>
  );
}

/** «الأوزان المستلمة» (lines per material, whole kilograms). */
export function WeightLines({ meta, lines, onChange }: { meta: Pick<OpsMeta, 'materials'> | undefined; lines: Record<string, string>; onChange: (next: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const [extra, setExtra] = useState('');
  const name = (code: string) => meta?.materials?.find((m) => m.code === code)?.nameAr ?? code;
  const others = meta?.materials?.filter((m) => m.active && !(m.code in lines)) ?? [];
  const total = Object.values(lines).reduce((s, v) => s + (Number(v) || 0), 0);
  return (
    <div className="space-y-2">
      {Object.keys(lines).map((code) => (
        <div key={code} className="flex items-center gap-2">
          <span className="w-28 shrink-0 text-sm">{name(code)}</span>
          <Input type="number" dir="ltr" inputMode="numeric" min="0" step="1" placeholder={t('ops.units.kg')} value={lines[code]} onChange={(e) => onChange({ ...lines, [code]: e.target.value })} />
        </div>
      ))}
      {others.length > 0 && (
        <div className="flex gap-2">
          <Select value={extra} onChange={(e) => setExtra(e.target.value)} aria-label={t('ops.weights.addMaterial')}>
            <option value="">{t('ops.weights.addMaterial')}</option>
            {others.map((m) => (
              <option key={m.code} value={m.code}>
                {m.nameAr}
              </option>
            ))}
          </Select>
          <Button variant="secondary" disabled={!extra} onClick={() => (onChange({ ...lines, [extra]: '' }), setExtra(''))}>
            {t('actions.create')}
          </Button>
        </div>
      )}
      <p className="text-sm text-slate-600">
        {t('ops.weights.total')}: <span className="font-semibold tabular">{kg(total)}</span>
      </p>
    </div>
  );
}
export const toLines = (lines: Record<string, string>) =>
  Object.entries(lines)
    .filter(([, v]) => Number(v) > 0)
    .map(([materialCode, v]) => ({ materialCode, weightKg: Number(v) }));
