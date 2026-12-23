import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FileText, Folder, FolderOpen } from 'lucide-react';
import { MKT_PROJECT_FOLDERS, type MktProjectFolder } from '@eayni/shared';
import { del, get, patch } from '@/lib/api';
import { openSignedUrl } from '@/lib/download';
import { errorMessage } from '@/lib/errors';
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
  FormActions,
  QueryError,
  Spinner,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import type { MarketingMeta } from './_data';
import { TAP_ROW } from './_ui';
import { ContractDialog, DocumentDialog } from './ProjectFileTabs';

/**
 * «مرفقات المشروع» as folders [MKT §7.1; DECISIONS §25 MKT-r2 (c)]: the five folders the team keeps in each project's Teams
 * channel — «التقارير»، «الخطة»، «الشعار»، «العقود»، «المستندات» — each a view of a field of the project file (the logo, the
 * operating plan, the collaboration contracts, the official documents, the reports). Uploads go through the existing doors;
 * every download goes through the folders' own door, which checks the reader and logs it.
 */
interface Item {
  kind: 'document' | 'contract' | 'logo';
  key: string;
  titleAr: string;
  typeAr: string;
  attachmentId: string;
  originalName: string;
  documentId: string | null;
  contractId: string | null;
  version: number;
  versions: { version: number; attachmentId: string; uploadedByName: string; at: string | null }[];
  uploadedByName: string;
  at: string | null;
  expiryDate: string | null;
  expired: boolean;
}
interface FolderData {
  code: MktProjectFolder;
  nameAr: string;
  uploadTypes: { code: string; labelAr: string }[];
  restricted: boolean;
  items: Item[];
  count: number;
}
interface Folders {
  projectId: string;
  folders: FolderData[];
  can: {
    upload: boolean;
    logo: boolean;
    addContract: boolean;
    deleteDocument: boolean;
    deleteContract: boolean;
  };
}

/** Download a file of the project through the folders' logged door (never the generic file link). */
export async function downloadProjectFile(projectId: string, attachmentId: string) {
  await openSignedUrl(
    async () =>
      (
        await get<{ url: string }>(`/marketing/projects/${projectId}/folders/files/${attachmentId}/url`, {
          cache: 'no-store',
        })
      ).url,
  );
}

const isFolder = (v: string | null): v is MktProjectFolder =>
  !!v && (MKT_PROJECT_FOLDERS as readonly string[]).includes(v);

export function ProjectFoldersTab({ projectId, meta }: { projectId: string; meta: MarketingMeta }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const asked = params.get('folder');
  const open: MktProjectFolder = isFolder(asked) ? asked : 'reports';
  const setOpen = (f: MktProjectFolder) => {
    const next = new URLSearchParams(params);
    next.set('folder', f);
    setParams(next, { replace: true });
  };
  const q = useQuery({
    queryKey: ['mkt', 'project', projectId, 'folders'],
    queryFn: () => get<Folders>(`/marketing/projects/${projectId}/folders`),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const d = q.data;
  const folder = d.folders.find((f) => f.code === open) ?? d.folders[0];
  return (
    <div className="space-y-4">
      <ul
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
        aria-label={t('mkt.folders.title')}
      >
        {d.folders.map((f) => {
          const Icon = f.code === folder.code ? FolderOpen : Folder;
          return (
            <li key={f.code}>
              <button
                type="button"
                aria-pressed={f.code === folder.code}
                onClick={() => setOpen(f.code)}
                className={cx(
                  'flex w-full items-center gap-3 rounded-xl border p-3 text-start',
                  f.code === folder.code
                    ? 'border-brand-600 bg-brand-50'
                    : 'border-slate-200 bg-white hover:border-brand-300',
                )}
              >
                <Icon className="size-7 shrink-0 text-amber-500" aria-hidden />
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-900">{f.nameAr}</span>
                  <span className="block text-xs text-slate-500 tabular">
                    {t('mkt.folders.count', { count: f.count })}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <FolderView projectId={projectId} meta={meta} folder={folder} can={d.can} />
    </div>
  );
}

function FolderView({
  projectId,
  meta,
  folder,
  can,
}: {
  projectId: string;
  meta: MarketingMeta;
  folder: FolderData;
  can: Folders['can'];
}) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [versionsOf, setVersionsOf] = useState<Item | null>(null);
  const download = async (attachmentId: string) => {
    try {
      await downloadProjectFile(projectId, attachmentId);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const remove = useMutation({
    mutationFn: (i: Item) =>
      i.kind === 'contract'
        ? del(`/marketing/projects/${projectId}/contracts/${i.contractId}`)
        : del(`/marketing/projects/${projectId}/documents/${i.documentId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mkt', 'project', projectId] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const canAdd =
    folder.code === 'logo'
      ? can.logo
      : folder.code === 'contracts'
        ? can.addContract
        : can.upload && folder.uploadTypes.length > 0;
  const addLabel =
    folder.code === 'logo'
      ? t('mkt.folders.newLogo')
      : folder.code === 'contracts'
        ? t('mkt.contracts.add')
        : t('mkt.folders.upload');
  const canDelete = (i: Item) =>
    i.kind === 'contract' ? can.deleteContract : i.kind === 'document' ? can.deleteDocument : false;
  return (
    <Card
      title={folder.nameAr}
      actions={canAdd ? <Button onClick={() => setAdding(true)}>{addLabel}</Button> : undefined}
    >
      <p className="mb-3 text-sm text-slate-600">{t(`mkt.folders.hint.${folder.code}`)}</p>
      {folder.restricted ? (
        <Alert kind="info">{t('mkt.folders.restricted')}</Alert>
      ) : !folder.items.length ? (
        <EmptyState title={t('mkt.folders.empty')} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {folder.items.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-start gap-3">
                <FileText className="mt-0.5 size-5 shrink-0 text-slate-500" aria-hidden />
                <div className="min-w-0">
                  <button
                    type="button"
                    className={cx('text-start font-medium text-brand-700 hover:underline', TAP_ROW)}
                    onClick={() => download(i.attachmentId)}
                  >
                    {i.titleAr}
                  </button>
                  <p className="text-xs text-slate-500">
                    {i.typeAr}
                    {i.uploadedByName &&
                      ` · ${t('mkt.documents.uploadedBy', { name: i.uploadedByName, date: i.at ? formatDateTime(i.at) : '—' })}`}
                    {i.expiryDate && ` · ${t('mkt.documents.expires')} ${formatDate(i.expiryDate)}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {i.expired && <Badge tone="red">{t('mkt.contracts.expired')}</Badge>}
                {i.versions.length > 1 && (
                  <Button
                    variant="ghost"
                    className="min-h-9 px-2 py-1 max-md:min-h-11"
                    onClick={() => setVersionsOf(i)}
                  >
                    {t('mkt.folders.versions', { n: i.version })}
                  </Button>
                )}
                {canDelete(i) && (
                  <Button
                    variant="ghost"
                    className="min-h-9 px-2 py-1 text-red-700 max-md:min-h-11"
                    onClick={() => window.confirm(t('common.deleteConfirm')) && remove.mutate(i)}
                  >
                    {t('actions.delete')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {versionsOf && (
        <Dialog open onClose={() => setVersionsOf(null)} title={versionsOf.titleAr}>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {versionsOf.versions.map((v) => (
              <li
                key={v.version}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span>
                  {t('mkt.teamFiles.versionN', { n: v.version })}{' '}
                  {v.version === versionsOf.version && (
                    <Badge tone="green">{t('mkt.teamFiles.current')}</Badge>
                  )}
                  <span className="block text-xs text-slate-500">
                    {v.uploadedByName} — <span className="tabular">{v.at ? formatDateTime(v.at) : '—'}</span>
                  </span>
                </span>
                <Button
                  variant="secondary"
                  className="min-h-9 px-2 py-1 max-md:min-h-11"
                  onClick={() => download(v.attachmentId)}
                >
                  {t('mkt.teamFiles.download')}
                </Button>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      {adding && folder.code === 'contracts' && (
        <ContractDialog projectId={projectId} meta={meta} onClose={() => setAdding(false)} />
      )}
      {adding && folder.code === 'logo' && (
        <LogoDialog projectId={projectId} onClose={() => setAdding(false)} />
      )}
      {adding && folder.code !== 'contracts' && folder.code !== 'logo' && (
        <DocumentDialog
          projectId={projectId}
          types={folder.uploadTypes}
          existing={folder.items.map((i) => ({ type: i.kind, titleAr: i.titleAr }))}
          onClose={() => setAdding(false)}
        />
      )}
    </Card>
  );
}

/** «الشعار» is the project's own logo field: a new image replaces it on the project (the change is in the project log). */
function LogoDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [attachmentId, setAttachment] = useState('');
  const save = useMutation({
    mutationFn: () => patch(`/marketing/projects/${projectId}`, { logoAttachmentId: attachmentId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt', 'project', projectId] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('mkt.folders.newLogo')}>
      <div className="space-y-3">
        <FileUploader
          imagesOnly
          onUploaded={(a) => setAttachment(a.attachmentId)}
          label={t('mkt.folders.logoFile')}
        />
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!attachmentId}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
