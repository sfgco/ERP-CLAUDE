import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FileText, ShieldCheck } from 'lucide-react';
import { del, get, post, put } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, QueryError, Select, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import type { MarketingMeta } from './_data';
import { ConnectionControls, type AccountConnection } from './SocialPages';

interface Account {
  _id: string;
  platform: string;
  handle: string;
  profileUrl: string | null;
  responsibleUserId: string;
  responsibleName: string;
  credentialLocation?: string | null;
  twoFactorHolderUserId?: string | null;
  twoFactorHolderName?: string | null;
  recoveryOwner?: string | null;
  lastRotatedAt: string | null;
  connection: AccountConnection;
}

/**
 * «بيانات الحسابات» [MKT §7.1, §15.11; DECISIONS §25 Q1]: the account, who is responsible for it, WHERE its login is
 * kept and who holds the second factor. There is no password box: the ERP never stores a login.
 */
export function AccountsTab({ projectId, meta }: { projectId: string; meta: MarketingMeta }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['mkt', 'project', projectId, 'accounts'];
  const q = useQuery({ queryKey: key, queryFn: () => get<{ items: Account[]; canEdit: boolean }>(`/marketing/projects/${projectId}/accounts`) });
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => del(`/marketing/projects/${projectId}/accounts/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mkt', 'project', projectId] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Card title={t('mkt.accounts.title')} actions={q.data?.canEdit && <Button onClick={() => setEditing('new')}>{t('mkt.accounts.add')}</Button>}>
      <Alert kind="info">
        <span className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> {t('mkt.accounts.noPasswords')}
        </span>
      </Alert>
      <div className="mt-3">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('mkt.accounts.empty')} />
        ) : (
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {q.data.items.map((a) => (
              <li key={a._id} className="rounded-xl border border-slate-200 p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{a.platform}</div>
                    <div className="text-slate-600" dir="ltr">
                      {a.handle}
                    </div>
                  </div>
                  <Badge tone={a.connection.state === 'connected' ? 'green' : 'slate'}>{t(`mkt.accounts.connection.${a.connection.state}`)}</Badge>
                </div>
                <dl className="mt-2 space-y-1 text-slate-700">
                  <div>
                    <dt className="inline text-slate-500">{t('mkt.accounts.responsible')}: </dt>
                    <dd className="inline">{a.responsibleName}</dd>
                  </div>
                  {a.credentialLocation !== undefined && (
                    <div>
                      <dt className="inline text-slate-500">{t('mkt.accounts.credentialLocation')}: </dt>
                      <dd className="inline">{a.credentialLocation || '—'}</dd>
                    </div>
                  )}
                  {a.twoFactorHolderName !== undefined && (
                    <div>
                      <dt className="inline text-slate-500">{t('mkt.accounts.twoFactor')}: </dt>
                      <dd className="inline">{a.twoFactorHolderName || '—'}</dd>
                    </div>
                  )}
                  {a.recoveryOwner && (
                    <div>
                      <dt className="inline text-slate-500">{t('mkt.accounts.recovery')}: </dt>
                      <dd className="inline">{a.recoveryOwner}</dd>
                    </div>
                  )}
                  {a.lastRotatedAt && (
                    <div className="tabular">
                      <dt className="inline text-slate-500">{t('mkt.accounts.lastRotated')}: </dt>
                      <dd className="inline">{formatDate(a.lastRotatedAt)}</dd>
                    </div>
                  )}
                </dl>
                {q.data.canEdit && (
                  <div className="mt-2 flex gap-1">
                    <Button variant="ghost" className="min-h-9 px-2 py-1" onClick={() => setEditing(a)}>
                      {t('actions.edit')}
                    </Button>
                    <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700" onClick={() => window.confirm(t('common.deleteConfirm')) && remove.mutate(a._id)}>
                      {t('actions.delete')}
                    </Button>
                  </div>
                )}
                {q.data.canEdit && <ConnectionControls projectId={projectId} account={a} />}
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing && <AccountDialog projectId={projectId} meta={meta} account={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function AccountDialog({ projectId, meta, account, onClose }: { projectId: string; meta: MarketingMeta; account: Account | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({
    platform: account?.platform ?? meta.lists.platforms.values[0] ?? '',
    handle: account?.handle ?? '',
    profileUrl: account?.profileUrl ?? '',
    responsibleUserId: account?.responsibleUserId ?? '',
    credentialLocation: account?.credentialLocation ?? '',
    twoFactorHolderUserId: account?.twoFactorHolderUserId ?? '',
    recoveryOwner: account?.recoveryOwner ?? '',
    lastRotatedAt: account?.lastRotatedAt ?? '',
  });
  const save = useMutation({
    mutationFn: () => {
      const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
      return account ? put(`/marketing/projects/${projectId}/accounts/${account._id}`, body) : post(`/marketing/projects/${projectId}/accounts`, body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt', 'project', projectId] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const people = meta.members.map((m) => (
    <option key={m.userId} value={m.userId}>
      {m.fullNameAr}
    </option>
  ));
  return (
    <Dialog open onClose={onClose} title={account ? t('mkt.accounts.edit') : t('mkt.accounts.add')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.common.platform')} required>
            <Select value={f.platform} onChange={up('platform')} required>
              {meta.lists.platforms.values.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.accounts.handle')} required>
            <Input dir="ltr" value={f.handle} onChange={up('handle')} required />
          </Field>
        </div>
        <Field label={t('mkt.accounts.profileUrl')}>
          <Input dir="ltr" type="url" value={f.profileUrl} onChange={up('profileUrl')} />
        </Field>
        <Field label={t('mkt.accounts.responsible')} required>
          <Select value={f.responsibleUserId} onChange={up('responsibleUserId')} required>
            <option value="">{t('mkt.common.choose')}</option>
            {people}
          </Select>
        </Field>
        <Field label={t('mkt.accounts.credentialLocation')} hint={t('mkt.accounts.credentialLocationHint')}>
          <Input value={f.credentialLocation} onChange={up('credentialLocation')} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.accounts.twoFactor')}>
            <Select value={f.twoFactorHolderUserId} onChange={up('twoFactorHolderUserId')}>
              <option value="">—</option>
              {people}
            </Select>
          </Field>
          <Field label={t('mkt.accounts.lastRotated')}>
            <Input type="date" dir="ltr" max={riyadhToday()} value={f.lastRotatedAt} onChange={up('lastRotatedAt')} />
          </Field>
        </div>
        <Field label={t('mkt.accounts.recovery')}>
          <Input value={f.recoveryOwner} onChange={up('recoveryOwner')} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

interface Doc {
  _id: string;
  type: string;
  typeAr: string;
  titleAr: string;
  attachmentId: string;
  version: number;
  versions: number;
  expiryDate: string | null;
  uploadedByName: string;
  uploadedAt: string;
}
/** «حفظ جميع المستندات في ملف المشروع» with the uploader and the time of every upload [MKT §6.2–6.5, §7.1]. */
export function DocumentsTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const [old, setOld] = useState(false);
  const key = ['mkt', 'project', projectId, 'documents', old];
  const q = useQuery({
    queryKey: key,
    queryFn: () => get<{ items: Doc[]; types: { code: string; labelAr: string }[]; canUpload: boolean; canDelete: boolean }>(`/marketing/projects/${projectId}/documents?includeOld=${old}`),
  });
  const [adding, setAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (id: string) => del(`/marketing/projects/${projectId}/documents/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mkt', 'project', projectId] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Card
      title={t('mkt.documents.title')}
      actions={
        <>
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" className="size-4" checked={old} onChange={(e) => setOld(e.target.checked)} />
            {t('mkt.documents.showOld')}
          </label>
          {q.data?.canUpload && <Button onClick={() => setAdding(true)}>{t('mkt.documents.upload')}</Button>}
        </>
      }
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.documents.empty')} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.items.map((d) => (
            <li key={d._id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-start gap-3">
                <FileText className="mt-0.5 size-5 shrink-0 text-red-600" aria-hidden />
                <div className="min-w-0">
                  <button type="button" className="text-start font-medium text-brand-700 hover:underline" onClick={() => downloadAttachment(d.attachmentId)}>
                    {d.titleAr}
                  </button>
                  <p className="text-xs text-slate-500">
                    {d.typeAr} · {t('mkt.documents.uploadedBy', { name: d.uploadedByName, date: formatDateTime(d.uploadedAt) })}
                    {d.expiryDate && ` · ${t('mkt.documents.expires')} ${formatDate(d.expiryDate)}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {d.versions > 1 && <Badge>{t('mkt.documents.version', { n: d.version, of: d.versions })}</Badge>}
                {q.data.canDelete && d.type !== 'contract' && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700" onClick={() => window.confirm(t('common.deleteConfirm')) && remove.mutate(d._id)}>
                    {t('actions.delete')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {adding && q.data && <DocumentDialog projectId={projectId} types={q.data.types} existing={q.data.items} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function DocumentDialog({ projectId, types, existing, onClose }: { projectId: string; types: { code: string; labelAr: string }[]; existing: Doc[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [type, setType] = useState(types[0]?.code ?? 'profile');
  const [titleAr, setTitle] = useState('');
  const [expiryDate, setExpiry] = useState('');
  const [attachmentId, setAttachment] = useState('');
  const titles = [...new Set(existing.filter((d) => d.type === type).map((d) => d.titleAr))];
  const save = useMutation({
    mutationFn: () => post(`/marketing/projects/${projectId}/documents`, { type, titleAr, attachmentId, expiryDate: expiryDate ? `${expiryDate}T00:00:00+03:00` : undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt', 'project', projectId] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('mkt.documents.upload')}>
      <div className="space-y-3">
        <Field label={t('mkt.documents.type')} required>
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            {types.map((x) => (
              <option key={x.code} value={x.code}>
                {x.labelAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('mkt.documents.name')} required hint={titles.length ? t('mkt.documents.sameNameHint') : undefined}>
          <Input value={titleAr} onChange={(e) => setTitle(e.target.value)} list="mkt-doc-titles" />
          <datalist id="mkt-doc-titles">
            {titles.map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        </Field>
        <Field label={t('mkt.documents.expiryOptional')}>
          <Input type="date" dir="ltr" value={expiryDate} onChange={(e) => setExpiry(e.target.value)} />
        </Field>
        <FileUploader onUploaded={(a) => setAttachment(a.attachmentId)} label={t('mkt.documents.file')} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!attachmentId || titleAr.trim().length < 2}>
            {t('actions.save')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

interface Contract {
  _id: string;
  kind: string;
  counterpartyName: string;
  startDate: string;
  endDate: string | null;
  expired: boolean;
  attachmentId: string;
  notes: string;
  createdByName: string;
  createdAt: string;
}
/** «عقود التعاون»: influencers, celebrities and cooperating entities; several per project [MKT §6.3, §7.1]. */
export function ContractsTab({ projectId, meta }: { projectId: string; meta: MarketingMeta }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['mkt', 'project', projectId, 'contracts'], queryFn: () => get<{ items: Contract[]; canAdd: boolean; canDelete: boolean }>(`/marketing/projects/${projectId}/contracts`) });
  const [adding, setAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (id: string) => del(`/marketing/projects/${projectId}/contracts/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mkt', 'project', projectId] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Card title={t('mkt.contracts.title')} actions={q.data?.canAdd && <Button onClick={() => setAdding(true)}>{t('mkt.contracts.add')}</Button>}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.contracts.empty')} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.items.map((c) => (
            <li key={c._id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <button type="button" className="text-start font-medium text-brand-700 hover:underline" onClick={() => downloadAttachment(c.attachmentId)}>
                  {c.counterpartyName}
                </button>
                <p className="text-xs text-slate-500 tabular">
                  {c.kind} · {formatDate(c.startDate)} — {c.endDate ? formatDate(c.endDate) : t('mkt.projects.open')} · {c.createdByName}
                </p>
                {c.notes && <p className="text-xs text-slate-600">{c.notes}</p>}
              </div>
              <div className="flex items-center gap-1">
                {c.expired && <Badge tone="red">{t('mkt.contracts.expired')}</Badge>}
                {q.data.canDelete && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700" onClick={() => window.confirm(t('common.deleteConfirm')) && remove.mutate(c._id)}>
                    {t('actions.delete')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {adding && <ContractDialog projectId={projectId} meta={meta} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function ContractDialog({ projectId, meta, onClose }: { projectId: string; meta: MarketingMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ kind: meta.lists.contractKinds.values[0] ?? '', counterpartyName: '', startDate: riyadhToday(), endDate: '', notes: '' });
  const [attachmentId, setAttachment] = useState('');
  const save = useMutation({
    mutationFn: () => post(`/marketing/projects/${projectId}/contracts`, { ...f, endDate: f.endDate || undefined, notes: f.notes || undefined, attachmentId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt', 'project', projectId] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.contracts.add')}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.contracts.kind')} required>
            <Select value={f.kind} onChange={up('kind')}>
              {meta.lists.contractKinds.values.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.contracts.counterparty')} required>
            <Input value={f.counterpartyName} onChange={up('counterpartyName')} />
          </Field>
          <Field label={t('mkt.projects.startDate')} required>
            <Input type="date" dir="ltr" value={f.startDate} onChange={up('startDate')} />
          </Field>
          <Field label={t('mkt.projects.endDate')} hint={t('mkt.contracts.endHint')}>
            <Input type="date" dir="ltr" value={f.endDate} onChange={up('endDate')} />
          </Field>
        </div>
        <Field label={t('mkt.common.notes')}>
          <Textarea rows={2} value={f.notes} onChange={up('notes')} />
        </Field>
        <FileUploader onUploaded={(a) => setAttachment(a.attachmentId)} label={t('mkt.contracts.file')} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!attachmentId || f.counterpartyName.trim().length < 2}>
            {t('actions.save')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
