import { useTranslation } from 'react-i18next';
import { ApiError } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { Badge, Button } from '@/shared/ui';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { DELIVERY_TONE, STATE_TONE, type LegalFile, type LegalRow } from './_data';

/** A Legal refusal says why: the server's own Arabic words, not a generic line (DECISIONS §33). */
export function reason(e: unknown): string {
  return e instanceof ApiError && e.message ? e.message : errorMessage(e);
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
          <Button variant="secondary" className="min-h-9 px-3 py-1" onClick={() => downloadAttachment(f.attachmentId)}>
            {t('legal.common.download')}
          </Button>
        </li>
      ))}
    </ul>
  );
}
