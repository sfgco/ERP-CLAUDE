import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { govReplySchema, govReturnSchema, govTaskInputSchema } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FileUploader } from '@/shared/files/FileUploader';
import { useGovMeta, type GovTask, type GovTaskRow, type Paged } from './_data';
import { Acknowledgments, Day, FILTER_CARD, FileList, GovNumber, StatusBadges, When, useGovRefusal } from './_ui';

/**
 * Governance tasks [GOV §1.8, §1.9, §2 «إسناد المهام» «متابعة المهام», §3; DECISIONS §34 Q1–Q9]. The list is the
 * Governance register for Governance and the executive, and «مهامي من الحوكمة» for anyone responsible for a task.
 */
export function GovTasksPage({ mine = false }: { mine?: boolean }) {
  const { t } = useTranslation();
  const meta = useGovMeta();
  const [sp, setSp] = useSearchParams();
  const q = Object.fromEntries(sp.entries());
  const qs = new URLSearchParams({ ...q, ...(mine ? { mine: 'true' } : {}) }).toString();
  const list = useQuery({ queryKey: ['governance', 'tasks', qs], queryFn: () => get<Paged<GovTaskRow>>(`/governance/tasks?${qs}`) });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setSp(n);
  };
  const governance = !mine && !!meta.data?.reader;
  return (
    <div className="space-y-4">
      <PageHeader
        title={mine ? t('gov.tasks.mineTitle') : t('gov.tasks.title')}
        subtitle={mine ? t('gov.tasks.mineSubtitle') : t('gov.tasks.subtitle')}
        actions={meta.data?.member && !mine ? <Link to="/governance/tasks/new"><Button>{t('gov.tasks.new')}</Button></Link> : null}
      />
      {/* On a phone the filters fold behind the filter button (DECISIONS §46 M1, M8). */}
      <Card className={FILTER_CARD}>
        <FilterBar className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" active={activeFilterCount(sp)} onClear={() => setSp({})}>
          <Field label={t('gov.common.search')}>
            <Input key={q.q ?? ''} defaultValue={q.q ?? ''} onBlur={(e) => set('q', e.target.value.trim())} placeholder={t('gov.tasks.searchHint')} />
          </Field>
          <Field label={t('gov.fields.status')}>
            <Select value={q.status ?? ''} onChange={(e) => set('status', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              {meta.data?.taskStatuses.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          {governance && (
            <Field label={t('gov.fields.department')}>
              <Select value={q.departmentId ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">{t('gov.common.all')}</option>
                {meta.data?.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('gov.fields.priority')}>
            <Select value={q.priority ?? ''} onChange={(e) => set('priority', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              {meta.data?.priorities.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.labelAr}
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
        <EmptyState title={t('gov.tasks.empty')} />
      ) : (
        <Card>
          {/* On a phone: the number, the title, the department, the due date and the state (DECISIONS §46 M8). */}
          <Table primary={[0, 1, 2, 5, 6]} head={[t('gov.fields.number'), t('gov.fields.title'), t('gov.fields.department'), t('gov.fields.assignees'), t('gov.fields.assignedAt'), t('gov.fields.dueDate'), t('gov.fields.status')]}>
            {list.data.items.map((r) => (
              <tr key={r._id}>
                <Td>
                  <GovNumber value={r.number} to={`/governance/tasks/${r._id}`} />
                </Td>
                <Td className="min-w-48">{r.title}</Td>
                <Td>{r.departmentNameAr}</Td>
                <Td className="min-w-40 text-sm">
                  {r.assignees.map((a) => a.nameAr).join(t('gov.common.sep'))}
                  {r.awaitingApproval > 0 && governance && (
                    <span className="ms-1">
                      <Badge tone="amber">{t('gov.tasks.awaiting', { n: r.awaitingApproval })}</Badge>
                    </span>
                  )}
                </Td>
                <Td>
                  <Day at={r.assignedAt} />
                </Td>
                <Td>
                  <Day at={r.dueDate} />
                </Td>
                <Td>
                  <StatusBadges r={r} />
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

// ---- «إسناد مهمة» [GOV §3] ---------------------------------------------------------------------------------------
export function GovNewTaskPage() {
  const { t } = useTranslation();
  const meta = useGovMeta();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState({ title: '', departmentId: '', assigneeUserIds: [] as string[], details: '', priority: '', dueDate: '' });
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const body = { ...form, attachmentIds: files.map((f) => f.attachmentId) };
  const { errors, refusal, refused } = useGovRefusal(body, govTaskInputSchema);
  const people = useQuery({
    queryKey: ['governance', 'people', form.departmentId],
    queryFn: () => get<{ items: { userId: string; nameAr: string }[] }>(`/governance/people?departmentId=${form.departmentId}`),
    enabled: !!form.departmentId && !!meta.data?.member,
  });
  const send = useMutation({
    mutationFn: () => post<GovTask>('/governance/tasks', body),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['governance'] });
      nav(`/governance/tasks/${r._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.member) return <Alert kind="warning">{t('gov.tasks.membersOnly')}</Alert>;
  const upd = (k: keyof typeof form, v: unknown) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = (id: string) => upd('assigneeUserIds', form.assigneeUserIds.includes(id) ? form.assigneeUserIds.filter((x) => x !== id) : [...form.assigneeUserIds, id]);
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.tasks.new')} subtitle={t('gov.tasks.newSubtitle')} />
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('gov.fields.number')} hint={t('gov.tasks.auto')}>
            <Input disabled value={t('gov.tasks.auto')} />
          </Field>
          <Field label={t('gov.fields.assignedAt')} hint={t('gov.tasks.auto')}>
            <Input disabled value={riyadhToday()} dir="ltr" />
          </Field>
          <Field label={t('gov.fields.title')} required error={errors.title}>
            <Input value={form.title} onChange={(e) => upd('title', e.target.value)} />
          </Field>
          <Field label={t('gov.fields.department')} required error={errors.departmentId}>
            <Select
              value={form.departmentId}
              onChange={(e) => {
                upd('departmentId', e.target.value);
                upd('assigneeUserIds', []);
              }}
            >
              <option value="">{t('gov.common.choose')}</option>
              {meta.data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <div className="md:col-span-2">
            <Field label={t('gov.fields.assignees')} required error={errors.assigneeUserIds ?? Object.entries(errors).find(([k]) => k.startsWith('assigneeUserIds.'))?.[1]} hint={t('gov.tasks.assigneesHint')}>
              {!form.departmentId ? (
                <p className="text-sm text-slate-500">{t('gov.tasks.chooseDepartmentFirst')}</p>
              ) : people.isLoading ? (
                <Spinner />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {people.data?.items.map((p) => (
                    <label key={p.userId} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 text-sm">
                      <input type="checkbox" checked={form.assigneeUserIds.includes(p.userId)} onChange={() => toggle(p.userId)} />
                      {p.nameAr}
                    </label>
                  ))}
                  {!people.data?.items.length && <p className="text-sm text-slate-500">{t('gov.tasks.noPeople')}</p>}
                </div>
              )}
            </Field>
          </div>
          <div className="md:col-span-2">
            <Field label={t('gov.fields.details')} required error={errors.details}>
              <Textarea rows={5} value={form.details} onChange={(e) => upd('details', e.target.value)} />
            </Field>
          </div>
          <Field label={t('gov.fields.priority')} required error={errors.priority}>
            <Select value={form.priority} onChange={(e) => upd('priority', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              {meta.data.priorities.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.fields.dueDate')} required error={errors.dueDate}>
            <Input type="date" min={riyadhToday()} value={form.dueDate} onChange={(e) => upd('dueDate', e.target.value)} />
          </Field>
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
        {/* On a phone the bar stays at the bottom while the form scrolls; from `md` up where it was (DECISIONS §46 M8). */}
        <FormActions className="mt-4 md:justify-start">
          <Button loading={send.isPending} onClick={() => send.mutate()}>
            {t('gov.tasks.send')}
          </Button>
          <Link to="/governance/tasks">
            <Button variant="secondary" className="max-md:w-full">
              {t('gov.common.cancel')}
            </Button>
          </Link>
        </FormActions>
      </Card>
    </div>
  );
}

// ---- One task: the reply with proof, the approval, the log [GOV §3] ------------------------------------------------
export function GovTaskPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const task = useQuery({ queryKey: ['governance', 'task', id], queryFn: () => get<GovTask>(`/governance/tasks/${id}`) });
  const [text, setText] = useState('');
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const [returning, setReturning] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('');
  // The reply (text and proof) and the return reason, as the API names them: each message goes once its field is fixed.
  const { errors, refusal, refused: failed, clear } = useGovRefusal({ text, attachmentIds: files.map((f) => f.attachmentId), reason: returnReason }, govReplySchema.merge(govReturnSchema));
  const done = () => {
    clear();
    void qc.invalidateQueries({ queryKey: ['governance'] });
  };
  const start = useMutation({ mutationFn: () => post(`/governance/tasks/${id}/start`), onSuccess: done, onError: failed });
  const reply = useMutation({
    mutationFn: () => post(`/governance/tasks/${id}/reply`, { text, attachmentIds: files.map((f) => f.attachmentId) }),
    onSuccess: () => {
      setText('');
      setFiles([]);
      done();
    },
    onError: failed,
  });
  const approve = useMutation({ mutationFn: (userId: string) => post(`/governance/tasks/${id}/assignees/${userId}/approve`, {}), onSuccess: done, onError: failed });
  const ack = useMutation({ mutationFn: () => post(`/governance/tasks/${id}/acknowledge`), onSuccess: done, onError: failed });
  const back = useMutation({
    mutationFn: (userId: string) => post(`/governance/tasks/${id}/assignees/${userId}/return`, { reason: returnReason }),
    onSuccess: () => {
      setReturning(null);
      setReturnReason('');
      done();
    },
    onError: failed,
  });
  if (task.isLoading) return <Spinner />;
  if (task.error || !task.data) return <QueryError error={task.error} onRetry={() => task.refetch()} />;
  const r = task.data;
  return (
    <div className="space-y-4">
      <PageHeader title={r.title} subtitle={t('gov.tasks.from', { name: r.createdByName })} actions={<StatusBadges r={r} />} />
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Acknowledgments acks={r.acknowledgments ?? []} canAck={!!r.can.acknowledge} onAck={() => ack.mutate()} pending={ack.isPending} />
      <Card title={<GovNumber value={r.number} />}>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-slate-500">{t('gov.fields.department')}</dt>
            <dd>{r.departmentNameAr}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.fields.priority')}</dt>
            <dd>{r.priorityAr}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.fields.assignedAt')}</dt>
            <dd>
              <When at={r.assignedAt} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.fields.dueDate')}</dt>
            <dd>
              <Day at={r.dueDate} />
            </dd>
          </div>
        </dl>
        <p className="mt-4 whitespace-pre-wrap text-slate-800">{r.details}</p>
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold">{t('gov.fields.attachments')}</h3>
          <FileList files={r.files} />
        </div>
      </Card>
      <Card title={t('gov.fields.assignees')}>
        <ul className="space-y-3">
          {r.assignees.map((a) => (
            <li key={a.userId} className="rounded-lg border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{a.nameAr}</span>
                <Badge tone={a.state === 'approved' ? 'green' : a.state === 'replied' ? 'amber' : a.state === 'returned' ? 'red' : 'slate'}>{a.stateAr}</Badge>
              </div>
              {a.reply && (
                <div className="mt-2 space-y-2 text-sm">
                  <p className="whitespace-pre-wrap">{a.reply.text}</p>
                  <p className="text-slate-500">
                    <When at={a.reply.at} />
                  </p>
                  <FileList files={a.reply.files} />
                </div>
              )}
              {a.returnReason && a.state === 'returned' && <p className="mt-2 text-sm text-red-700">{t('gov.tasks.returnedBecause', { reason: a.returnReason })}</p>}
              {a.approvedAt && (
                <p className="mt-2 text-sm text-emerald-700">
                  {t('gov.tasks.approvedBy', { name: a.approvedByName })} · <When at={a.approvedAt} />
                </p>
              )}
              {a.canApprove && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button loading={approve.isPending} onClick={() => approve.mutate(a.userId)}>
                    {t('gov.tasks.approve')}
                  </Button>
                  <Button variant="secondary" onClick={() => setReturning(a.userId)}>
                    {t('gov.tasks.return')}
                  </Button>
                </div>
              )}
              {returning === a.userId && (
                <div className="mt-3 space-y-2">
                  <Field label={t('gov.tasks.returnReason')} required error={errors.reason}>
                    <Textarea rows={3} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
                  </Field>
                  <div className="flex gap-2">
                    <Button variant="danger" loading={back.isPending} onClick={() => back.mutate(a.userId)}>
                      {t('gov.tasks.return')}
                    </Button>
                    <Button variant="ghost" onClick={() => setReturning(null)}>
                      {t('gov.common.cancel')}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
      {(r.can.start || r.can.reply) && (
        <Card title={t('gov.tasks.myReply')}>
          {r.can.start && (
            <Button variant="secondary" className="mb-3" loading={start.isPending} onClick={() => start.mutate()}>
              {t('gov.tasks.start')}
            </Button>
          )}
          <Field label={t('gov.tasks.replyText')} required error={errors.text}>
            <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field label={t('gov.tasks.proof')} required error={errors.attachmentIds} hint={t('gov.tasks.proofHint')}>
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
          <Button className="mt-3" loading={reply.isPending} onClick={() => reply.mutate()}>
            {t('gov.tasks.sendReply')}
          </Button>
        </Card>
      )}
      <Card title={t('gov.common.log')}>
        <ol className="space-y-2 text-sm">
          {r.events.map((e, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2">
              <span>
                <span className="font-medium">{e.typeAr}</span>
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
