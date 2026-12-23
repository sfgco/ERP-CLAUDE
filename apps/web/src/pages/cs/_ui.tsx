import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Badge, Button } from '@/shared/ui';
import { PRIORITY_TONE, STATE_TONE, overdueOf, type ConversationCard, type LogRow } from './_data';

/** Small building blocks shared by the Customer Service screens. */

/**
 * Phone classes of the Customer Service screens [CLAUDE.md golden rule 9; CS §6.4; DECISIONS §46 M4], all `max-md:`
 * only, so from the `md` width up nothing changes. The names are those of Operations (M2) and Sales (M4).
 * `TAP`: a link or a small button outside running text — a 44px target on a phone.
 */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/** A link of several lines in a list row: a 44px block on a phone, its lines centred. */
export const TAP_BLOCK = 'max-md:block max-md:min-h-11 max-md:content-center';
/** A checkbox with its words on one line: the label is 44px high on a phone. */
export const TAP_ROW = 'max-md:min-h-11';
/** A row link or a small button that has its own layout (`flex … py-1.5`): 44px high on a phone. */
export const TAP_H = 'max-md:min-h-11';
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
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((a, i) => (
        <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
          {t('cs.common.attachment', { n: i + 1 })}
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
          <button type="button" className={`shrink-0 text-red-700 hover:underline ${TAP}`} onClick={() => onChange(files.filter((f) => f.attachmentId !== x.attachmentId))}>
            {t('actions.remove')}
          </button>
        </div>
      ))}
    </div>
  );
}
export const useFiles = () => useState<Picked[]>([]);

export function LogList({ items }: { items: LogRow[] }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e) => (
        <li key={e._id} className="rounded-lg border border-slate-100 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-800">
              {t(`cs.log.${e.type}`, { defaultValue: e.type })}
              {e.to && <span className="font-normal text-slate-600">{e.from && e.from !== e.to ? ` — ${e.from} ← ${e.to}` : ` — ${e.to}`}</span>}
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

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'red' | 'amber' }) {
  return (
    <div className="h-full rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-bold tabular ${tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : ''}`}>{value}</div>
    </div>
  );
}

export function StateBadges({ c }: { c: ConversationCard }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={STATE_TONE[c.state]}>{c.stateAr}</Badge>
      {overdueOf(c) && <Badge tone="red">{t(c.responseOverdue ? 'cs.inbox.lateResponse' : 'cs.inbox.lateResolution')}</Badge>}
      {c.repeatedComplaint && <Badge tone="amber">{t('cs.inbox.repeated')}</Badge>}
    </span>
  );
}

/** One conversation as a phone card: who, what, where it stands. */
export function ConversationItem({ c }: { c: ConversationCard }) {
  const { formatDateTime } = usePrefs();
  return (
    <Link to={`/cs/conversations/${c._id}`} className="block rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-brand-300">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 font-medium text-slate-900">{c.subject}</span>
        <StateBadges c={c} />
      </div>
      <div className="mt-1 text-xs text-slate-600">
        {c.customerName}
        {c.organizationName && c.organizationName !== c.customerName ? ` · ${c.organizationName}` : ''}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
        <span className="tabular">{c.number}</span>
        <span>{c.channelAr}</span>
        <span>{c.typeAr}</span>
        <Badge tone={PRIORITY_TONE[c.priority]}>{c.priorityAr}</Badge>
        <span className="tabular">{formatDateTime(c.receivedAt)}</span>
      </div>
    </Link>
  );
}
