import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BD_PROJECT_STATES, bdProjectInputSchema, type BdProjectState } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FileUploader } from '@/shared/files/FileUploader';
import { cardValue } from '../governance/HomePage';
import { useBdMeta, type Paged } from './_data';
import { BdNumber, Day, FileList, When, reason, useBdRefusal } from './_ui';
import { arNum } from './_format';

/**
 * «المشاريع — المشاريع التطويرية» [BD §4, §1.4; plan §7; DECISIONS §35 Q13–Q17]: the register, a new project, and one
 * project — its stages (the platform's tasks), obstacles, progress, Finance's figures, files and history.
 */
interface ProjectRow {
  _id: string;
  number: string;
  nameAr: string;
  departmentNameAr: string;
  responsibleName: string;
  startDate: string;
  endDate: string;
  state: BdProjectState;
  stateAr: string;
  late: boolean;
  progress: number;
  openObstacles: number;
}
interface Project extends ProjectRow {
  departmentId: string;
  goal: string;
  followerName: string;
  plannedBudgetHalalas: number | null;
  progressFrom: 'tasks' | 'manual' | 'none';
  manualProgress: { percent: number; reason: string; byName: string; at: string } | null;
  finance: { approvedHalalas: number; paidHalalas: number; requests: number } | null;
  obstacles: { seq: number; text: string; stops: boolean; openedAt: string; openedByName: string; resolvedAt: string | null; resolvedByName: string; resolution: string }[];
  files: { attachmentId: string; fileName: string; size: number; mimeType: string }[];
  tasks: { _id: string; number: string; title: string; assigneeName: string; departmentNameAr: string; status: string; statusAr: string; priorityAr: string; dueAt: string | null; late: boolean }[];
  events: { type: string; note: string; byName: string; at: string }[];
  can: { edit: boolean; start: boolean; obstacle: boolean; addTask: boolean; progress: boolean; complete: boolean };
}
export const PROJECT_TONE: Record<BdProjectState, 'slate' | 'blue' | 'amber' | 'green'> = { new: 'slate', running: 'blue', stalled: 'amber', completed: 'green' };
const sar = (h: number | null | undefined, t: (k: string) => string) => (h === null || h === undefined ? '—' : cardValue({ value: h, unit: 'halalas' }, t));

export function BdProjectsPage() {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const [sp, setSp] = useSearchParams();
  const qs = sp.toString();
  const list = useQuery({ queryKey: ['bd', 'projects', qs], queryFn: () => get<Paged<ProjectRow> & { counts: Record<string, number>; late: number; canCreate: boolean }>(`/bd/projects?${qs}`) });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setSp(n, { replace: true });
  };
  return (
    <div className="space-y-4">
      <PageHeader title={t('bd.projects.title')} subtitle={t('bd.projects.subtitle')} actions={list.data?.canCreate ? <Link to="/bd/projects/new"><Button>{t('bd.projects.new')}</Button></Link> : null} />
      <Card>
        {/* On a phone the filters fold behind the filter button; the counts stay in the card (DECISIONS §46 M1, M8). */}
        <FilterBar className="grid gap-3 sm:grid-cols-4" active={activeFilterCount(sp)} onClear={() => setSp({}, { replace: true })}>
          <Field label={t('bd.common.search')}>
            <Input key={sp.get('q') ?? ''} defaultValue={sp.get('q') ?? ''} onBlur={(e) => set('q', e.target.value.trim())} />
          </Field>
          <Field label={t('bd.projects.state')}>
            <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)}>
              <option value="">{t('bd.common.all')}</option>
              {BD_PROJECT_STATES.map((s) => (
                <option key={s} value={s}>
                  {t(`bd.projects.states.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('bd.door.department')}>
            <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
              <option value="">{t('bd.common.all')}</option>
              {(meta.data?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex min-h-11 items-end gap-2 text-sm">
            <input type="checkbox" checked={sp.get('late') === 'true'} onChange={(e) => set('late', e.target.checked ? 'true' : '')} />
            {t('bd.projects.lateOnly')}
          </label>
        </FilterBar>
        {list.data && (
          <p className="mt-2 text-sm text-slate-500 max-md:mt-0">
            {BD_PROJECT_STATES.map((s) => `${t(`bd.projects.states.${s}`)}: ${arNum(list.data.counts[s] ?? 0)}`).join(' · ')} · {t('bd.projects.lateCount', { n: arNum(list.data.late) })}
          </p>
        )}
      </Card>
      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={t('bd.projects.empty')} />
      ) : (
        <Card>
          {/* On a phone: the number, the name, the department, the progress and the state (DECISIONS §46 M8). */}
          <Table primary={[0, 1, 2, 5, 6]} head={[t('bd.projects.number'), t('bd.projects.name'), t('bd.door.department'), t('bd.projects.responsible'), t('bd.projects.schedule'), t('bd.projects.progress'), t('bd.projects.state')]}>
            {list.data.items.map((p) => (
              <tr key={p._id}>
                <Td>
                  <BdNumber value={p.number} to={`/bd/projects/${p._id}`} />
                </Td>
                <Td className="min-w-48">{p.nameAr}</Td>
                <Td>{p.departmentNameAr}</Td>
                <Td>{p.responsibleName}</Td>
                <Td>
                  <Day at={p.startDate} /> — <Day at={p.endDate} />
                </Td>
                <Td>
                  <bdi>{t('bd.projects.percent', { n: arNum(p.progress) })}</bdi>
                </Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <Badge tone={PROJECT_TONE[p.state]}>{p.stateAr}</Badge>
                    {p.late && <Badge tone="red">{t('bd.projects.late')}</Badge>}
                  </span>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  );
}

/** «المسؤول»: the active people of a department, by name only. */
export function usePeople(departmentId: string) {
  return useQuery({ queryKey: ['bd', 'people', departmentId], queryFn: () => get<{ items: { userId: string; nameAr: string }[] }>(`/bd/people?departmentId=${departmentId}`), enabled: /^[a-f\d]{24}$/i.test(departmentId) });
}

export function BdNewProjectPage() {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState({ nameAr: '', goal: '', departmentId: '', responsibleUserId: '', startDate: '', endDate: '', budget: '' });
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const people = usePeople(f.departmentId);
  const bdPeople = usePeople(meta.data?.departments.find((d) => d.code === 'business_development')?.id ?? '');
  const body = { nameAr: f.nameAr, goal: f.goal, departmentId: f.departmentId, responsibleUserId: f.responsibleUserId, startDate: f.startDate, endDate: f.endDate, plannedBudgetHalalas: f.budget.trim() === '' ? null : Math.round(Number(f.budget) * 100), attachmentIds: files.map((x) => x.attachmentId) };
  const { errors, refusal, refused } = useBdRefusal(body, bdProjectInputSchema);
  const save = useMutation({
    mutationFn: () => post<Project>('/bd/projects', body),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ['bd', 'projects'] });
      nav(`/bd/projects/${p._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.member) return <Alert kind="warning">{t('bd.common.membersOnly')}</Alert>;
  const up = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === 'departmentId' ? { responsibleUserId: '' } : {}) }));
  const candidates = [...(people.data?.items ?? []), ...(bdPeople.data?.items ?? []).filter((p) => !(people.data?.items ?? []).some((x) => x.userId === p.userId))];
  return (
    <div className="space-y-4">
      <PageHeader title={t('bd.projects.new')} subtitle={t('bd.projects.newSubtitle')} />
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Card>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('bd.projects.name')} required error={errors.nameAr}>
            <Input value={f.nameAr} onChange={(e) => up('nameAr', e.target.value)} />
          </Field>
          <Field label={t('bd.door.department')} required error={errors.departmentId}>
            <Select value={f.departmentId} onChange={(e) => up('departmentId', e.target.value)}>
              <option value="">{t('bd.common.choose')}</option>
              {meta.data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Field label={t('bd.projects.goal')} required error={errors.goal}>
              <Textarea rows={3} value={f.goal} onChange={(e) => up('goal', e.target.value)} />
            </Field>
          </div>
          <Field label={t('bd.projects.responsible')} required error={errors.responsibleUserId}>
            <Select value={f.responsibleUserId} onChange={(e) => up('responsibleUserId', e.target.value)}>
              <option value="">{t('bd.common.choose')}</option>
              {candidates.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('bd.projects.plannedBudget')} error={errors.plannedBudgetHalalas}>
            <Input type="number" inputMode="decimal" value={f.budget} onChange={(e) => up('budget', e.target.value)} placeholder={t('bd.projects.plannedBudgetHint')} />
          </Field>
          <Field label={t('bd.projects.startDate')} required error={errors.startDate}>
            <Input type="date" value={f.startDate} onChange={(e) => up('startDate', e.target.value)} />
          </Field>
          <Field label={t('bd.projects.endDate')} required error={errors.endDate}>
            <Input type="date" value={f.endDate} onChange={(e) => up('endDate', e.target.value)} />
          </Field>
        </div>
        <div className="mt-3 space-y-2">
          <FileList files={files.map((x) => ({ ...x, size: 0, mimeType: '' }))} />
          <FileUploader onUploaded={(x) => setFiles((s) => [...s, x])} label={t('bd.common.attach')} />
        </div>
        {/* On a phone the bar stays at the bottom while the form scrolls; from `md` up where it was (DECISIONS §46 M8). */}
        <FormActions className="mt-4 md:justify-start">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('bd.common.save')}
          </Button>
          <Link to="/bd/projects">
            <Button variant="secondary" className="max-md:w-full">
              {t('bd.common.cancel')}
            </Button>
          </Link>
        </FormActions>
      </Card>
    </div>
  );
}

export function Action({ label, onRun, children, danger }: { label: string; onRun: () => Promise<unknown>; children?: ReactNode; danger?: boolean }) {
  const [err, setErr] = useState('');
  const run = useMutation({ mutationFn: onRun, onError: (e) => setErr(reason(e)), onSuccess: () => setErr('') });
  return (
    <div className="space-y-2">
      {children}
      {err && <Alert kind="error">{err}</Alert>}
      <Button variant={danger ? 'secondary' : 'primary'} loading={run.isPending} onClick={() => run.mutate()}>
        {label}
      </Button>
    </div>
  );
}

export function BdProjectPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['bd', 'project', id], queryFn: () => get<Project>(`/bd/projects/${id}`) });
  const done = (p: Project) => {
    qc.setQueryData(['bd', 'project', id], p);
    void qc.invalidateQueries({ queryKey: ['bd', 'projects'] });
  };
  const [obstacle, setObstacle] = useState({ text: '', stops: true });
  const [resolution, setResolution] = useState<Record<number, string>>({});
  const [task, setTask] = useState({ title: '', assigneeUserId: '', dueDate: '', priority: 'medium' });
  const [progress, setProgress] = useState({ percent: '', reason: '' });
  const [edit, setEdit] = useState({ endDate: '', budget: '', reason: '' });
  const people = usePeople(q.data?.departmentId ?? '');
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={p.nameAr} subtitle={`${p.departmentNameAr} · ${p.responsibleName}`} actions={<span className="flex flex-wrap items-center gap-1"><Badge tone={PROJECT_TONE[p.state]}>{p.stateAr}</Badge>{p.late && <Badge tone="red">{t('bd.projects.late')}</Badge>}<PdfButton kind="bd.project" id={p._id} /></span>} />
      <Card title={<BdNumber value={p.number} />}>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="sm:col-span-3">
            <dt className="text-slate-500">{t('bd.projects.goal')}</dt>
            <dd className="whitespace-pre-wrap">{p.goal}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.projects.schedule')}</dt>
            <dd>
              <Day at={p.startDate} /> — <Day at={p.endDate} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.projects.progress')}</dt>
            <dd>
              <bdi>{t('bd.projects.percent', { n: arNum(p.progress) })}</bdi> <span className="text-slate-500">({t(`bd.projects.progressFrom.${p.progressFrom}`)})</span>
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.projects.follower')}</dt>
            <dd>{p.followerName}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.projects.plannedBudget')}</dt>
            <dd>
              <bdi>{sar(p.plannedBudgetHalalas, t)}</bdi>
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.projects.approvedCost')}</dt>
            <dd>{p.finance ? <bdi>{sar(p.finance.approvedHalalas, t)}</bdi> : t('bd.projects.noFinance')}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.projects.paid')}</dt>
            <dd>{p.finance ? <bdi>{sar(p.finance.paidHalalas, t)}</bdi> : t('bd.projects.noFinance')}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-slate-500">{t('bd.projects.financeNote')}</p>
      </Card>
      <Card title={t('bd.projects.tasks')}>
        {!p.tasks.length ? (
          <p className="text-sm text-slate-500">{t('bd.projects.noTasks')}</p>
        ) : (
          <Table head={[t('bd.tasks.number'), t('bd.tasks.title'), t('bd.tasks.assignee'), t('bd.tasks.due'), t('bd.tasks.status')]}>
            {p.tasks.map((x) => (
              <tr key={x._id}>
                <Td>
                  <BdNumber value={x.number} to={`/tasks/${x._id}`} />
                </Td>
                <Td>{x.title}</Td>
                <Td>{x.assigneeName}</Td>
                <Td>{x.dueAt ? <When at={x.dueAt} /> : '—'}</Td>
                <Td className={x.late ? 'font-semibold text-red-700' : ''}>{x.statusAr}</Td>
              </tr>
            ))}
          </Table>
        )}
        {p.can.addTask && (
          <div className="mt-4 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-4">
            <Field label={t('bd.tasks.title')}>
              <Input value={task.title} onChange={(e) => setTask((s) => ({ ...s, title: e.target.value }))} />
            </Field>
            <Field label={t('bd.tasks.assignee')}>
              <Select value={task.assigneeUserId} onChange={(e) => setTask((s) => ({ ...s, assigneeUserId: e.target.value }))}>
                <option value="">{t('bd.common.choose')}</option>
                {(people.data?.items ?? []).map((x) => (
                  <option key={x.userId} value={x.userId}>
                    {x.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('bd.tasks.due')}>
              <Input type="date" value={task.dueDate} onChange={(e) => setTask((s) => ({ ...s, dueDate: e.target.value }))} />
            </Field>
            <div className="flex items-end">
              <Action label={t('bd.projects.addTask')} onRun={async () => { done(await post<Project>(`/bd/projects/${id}/tasks`, task)); setTask({ title: '', assigneeUserId: '', dueDate: '', priority: 'medium' }); }} />
            </div>
          </div>
        )}
      </Card>
      <Card title={t('bd.projects.obstacles')}>
        {!p.obstacles.length && <p className="text-sm text-slate-500">{t('bd.projects.noObstacles')}</p>}
        <ul className="space-y-3">
          {p.obstacles.map((o) => (
            <li key={o.seq} className="rounded-lg border border-slate-200 p-3 text-sm">
              <p className="whitespace-pre-wrap">{o.text}</p>
              <p className="mt-1 text-xs text-slate-500">
                {o.openedByName} · <When at={o.openedAt} /> {o.stops && <Badge tone="amber">{t('bd.projects.stops')}</Badge>}
              </p>
              {o.resolvedAt ? (
                <p className="mt-2 text-green-700">
                  {t('bd.projects.resolved')}: {o.resolution} — {o.resolvedByName}
                </p>
              ) : (
                p.can.obstacle && (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <Field label={t('bd.projects.resolution')}>
                      <Input value={resolution[o.seq] ?? ''} onChange={(e) => setResolution((s) => ({ ...s, [o.seq]: e.target.value }))} />
                    </Field>
                    <Action label={t('bd.projects.resolve')} onRun={async () => done(await post<Project>(`/bd/projects/${id}/obstacles/${o.seq}/resolve`, { resolution: resolution[o.seq] ?? '' }))} />
                  </div>
                )
              )}
            </li>
          ))}
        </ul>
        {p.can.obstacle && (
          <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
            <Field label={t('bd.projects.newObstacle')}>
              <Textarea rows={2} value={obstacle.text} onChange={(e) => setObstacle((s) => ({ ...s, text: e.target.value }))} />
            </Field>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={obstacle.stops} onChange={(e) => setObstacle((s) => ({ ...s, stops: e.target.checked }))} />
              {t('bd.projects.stopsHint')}
            </label>
            <Action label={t('bd.projects.addObstacle')} onRun={async () => { done(await post<Project>(`/bd/projects/${id}/obstacles`, obstacle)); setObstacle({ text: '', stops: true }); }} />
          </div>
        )}
      </Card>
      {(p.can.start || p.can.progress || p.can.complete || p.can.edit) && (
        <Card title={t('bd.projects.actions')}>
          <div className="grid gap-4 sm:grid-cols-2">
            {p.can.start && <Action label={t('bd.projects.start')} onRun={async () => done(await post<Project>(`/bd/projects/${id}/start`))} />}
            {p.can.progress && (
              <Action label={t('bd.projects.saveProgress')} onRun={async () => done(await post<Project>(`/bd/projects/${id}/progress`, { percent: Number(progress.percent), reason: progress.reason }))}>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label={t('bd.projects.progress')}>
                    <Input type="number" value={progress.percent} onChange={(e) => setProgress((s) => ({ ...s, percent: e.target.value }))} />
                  </Field>
                  <Field label={t('bd.projects.reason')}>
                    <Input value={progress.reason} onChange={(e) => setProgress((s) => ({ ...s, reason: e.target.value }))} />
                  </Field>
                </div>
              </Action>
            )}
            {p.can.edit && (
              <Action label={t('bd.projects.saveEdit')} onRun={async () => done(await patch<Project>(`/bd/projects/${id}`, { ...(edit.endDate ? { endDate: edit.endDate } : {}), ...(edit.budget ? { plannedBudgetHalalas: Math.round(Number(edit.budget) * 100) } : {}), reason: edit.reason }))}>
                <div className="grid gap-2 sm:grid-cols-3">
                  <Field label={t('bd.projects.endDate')}>
                    <Input type="date" value={edit.endDate} onChange={(e) => setEdit((s) => ({ ...s, endDate: e.target.value }))} />
                  </Field>
                  <Field label={t('bd.projects.plannedBudget')}>
                    <Input type="number" value={edit.budget} onChange={(e) => setEdit((s) => ({ ...s, budget: e.target.value }))} />
                  </Field>
                  <Field label={t('bd.projects.reason')}>
                    <Input value={edit.reason} onChange={(e) => setEdit((s) => ({ ...s, reason: e.target.value }))} />
                  </Field>
                </div>
              </Action>
            )}
            {p.can.complete && <Action label={t('bd.projects.complete')} onRun={async () => done(await post<Project>(`/bd/projects/${id}/complete`, {}))} />}
          </div>
        </Card>
      )}
      <Card title={t('bd.common.files')}>
        <FileList files={p.files} />
      </Card>
      <Card title={t('bd.common.history')}>
        <ul className="space-y-1 text-sm">
          {p.events.map((e, i) => (
            <li key={i}>
              <span className="font-medium">{t(`bd.events.${e.type}`, e.type)}</span> — {e.byName} · <When at={e.at} />
              {e.note && <span className="block text-slate-600">{e.note}</span>}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
