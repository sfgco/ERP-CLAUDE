import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PRC_EVENT_AR } from '@eayni/shared';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Badge, Button } from '@/shared/ui';
import type { PrcLogRow } from './_data';

/** Small building blocks of the Procurement screens — phone-first, like every screen a department manager uses. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-slate-100 py-1.5 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-slate-900">{children}</span>
    </div>
  );
}
export function Attachments({ ids }: { ids: string[] }) {
  const { t } = useTranslation();
  if (!ids.length) return <p className="text-sm text-slate-500">{t('prc.common.noAttachments')}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((a, i) => (
        <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
          {t('prc.common.attachment', { n: i + 1 })}
        </Button>
      ))}
    </div>
  );
}
export interface Picked {
  attachmentId: string;
  fileName: string;
}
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
/** Procurement's own log of a request (append-only, PrcEvent): the label comes from the event type. */
export function EventList({ items }: { items: PrcLogRow[] }) {
  const { formatDateTime } = usePrefs();
  if (!items.length) return null;
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e, i) => (
        <li key={i} className="border-s-2 border-slate-200 ps-3">
          <div className="font-medium text-slate-800">
            {PRC_EVENT_AR[e.type] ?? e.type}
            {(e.from || e.to) && <span className="ms-2 text-xs font-normal text-slate-500">{[e.from, e.to].filter(Boolean).join(' ← ')}</span>}
          </div>
          <div className="text-xs text-slate-500">
            {e.byName} — {formatDateTime(e.at)}
          </div>
          {e.note && <div className="whitespace-pre-wrap text-slate-700">{e.note}</div>}
        </li>
      ))}
    </ol>
  );
}
/** The source's own log, as its port reads it. */
export function SourceLog({ items }: { items: { at: string; byName: string; labelAr: string; note: string }[] }) {
  const { formatDateTime } = usePrefs();
  if (!items.length) return null;
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e, i) => (
        <li key={i} className="border-s-2 border-slate-200 ps-3">
          <div className="font-medium text-slate-800">{e.labelAr}</div>
          <div className="text-xs text-slate-500">
            {e.byName} — {formatDateTime(e.at)}
          </div>
          {e.note && <div className="whitespace-pre-wrap text-slate-700">{e.note}</div>}
        </li>
      ))}
    </ol>
  );
}
/** «الأصناف المطلوبة»: description, quantity and unit, with the specifications under each line. */
export function ItemsList({ items }: { items: { description: string; quantity: number | null; unit: string; specifications?: string }[] }) {
  const { t } = useTranslation();
  if (!items.length) return <p className="text-sm text-slate-500">{t('prc.request.noItems')}</p>;
  return (
    <ol className="space-y-2">
      {items.map((it, i) => (
        <li key={i} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-medium text-slate-900">{it.description}</span>
            <span className="tabular text-slate-700">
              {it.quantity ?? '—'} {it.unit}
            </span>
          </div>
          {it.specifications && <div className="mt-1 whitespace-pre-wrap text-xs text-slate-600">{it.specifications}</div>}
        </li>
      ))}
    </ol>
  );
}
export function PriorityBadge({ priority, label }: { priority: string | null; label: string }) {
  if (!priority || priority === 'medium') return null;
  return <Badge tone={priority === 'urgent' ? 'red' : 'slate'}>{label}</Badge>;
}
