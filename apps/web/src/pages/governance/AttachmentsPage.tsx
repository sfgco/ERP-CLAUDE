import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  APPROVED_ATTACHMENT_CATEGORIES,
  APPROVED_ATTACHMENT_CODING,
  approvedAttachmentArchiveSchema,
  approvedAttachmentAudienceSchema,
  approvedAttachmentInputSchema,
  approvedAttachmentVersionSchema,
  type ApprovedAttachmentAudience,
  type ApprovedAttachmentCategory,
} from '@eayni/shared';
import { get, post, put } from '@/lib/api';
import { openSignedUrl } from '@/lib/download';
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
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Table,
  Td,
  Textarea,
  activeFilterCount,
} from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FileUploader } from '@/shared/files/FileUploader';
import { FILTER_CARD, GovNumber, TAP, reason, useGovRefusal, When } from './_ui';

/**
 * «المرفقات الإدارية المعتمدة» [BD-r د, the reviewer's note of 2026-12-20; DECISIONS §35 «BD-r part 2»]: one place shared
 * by Governance and Business Development — the same page from both menus (`base` picks the desk the writes go through),
 * and every employee's read view from Governance's menu, where each reads only what names their department. The page
 * opens straight on a category (`?category=policies`), so a menu entry per category is a link. The API decides who sees
 * and does what; the page only hides what it forbids.
 */
export type Base = '/governance' | '/bd';
interface Row {
  _id: string;
  title: string;
  category: ApprovedAttachmentCategory;
  audience: ApprovedAttachmentAudience;
  departments: { id: string; nameAr: string }[];
  version: number;
  /** Its official code under POL-ADM-001 (DECISIONS §47 NUM2 G6), or null outside the policy. */
  code: string | null;
  fileName: string;
  uploadedByName: string;
  at: string | null;
  archived: boolean;
}
interface ListAnswer {
  items: Row[];
  total: number;
  page: number;
  limit: number;
  counts: Record<ApprovedAttachmentCategory, number>;
  canManage: boolean;
  canArchive: boolean;
  keeper: boolean;
}
interface Version {
  version: number;
  fileName: string;
  size: number;
  uploadedByName: string;
  at: string | null;
  note: string;
}
interface Detail extends Row {
  versions: Version[];
  archivedAt: string | null;
  archivedByName: string;
  archiveReason: string;
  createdByName: string;
  createdDeskAr: string;
  history: {
    type: string;
    typeAr: string;
    version: number | null;
    note: string;
    byName: string;
    deskAr: string;
    at: string;
  }[];
  canManage: boolean;
  canArchive: boolean;
  keeper: boolean;
}
interface LogAnswer {
  items: {
    attachmentId: string;
    title: string;
    category: ApprovedAttachmentCategory;
    type: string;
    typeAr: string;
    version: number | null;
    note: string;
    byName: string;
    deskAr: string;
    at: string;
  }[];
  total: number;
  page: number;
  limit: number;
}
const nf = new Intl.NumberFormat('ar-SA');
const metaKey = (base: Base) => (base === '/bd' ? ['bd', 'meta'] : ['governance', 'meta']);
const useDepartments = (base: Base, enabled: boolean) =>
  useQuery({
    queryKey: metaKey(base),
    queryFn: () => get<{ departments: { id: string; nameAr: string }[] }>(`${base}/meta`),
    staleTime: 60_000,
    enabled,
  });

/** Opens one version's file in a new tab; the API checks the reader and logs the download. */
export function useOpenFile(base: Base) {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const open = async (id: string, version: number) => {
    setError('');
    try {
      await openSignedUrl(
        async () =>
          (
            await get<{ url: string }>(`${base}/attachments/${id}/versions/${version}/url`, {
              cache: 'no-store',
            })
          ).url,
      );
      void qc.invalidateQueries({ queryKey: [base, 'attachments', 'one', id] });
    } catch (e) {
      setError(reason(e));
    }
  };
  return { open, error };
}

function Audience({ r }: { r: Pick<Row, 'audience' | 'departments'> }) {
  const { t } = useTranslation();
  if (r.audience === 'all') return <Badge tone="brand">{t('approvedAttachments.allDepartments')}</Badge>;
  return (
    <span className="flex flex-wrap gap-1">
      {r.departments.map((d) => (
        <Badge key={d.id}>{d.nameAr}</Badge>
      ))}
    </span>
  );
}

/** «جميع الأقسام» or the departments ticked — the same control for an upload and an audience change. */
function AudienceField({
  base,
  audience,
  departmentIds,
  onChange,
  error,
}: {
  base: Base;
  audience: string;
  departmentIds: string[];
  onChange: (v: { audience: string; departmentIds: string[] }) => void;
  error?: string;
}) {
  const { t } = useTranslation();
  const meta = useDepartments(base, true);
  return (
    <Field label={t('approvedAttachments.departments')} required error={error}>
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {(['all', 'departments'] as const).map((a) => (
            <label
              key={a}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 text-sm"
            >
              <input
                type="radio"
                name="audience"
                checked={audience === a}
                onChange={() => onChange({ audience: a, departmentIds: a === 'all' ? [] : departmentIds })}
              />
              {t(a === 'all' ? 'approvedAttachments.allDepartments' : 'approvedAttachments.someDepartments')}
            </label>
          ))}
        </div>
        {audience === 'departments' && (
          <div className="flex flex-wrap gap-2">
            {(meta.data?.departments ?? []).map((d) => (
              <label
                key={d.id}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 text-sm"
              >
                <input
                  type="checkbox"
                  checked={departmentIds.includes(d.id)}
                  onChange={() =>
                    onChange({
                      audience,
                      departmentIds: departmentIds.includes(d.id)
                        ? departmentIds.filter((x) => x !== d.id)
                        : [...departmentIds, d.id],
                    })
                  }
                />
                {d.nameAr}
              </label>
            ))}
          </div>
        )}
      </div>
    </Field>
  );
}

function UploadDialog({
  base,
  open,
  onClose,
  category,
}: {
  base: Base;
  open: boolean;
  onClose: () => void;
  category: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    title: '',
    category,
    audience: '',
    departmentIds: [] as string[],
    fileId: '',
    note: '',
  });
  const [fileName, setFileName] = useState('');
  const { errors, refusal, refused, clear } = useGovRefusal(form, approvedAttachmentInputSchema);
  const save = useMutation({
    mutationFn: () => post<Detail>(`${base}/attachments`, form),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [base, 'attachments'] });
      setForm({ title: '', category, audience: '', departmentIds: [], fileId: '', note: '' });
      setFileName('');
      clear();
      onClose();
    },
    onError: refused,
  });
  return (
    <Dialog open={open} onClose={onClose} title={t('approvedAttachments.upload')}>
      <div className="space-y-3">
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <Field label={t('approvedAttachments.category')} required error={errors.category}>
          <Select
            value={form.category}
            onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
          >
            <option value="">{t('approvedAttachments.choose')}</option>
            {APPROVED_ATTACHMENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`approvedAttachments.categories.${c}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('approvedAttachments.file')} required error={errors.fileId}>
          <div className="space-y-1">
            {fileName && (
              <p className="text-sm text-slate-600">
                {t('approvedAttachments.fileAttached', { name: fileName })}
              </p>
            )}
            <FileUploader
              label={t('approvedAttachments.attach')}
              onUploaded={(x) => {
                setFileName(x.fileName);
                // The name defaults to the file's, without its extension; it stays editable.
                setForm((f) => ({
                  ...f,
                  fileId: x.attachmentId,
                  title: f.title || x.fileName.replace(/\.[^.]+$/, ''),
                }));
              }}
            />
          </div>
        </Field>
        <Field label={t('approvedAttachments.name')} required error={errors.title}>
          <Input value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
        </Field>
        <AudienceField
          base={base}
          audience={form.audience}
          departmentIds={form.departmentIds}
          error={errors.departmentIds ?? errors.audience}
          onChange={(v) => setForm((f) => ({ ...f, ...v }))}
        />
        <Field label={t('approvedAttachments.note')} error={errors.note}>
          <Input value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
        </Field>
        <FormActions className="flex-wrap md:justify-start">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('approvedAttachments.save')}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t('approvedAttachments.cancel')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function CategoryTabs({
  current,
  counts,
  set,
}: {
  current: string;
  counts?: Record<string, number>;
  set: (c: string) => void;
}) {
  const { t } = useTranslation();
  const tab = (code: string, label: string, n?: number) => (
    <button
      key={code || 'all'}
      type="button"
      aria-pressed={current === code}
      onClick={() => set(code)}
      className={`min-h-11 whitespace-nowrap rounded-md border px-3 text-sm ${current === code ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-slate-200 bg-white'}`}
    >
      {label}
      {n !== undefined && <span className="ms-1 text-slate-500">({nf.format(n)})</span>}
    </button>
  );
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : undefined;
  return (
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {tab('', t('approvedAttachments.all'), total)}
      {APPROVED_ATTACHMENT_CATEGORIES.map((c) =>
        tab(c, t(`approvedAttachments.categories.${c}`), counts?.[c]),
      )}
    </div>
  );
}

function PlaceLog({ base, category }: { base: Base; category: string }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({
    page: String(page),
    limit: '50',
    ...(category ? { category } : {}),
  }).toString();
  const q = useQuery({
    queryKey: [base, 'attachments', 'log', qs],
    queryFn: () => get<LogAnswer>(`${base}/attachments/log?${qs}`, { cache: 'no-store' }),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.items.length) return <EmptyState title={t('approvedAttachments.logEmpty')} />;
  return (
    <Card title={t('approvedAttachments.log')}>
      {/* On a phone: the time, the name, the event and who did it (DECISIONS §46 M8). */}
      <Table
        primary={[0, 1, 3, 5]}
        head={[
          t('approvedAttachments.at'),
          t('approvedAttachments.name'),
          t('approvedAttachments.category'),
          t('approvedAttachments.event'),
          t('approvedAttachments.version'),
          t('approvedAttachments.by'),
          t('approvedAttachments.desk'),
          t('approvedAttachments.noteShort'),
        ]}
      >
        {q.data.items.map((e, i) => (
          <tr key={`${e.attachmentId}-${e.at}-${i}`}>
            <Td>
              <When at={e.at} />
            </Td>
            <Td className="min-w-40">
              <Link className="text-brand-700 hover:underline" to={`${base}/attachments/${e.attachmentId}`}>
                {e.title}
              </Link>
            </Td>
            <Td>{t(`approvedAttachments.categories.${e.category}`)}</Td>
            <Td>{e.typeAr}</Td>
            <Td>{e.version ? nf.format(e.version) : '—'}</Td>
            <Td>{e.byName}</Td>
            <Td>{e.deskAr}</Td>
            <Td>{e.note || '—'}</Td>
          </tr>
        ))}
      </Table>
      <Pager page={page} total={q.data.total} limit={q.data.limit} setPage={setPage} />
    </Card>
  );
}

function Pager({
  page,
  total,
  limit,
  setPage,
}: {
  page: number;
  total: number;
  limit: number;
  setPage: (p: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-between gap-2 text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
        {t('approvedAttachments.prev')}
      </Button>
      <span>{t('approvedAttachments.pageOf', { page: nf.format(page), pages: nf.format(pages) })}</span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
        {t('approvedAttachments.next')}
      </Button>
    </div>
  );
}

/** The list, by category; the name opens the current version's file. */
export function ApprovedAttachmentsPage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const category = sp.get('category') ?? '';
  const view = sp.get('view') === 'log' ? 'log' : 'list';
  const archived = sp.get('archived') === 'true';
  const [q, setQ] = useState(sp.get('q') ?? '');
  const [page, setPage] = useState(1);
  const [uploading, setUploading] = useState(false);
  const file = useOpenFile(base);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
    setPage(1);
  };
  const known = (APPROVED_ATTACHMENT_CATEGORIES as readonly string[]).includes(category) ? category : '';
  const qs = new URLSearchParams({
    page: String(page),
    limit: '25',
    ...(known ? { category: known } : {}),
    ...(sp.get('q') ? { q: sp.get('q')! } : {}),
    ...(archived ? { archived: 'true' } : {}),
  }).toString();
  const list = useQuery({
    queryKey: [base, 'attachments', 'list', qs],
    queryFn: () => get<ListAnswer>(`${base}/attachments?${qs}`, { cache: 'no-store' }),
  });
  const d = list.data;
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('approvedAttachments.title')}
        subtitle={t(d?.keeper ? 'approvedAttachments.subtitleKeeper' : 'approvedAttachments.subtitle')}
        actions={
          <>
            {d?.canManage && (
              <Button onClick={() => setUploading(true)}>{t('approvedAttachments.upload')}</Button>
            )}
            {d?.keeper && (
              <Button variant="secondary" onClick={() => set('view', view === 'log' ? '' : 'log')}>
                {t(view === 'log' ? 'approvedAttachments.list' : 'approvedAttachments.log')}
              </Button>
            )}
          </>
        }
      />
      <CategoryTabs current={known} counts={d?.counts} set={(c) => set('category', c)} />
      {view === 'log' && d?.keeper ? (
        <PlaceLog base={base} category={known} />
      ) : (
        <>
          {/* On a phone the search and the state fold behind the filter button; the categories stay above (DECISIONS §46 M1, M8). */}
          <Card className={FILTER_CARD}>
            <FilterBar
              className="grid gap-3 sm:grid-cols-3"
              active={activeFilterCount({ q: sp.get('q') ?? '', archived })}
              onClear={() => {
                setQ('');
                const n = new URLSearchParams(sp);
                n.delete('q');
                n.delete('archived');
                setSp(n, { replace: true });
                setPage(1);
              }}
            >
              <Field label={t('approvedAttachments.search')}>
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onBlur={() => set('q', q.trim())}
                  onKeyDown={(e) => e.key === 'Enter' && set('q', q.trim())}
                />
              </Field>
              {d?.keeper && (
                <Field label={t('approvedAttachments.state')}>
                  <Select value={archived ? 'true' : ''} onChange={(e) => set('archived', e.target.value)}>
                    <option value="">{t('approvedAttachments.showCurrent')}</option>
                    <option value="true">{t('approvedAttachments.showArchived')}</option>
                  </Select>
                </Field>
              )}
            </FilterBar>
          </Card>
          {file.error && <Alert kind="error">{file.error}</Alert>}
          {list.isLoading ? (
            <Spinner />
          ) : list.error ? (
            <QueryError error={list.error} onRetry={() => list.refetch()} />
          ) : !d?.items.length ? (
            <EmptyState
              title={t(d?.keeper ? 'approvedAttachments.empty' : 'approvedAttachments.emptyReader')}
            />
          ) : (
            <Card>
              <Table
                head={[
                  t('approvedAttachments.name'),
                  t('approvedAttachments.category'),
                  t('approvedAttachments.version'),
                  t('approvedAttachments.departments'),
                  t('approvedAttachments.uploadedBy'),
                  t('approvedAttachments.at'),
                  '',
                ]}
              >
                {d.items.map((r) => (
                  <tr key={r._id}>
                    <Td className="min-w-44">
                      <button
                        type="button"
                        className="text-start font-medium text-brand-700 hover:underline"
                        onClick={() => void file.open(r._id, r.version)}
                      >
                        {r.title}
                      </button>
                      <p className="text-xs text-slate-500">
                        <bdi>{r.fileName}</bdi>
                      </p>
                    </Td>
                    <Td>{t(`approvedAttachments.categories.${r.category}`)}</Td>
                    <Td>{nf.format(r.version)}</Td>
                    <Td className="min-w-36">
                      <Audience r={r} />
                    </Td>
                    <Td>{r.uploadedByName}</Td>
                    <Td>
                      <When at={r.at} />
                    </Td>
                    <Td>
                      <Link className="text-brand-700 hover:underline" to={`${base}/attachments/${r._id}`}>
                        {t('approvedAttachments.details')}
                      </Link>
                    </Td>
                  </tr>
                ))}
              </Table>
              <Pager page={page} total={d.total} limit={d.limit} setPage={setPage} />
            </Card>
          )}
          {!d?.keeper && d && <p className="text-xs text-slate-500">{t('approvedAttachments.readOnly')}</p>}
        </>
      )}
      {d?.canManage && (
        <UploadDialog
          key={known}
          base={base}
          open={uploading}
          onClose={() => setUploading(false)}
          category={known}
        />
      )}
    </div>
  );
}

function VersionDialog({
  base,
  id,
  coded,
  open,
  onClose,
}: {
  base: Base;
  id: string;
  /** The category is in the coding policy: a version may be a substantive amendment. */
  coded: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({ fileId: '', note: '', substantive: false });
  const [fileName, setFileName] = useState('');
  const { errors, refusal, refused, clear } = useGovRefusal(form, approvedAttachmentVersionSchema);
  const save = useMutation({
    mutationFn: () => post<Detail>(`${base}/attachments/${id}/versions`, form),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [base, 'attachments'] });
      setForm({ fileId: '', note: '', substantive: false });
      setFileName('');
      clear();
      onClose();
    },
    onError: refused,
  });
  return (
    <Dialog open={open} onClose={onClose} title={t('approvedAttachments.newVersion')}>
      <div className="space-y-3">
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <Field label={t('approvedAttachments.file')} required error={errors.fileId}>
          <div className="space-y-1">
            {fileName && (
              <p className="text-sm text-slate-600">
                {t('approvedAttachments.fileAttached', { name: fileName })}
              </p>
            )}
            <FileUploader
              label={t('approvedAttachments.attach')}
              onUploaded={(x) => {
                setFileName(x.fileName);
                setForm((f) => ({ ...f, fileId: x.attachmentId }));
              }}
            />
          </div>
        </Field>
        {/* POL-ADM-001 control 6 (DECISIONS §47 NUM2 G7): a substantive amendment takes a new number linked to the old. */}
        {coded && (
          <label className="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={form.substantive}
              onChange={(e) => setForm((f) => ({ ...f, substantive: e.target.checked }))}
            />
            <span>
              {t('approvedAttachments.substantive')}
              <span className="block text-xs text-slate-500">{t('approvedAttachments.substantiveHint')}</span>
            </span>
          </label>
        )}
        <Field
          label={t(form.substantive ? 'approvedAttachments.substantiveReason' : 'approvedAttachments.note')}
          required={form.substantive}
          error={errors.note}
        >
          <Input value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
        </Field>
        <FormActions className="flex-wrap md:justify-start">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('approvedAttachments.save')}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t('approvedAttachments.cancel')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function AudienceDialog({
  base,
  rec,
  open,
  onClose,
}: {
  base: Base;
  rec: Detail;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    audience: rec.audience as string,
    departmentIds: rec.departments.map((d) => d.id),
    note: '',
  });
  const { errors, refusal, refused, clear } = useGovRefusal(form, approvedAttachmentAudienceSchema);
  const save = useMutation({
    mutationFn: () => put<Detail>(`${base}/attachments/${rec._id}/audience`, form),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [base, 'attachments'] });
      clear();
      onClose();
    },
    onError: refused,
  });
  return (
    <Dialog open={open} onClose={onClose} title={t('approvedAttachments.changeAudience')}>
      <div className="space-y-3">
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <AudienceField
          base={base}
          audience={form.audience}
          departmentIds={form.departmentIds}
          error={errors.departmentIds ?? errors.audience}
          onChange={(v) => setForm((f) => ({ ...f, ...v }))}
        />
        <Field label={t('approvedAttachments.note')} error={errors.note}>
          <Input value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
        </Field>
        <FormActions className="flex-wrap md:justify-start">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('approvedAttachments.save')}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t('approvedAttachments.cancel')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function ArchiveDialog({
  base,
  id,
  open,
  onClose,
}: {
  base: Base;
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({ reason: '' });
  const { errors, refusal, refused, clear } = useGovRefusal(form, approvedAttachmentArchiveSchema);
  const save = useMutation({
    mutationFn: () => post<Detail>(`${base}/attachments/${id}/archive`, form),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [base, 'attachments'] });
      clear();
      onClose();
    },
    onError: refused,
  });
  return (
    <Dialog open={open} onClose={onClose} title={t('approvedAttachments.archive')}>
      <div className="space-y-3">
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <p className="text-sm text-slate-600">{t('approvedAttachments.archiveHint')}</p>
        <Field label={t('approvedAttachments.archiveReason')} required error={errors.reason}>
          <Textarea rows={3} value={form.reason} onChange={(e) => setForm({ reason: e.target.value })} />
        </Field>
        <FormActions className="flex-wrap md:justify-start">
          <Button variant="danger" loading={save.isPending} onClick={() => save.mutate()}>
            {t('approvedAttachments.archive')}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t('approvedAttachments.cancel')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/** One attachment: who reads it, every version with its uploader and time, and — for the place's keepers — its history. */
export function ApprovedAttachmentPage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const [dialog, setDialog] = useState<'' | 'version' | 'audience' | 'archive'>('');
  const file = useOpenFile(base);
  const q = useQuery({
    queryKey: [base, 'attachments', 'one', id],
    queryFn: () => get<Detail>(`${base}/attachments/${id}`, { cache: 'no-store' }),
  });
  const back = (
    <Link className={`text-sm text-brand-700 hover:underline ${TAP}`} to={`${base}/attachments`}>
      {t('approvedAttachments.back')}
    </Link>
  );
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data)
    return (
      <div className="space-y-3">
        {back}
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      </div>
    );
  const r = q.data;
  return (
    <div className="space-y-4">
      {back}
      <PageHeader
        title={r.title}
        subtitle={t(`approvedAttachments.categories.${r.category}`)}
        actions={
          <>
            <Button onClick={() => void file.open(r._id, r.version)}>{t('approvedAttachments.open')}</Button>
            {r.canManage && (
              <Button variant="secondary" onClick={() => setDialog('version')}>
                {t('approvedAttachments.newVersion')}
              </Button>
            )}
            {r.canManage && (
              <Button variant="secondary" onClick={() => setDialog('audience')}>
                {t('approvedAttachments.changeAudience')}
              </Button>
            )}
            {r.canArchive && (
              <Button variant="danger" onClick={() => setDialog('archive')}>
                {t('approvedAttachments.archive')}
              </Button>
            )}
          </>
        }
      />
      {file.error && <Alert kind="error">{file.error}</Alert>}
      {r.archived && (
        <Alert kind="warning">
          {t('approvedAttachments.archivedNote', { name: r.archivedByName, reason: r.archiveReason })}
        </Alert>
      )}
      <Card>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-slate-500">{t('approvedAttachments.departments')}</dt>
            <dd className="mt-1">
              <Audience r={r} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('approvedAttachments.code')}</dt>
            <dd className="mt-1">
              {r.code ? (
                <GovNumber value={r.code} />
              ) : (
                <span className="text-slate-500">
                  {t(APPROVED_ATTACHMENT_CODING[r.category] ? 'approvedAttachments.codeNext' : 'approvedAttachments.noCode')}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('approvedAttachments.currentVersion')}</dt>
            <dd className="mt-1">{nf.format(r.version)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('approvedAttachments.createdBy')}</dt>
            <dd className="mt-1">
              {r.createdByName} · {r.createdDeskAr}
            </dd>
          </div>
        </dl>
      </Card>
      <Card title={t('approvedAttachments.versions')}>
        <Table
          head={[
            t('approvedAttachments.version'),
            t('approvedAttachments.file'),
            t('approvedAttachments.uploadedBy'),
            t('approvedAttachments.at'),
            t('approvedAttachments.noteShort'),
            '',
          ]}
        >
          {r.versions.map((v) => (
            <tr key={v.version}>
              <Td>{nf.format(v.version)}</Td>
              <Td className="min-w-40">
                <bdi>{v.fileName}</bdi>
              </Td>
              <Td>{v.uploadedByName}</Td>
              <Td>
                <When at={v.at} />
              </Td>
              <Td>{v.note || '—'}</Td>
              <Td>
                <button
                  type="button"
                  className="min-h-11 text-brand-700 hover:underline"
                  onClick={() => void file.open(r._id, v.version)}
                >
                  {t('approvedAttachments.download')}
                </button>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      {r.keeper && (
        <Card title={t('approvedAttachments.history')}>
          {!r.history.length ? (
            <p className="text-sm text-slate-500">{t('approvedAttachments.logEmpty')}</p>
          ) : (
            <Table
              head={[
                t('approvedAttachments.at'),
                t('approvedAttachments.event'),
                t('approvedAttachments.version'),
                t('approvedAttachments.by'),
                t('approvedAttachments.desk'),
                t('approvedAttachments.noteShort'),
              ]}
            >
              {r.history.map((e, i) => (
                <tr key={`${e.at}-${i}`}>
                  <Td>
                    <When at={e.at} />
                  </Td>
                  <Td>{e.typeAr}</Td>
                  <Td>{e.version ? nf.format(e.version) : '—'}</Td>
                  <Td>{e.byName}</Td>
                  <Td>{e.deskAr}</Td>
                  <Td>{e.note || '—'}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
      {r.canManage && (
        <VersionDialog
          base={base}
          id={r._id}
          coded={!!APPROVED_ATTACHMENT_CODING[r.category]}
          open={dialog === 'version'}
          onClose={() => setDialog('')}
        />
      )}
      {r.canManage && dialog === 'audience' && (
        <AudienceDialog base={base} rec={r} open onClose={() => setDialog('')} />
      )}
      {r.canArchive && (
        <ArchiveDialog base={base} id={r._id} open={dialog === 'archive'} onClose={() => setDialog('')} />
      )}
    </div>
  );
}
