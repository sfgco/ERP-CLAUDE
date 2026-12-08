import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Spinner } from '@/shared/ui';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { STATUS_TONE, useGovMeta, type GovFile, type GovTaskRow } from './_data';

/** A Governance refusal says why: the server's own Arabic words (the rule of every module since the IT walk). */
export function reason(e: unknown): string {
  return e instanceof ApiError && e.message ? e.message : errorMessage(e);
}

/** A record number: left to right, isolated from the Arabic around it, never cut across two lines. */
export function GovNumber({ value, to }: { value: string; to?: string }) {
  const cls = 'whitespace-nowrap font-mono';
  return to ? (
    <Link to={to} className={`${cls} text-brand-700 hover:underline`}>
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
          <Button variant="secondary" className="min-h-9 px-3 py-1" onClick={() => downloadAttachment(f.attachmentId)}>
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
