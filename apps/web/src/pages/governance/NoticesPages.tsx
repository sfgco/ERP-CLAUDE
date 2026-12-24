import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { govNoticeInputSchema } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FileUploader } from '@/shared/files/FileUploader';
import { PeoplePicker } from '@/shared/ui/PeoplePicker';
import { type GovFile, type Paged } from './_data';
import { FILTER_CARD, FileList, GovNumber, TAP, When, useGovRefusal } from './_ui';

/**
 * The notice screens through Governance's API or Business Development's (`base` — port P5, bd-b3): one notice store, each
 * sender with its own register; the page titles come from the desk's labels, everything else is shared.
 */
type Base = '/governance' | '/bd';
const nsOf = (base: Base) => (base === '/bd' ? 'bd.notices' : 'gov.notices');
function useDeskMeta(base: Base) {
  return useQuery({ queryKey: [base === '/bd' ? 'bd' : 'governance', 'meta'], queryFn: () => get<{ member: boolean; reader: boolean; noPlaceAr: string | null; departments: { id: string; nameAr: string; code: string }[] }>(`${base}/meta`), staleTime: 60_000 });
}
function DeskReaderOnly({ base, children }: { base: Base; children: ReactNode }) {
  const meta = useDeskMeta(base);
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.reader) return <Alert kind="warning">{meta.data?.noPlaceAr ?? ''}</Alert>;
  return <>{children}</>;
}

/** Under a circular's code: the notice's own number, kept as its internal reference (DECISIONS §47 NUM2 G5). */
function InternalRef({ value }: { value: string }) {
  const { t } = useTranslation();
  return (
    <p className="mb-2 text-xs text-slate-500">
      {t('gov.notices.internalRef')} <GovNumber value={value} />
    </p>
  );
}

/** «الإشعارات والتعاميم» [GOV §1.7, §2 «إرسال الإشعارات», §4; DECISIONS §34 Q10–Q13]. */
interface NoticeRow {
  _id: string;
  number: string;
  /** A circular's official code (POL-ADM-001, DECISIONS §47 NUM2 G5): shown as its number; `number` is then its reference. */
  code: string | null;
  title: string;
  type: string;
  typeAr: string;
  recipientKind: string;
  recipientKindAr: string;
  recipientDepartmentsAr: string[];
  recipientCount: number;
  readCount: number;
  sentAt: string;
  sentByName: string;
  newsId: string | null;
}
interface Notice extends NoticeRow {
  body: string;
  files: GovFile[];
  recipients: { userId: string; nameAr: string; departmentNameAr: string; read: boolean; readAr: string; readAt: string | null }[];
}
interface MyNotice {
  _id: string;
  number: string;
  code: string | null;
  title: string;
  body?: string;
  typeAr: string;
  sentAt: string;
  sentByName: string;
  read?: boolean;
  readAr?: string;
  readAt: string | null;
  files?: GovFile[];
  newsId?: string | null;
}
const TYPES = ['alert', 'circular', 'reminder', 'note'] as const;
const KINDS = ['employee', 'department', 'all'] as const;

export function GovNoticesPage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const meta = useDeskMeta(base);
  const [sp, setSp] = useSearchParams();
  const qs = sp.toString();
  const list = useQuery({ queryKey: [base, 'notices', qs], queryFn: () => get<Paged<NoticeRow>>(`${base}/notices?${qs}`), enabled: !!meta.data?.reader });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n);
  };
  return (
    <DeskReaderOnly base={base}>
      <div className="space-y-4">
        <PageHeader title={t(`${nsOf(base)}.title`)} subtitle={t(`${nsOf(base)}.subtitle`)} actions={meta.data?.member ? <Link to={`${base}/notices/new`}><Button>{t('gov.notices.new')}</Button></Link> : null} />
        {/* On a phone the filters fold behind the filter button (DECISIONS §46 M1, M8). */}
        <Card className={FILTER_CARD}>
          <FilterBar className="grid gap-3 sm:grid-cols-3" active={activeFilterCount(sp)} onClear={() => setSp({})}>
            <Field label={t('gov.common.search')}>
              <Input key={sp.get('q') ?? ''} defaultValue={sp.get('q') ?? ''} onBlur={(e) => set('q', e.target.value.trim())} />
            </Field>
            <Field label={t('gov.notices.type')}>
              <Select value={sp.get('type') ?? ''} onChange={(e) => set('type', e.target.value)}>
                <option value="">{t('gov.common.all')}</option>
                {TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`gov.notices.types.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('gov.notices.recipient')}>
              <Select value={sp.get('recipientKind') ?? ''} onChange={(e) => set('recipientKind', e.target.value)}>
                <option value="">{t('gov.common.all')}</option>
                {KINDS.map((x) => (
                  <option key={x} value={x}>
                    {t(`gov.notices.kinds.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </FilterBar>
        </Card>
        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('gov.notices.empty')} />
        ) : (
          <Card>
            <Table head={[t('gov.notices.number'), t('gov.notices.titleField'), t('gov.notices.type'), t('gov.notices.recipient'), t('gov.notices.readStatus'), t('gov.notices.sentAt')]}>
              {list.data.items.map((n) => (
                <tr key={n._id}>
                  <Td>
                    <GovNumber value={n.code ?? n.number} to={`${base}/notices/${n._id}`} />
                  </Td>
                  <Td className="min-w-48">{n.title}</Td>
                  <Td>
                    <Badge tone={n.type === 'circular' ? 'brand' : n.type === 'alert' ? 'red' : 'slate'}>{n.typeAr}</Badge>
                  </Td>
                  <Td>{n.recipientKind === 'department' ? n.recipientDepartmentsAr.join(t('gov.common.sep')) : n.recipientKindAr}</Td>
                  <Td>{t('gov.notices.readOf', { read: n.readCount, total: n.recipientCount })}</Td>
                  <Td>
                    <When at={n.sentAt} />
                  </Td>
                </tr>
              ))}
            </Table>
            <p className="mt-2 text-sm text-slate-500">{t('gov.common.total', { n: list.data.total })}</p>
          </Card>
        )}
      </div>
    </DeskReaderOnly>
  );
}

export function GovNewNoticePage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const meta = useDeskMeta(base);
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState({ recipientKind: '', recipientUserIds: [] as string[], recipientDepartmentIds: [] as string[], title: '', body: '', type: '' });
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const body = { ...form, attachmentIds: files.map((f) => f.attachmentId) };
  const { errors, refusal, refused } = useGovRefusal(body, govNoticeInputSchema);
  const send = useMutation({
    mutationFn: () => post<Notice>(`${base}/notices`, body),
    onSuccess: (n) => {
      void qc.invalidateQueries({ queryKey: [base] });
      nav(`${base}/notices/${n._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.member) return <Alert kind="warning">{t(`${nsOf(base)}.membersOnly`)}</Alert>;
  const upd = (k: keyof typeof form, v: unknown) => setForm((f) => ({ ...f, [k]: v }));
  const firstOf = (prefix: string) => errors[prefix] ?? Object.entries(errors).find(([k]) => k.startsWith(`${prefix}.`))?.[1];
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.notices.new')} subtitle={t('gov.notices.newSubtitle')} />
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('gov.notices.recipient')} required error={errors.recipientKind}>
            <Select value={form.recipientKind} onChange={(e) => upd('recipientKind', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              {KINDS.map((x) => (
                <option key={x} value={x}>
                  {t(`gov.notices.kinds.${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.notices.type')} required error={errors.type} hint={form.type === 'circular' && form.recipientKind && form.recipientKind !== 'employee' ? t('gov.notices.circularHint') : undefined}>
            <Select value={form.type} onChange={(e) => upd('type', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              {TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`gov.notices.types.${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          {form.recipientKind === 'employee' && (
            <div className="md:col-span-2">
              <Field label={t('gov.notices.employees')} required error={firstOf('recipientUserIds')}>
                <PeoplePicker value={form.recipientUserIds} onChange={(ids) => upd('recipientUserIds', ids)} />
              </Field>
            </div>
          )}
          {form.recipientKind === 'department' && (
            <div className="md:col-span-2">
              <Field label={t('gov.notices.departments')} required error={firstOf('recipientDepartmentIds')}>
                <div className="flex flex-wrap gap-2">
                  {meta.data.departments.map((d) => (
                    <label key={d.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 text-sm">
                      <input
                        type="checkbox"
                        checked={form.recipientDepartmentIds.includes(d.id)}
                        onChange={() => upd('recipientDepartmentIds', form.recipientDepartmentIds.includes(d.id) ? form.recipientDepartmentIds.filter((x) => x !== d.id) : [...form.recipientDepartmentIds, d.id])}
                      />
                      {d.nameAr}
                    </label>
                  ))}
                </div>
              </Field>
            </div>
          )}
          <div className="md:col-span-2">
            <Field label={t('gov.notices.titleField')} required error={errors.title}>
              <Input value={form.title} onChange={(e) => upd('title', e.target.value)} />
            </Field>
          </div>
          <div className="md:col-span-2">
            <Field label={t('gov.notices.body')} required error={errors.body}>
              <Textarea rows={6} value={form.body} onChange={(e) => upd('body', e.target.value)} />
            </Field>
          </div>
          <div className="md:col-span-2">
            <Field label={t('gov.fields.attachments')} hint={t('gov.common.optional')}>
              <div className="space-y-2">
                <FileUploader onUploaded={(f) => setFiles((s) => [...s, f])} label={t('gov.common.attach')} />
                {files.map((f) => (
                  <div key={f.attachmentId} className="flex items-center justify-between gap-2 text-sm">
                    <span>{f.fileName}</span>
                    <Button variant="ghost" onClick={() => setFiles((s) => s.filter((x) => x.attachmentId !== f.attachmentId))}>
                      {t('gov.common.remove')}
                    </Button>
                  </div>
                ))}
              </div>
            </Field>
          </div>
        </div>
        <p className="mt-3 text-sm text-slate-500">{t('gov.notices.noEdit')}</p>
        {/* On a phone the bar stays at the bottom while the form scrolls; from `md` up where it was (DECISIONS §46 M8). */}
        <FormActions className="mt-4 md:justify-start">
          <Button loading={send.isPending} onClick={() => send.mutate()}>
            {t('gov.notices.send')}
          </Button>
          <Link to={`${base}/notices`}>
            <Button variant="secondary" className="max-md:w-full">
              {t('gov.common.cancel')}
            </Button>
          </Link>
        </FormActions>
      </Card>
    </div>
  );
}

export function GovNoticePage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: [base, 'notice', id], queryFn: () => get<Notice>(`${base}/notices/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const n = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={n.title} subtitle={t('gov.notices.sentBy', { name: n.sentByName })} actions={<div className="flex flex-wrap items-center gap-2"><Badge tone="brand">{n.typeAr}</Badge><PdfButton kind={base === '/bd' ? 'bd.notice' : 'governance.notice'} id={n._id} /></div>} />
      <Card title={<GovNumber value={n.code ?? n.number} />}>
        <p className="mb-2 text-sm text-slate-500">
          <When at={n.sentAt} /> · {n.recipientKind === 'department' ? n.recipientDepartmentsAr.join(t('gov.common.sep')) : n.recipientKindAr}
        </p>
        {n.code && <InternalRef value={n.number} />}
        <p className="whitespace-pre-wrap text-slate-800">{n.body}</p>
        <div className="mt-4">
          <FileList files={n.files} />
        </div>
        {n.newsId && (
          <Link className={`mt-3 inline-block text-sm text-brand-700 hover:underline ${TAP}`} to={`/news/${n.newsId}`}>
            {t('gov.notices.inNews')}
          </Link>
        )}
      </Card>
      <Card title={t('gov.notices.readOf', { read: n.readCount, total: n.recipientCount })}>
        <Table head={[t('gov.notices.employee'), t('gov.fields.department'), t('gov.notices.readStatus'), t('gov.notices.readAt')]}>
          {n.recipients.map((r) => (
            <tr key={r.userId}>
              <Td>{r.nameAr}</Td>
              <Td>{r.departmentNameAr}</Td>
              <Td>
                <Badge tone={r.read ? 'green' : 'amber'}>{r.readAr}</Badge>
              </Td>
              <Td>
                <When at={r.readAt} />
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

/** «إشعاراتي من الحوكمة»: what reached the signed-in employee; opening one marks it read. */
export function GovMyNoticesPage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: [base, 'my-notices'], queryFn: () => get<{ items: MyNotice[] }>(`${base}/my-notices`) });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader title={t(`${nsOf(base)}.mineTitle`)} />
      {!q.data.items.length ? (
        <EmptyState title={t('gov.notices.empty')} />
      ) : (
        <Card>
          <Table head={[t('gov.notices.number'), t('gov.notices.titleField'), t('gov.notices.type'), t('gov.notices.sentAt'), t('gov.notices.readStatus')]}>
            {q.data.items.map((n) => (
              <tr key={n._id}>
                <Td>
                  <GovNumber value={n.code ?? n.number} to={`${base}/my-notices/${n._id}`} />
                </Td>
                <Td className={n.read ? '' : 'font-semibold'}>{n.title}</Td>
                <Td>{n.typeAr}</Td>
                <Td>
                  <When at={n.sentAt} />
                </Td>
                <Td>
                  <Badge tone={n.read ? 'green' : 'amber'}>{n.readAr}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  );
}
export function GovMyNoticePage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [base, 'my-notice', id],
    queryFn: async () => {
      const n = await get<MyNotice>(`${base}/my-notices/${id}`);
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      return n;
    },
  });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const n = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={n.title} subtitle={t('gov.notices.sentBy', { name: n.sentByName })} actions={<div className="flex flex-wrap items-center gap-2"><Badge tone="brand">{n.typeAr}</Badge><PdfButton kind={base === '/bd' ? 'bd.my-notice' : 'governance.my-notice'} id={n._id} /></div>} />
      <Card title={<GovNumber value={n.code ?? n.number} />}>
        <p className="mb-2 text-sm text-slate-500">
          <When at={n.sentAt} />
        </p>
        {n.code && <InternalRef value={n.number} />}
        <p className="whitespace-pre-wrap text-slate-800">{n.body}</p>
        <div className="mt-4">
          <FileList files={n.files ?? []} />
        </div>
        <p className="mt-3 text-sm text-emerald-700">
          {t('gov.notices.readAtLine')} <When at={n.readAt} />
        </p>
      </Card>
    </div>
  );
}
