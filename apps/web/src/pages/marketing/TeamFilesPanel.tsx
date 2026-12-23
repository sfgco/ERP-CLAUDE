import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Folder } from 'lucide-react';
import {
  MKT_PROJECT_FOLDERS,
  MKT_TEAM_FILE_EXCEL_KINDS,
  type MktProjectFolder,
  type MktTeamFileKind,
} from '@eayni/shared';
import { get, post } from '@/lib/api';
import { openSignedUrl } from '@/lib/download';
import { errorMessage, fieldErrorsFrom, isForbidden } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { FileUploader } from '@/shared/files/FileUploader';
import {
  Alert,
  Badge,
  Button,
  Card,
  cx,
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
import { TAP_ROW } from './_ui';

/**
 * MKT-r2 — Marketing's own files [MKT §7.1, §14; DECISIONS §25 MKT-r2]: «المؤثرون», «حسابات السوشيال ميديا» (Excel files)
 * and «ملفات عامة» (any file of no project, in the five folders). A file has a name; a new upload is a new version and the
 * old ones stay. Marketing uploads, Marketing and the executive read; the API decides and logs every download, which goes
 * through its own door, never the generic file link.
 */
interface FileRow {
  _id: string;
  kind: MktTeamFileKind;
  name: string;
  folder: MktProjectFolder | null;
  folderAr: string | null;
  fileName: string;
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
    byName: string;
    at: string;
  }[];
  can: { addVersion: boolean; history: boolean };
}
const XLSX = /\.xlsx$/i;
const base = '/marketing/team-files';
const isExcel = (kind: MktTeamFileKind) => MKT_TEAM_FILE_EXCEL_KINDS.includes(kind);
/** A name from the uploaded file: «عملاء قسم التسويق.xlsx» → «عملاء قسم التسويق». */
const nameFromFile = (fileName: string) => fileName.replace(/\.[a-z0-9]{1,8}$/i, '').trim();

function useOpenVersion() {
  const qc = useQueryClient();
  const toast = useToast();
  return async (id: string, version: number) => {
    try {
      await openSignedUrl(
        async () =>
          (await get<{ url: string }>(`${base}/${id}/versions/${version}/url`, { cache: 'no-store' })).url,
      );
      void qc.invalidateQueries({ queryKey: ['mkt', 'team-files', 'one', id] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
}

export function TeamFilesPanel({
  kind,
  title,
  subtitle,
  notice,
}: {
  kind: MktTeamFileKind;
  title: string;
  subtitle: string;
  notice?: string;
}) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState<MktProjectFolder | ''>('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ fileId?: string; name?: string } | null>(null);
  const qs = new URLSearchParams({ kind });
  if (folder) qs.set('folder', folder);
  if (search) qs.set('q', search);
  const q = useQuery({
    queryKey: ['mkt', 'team-files', kind, folder, search],
    queryFn: () =>
      get<{ items: FileRow[]; total: number; can: { upload: boolean; history: boolean } }>(`${base}?${qs}`),
  });
  const openVersion = useOpenVersion();
  // Neither Marketing nor the executive: the section is not theirs, so it is not shown.
  if (q.isError && isForbidden(q.error)) return null;
  const d = q.data;
  return (
    <Card
      title={title}
      actions={
        d?.can.upload ? (
          <Button onClick={() => setUploading({})}>{t('mkt.teamFiles.upload')}</Button>
        ) : undefined
      }
    >
      <p className="mb-3 text-sm text-slate-600">{subtitle}</p>
      {notice && (
        <div className="mb-3">
          <Alert kind="warning">{notice}</Alert>
        </div>
      )}
      {kind === 'general' && (
        <ul
          className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
          aria-label={t('mkt.teamFiles.folders')}
        >
          {(['', ...MKT_PROJECT_FOLDERS] as const).map((f) => (
            <li key={f || 'all'}>
              <button
                type="button"
                aria-pressed={folder === f}
                onClick={() => setFolder(f)}
                className={cx(
                  'flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-start text-sm',
                  TAP_ROW,
                  folder === f
                    ? 'border-brand-600 bg-brand-50 text-brand-800'
                    : 'border-slate-200 hover:border-brand-300',
                )}
              >
                <Folder className="size-4 shrink-0 text-amber-500" aria-hidden />
                {f ? t(`mkt.folders.${f}`) : t('mkt.teamFiles.allFolders')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mb-3 max-w-sm">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('mkt.teamFiles.search')}
          aria-label={t('mkt.teamFiles.search')}
        />
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : !d.items.length ? (
        <EmptyState title={t('mkt.teamFiles.empty')} />
      ) : (
        <Table
          head={[
            t('mkt.teamFiles.name'),
            ...(kind === 'general' ? [t('mkt.teamFiles.folder')] : []),
            t('mkt.teamFiles.version'),
            t('mkt.teamFiles.uploadedBy'),
            '',
          ]}
        >
          {d.items.map((f) => (
            <tr key={f._id} className="border-t border-slate-100">
              <Td>
                <button
                  type="button"
                  className="text-start font-medium text-brand-700 hover:underline"
                  onClick={() => setOpenId(f._id)}
                >
                  {f.name}
                </button>
              </Td>
              {kind === 'general' && <Td>{f.folderAr ?? '—'}</Td>}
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
                  {t('mkt.teamFiles.download')}
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-9 px-2 py-1 max-md:min-h-11"
                  onClick={() => setOpenId(f._id)}
                >
                  {t('mkt.teamFiles.versions')}
                </Button>
                {d.can.upload && (
                  <Button
                    variant="ghost"
                    className="min-h-9 px-2 py-1 max-md:min-h-11"
                    onClick={() => setUploading({ fileId: f._id, name: f.name })}
                  >
                    {t('mkt.teamFiles.newVersion')}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {openId && (
        <TeamFileDialog
          id={openId}
          onClose={() => setOpenId(null)}
          onNewVersion={(f) => setUploading({ fileId: f._id, name: f.name })}
        />
      )}
      {uploading && (
        <UploadDialog
          kind={kind}
          folder={folder || undefined}
          fileId={uploading.fileId}
          name={uploading.name}
          notice={notice}
          onClose={() => setUploading(null)}
        />
      )}
    </Card>
  );
}

function TeamFileDialog({
  id,
  onClose,
  onNewVersion,
}: {
  id: string;
  onClose: () => void;
  onNewVersion: (f: FileOne) => void;
}) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({
    queryKey: ['mkt', 'team-files', 'one', id],
    queryFn: () => get<FileOne>(`${base}/${id}`),
  });
  const openVersion = useOpenVersion();
  const f = q.data;
  return (
    <Dialog open onClose={onClose} title={f?.name ?? t('mkt.teamFiles.versions')}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !f ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {f.folderAr && (
            <div className="text-sm text-slate-600">
              {t('mkt.teamFiles.inFolder', { folder: f.folderAr })}
            </div>
          )}
          <div>
            <h3 className="mb-2 text-sm font-semibold">{t('mkt.teamFiles.versions')}</h3>
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {f.versions.map((v) => (
                <li
                  key={v.version}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <span>
                    {t('mkt.teamFiles.versionN', { n: v.version })}{' '}
                    {v.version === f.version && <Badge tone="green">{t('mkt.teamFiles.current')}</Badge>}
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
                    {t('mkt.teamFiles.download')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          {f.can.history && (
            <div>
              <h3 className="mb-1 text-sm font-semibold">{t('mkt.teamFiles.history')}</h3>
              <p className="mb-2 text-xs text-slate-500">{t('mkt.teamFiles.historyNote')}</p>
              {!f.history.length ? (
                <p className="text-sm text-slate-500">{t('mkt.teamFiles.historyEmpty')}</p>
              ) : (
                <ul className="max-h-64 space-y-1 overflow-y-auto text-sm">
                  {f.history.map((e, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2">
                      <span className="font-medium">{e.typeAr}</span>
                      {e.version && (
                        <span className="tabular text-slate-500">
                          {t('mkt.teamFiles.versionN', { n: e.version })}
                        </span>
                      )}
                      <span>{e.byName}</span>
                      <span className="tabular text-slate-500">{formatDateTime(e.at)}</span>
                      {e.note && <span className="text-slate-600">— {e.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <FormActions>
            {f.can.addVersion && (
              <Button variant="secondary" onClick={() => onNewVersion(f)}>
                {t('mkt.teamFiles.newVersion')}
              </Button>
            )}
            <Button onClick={onClose}>{t('actions.close')}</Button>
          </FormActions>
        </div>
      )}
    </Dialog>
  );
}

function UploadDialog({
  kind,
  folder: initialFolder,
  fileId,
  name: existing,
  notice,
  onClose,
}: {
  kind: MktTeamFileKind;
  folder?: MktProjectFolder;
  fileId?: string;
  name?: string;
  notice?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const excel = isExcel(kind);
  const [name, setName] = useState('');
  const [folder, setFolder] = useState<MktProjectFolder | ''>(initialFolder ?? '');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<{ attachmentId: string; fileName: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      fileId
        ? post(`${base}/${fileId}/versions`, { fileId: file!.attachmentId, note: note.trim() || undefined })
        : post(base, {
            kind,
            name: name.trim(),
            folder: kind === 'general' ? folder : undefined,
            fileId: file!.attachmentId,
            note: note.trim() || undefined,
          }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt', 'team-files'] });
      toast(t(fileId ? 'mkt.teamFiles.versionAdded' : 'mkt.teamFiles.uploaded'));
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
      title={fileId ? `${t('mkt.teamFiles.newVersion')} — ${existing ?? ''}` : t('mkt.teamFiles.upload')}
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {notice && <Alert kind="warning">{notice}</Alert>}
        <Field
          label={excel ? t('mkt.teamFiles.excelFile') : t('mkt.teamFiles.file')}
          hint={excel ? t('mkt.teamFiles.excelHint') : undefined}
          error={errors.fileId}
        >
          <FileUploader
            onUploaded={(a) => {
              if (excel && !XLSX.test(a.fileName)) {
                setFile(null);
                setErrors((s) => ({ ...s, fileId: t('mkt.teamFiles.notExcel') }));
                return;
              }
              setErrors((s) => ({ ...s, fileId: '' }));
              setFile(a);
              if (!fileId && !name.trim()) setName(nameFromFile(a.fileName));
            }}
          />
        </Field>
        {!fileId && (
          <Field label={t('mkt.teamFiles.name')} hint={t('mkt.teamFiles.nameHint')} error={errors.name}>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              maxLength={120}
            />
          </Field>
        )}
        {!fileId && kind === 'general' && (
          <Field label={t('mkt.teamFiles.folder')} error={errors.folder}>
            <Select
              value={folder}
              onChange={(e) => setFolder(e.target.value as MktProjectFolder | '')}
              required
            >
              <option value="">{t('mkt.teamFiles.pickFolder')}</option>
              {MKT_PROJECT_FOLDERS.map((f) => (
                <option key={f} value={f}>
                  {t(`mkt.folders.${f}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('mkt.teamFiles.note')}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
        <Alert kind="info">
          {t('mkt.teamFiles.logged')} {t('mkt.teamFiles.noImport')}
        </Alert>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button
            type="submit"
            loading={save.isPending}
            disabled={!file || (!fileId && (name.trim().length < 2 || (kind === 'general' && !folder)))}
          >
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
