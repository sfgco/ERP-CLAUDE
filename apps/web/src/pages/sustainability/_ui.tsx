import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Button } from '@/shared/ui';
import type { LogRow } from './_data';

/** Small building blocks shared by the Sustainability screens. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-slate-100 py-1.5 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-slate-900">{children}</span>
    </div>
  );
}

export function Attachments({ ids, labelKey = 'sus.common.attachment' }: { ids: string[]; labelKey?: string }) {
  const { t } = useTranslation();
  if (!ids.length) return <p className="text-xs text-slate-500">{t('sus.common.noAttachments')}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((a, i) => (
        <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
          {t(labelKey, { n: i + 1 })}
        </Button>
      ))}
    </div>
  );
}

export function LogList({ items }: { items: LogRow[] }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e) => (
        <li key={e._id} className="rounded-lg border border-slate-100 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-800">
              {t(`sus.log.${e.type}`, { defaultValue: e.type })}
              {e.to && e.from && e.from !== e.to && <span className="font-normal text-slate-600">{` — ${e.from} ← ${e.to}`}</span>}
            </span>
            <span className="text-xs text-slate-500 tabular">{formatDateTime(e.at)}</span>
          </div>
          <div className="text-xs text-slate-500">
            {e.byName}
            {e.note && ` — ${e.note}`}
          </div>
        </li>
      ))}
    </ol>
  );
}

export interface Picked {
  attachmentId: string;
  fileName: string;
}
/** Upload several files and keep their names in view. */
export function FilesInput({ files, onChange, label }: { files: Picked[]; onChange: (next: Picked[]) => void; label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <FileUploader label={label} onUploaded={(a) => onChange([...files, a])} />
      {files.map((x) => (
        <div key={x.attachmentId} className="flex items-center justify-between gap-2 text-xs text-slate-600">
          <span className="min-w-0 truncate">{x.fileName}</span>
          <button type="button" className="shrink-0 text-red-700 hover:underline" onClick={() => onChange(files.filter((f) => f.attachmentId !== x.attachmentId))}>
            {t('actions.remove')}
          </button>
        </div>
      ))}
    </div>
  );
}
export const useFiles = () => useState<Picked[]>([]);

/** Phone-friendly list card used instead of a table below the `sm` breakpoint. */
export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'red' | 'amber' }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-bold tabular ${tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : ''}`}>{value}</div>
    </div>
  );
}
