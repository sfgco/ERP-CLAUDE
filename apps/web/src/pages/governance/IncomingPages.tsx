import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { govIncomingCancelSchema, govIncomingInputSchema } from '@eayni/shared';
import { get, post, put } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import {
  Alert,
  Badge,
  Button,
  Card,
  DateInput,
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
import type { GovFile, Paged } from './_data';
import { Day, FILTER_CARD, FileList, GovNumber, When, reason, useGovRefusal } from './_ui';

/**
 * «الخطابات والمستندات الواردة» [POL-ADM-001 control 8; DECISIONS §47 NUM2 «الوارد» I1–I10]: the register, «قيد وارد
 * جديد» and one record with its log. The registration number `NTC-REC-YYYY-NNN` is the system's, issued when the record
 * is saved; the sender's own number stays beside it. The API decides who sees and does what (`meta`, `can`); the screens
 * only follow it.
 */
interface IncomingMeta {
  reader: boolean;
  writer: boolean;
  executive: boolean;
  scope: 'all' | 'department' | null;
  departments: { id: string; nameAr: string }[];
  states: { code: string; labelAr: string }[];
}
interface IncomingRow {
  _id: string;
  code: string;
  senderName: string;
  originalNumber: string;
  originalDate: string | null;
  receivedDate: string;
  subject: string;
  referredDepartmentId: string | null;
  referredDepartmentNameAr: string;
  state: string;
  stateAr: string;
  createdByName: string;
  createdAt: string;
}
interface Incoming extends IncomingRow {
  departmentNameAr: string;
  summary: string;
  notes: string;
  referredAt: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  codeStateAr: string;
  files: GovFile[];
  events: {
    type: string;
    typeAr: string;
    departmentNameAr: string;
    note: string;
    byName: string;
    at: string;
  }[];
  can: { edit: boolean; refer: boolean; cancel: boolean };
}
type Uploaded = { attachmentId: string; fileName: string };

const STATE_TONE: Record<string, 'green' | 'red' | 'slate'> = { registered: 'green', cancelled: 'red' };
const useIncomingMeta = () =>
  useQuery({
    queryKey: ['governance', 'incoming', 'meta'],
    queryFn: () => get<IncomingMeta>('/governance/incoming/meta'),
    staleTime: 30_000,
  });

/** The sender's own number, as written by the sender (its direction from its own text). */
function OriginalNumber({ value }: { value: string }) {
  return <bdi className="whitespace-nowrap">{value}</bdi>;
}

function Files({
  files,
  onAdd,
  onRemove,
}: {
  files: Uploaded[];
  onAdd: (f: Uploaded) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <FileUploader onUploaded={onAdd} label={t('gov.common.attach')} />
      {files.map((f) => (
        <div key={f.attachmentId} className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 break-words">{f.fileName}</span>
          <Button variant="ghost" className="max-md:min-h-11" onClick={() => onRemove(f.attachmentId)}>
            {t('gov.common.remove')}
          </Button>
        </div>
      ))}
    </div>
  );
}

// ---- The register ------------------------------------------------------------------------------------------------
export function GovIncomingListPage() {
  const { t } = useTranslation();
  const meta = useIncomingMeta();
  const [sp, setSp] = useSearchParams();
  const qs = sp.toString();
  const list = useQuery({
    queryKey: ['governance', 'incoming', 'list', qs],
    queryFn: () => get<Paged<IncomingRow>>(`/governance/incoming?${qs}`),
    enabled: !!meta.data?.reader,
  });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n);
  };
  if (meta.isLoading) return <Spinner />;
  if (meta.error) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data?.reader) return <Alert kind="warning">{t('gov.incoming.noPlace')}</Alert>;
  const page = Number(sp.get('page') ?? '1') || 1;
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.limit)) : 1;
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('gov.incoming.title')}
        subtitle={t('gov.incoming.subtitle')}
        actions={
          meta.data.writer ? (
            <Link to="/governance/incoming/new">
              <Button>{t('gov.incoming.new')}</Button>
            </Link>
          ) : null
        }
      />
      {meta.data.scope === 'department' && <Alert kind="info">{t('gov.incoming.departmentScope')}</Alert>}
      {/* On a phone the filters fold behind the filter button (DECISIONS §46 M1, M8). */}
      <Card className={FILTER_CARD}>
        <FilterBar
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
          active={activeFilterCount(sp)}
          onClear={() => setSp({})}
        >
          <Field label={t('gov.common.search')} hint={t('gov.incoming.searchHint')}>
            <Input
              key={sp.get('q') ?? ''}
              defaultValue={sp.get('q') ?? ''}
              onBlur={(e) => set('q', e.target.value.trim())}
            />
          </Field>
          <Field label={t('gov.incoming.state')}>
            <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              {meta.data.states.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.incoming.referredTo')}>
            <Select
              value={sp.get('referredDepartmentId') ?? ''}
              onChange={(e) => set('referredDepartmentId', e.target.value)}
            >
              <option value="">{t('gov.common.all')}</option>
              {meta.data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.incoming.from')}>
            <DateInput value={sp.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
          </Field>
          <Field label={t('gov.incoming.to')}>
            <DateInput value={sp.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
          </Field>
        </FilterBar>
      </Card>
      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={t('gov.incoming.empty')} />
      ) : (
        <Card>
          {/* On a phone: the number, the sender, the subject, the date and the state on the card (DECISIONS §46 M8). */}
          <Table
            primary={[0, 1, 3, 4, 6]}
            head={[
              t('gov.incoming.code'),
              t('gov.incoming.sender'),
              t('gov.incoming.originalNumberShort'),
              t('gov.incoming.subject'),
              t('gov.incoming.receivedDate'),
              t('gov.incoming.referredTo'),
              t('gov.incoming.state'),
            ]}
          >
            {list.data.items.map((d) => (
              <tr key={d._id}>
                <Td>
                  <GovNumber value={d.code} to={`/governance/incoming/${d._id}`} />
                </Td>
                <Td>{d.senderName}</Td>
                <Td>
                  <OriginalNumber value={d.originalNumber} />
                </Td>
                <Td className="min-w-48">
                  <Link to={`/governance/incoming/${d._id}`} className="hover:underline">
                    {d.subject}
                  </Link>
                </Td>
                <Td>
                  <Day at={d.receivedDate} />
                </Td>
                <Td>{d.referredDepartmentNameAr || t('gov.incoming.notReferred')}</Td>
                <Td>
                  <Badge tone={STATE_TONE[d.state] ?? 'slate'}>{d.stateAr}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
            <span>{t('gov.common.total', { n: list.data.total })}</span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => set('page', String(page - 1))}
                >
                  {t('gov.incoming.prev')}
                </Button>
                <span>{t('gov.incoming.pageOf', { page, pages })}</span>
                <Button
                  variant="secondary"
                  disabled={page >= pages}
                  onClick={() => set('page', String(page + 1))}
                >
                  {t('gov.incoming.next')}
                </Button>
              </span>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

// ---- «قيد وارد جديد» --------------------------------------------------------------------------------------------------
export function GovNewIncomingPage() {
  const { t } = useTranslation();
  const meta = useIncomingMeta();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    senderName: '',
    originalNumber: '',
    originalDate: '',
    receivedDate: riyadhToday(),
    subject: '',
    summary: '',
    referredDepartmentId: '',
    notes: '',
  });
  const [files, setFiles] = useState<Uploaded[]>([]);
  const body = { ...form, attachmentIds: files.map((f) => f.attachmentId) };
  const { errors, refusal, refused } = useGovRefusal(body, govIncomingInputSchema);
  const save = useMutation({
    mutationFn: () => post<Incoming>('/governance/incoming', body),
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: ['governance', 'incoming'] });
      nav(`/governance/incoming/${d._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading) return <Spinner />;
  if (meta.error) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data?.writer) return <Alert kind="warning">{t('gov.incoming.writersOnly')}</Alert>;
  const upd = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.incoming.new')} subtitle={t('gov.incoming.newSubtitle')} />
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('gov.incoming.sender')} required error={errors.senderName}>
            <Input
              value={form.senderName}
              maxLength={200}
              onChange={(e) => upd('senderName', e.target.value)}
            />
          </Field>
          <Field label={t('gov.incoming.originalNumber')} required error={errors.originalNumber}>
            <Input
              value={form.originalNumber}
              maxLength={100}
              onChange={(e) => upd('originalNumber', e.target.value)}
            />
          </Field>
          <Field
            label={t('gov.incoming.originalDate')}
            hint={t('gov.common.optional')}
            error={errors.originalDate}
          >
            <DateInput
              value={form.originalDate}
              max={form.receivedDate || undefined}
              onChange={(e) => upd('originalDate', e.target.value)}
            />
          </Field>
          <Field label={t('gov.incoming.receivedDate')} required error={errors.receivedDate}>
            <DateInput
              value={form.receivedDate}
              max={riyadhToday()}
              onChange={(e) => upd('receivedDate', e.target.value)}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label={t('gov.incoming.subject')} required error={errors.subject}>
              <Input value={form.subject} maxLength={300} onChange={(e) => upd('subject', e.target.value)} />
            </Field>
          </div>
          <div className="md:col-span-2">
            <Field label={t('gov.incoming.summary')} hint={t('gov.common.optional')} error={errors.summary}>
              <Textarea rows={4} value={form.summary} onChange={(e) => upd('summary', e.target.value)} />
            </Field>
          </div>
          <Field
            label={t('gov.incoming.referredTo')}
            hint={t('gov.incoming.referHint')}
            error={errors.referredDepartmentId}
          >
            <Select
              value={form.referredDepartmentId}
              onChange={(e) => upd('referredDepartmentId', e.target.value)}
            >
              <option value="">{t('gov.incoming.notReferred')}</option>
              {meta.data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.fields.attachments')} hint={t('gov.common.optional')}>
            <Files
              files={files}
              onAdd={(f) => setFiles((s) => [...s, f])}
              onRemove={(id) => setFiles((s) => s.filter((x) => x.attachmentId !== id))}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label={t('gov.incoming.notes')} hint={t('gov.common.optional')} error={errors.notes}>
              <Textarea rows={3} value={form.notes} onChange={(e) => upd('notes', e.target.value)} />
            </Field>
          </div>
        </div>
        <p className="mt-3 text-sm text-slate-500">{t('gov.incoming.codeAtSave')}</p>
        {/* On a phone the bar stays at the bottom while the form scrolls; from `md` up where it was (DECISIONS §46 M8). */}
        <FormActions className="mt-4 md:justify-start">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('gov.incoming.register')}
          </Button>
          <Link to="/governance/incoming">
            <Button variant="secondary" className="max-md:w-full">
              {t('gov.common.cancel')}
            </Button>
          </Link>
        </FormActions>
      </Card>
    </div>
  );
}

// ---- One record --------------------------------------------------------------------------------------------------
function EditCard({ d, onDone }: { d: Incoming; onDone: (x: Incoming) => void }) {
  const { t } = useTranslation();
  const [summary, setSummary] = useState(d.summary);
  const [notes, setNotes] = useState(d.notes);
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [refusal, setRefusal] = useState('');
  const save = useMutation({
    mutationFn: () =>
      put<Incoming>(`/governance/incoming/${d._id}`, {
        summary,
        notes,
        attachmentIds: files.map((f) => f.attachmentId),
      }),
    onSuccess: (x) => {
      setFiles([]);
      setRefusal('');
      onDone(x);
    },
    onError: (e) => setRefusal(reason(e)),
  });
  return (
    <Card title={t('gov.incoming.edit')}>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <p className="mb-3 text-sm text-slate-500">{t('gov.incoming.frozenHint')}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <Field label={t('gov.incoming.summary')}>
            <Textarea rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} />
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field label={t('gov.incoming.notes')}>
            <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
        <Field label={t('gov.incoming.addFiles')} hint={t('gov.incoming.filesStay')}>
          <Files
            files={files}
            onAdd={(f) => setFiles((s) => [...s, f])}
            onRemove={(id) => setFiles((s) => s.filter((x) => x.attachmentId !== id))}
          />
        </Field>
      </div>
      <FormActions className="mt-4 md:justify-start">
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          {t('gov.common.save')}
        </Button>
      </FormActions>
    </Card>
  );
}

function ReferCard({
  d,
  departments,
  onDone,
}: {
  d: Incoming;
  departments: IncomingMeta['departments'];
  onDone: (x: Incoming) => void;
}) {
  const { t } = useTranslation();
  const [departmentId, setDepartmentId] = useState('');
  const [refusal, setRefusal] = useState('');
  const refer = useMutation({
    mutationFn: () => post<Incoming>(`/governance/incoming/${d._id}/refer`, { departmentId }),
    onSuccess: (x) => {
      setDepartmentId('');
      setRefusal('');
      onDone(x);
    },
    onError: (e) => setRefusal(reason(e)),
  });
  return (
    <Card title={t('gov.incoming.referTitle')}>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={t('gov.incoming.referredTo')} required hint={t('gov.incoming.referHint')}>
          <Select
            value={departmentId}
            onChange={(e) => {
              setDepartmentId(e.target.value);
              setRefusal('');
            }}
          >
            <option value="">{t('gov.common.choose')}</option>
            {departments
              .filter((x) => x.id !== d.referredDepartmentId)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nameAr}
                </option>
              ))}
          </Select>
        </Field>
      </div>
      <FormActions className="mt-3 md:justify-start">
        <Button loading={refer.isPending} onClick={() => refer.mutate()}>
          {t('gov.incoming.refer')}
        </Button>
      </FormActions>
    </Card>
  );
}

function CancelCard({ d, onDone }: { d: Incoming; onDone: (x: Incoming) => void }) {
  const { t } = useTranslation();
  const [why, setWhy] = useState('');
  const { errors, refusal, refused, clear } = useGovRefusal({ reason: why }, govIncomingCancelSchema);
  const cancel = useMutation({
    mutationFn: () => post<Incoming>(`/governance/incoming/${d._id}/cancel`, { reason: why }),
    onSuccess: (x) => {
      clear();
      onDone(x);
    },
    onError: refused,
  });
  return (
    <Card title={t('gov.incoming.cancel')}>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Field
        label={t('gov.incoming.cancelReason')}
        required
        error={errors.reason}
        hint={t('gov.incoming.cancelHint')}
      >
        <Textarea rows={3} value={why} onChange={(e) => setWhy(e.target.value)} />
      </Field>
      <FormActions className="mt-3 md:justify-start">
        <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
          {t('gov.incoming.cancel')}
        </Button>
      </FormActions>
    </Card>
  );
}

export function GovIncomingPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const meta = useIncomingMeta();
  const q = useQuery({
    queryKey: ['governance', 'incoming', 'one', id],
    queryFn: () => get<Incoming>(`/governance/incoming/${id}`),
  });
  const done = (x: Incoming) => {
    qc.setQueryData(['governance', 'incoming', 'one', id], x);
    void qc.invalidateQueries({ queryKey: ['governance', 'incoming', 'list'] });
  };
  if (q.isLoading || meta.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="space-y-4">
      <PageHeader
        title={d.subject}
        subtitle={d.senderName}
        actions={<Badge tone={STATE_TONE[d.state] ?? 'slate'}>{d.stateAr}</Badge>}
      />
      {d.cancelReason && (
        <Alert kind="warning">{t('gov.incoming.cancelledBecause', { reason: d.cancelReason })}</Alert>
      )}
      <Card>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-slate-500">{t('gov.incoming.code')}</dt>
            <dd className="text-base font-semibold">
              <GovNumber value={d.code} />
            </dd>
            <dd className="text-xs text-slate-500">
              {d.codeStateAr
                ? t('gov.incoming.inCodingRegister', { state: d.codeStateAr })
                : t('gov.incoming.codeFinal')}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.incoming.sender')}</dt>
            <dd>{d.senderName}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.incoming.originalNumber')}</dt>
            <dd>
              <OriginalNumber value={d.originalNumber} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.incoming.originalDate')}</dt>
            <dd>
              <Day at={d.originalDate} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.incoming.receivedDate')}</dt>
            <dd>
              <Day at={d.receivedDate} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.incoming.referredTo')}</dt>
            <dd>{d.referredDepartmentNameAr || t('gov.incoming.notReferred')}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.incoming.registeredBy', { name: d.createdByName })}</dt>
            <dd>
              <When at={d.createdAt} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.incoming.desk')}</dt>
            <dd>{d.departmentNameAr}</dd>
          </div>
        </dl>
        <h2 className="mt-5 font-semibold">{t('gov.incoming.summary')}</h2>
        <p className="mt-1 whitespace-pre-wrap text-slate-800">{d.summary || '—'}</p>
        {(d.notes || d.can.edit) && (
          <>
            <h2 className="mt-4 font-semibold">{t('gov.incoming.notes')}</h2>
            <p className="mt-1 whitespace-pre-wrap text-slate-800">{d.notes || '—'}</p>
          </>
        )}
        <h2 className="mt-4 font-semibold">{t('gov.fields.attachments')}</h2>
        <div className="mt-1">
          <FileList files={d.files} />
        </div>
      </Card>
      {d.can.edit && <EditCard key={`${d.summary}:${d.notes}:${d.files.length}`} d={d} onDone={done} />}
      {d.can.refer && meta.data && <ReferCard d={d} departments={meta.data.departments} onDone={done} />}
      {d.can.cancel && <CancelCard d={d} onDone={done} />}
      <Card title={t('gov.common.log')}>
        <ol className="space-y-2 text-sm">
          {d.events.map((e, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2">
              <span>
                <span className="font-medium">{e.typeAr}</span>
                {e.departmentNameAr && <span className="ms-1">{e.departmentNameAr}</span>}
                {e.byName && <span className="text-slate-500"> — {e.byName}</span>}
                {e.note && <span className="block whitespace-pre-wrap text-slate-700">{e.note}</span>}
              </span>
              <When at={e.at} />
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
