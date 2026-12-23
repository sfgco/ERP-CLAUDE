import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { readsMktCampaignFiles } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { openSignedUrl } from '@/lib/download';
import { errorMessage, fieldErrorsFrom, isForbidden } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { FileUploader } from '@/shared/files/FileUploader';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  FormActions,
  Input,
  QueryError,
  Select,
  Spinner,
  Table,
  Td,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { useCampaigns } from './_data';

/**
 * «ملفات الحملات للمبيعات» [MKT §4, §14; DECISIONS §25 MKT-r (a)]: one Excel file of leads per campaign, named after the
 * campaign, a new version on each update with the old ones kept. Marketing uploads from «العملاء المحتملون المحولون إلى
 * المبيعات»; Sales reads the same files on «العملاء المحتملون». The API decides who reads, uploads and sees the history;
 * every download goes through it and is logged. Nothing of the file is imported.
 */
interface FileRow {
  _id: string;
  campaignId: string;
  campaignNumber: string;
  name: string;
  fileName: string;
  projectNameAr: string;
  version: number;
  uploadedByName: string;
  at: string | null;
}
interface FileOne extends FileRow {
  versions: { version: number; originalName: string; uploadedByName: string; at: string | null }[];
  history: {
    type: string;
    typeAr: string;
    version: number | null;
    note: string;
    sideAr: string;
    byName: string;
    at: string;
  }[];
  can: { addVersion: boolean; history: boolean };
}
const XLSX = /\.xlsx$/i;
const base = '/marketing/campaign-files';

function useOpenVersion() {
  const qc = useQueryClient();
  const toast = useToast();
  return async (id: string, version: number) => {
    try {
      await openSignedUrl(
        async () =>
          (await get<{ url: string }>(`${base}/${id}/versions/${version}/url`, { cache: 'no-store' })).url,
      );
      void qc.invalidateQueries({ queryKey: ['mkt', 'campaign-files', 'one', id] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
}

export function CampaignFilesPanel({ side }: { side: 'marketing' | 'sales' }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const { user } = useAuth();
  // QA-c SAL-5 [MKT §14; SAL §15]: only Marketing's and Sales' members read the files — the API's own two lists — so the
  // executive's leads pages do not ask for them and get refused.
  const reader = readsMktCampaignFiles(user?.roles.map((r) => r.role) ?? []);
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState<{ fileId?: string; name?: string } | null>(null);
  const openId = params.get('campaignFile');
  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('campaignFile', id);
    else next.delete('campaignFile');
    setParams(next, { replace: true });
  };
  const q = useQuery({
    queryKey: ['mkt', 'campaign-files', search],
    queryFn: () =>
      get<{ items: FileRow[]; total: number; can: { upload: boolean; history: boolean } }>(
        `${base}${search ? `?q=${encodeURIComponent(search)}` : ''}`,
      ),
    enabled: reader,
  });
  const openVersion = useOpenVersion();
  // Neither Marketing nor Sales: the section is not theirs, so it is not shown.
  if (!reader) return null;
  if (q.isError && isForbidden(q.error)) return null;
  const d = q.data;
  return (
    <Card
      title={t('mkt.campaignFiles.title')}
      actions={
        side === 'marketing' && d?.can.upload ? (
          <Button onClick={() => setUploading({})}>{t('mkt.campaignFiles.upload')}</Button>
        ) : undefined
      }
    >
      <p className="mb-3 text-sm text-slate-600">
        {t(side === 'marketing' ? 'mkt.campaignFiles.subtitle' : 'mkt.campaignFiles.salesSubtitle')}
      </p>
      <div className="mb-3 max-w-sm">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('mkt.campaignFiles.search')}
          aria-label={t('mkt.campaignFiles.search')}
        />
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : !d.items.length ? (
        <EmptyState title={t('mkt.campaignFiles.empty')} />
      ) : (
        <Table
          head={[
            t('mkt.campaignFiles.name'),
            t('mkt.campaignFiles.project'),
            t('mkt.campaignFiles.version'),
            t('mkt.campaignFiles.uploadedBy'),
            '',
          ]}
        >
          {d.items.map((f) => (
            <tr key={f._id} className="border-t border-slate-100">
              <Td>
                <button
                  type="button"
                  className="text-start font-medium text-brand-700 hover:underline"
                  onClick={() => setOpen(f._id)}
                >
                  {f.name}
                </button>
                <div className="text-xs text-slate-500 tabular">{f.campaignNumber}</div>
              </Td>
              <Td>{f.projectNameAr || '—'}</Td>
              <Td className="tabular">{f.version}</Td>
              <Td>
                {f.uploadedByName}
                <div className="text-xs text-slate-500 tabular">{f.at ? formatDate(f.at) : '—'}</div>
              </Td>
              <Td>
                <Button
                  variant="ghost"
                  className="min-h-9 px-2 py-1 max-md:min-h-11"
                  onClick={() => openVersion(f._id, f.version)}
                >
                  {t('mkt.campaignFiles.download')}
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-9 px-2 py-1 max-md:min-h-11"
                  onClick={() => setOpen(f._id)}
                >
                  {t('mkt.campaignFiles.versions')}
                </Button>
                {side === 'marketing' && d.can.upload && (
                  <Button
                    variant="ghost"
                    className="min-h-9 px-2 py-1 max-md:min-h-11"
                    onClick={() => setUploading({ fileId: f._id, name: f.name })}
                  >
                    {t('mkt.campaignFiles.newVersion')}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {openId && (
        <CampaignFileDialog
          id={openId}
          side={side}
          onClose={() => setOpen(null)}
          onNewVersion={(f) => setUploading({ fileId: f._id, name: f.name })}
        />
      )}
      {uploading && (
        <UploadDialog fileId={uploading.fileId} name={uploading.name} onClose={() => setUploading(null)} />
      )}
    </Card>
  );
}

function CampaignFileDialog({
  id,
  side,
  onClose,
  onNewVersion,
}: {
  id: string;
  side: 'marketing' | 'sales';
  onClose: () => void;
  onNewVersion: (f: FileOne) => void;
}) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({
    queryKey: ['mkt', 'campaign-files', 'one', id],
    queryFn: () => get<FileOne>(`${base}/${id}`),
  });
  const openVersion = useOpenVersion();
  const f = q.data;
  return (
    <Dialog open onClose={onClose} title={f?.name ?? t('mkt.campaignFiles.title')}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !f ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="text-sm text-slate-600">
            <span className="tabular">{f.campaignNumber}</span> — {f.projectNameAr}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">{t('mkt.campaignFiles.versions')}</h3>
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {f.versions.map((v) => (
                <li
                  key={v.version}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <span>
                    {t('mkt.campaignFiles.versionN', { n: v.version })}{' '}
                    {v.version === f.version && <Badge tone="green">{t('mkt.campaignFiles.current')}</Badge>}
                    <span className="block text-xs text-slate-500">
                      {v.uploadedByName} —{' '}
                      <span className="tabular">{v.at ? formatDateTime(v.at) : '—'}</span>
                    </span>
                  </span>
                  <Button
                    variant="secondary"
                    className="min-h-9 px-2 py-1 max-md:min-h-11"
                    onClick={() => openVersion(f._id, v.version)}
                  >
                    {t('mkt.campaignFiles.download')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          {f.can.history && (
            <div>
              <h3 className="mb-1 text-sm font-semibold">{t('mkt.campaignFiles.history')}</h3>
              <p className="mb-2 text-xs text-slate-500">{t('mkt.campaignFiles.historyNote')}</p>
              {!f.history.length ? (
                <p className="text-sm text-slate-500">{t('mkt.campaignFiles.historyEmpty')}</p>
              ) : (
                <ul className="max-h-64 space-y-1 overflow-y-auto text-sm">
                  {f.history.map((e, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2">
                      <span className="font-medium">{e.typeAr}</span>
                      {e.version && (
                        <span className="tabular text-slate-500">
                          {t('mkt.campaignFiles.versionN', { n: e.version })}
                        </span>
                      )}
                      <span>
                        {e.byName} ({e.sideAr})
                      </span>
                      <span className="tabular text-slate-500">{formatDateTime(e.at)}</span>
                      {e.note && <span className="text-slate-600">— {e.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <FormActions>
            {side === 'marketing' && f.can.addVersion && (
              <Button variant="secondary" onClick={() => onNewVersion(f)}>
                {t('mkt.campaignFiles.newVersion')}
              </Button>
            )}
            <Button onClick={onClose}>{t('actions.close')}</Button>
          </FormActions>
        </div>
      )}
    </Dialog>
  );
}

function UploadDialog({ fileId, name, onClose }: { fileId?: string; name?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const campaigns = useCampaigns({}, !fileId);
  const [campaignId, setCampaignId] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<{ attachmentId: string; fileName: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      fileId
        ? post(`${base}/${fileId}/versions`, { fileId: file!.attachmentId, note: note.trim() || undefined })
        : post(base, { campaignId, fileId: file!.attachmentId, note: note.trim() || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt', 'campaign-files'] });
      toast(t(fileId ? 'mkt.campaignFiles.versionAdded' : 'mkt.campaignFiles.uploaded'));
      onClose();
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      toast(errorMessage(e), 'error');
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={fileId ? `${t('mkt.campaignFiles.newVersion')} — ${name ?? ''}` : t('mkt.campaignFiles.upload')}
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {!fileId && (
          <Field label={t('mkt.campaignFiles.campaign')} error={errors.campaignId}>
            <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} required>
              <option value="">{t('mkt.campaignFiles.pickCampaign')}</option>
              {(campaigns.data?.items ?? []).map((c) => (
                <option key={c._id} value={c._id}>
                  {c.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field
          label={t('mkt.campaignFiles.file')}
          hint={t('mkt.campaignFiles.fileHint')}
          error={errors.fileId}
        >
          <FileUploader
            onUploaded={(a) => {
              if (!XLSX.test(a.fileName)) {
                setFile(null);
                setErrors((s) => ({ ...s, fileId: t('mkt.campaignFiles.notExcel') }));
                return;
              }
              setErrors((s) => ({ ...s, fileId: '' }));
              setFile(a);
            }}
          />
        </Field>
        <Field label={t('mkt.campaignFiles.note')}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
        <Alert kind="info">
          {t('mkt.campaignFiles.salesNotice')} {t('mkt.campaignFiles.noImport')}
        </Alert>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!file || (!fileId && !campaignId)}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
