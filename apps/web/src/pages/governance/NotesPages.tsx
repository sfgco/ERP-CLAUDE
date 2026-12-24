import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { govActionInputSchema, govActionReplySchema, govNoteInputSchema, govReturnSchema } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FileUploader } from '@/shared/files/FileUploader';
import { useGovMeta, type GovFile, type Paged } from './_data';
import { Acknowledgments, Day, FILTER_CARD, FileList, GovNumber, When, reason, useGovRefusal } from './_ui';

/** «الملاحظات الرقابية» and «الإجراءات التصحيحية» [GOV §1.10, §2; DECISIONS §34 Q14, Q15]. */
interface NoteRow {
  _id: string;
  number: string;
  title: string;
  kind: string;
  kindAr: string;
  departmentNameAr: string;
  state: string;
  stateAr: string;
  actionCount: number;
  openActions: number;
  lateActions: number;
  createdAt: string;
  createdByName: string;
}
interface NoteAction {
  seq: number;
  responsibleUserId: string;
  responsibleName: string;
  required: string;
  deadline: string;
  late: boolean;
  state: string;
  stateAr: string;
  reply: { text: string; at: string; files: GovFile[] } | null;
  returnReason: string | null;
  closedByName: string | null;
  closedAt: string | null;
  canReply: boolean;
  canClose: boolean;
  acknowledgments?: { nameAr: string; at: string }[];
  canAcknowledge?: boolean;
}
interface Note extends NoteRow {
  departmentId: string;
  description: string;
  employeeName: string | null;
  files: GovFile[];
  closingNote: string | null;
  closedByName: string | null;
  actions: NoteAction[];
  events: { type: string; typeAr: string; actionSeq: number | null; note: string; byName: string; at: string }[];
  can: { addAction: boolean; close: boolean; governance: boolean; acknowledge?: boolean };
  acknowledgments?: { nameAr: string; at: string }[];
}
interface Person {
  userId: string;
  nameAr: string;
}
type Uploaded = { attachmentId: string; fileName: string };
const ACTION_TONE: Record<string, 'slate' | 'amber' | 'green' | 'red' | 'blue'> = { requested: 'blue', replied: 'amber', closed: 'green', returned: 'red' };

function Files({ files, onAdd, onRemove }: { files: Uploaded[]; onAdd: (f: Uploaded) => void; onRemove: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <FileUploader onUploaded={onAdd} label={t('gov.common.attach')} />
      {files.map((f) => (
        <div key={f.attachmentId} className="flex items-center justify-between gap-2 text-sm">
          <span>{f.fileName}</span>
          <Button variant="ghost" onClick={() => onRemove(f.attachmentId)}>
            {t('gov.common.remove')}
          </Button>
        </div>
      ))}
    </div>
  );
}

export function GovNotesPage() {
  const { t } = useTranslation();
  const meta = useGovMeta();
  const [sp, setSp] = useSearchParams();
  const qs = sp.toString();
  const list = useQuery({ queryKey: ['governance', 'notes', qs], queryFn: () => get<Paged<NoteRow>>(`/governance/notes?${qs}`) });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n);
  };
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.notes.title')} subtitle={t('gov.notes.subtitle')} actions={meta.data?.member ? <Link to="/governance/notes/new"><Button>{t('gov.notes.new')}</Button></Link> : null} />
      {/* On a phone the filters fold behind the filter button (DECISIONS §46 M1, M8). */}
      <Card className={FILTER_CARD}>
        <FilterBar className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" active={activeFilterCount(sp)} onClear={() => setSp({})}>
          <Field label={t('gov.common.search')}>
            <Input key={sp.get('q') ?? ''} defaultValue={sp.get('q') ?? ''} onBlur={(e) => set('q', e.target.value.trim())} />
          </Field>
          <Field label={t('gov.notes.kind')}>
            <Select value={sp.get('kind') ?? ''} onChange={(e) => set('kind', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              <option value="violation">{t('gov.notes.kinds.violation')}</option>
              <option value="administrative">{t('gov.notes.kinds.administrative')}</option>
            </Select>
          </Field>
          <Field label={t('gov.notes.state')}>
            <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              <option value="open">{t('gov.notes.states.open')}</option>
              <option value="closed">{t('gov.notes.states.closed')}</option>
            </Select>
          </Field>
          {meta.data?.reader && (
            <Field label={t('gov.fields.department')}>
              <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">{t('gov.common.all')}</option>
                {meta.data.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <label className="flex min-h-11 items-center gap-2 self-end text-sm">
            <input type="checkbox" checked={sp.get('overdue') === 'true'} onChange={(e) => set('overdue', e.target.checked ? 'true' : '')} />
            {t('gov.notes.overdueOnly')}
          </label>
        </FilterBar>
      </Card>
      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={t('gov.notes.empty')} />
      ) : (
        <Card>
          {/* On a phone every column, the registration time too: a details button for one value is not worth a tap (DECISIONS §46 M8). */}
          <Table primary={[0, 1, 2, 3, 4, 5, 6]} head={[t('gov.notes.number'), t('gov.notes.titleField'), t('gov.notes.kind'), t('gov.fields.department'), t('gov.notes.actions'), t('gov.notes.state'), t('gov.notes.registeredAt')]}>
            {list.data.items.map((n) => (
              <tr key={n._id}>
                <Td>
                  <GovNumber value={n.number} to={`/governance/notes/${n._id}`} />
                </Td>
                <Td className="min-w-48">{n.title}</Td>
                <Td>
                  <Badge tone={n.kind === 'violation' ? 'red' : 'slate'}>{n.kindAr}</Badge>
                </Td>
                <Td>{n.departmentNameAr}</Td>
                <Td>
                  {t('gov.notes.openOf', { open: n.openActions, total: n.actionCount })}
                  {n.lateActions > 0 && (
                    <span className="ms-2">
                      <Badge tone="red">{t('gov.notes.lateCount', { n: n.lateActions })}</Badge>
                    </span>
                  )}
                </Td>
                <Td>
                  <Badge tone={n.state === 'open' ? 'amber' : 'green'}>{n.stateAr}</Badge>
                </Td>
                <Td>
                  <When at={n.createdAt} />
                </Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-sm text-slate-500">{t('gov.common.total', { n: list.data.total })}</p>
        </Card>
      )}
    </div>
  );
}

export function GovNewNotePage() {
  const { t } = useTranslation();
  const meta = useGovMeta();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState({ departmentId: '', kind: '', title: '', description: '', employeeUserId: '' });
  const [files, setFiles] = useState<Uploaded[]>([]);
  const body = { ...form, employeeUserId: form.employeeUserId || undefined, attachmentIds: files.map((f) => f.attachmentId) };
  const { errors, refusal, refused } = useGovRefusal(body, govNoteInputSchema);
  const people = useQuery({
    queryKey: ['governance', 'people', form.departmentId],
    queryFn: () => get<{ items: Person[] }>(`/governance/people?departmentId=${form.departmentId}`),
    enabled: !!form.departmentId && !!meta.data?.member,
  });
  const save = useMutation({
    mutationFn: () => post<Note>('/governance/notes', body),
    onSuccess: (n) => {
      void qc.invalidateQueries({ queryKey: ['governance'] });
      nav(`/governance/notes/${n._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.member) return <Alert kind="warning">{t('gov.notes.membersOnly')}</Alert>;
  const upd = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v, ...(k === 'departmentId' ? { employeeUserId: '' } : {}) }));
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.notes.new')} subtitle={t('gov.notes.newSubtitle')} />
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('gov.fields.department')} required error={errors.departmentId}>
            <Select value={form.departmentId} onChange={(e) => upd('departmentId', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              {meta.data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.notes.kind')} required error={errors.kind}>
            <Select value={form.kind} onChange={(e) => upd('kind', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              <option value="violation">{t('gov.notes.kinds.violation')}</option>
              <option value="administrative">{t('gov.notes.kinds.administrative')}</option>
            </Select>
          </Field>
          <div className="md:col-span-2">
            <Field label={t('gov.notes.titleField')} required error={errors.title}>
              <Input value={form.title} onChange={(e) => upd('title', e.target.value)} />
            </Field>
          </div>
          <div className="md:col-span-2">
            <Field label={t('gov.notes.description')} required error={errors.description}>
              <Textarea rows={5} value={form.description} onChange={(e) => upd('description', e.target.value)} />
            </Field>
          </div>
          <Field label={t('gov.notes.employee')} hint={t('gov.common.optional')} error={errors.employeeUserId}>
            <Select value={form.employeeUserId} onChange={(e) => upd('employeeUserId', e.target.value)} disabled={!form.departmentId}>
              <option value="">{form.departmentId ? t('gov.common.none') : t('gov.notes.pickDepartmentFirst')}</option>
              {(people.data?.items ?? []).map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.fields.attachments')} hint={t('gov.common.optional')}>
            <Files files={files} onAdd={(f) => setFiles((s) => [...s, f])} onRemove={(id) => setFiles((s) => s.filter((x) => x.attachmentId !== id))} />
          </Field>
        </div>
        {/* On a phone the bar stays at the bottom while the form scrolls; from `md` up where it was (DECISIONS §46 M8). */}
        <FormActions className="mt-4 md:justify-start">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('gov.notes.register')}
          </Button>
          <Link to="/governance/notes">
            <Button variant="secondary" className="max-md:w-full">
              {t('gov.common.cancel')}
            </Button>
          </Link>
        </FormActions>
      </Card>
    </div>
  );
}

function RequestAction({ note }: { note: Note }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({ responsibleUserId: '', required: '', deadline: '' });
  const { errors, refusal, refused, clear } = useGovRefusal(form, govActionInputSchema);
  const people = useQuery({ queryKey: ['governance', 'people', note.departmentId], queryFn: () => get<{ items: Person[] }>(`/governance/people?departmentId=${note.departmentId}`) });
  const send = useMutation({
    mutationFn: () => post<Note>(`/governance/notes/${note._id}/actions`, form),
    onSuccess: (n) => {
      qc.setQueryData(['governance', 'note', note._id], n);
      void qc.invalidateQueries({ queryKey: ['governance', 'notes'] });
      setForm({ responsibleUserId: '', required: '', deadline: '' });
      clear();
    },
    onError: refused,
  });
  return (
    <Card title={t('gov.notes.requestAction')}>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <div className="grid gap-4 md:grid-cols-3">
        <Field label={t('gov.notes.responsible')} required error={errors.responsibleUserId}>
          <Select value={form.responsibleUserId} onChange={(e) => setForm((f) => ({ ...f, responsibleUserId: e.target.value }))}>
            <option value="">{t('gov.common.choose')}</option>
            {(people.data?.items ?? []).map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('gov.notes.deadline')} required error={errors.deadline}>
          <Input type="date" value={form.deadline} onChange={(e) => setForm((f) => ({ ...f, deadline: e.target.value }))} />
        </Field>
        <div className="md:col-span-3">
          <Field label={t('gov.notes.required')} required error={errors.required}>
            <Textarea rows={3} value={form.required} onChange={(e) => setForm((f) => ({ ...f, required: e.target.value }))} />
          </Field>
        </div>
      </div>
      <div className="mt-3">
        <Button loading={send.isPending} onClick={() => send.mutate()}>
          {t('gov.notes.sendAction')}
        </Button>
      </div>
    </Card>
  );
}

function ActionCard({ note, a }: { note: Note; a: NoteAction }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [why, setWhy] = useState('');
  // The reply (what was done and its proof) and the return reason: each message goes once its field is fixed.
  const { errors, refusal, refused: fail, clear } = useGovRefusal({ text, attachmentIds: files.map((f) => f.attachmentId), reason: why }, govActionReplySchema.merge(govReturnSchema));
  const done = (n: Note) => {
    qc.setQueryData(['governance', 'note', note._id], n);
    void qc.invalidateQueries({ queryKey: ['governance', 'notes'] });
    void qc.invalidateQueries({ queryKey: ['tasks'] });
    clear();
  };
  const base = `/governance/notes/${note._id}/actions/${a.seq}`;
  const reply = useMutation({ mutationFn: () => post<Note>(`${base}/reply`, { text, attachmentIds: files.map((f) => f.attachmentId) }), onSuccess: done, onError: fail });
  const close = useMutation({ mutationFn: () => post<Note>(`${base}/close`), onSuccess: done, onError: fail });
  const back = useMutation({ mutationFn: () => post<Note>(`${base}/return`, { reason: why }), onSuccess: done, onError: fail });
  const ack = useMutation({
    mutationFn: () => post(`/governance/notes/${note._id}/acknowledge`, { actionSeq: a.seq }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['governance', 'note', note._id] }),
    onError: fail,
  });
  return (
    <Card
      title={t('gov.notes.actionNo', { n: a.seq })}
      actions={
        <div className="flex items-center gap-2">
          {a.late && <Badge tone="red">{t('gov.notes.late')}</Badge>}
          <Badge tone={ACTION_TONE[a.state] ?? 'slate'}>{a.stateAr}</Badge>
        </div>
      }
    >
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Acknowledgments acks={a.acknowledgments ?? []} canAck={!!a.canAcknowledge} onAck={() => ack.mutate()} pending={ack.isPending} />
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-slate-500">{t('gov.notes.responsible')}</dt>
          <dd>{a.responsibleName}</dd>
        </div>
        <div>
          <dt className="text-slate-500">{t('gov.notes.deadline')}</dt>
          <dd>
            <Day at={a.deadline} />
          </dd>
        </div>
        {a.closedByName && (
          <div>
            <dt className="text-slate-500">{t('gov.notes.closedBy')}</dt>
            <dd>
              {a.closedByName} · <When at={a.closedAt} />
            </dd>
          </div>
        )}
        <div className="sm:col-span-3">
          <dt className="text-slate-500">{t('gov.notes.required')}</dt>
          <dd className="whitespace-pre-wrap">{a.required}</dd>
        </div>
      </dl>
      {a.returnReason && a.state === 'returned' && <Alert kind="warning">{t('gov.notes.returnedBecause', { reason: a.returnReason })}</Alert>}
      {a.reply && (
        <div className="mt-3 rounded-md bg-slate-50 p-3 text-sm">
          <p className="mb-1 text-slate-500">
            {t('gov.notes.reply')} · <When at={a.reply.at} />
          </p>
          <p className="whitespace-pre-wrap">{a.reply.text}</p>
          <div className="mt-2">
            <FileList files={a.reply.files} />
          </div>
        </div>
      )}
      {a.canReply && (
        <div className="mt-4 space-y-3">
          <Field label={t('gov.notes.whatWasDone')} required error={errors.text}>
            <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field label={t('gov.notes.proof')} required error={errors.attachmentIds ?? Object.entries(errors).find(([k]) => k.startsWith('attachmentIds.'))?.[1]}>
            <Files files={files} onAdd={(f) => setFiles((s) => [...s, f])} onRemove={(id) => setFiles((s) => s.filter((x) => x.attachmentId !== id))} />
          </Field>
          <Button loading={reply.isPending} onClick={() => reply.mutate()}>
            {t('gov.notes.sendReply')}
          </Button>
        </div>
      )}
      {a.canClose && (
        <div className="mt-4 space-y-3">
          <Field label={t('gov.notes.returnReason')} error={errors.reason} hint={t('gov.notes.returnHint')}>
            <Input value={why} onChange={(e) => setWhy(e.target.value)} />
          </Field>
          <FormActions className="flex-wrap md:justify-start">
            <Button loading={close.isPending} onClick={() => close.mutate()}>
              {t('gov.notes.closeAction')}
            </Button>
            <Button variant="secondary" loading={back.isPending} onClick={() => back.mutate()}>
              {t('gov.notes.returnAction')}
            </Button>
          </FormActions>
        </div>
      )}
    </Card>
  );
}

function CloseNote({ note }: { note: Note }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [refusal, setRefusal] = useState('');
  const close = useMutation({
    mutationFn: () => post<Note>(`/governance/notes/${note._id}/close`, text.trim() ? { note: text.trim() } : {}),
    onSuccess: (n) => {
      qc.setQueryData(['governance', 'note', note._id], n);
      void qc.invalidateQueries({ queryKey: ['governance', 'notes'] });
      setRefusal('');
    },
    onError: (e) => setRefusal(reason(e)),
  });
  return (
    <Card title={t('gov.notes.closeNote')}>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Field label={t('gov.notes.closingNote')} required={!note.actions.length} hint={note.actions.length ? t('gov.common.optional') : t('gov.notes.closingNeeded')}>
        <Textarea
          rows={3}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setRefusal(''); // the closing note is the form's one field (owner's walk 2026-12-09, point 4)
          }}
        />
      </Field>
      <div className="mt-3">
        <Button loading={close.isPending} onClick={() => close.mutate()}>
          {t('gov.notes.closeNote')}
        </Button>
      </div>
    </Card>
  );
}

export function GovNotePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['governance', 'note', id], queryFn: () => get<Note>(`/governance/notes/${id}`) });
  const qc = useQueryClient();
  const ack = useMutation({ mutationFn: () => post(`/governance/notes/${id}/acknowledge`, {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ['governance', 'note', id] }) });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const n = q.data;
  return (
    <div className="space-y-4">
      <PageHeader
        title={n.title}
        subtitle={`${n.departmentNameAr} · ${n.kindAr}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={n.state === 'open' ? 'amber' : 'green'}>{n.stateAr}</Badge>
            <PdfButton kind="governance.note" id={n._id} />
          </div>
        }
      />
      <Card title={<GovNumber value={n.number} />}>
        <p className="mb-2 text-sm text-slate-500">
          {t('gov.notes.registeredBy', { name: n.createdByName })} · <When at={n.createdAt} />
          {n.employeeName ? ` · ${t('gov.notes.employee')}: ${n.employeeName}` : ''}
        </p>
        <p className="whitespace-pre-wrap text-slate-800">{n.description}</p>
        <div className="mt-3">
          <FileList files={n.files} />
        </div>
        {n.closingNote && <Alert kind="success">{t('gov.notes.closedWith', { note: n.closingNote })}</Alert>}
      </Card>
      {ack.isError && <Alert kind="error">{reason(ack.error)}</Alert>}
      <Acknowledgments acks={n.acknowledgments ?? []} canAck={!!n.can.acknowledge} onAck={() => ack.mutate()} pending={ack.isPending} />
      {n.actions.map((a) => (
        <ActionCard key={a.seq} note={n} a={a} />
      ))}
      {!n.actions.length && <EmptyState title={t('gov.notes.noActions')} />}
      {n.can.addAction && <RequestAction note={n} />}
      {n.can.close && <CloseNote note={n} />}
      <Card title={t('gov.common.log')}>
        <ol className="space-y-2 text-sm">
          {n.events.map((e, i) => (
            <li key={i} className="flex flex-wrap gap-2">
              <span className="font-medium">{e.typeAr}</span>
              {e.actionSeq ? <span className="text-slate-500">{t('gov.notes.actionNo', { n: e.actionSeq })}</span> : null}
              <span className="text-slate-500">{e.byName}</span>
              <span className="text-slate-500">
                <When at={e.at} />
              </span>
              {e.note && <span className="w-full whitespace-pre-wrap text-slate-700">{e.note}</span>}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
