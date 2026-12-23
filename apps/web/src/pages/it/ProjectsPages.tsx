import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, patch, post } from '@/lib/api';
import { fieldErrorsFrom } from '@/lib/errors';
import { localInputToIso } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { Attachments, FilesInput, Row, type Picked } from '../procurement/_ui';
import { SimpleForm, Tiles } from './InfraPages';
import { itMoney } from './_data';
import { TAP } from './_ui';

/**
 * «إدارة المشاريع» [IT §7.2; DECISIONS §32 Q7–Q10]: the projects of IT, each with its tasks in the one tasks store, its
 * progress computed from them, its budget beside what Finance approved, its blockers, risks, requirements and tests, its
 * deliverables approved by the executive, and the five questions of §7.2. The server decides who may do what.
 */
type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';
const STATE_TONE: Record<string, Tone> = { planned: 'slate', in_progress: 'blue', on_hold: 'amber', completed: 'green', cancelled: 'slate' };
const DELIVERABLE_TONE: Record<string, Tone> = { draft: 'slate', submitted: 'amber', approved: 'green', returned: 'red' };
const toHalalas = (v: string) => (v.trim() === '' ? null : Math.round(Number(v) * 100));

interface ProjectsMeta {
  canCreate: boolean;
  states: { code: string; labelAr: string }[];
  people: { userId: string; fullNameAr: string }[];
  departments: { _id: string; nameAr: string }[];
}
const useProjectsMeta = () => useQuery({ queryKey: ['it', 'projects', 'meta'], queryFn: () => get<ProjectsMeta>('/it/projects/meta'), staleTime: 60_000 });

interface ProjectCard {
  _id: string;
  number: string;
  nameAr: string;
  description: string;
  managerUserId: string;
  managerName: string;
  requestingDepartmentId: string | null;
  requestingDepartmentAr: string;
  startDate: string;
  dueDate: string;
  budgetHalalas: number | null;
  state: string;
  stateAr: string;
  progress: { computed: number | null; manual: { percent: number; reason: string; byName: string; at: string } | null; value: number | null; tasks: { total: number; done: number; open: number; late: number } };
  health: {
    elapsedPercent: number;
    onSchedule: boolean | null;
    lateTasks: number;
    missingRequirements: number;
    tested: boolean;
    delivered: boolean;
    deliverables: { total: number; approved: number; waiting: number };
  };
  openBlockers: number;
  openRisks: number;
}
interface ProjectFull extends ProjectCard {
  attachmentIds: string[];
  notes: string;
  tasks: { _id: string; number: string; title: string; status: string; statusAr: string; dueAt: string | null; assigneeName: string; late: boolean }[];
  items: { _id: string; kind: 'blocker' | 'risk' | 'requirement'; kindAr: string; title: string; details: string; open: boolean; stateAr: string; byName: string; at: string; closedByName: string; closeNote: string }[];
  tests: { _id: string; day: string; scope: string; result: string; resultAr: string; notes: string; attachmentIds: string[]; byName: string }[];
  deliverables: {
    _id: string;
    title: string;
    description: string;
    dueDate: string | null;
    state: string;
    stateAr: string;
    attachmentIds: string[];
    decidedByName: string;
    history: { stateAr: string; note: string; byName: string; at: string }[];
    canSubmit: boolean;
    canDecide: boolean;
  }[];
  spend: { count: number; approvedHalalas: number; paidHalalas: number } | null;
  remainingHalalas: number | null;
  log: { type: string; from: string | null; to: string | null; note: string | null; byName: string; at: string }[];
  can: { edit: boolean; budget: boolean; moveTo: string[]; progress: boolean; items: boolean; tests: boolean; deliverables: boolean; tasks: boolean };
  warnings?: string[];
}

function Percent({ value }: { value: number | null }) {
  const { t } = useTranslation();
  if (value === null) return <span className="text-slate-500">{t('it.projects.noProgress')}</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-2 w-24 overflow-hidden rounded bg-slate-200">
        <span className="block h-2 bg-brand-600" style={{ width: `${value}%` }} />
      </span>
      <span dir="ltr">{value}%</span>
    </span>
  );
}
function YesNo({ value, good = true }: { value: boolean | null; good?: boolean }) {
  const { t } = useTranslation();
  if (value === null) return <Badge>{t('it.projects.na')}</Badge>;
  return <Badge tone={value === good ? 'green' : 'red'}>{value ? t('common.yes') : t('common.no')}</Badge>;
}

/** `/it/projects` — «المشاريع التقنية». */
export function ItProjectsPage() {
  const { t } = useTranslation();
  const meta = useProjectsMeta();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const state = params.get('state') ?? '';
  const off = params.get('offSchedule') ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const q = useQuery({
    queryKey: ['it', 'projects', state, off],
    queryFn: () => get<{ canCreate: boolean; counts: Record<string, number>; items: ProjectCard[] }>(`/it/projects?${new URLSearchParams({ ...(state ? { state } : {}), ...(off ? { offSchedule: off } : {}) })}`),
  });
  if (q.isError || meta.isError) return <QueryError error={q.error ?? meta.error} onRetry={() => q.refetch()} />;
  if (!q.data || !meta.data) return <Spinner />;
  return (
    <>
      <PageHeader title={t('it.projects.title')} subtitle={t('it.projects.subtitle')} actions={q.data.canCreate ? <Button onClick={() => setCreating(true)}>{t('it.projects.new')}</Button> : undefined} />
      <Tiles
        items={[
          ...meta.data.states.map((s) => ({ key: s.code, label: s.labelAr, n: q.data!.counts[s.code] ?? 0, active: state === s.code, on: () => set('state', state === s.code ? '' : s.code) })),
          { key: 'off', label: t('it.projects.offSchedule'), n: q.data.counts.offSchedule ?? 0, active: off === 'true', on: () => set('offSchedule', off === 'true' ? '' : 'true') },
        ]}
      />
      {!q.data.items.length ? (
        <EmptyState title={t('it.projects.empty')} />
      ) : (
        <Table primary={[0, 2, 3, 4, 5]} head={[t('it.projects.fields.name'), t('it.projects.fields.manager'), t('it.projects.fields.due'), t('it.projects.fields.progress'), t('it.projects.onSchedule'), t('it.projects.fields.state')]}>
          {q.data.items.map((p) => (
            <tr key={p._id} className="border-t border-slate-100">
              <Td>
                <Link to={`/it/projects/${p._id}`} className="text-brand-700">
                  {p.nameAr}
                </Link>
                <div className="font-mono text-xs text-slate-500" dir="ltr">
                  {p.number}
                </div>
              </Td>
              <Td>{p.managerName}</Td>
              <Td>{p.dueDate}</Td>
              <Td>
                <Percent value={p.progress.value} />
              </Td>
              <Td>
                <YesNo value={p.health.onSchedule} />
                {p.health.deliverables.waiting > 0 && (
                  <span className="ms-1">
                    <Badge tone="amber">{t('it.projects.waitingApproval', { n: p.health.deliverables.waiting })}</Badge>
                  </span>
                )}
              </Td>
              <Td>
                <Badge tone={STATE_TONE[p.state]}>{p.stateAr}</Badge>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && <ProjectDialog p={null} meta={meta.data} onClose={() => setCreating(false)} />}
    </>
  );
}

function ProjectDialog({ p, meta, onClose }: { p: ProjectFull | null; meta: ProjectsMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    nameAr: p?.nameAr ?? '',
    description: p?.description ?? '',
    managerUserId: p?.managerUserId ?? '',
    requestingDepartmentId: p?.requestingDepartmentId ?? '',
    startDate: p?.startDate ?? '',
    dueDate: p?.dueDate ?? '',
    budget: p?.budgetHalalas === null || p?.budgetHalalas === undefined ? '' : (p.budgetHalalas / 100).toFixed(2),
    notes: p?.notes ?? '',
  });
  const [files, setFiles] = useState<Picked[]>([]);
  const canBudget = !p || p.can.budget;
  const up = (x: Partial<typeof f>) => setF((s) => ({ ...s, ...x }));
  const m = useMutation({
    mutationFn: () => {
      const b: Record<string, unknown> = {
        nameAr: f.nameAr,
        description: f.description,
        requestingDepartmentId: f.requestingDepartmentId || null,
        startDate: f.startDate,
        dueDate: f.dueDate,
        notes: f.notes,
        ...(canBudget ? { managerUserId: f.managerUserId, budgetHalalas: toHalalas(f.budget) } : {}),
      };
      if (files.length) b.attachmentIds = [...(p?.attachmentIds ?? []), ...files.map((x) => x.attachmentId)];
      else if (!p) b.attachmentIds = [];
      return p ? patch<ProjectFull>(`/it/projects/${p._id}`, b) : post<ProjectFull>('/it/projects', b);
    },
    onSuccess: (next) => {
      qc.setQueryData(['it', 'project', next._id], next);
      qc.invalidateQueries({ queryKey: ['it', 'projects'] });
      toast(t('it.file.done'));
      onClose();
    },
  });
  const e = fieldErrorsFrom(m.error);
  return (
    <SimpleForm title={p ? t('actions.edit') : t('it.projects.new')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <Field label={t('it.projects.fields.name')} required hint={t('it.projects.nameHint')} error={e.nameAr}>
        <Input value={f.nameAr} onChange={(ev) => up({ nameAr: ev.target.value })} />
      </Field>
      <Field label={t('it.projects.fields.description')} required error={e.description}>
        <Textarea rows={3} value={f.description} onChange={(ev) => up({ description: ev.target.value })} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('it.projects.fields.manager')} required error={e.managerUserId}>
          <Select value={f.managerUserId} disabled={!canBudget} onChange={(ev) => up({ managerUserId: ev.target.value })}>
            <option value="">—</option>
            {meta.people.map((x) => (
              <option key={x.userId} value={x.userId}>
                {x.fullNameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.projects.fields.department')} error={e.requestingDepartmentId}>
          <Select value={f.requestingDepartmentId} onChange={(ev) => up({ requestingDepartmentId: ev.target.value })}>
            <option value="">—</option>
            {meta.departments.map((d) => (
              <option key={d._id} value={d._id}>
                {d.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.projects.fields.start')} required error={e.startDate}>
          <Input type="date" value={f.startDate} onChange={(ev) => up({ startDate: ev.target.value })} />
        </Field>
        <Field label={t('it.projects.fields.due')} required error={e.dueDate}>
          <Input type="date" value={f.dueDate} onChange={(ev) => up({ dueDate: ev.target.value })} />
        </Field>
        <Field label={t('it.projects.fields.budget')} hint={t('it.projects.budgetHint')} error={e.budgetHalalas}>
          <Input dir="ltr" inputMode="decimal" disabled={!canBudget} value={f.budget} onChange={(ev) => up({ budget: ev.target.value })} />
        </Field>
      </div>
      <Field label={t('it.contracts.fields.files')}>
        <FilesInput files={files} onChange={setFiles} />
      </Field>
      <Field label={t('it.assets.fields.notes')}>
        <Textarea rows={2} value={f.notes} onChange={(ev) => up({ notes: ev.target.value })} />
      </Field>
    </SimpleForm>
  );
}

type DialogKind = { k: 'edit' } | { k: 'state'; to: string } | { k: 'progress' } | { k: 'item'; kind: 'blocker' | 'risk' | 'requirement' } | { k: 'close'; id: string; title: string } | { k: 'test' } | { k: 'deliverable' } | { k: 'submit'; id: string; title: string } | { k: 'decide'; id: string; title: string } | { k: 'task' };

/** `/it/projects/:id` — the project, its health, tasks, items, tests, deliverables and log. */
export function ItProjectPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['it', 'project', id], queryFn: () => get<ProjectFull>(`/it/projects/${id}`) });
  const meta = useProjectsMeta();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const p = q.data;
  const stateLabel = (code: string) => meta.data?.states.find((s) => s.code === code)?.labelAr ?? code;
  const itemsOf = (kind: 'blocker' | 'risk' | 'requirement') => p.items.filter((i) => i.kind === kind);
  return (
    <>
      <PageHeader
        title={`${p.number} — ${p.nameAr}`}
        subtitle={p.managerName}
        actions={
          <div className="flex flex-wrap gap-2">
            {p.can.edit && (
              <Button variant="secondary" onClick={() => setDialog({ k: 'edit' })}>
                {t('actions.edit')}
              </Button>
            )}
            {p.can.moveTo.map((to) => (
              <Button key={to} variant={to === 'cancelled' || to === 'on_hold' ? 'secondary' : 'primary'} onClick={() => setDialog({ k: 'state', to })}>
                {t('it.projects.moveTo', { state: stateLabel(to) })}
              </Button>
            ))}
          </div>
        }
      />
      {!!p.warnings?.length && (
        <Alert kind="warning">
          {p.warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </Alert>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title={t('it.projects.data')}>
          <Row label={t('it.projects.fields.state')}>
            <Badge tone={STATE_TONE[p.state]}>{p.stateAr}</Badge>
          </Row>
          <Row label={t('it.projects.fields.description')}>{p.description}</Row>
          <Row label={t('it.projects.fields.manager')}>{p.managerName}</Row>
          {p.requestingDepartmentAr && <Row label={t('it.projects.fields.department')}>{p.requestingDepartmentAr}</Row>}
          <Row label={t('it.projects.fields.period')}>{`${p.startDate} ← ${p.dueDate}`}</Row>
          {p.notes && <Row label={t('it.assets.fields.notes')}>{p.notes}</Row>}
          <div className="mt-2">
            <Attachments ids={p.attachmentIds} />
          </div>
        </Card>
        <Card title={t('it.projects.health')}>
          <Row label={t('it.projects.fields.progress')}>
            <Percent value={p.progress.value} />
          </Row>
          <Row label={t('it.projects.computed')}>
            {p.progress.computed === null ? t('it.projects.noTasks') : t('it.projects.computedLine', { n: p.progress.computed, done: p.progress.tasks.done, total: p.progress.tasks.total })}
          </Row>
          {p.progress.manual && <Row label={t('it.projects.manual')}>{`${p.progress.manual.percent}% — ${p.progress.manual.reason} (${p.progress.manual.byName})`}</Row>}
          {p.can.progress && (
            <div className="mb-2">
              <Button variant="secondary" onClick={() => setDialog({ k: 'progress' })}>
                {t('it.projects.setProgress')}
              </Button>
            </div>
          )}
          <Row label={t('it.projects.q.onSchedule')}>
            <YesNo value={p.health.onSchedule} /> <span className="text-xs text-slate-500">{t('it.projects.elapsed', { n: p.health.elapsedPercent })}</span>
          </Row>
          <Row label={t('it.projects.q.lateTasks')}>
            <YesNo value={p.health.lateTasks > 0} good={false} /> {p.health.lateTasks > 0 && <span className="text-xs">({p.health.lateTasks})</span>}
          </Row>
          <Row label={t('it.projects.q.requirements')}>
            <YesNo value={p.health.missingRequirements > 0} good={false} /> {p.health.missingRequirements > 0 && <span className="text-xs">({p.health.missingRequirements})</span>}
          </Row>
          <Row label={t('it.projects.q.tested')}>
            <YesNo value={p.health.tested} />
          </Row>
          <Row label={t('it.projects.q.delivered')}>
            <YesNo value={p.health.delivered} /> <span className="text-xs text-slate-500">{t('it.projects.approvedOf', { n: p.health.deliverables.approved, total: p.health.deliverables.total })}</span>
          </Row>
        </Card>
        <Card title={t('it.projects.budget')}>
          <Row label={t('it.projects.fields.budget')}>{p.budgetHalalas === null ? '—' : itMoney(p.budgetHalalas)}</Row>
          {p.spend ? (
            <>
              <Row label={t('it.contracts.spendApproved')}>
                {itMoney(p.spend.approvedHalalas)}
              </Row>
              <Row label={t('it.contracts.spendPaid')}>
                {itMoney(p.spend.paidHalalas)}
              </Row>
            </>
          ) : (
            <p className="text-sm text-slate-500">{t('it.contracts.noSpend')}</p>
          )}
          {p.remainingHalalas !== null && (
            <Row label={t('it.projects.remaining')}>
              {itMoney(p.remainingHalalas)}
            </Row>
          )}
          <p className="mt-2 text-xs text-slate-500">{t('it.projects.spendHint', { number: p.number })}</p>
        </Card>
        <Card
          title={t('it.projects.tasks')}
          actions={
            p.can.tasks ? (
              <Button variant="secondary" onClick={() => setDialog({ k: 'task' })}>
                {t('it.projects.addTask')}
              </Button>
            ) : undefined
          }
        >
          {!p.tasks.length ? (
            <p className="text-sm text-slate-500">{t('it.projects.noTasks')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {p.tasks.map((x) => (
                <li key={x._id} className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link to={`/tasks/${x._id}`} className={`min-w-0 text-brand-700 hover:underline ${TAP}`}>
                    {x.title}
                  </Link>
                  <span className="text-xs text-slate-500">
                    {[x.assigneeName, x.statusAr, x.dueAt ? formatDate(x.dueAt) : ''].filter(Boolean).join(' · ')} {x.late && <Badge tone="red">{t('it.projects.late')}</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {(['blocker', 'risk', 'requirement'] as const).map((kind) => (
          <Card
            key={kind}
            title={t(`it.projects.items.${kind}`)}
            actions={
              p.can.items ? (
                <Button variant="secondary" onClick={() => setDialog({ k: 'item', kind })}>
                  {t('it.projects.addItem')}
                </Button>
              ) : undefined
            }
          >
            {!itemsOf(kind).length ? (
              <p className="text-sm text-slate-500">{t('it.projects.noItems')}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {itemsOf(kind).map((i) => (
                  <li key={i._id} className="border-b border-slate-100 pb-1 last:border-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{i.title}</span>
                      <span className="flex items-center gap-2">
                        <Badge tone={i.open ? (kind === 'requirement' ? 'amber' : 'red') : 'green'}>{i.stateAr}</Badge>
                        {i.open && p.can.items && (
                          <Button variant="secondary" onClick={() => setDialog({ k: 'close', id: i._id, title: i.title })}>
                            {t(`it.projects.close.${kind}`)}
                          </Button>
                        )}
                      </span>
                    </div>
                    {i.details && <div className="text-xs text-slate-500">{i.details}</div>}
                    {!i.open && <div className="text-xs text-slate-500">{`${i.closedByName}: ${i.closeNote}`}</div>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
        <Card
          title={t('it.projects.tests')}
          actions={
            p.can.tests ? (
              <Button variant="secondary" onClick={() => setDialog({ k: 'test' })}>
                {t('it.projects.addTest')}
              </Button>
            ) : undefined
          }
        >
          {!p.tests.length ? (
            <p className="text-sm text-slate-500">{t('it.projects.noTests')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {p.tests.map((x) => (
                <li key={x._id} className="border-b border-slate-100 pb-1 last:border-0">
                  <span className="font-medium">{x.day}</span> — {x.scope} <Badge tone={x.result === 'passed' ? 'green' : 'red'}>{x.resultAr}</Badge>
                  <div className="text-xs text-slate-500">{[x.byName, x.notes].filter(Boolean).join(' · ')}</div>
                  {!!x.attachmentIds.length && <Attachments ids={x.attachmentIds} />}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card
          title={t('it.projects.deliverables')}
          actions={
            p.can.deliverables ? (
              <Button variant="secondary" onClick={() => setDialog({ k: 'deliverable' })}>
                {t('it.projects.addDeliverable')}
              </Button>
            ) : undefined
          }
        >
          {!p.deliverables.length ? (
            <p className="text-sm text-slate-500">{t('it.projects.noDeliverables')}</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {p.deliverables.map((d) => (
                <li key={d._id} className="border-b border-slate-100 pb-2 last:border-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{d.title}</span>
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone={DELIVERABLE_TONE[d.state]}>{d.stateAr}</Badge>
                      {d.canSubmit && <Button onClick={() => setDialog({ k: 'submit', id: d._id, title: d.title })}>{t('it.projects.submit')}</Button>}
                      {d.canDecide && <Button onClick={() => setDialog({ k: 'decide', id: d._id, title: d.title })}>{t('it.projects.decide')}</Button>}
                    </span>
                  </div>
                  {d.description && <div className="text-xs text-slate-500">{d.description}</div>}
                  {d.dueDate && <div className="text-xs text-slate-500">{t('it.projects.deliverableDue', { day: d.dueDate })}</div>}
                  {!!d.attachmentIds.length && <Attachments ids={d.attachmentIds} />}
                  <ol className="mt-1 space-y-0.5 text-xs text-slate-500">
                    {d.history.map((h, i) => (
                      <li key={i}>{`${h.stateAr} · ${h.byName} · ${formatDateTime(h.at)}${h.note ? ` — ${h.note}` : ''}`}</li>
                    ))}
                  </ol>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('it.projects.log')}>
          <ol className="space-y-1 text-sm">
            {p.log.map((l, i) => (
              <li key={i} className="text-xs text-slate-600">
                {`${formatDateTime(l.at)} · ${l.byName} · ${t(`it.projects.events.${l.type.replace(/\./g, '_')}`, { defaultValue: l.type })}${l.type === 'state' && l.to ? ` (${stateLabel(l.to)})` : l.to && l.type === 'progress' ? ` (${l.to})` : ''}${l.note ? ` — ${l.note}` : ''}`}
              </li>
            ))}
          </ol>
        </Card>
      </div>
      {dialog?.k === 'edit' && meta.data && <ProjectDialog p={p} meta={meta.data} onClose={() => setDialog(null)} />}
      {dialog && dialog.k !== 'edit' && <ProjectActionDialog p={p} d={dialog} stateLabel={stateLabel} meta={meta.data} onClose={() => setDialog(null)} />}
    </>
  );
}

function ProjectActionDialog({ p, d, stateLabel, meta, onClose }: { p: ProjectFull; d: Exclude<DialogKind, { k: 'edit' }>; stateLabel: (c: string) => string; meta?: ProjectsMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ text: '', details: '', percent: p.progress.manual ? String(p.progress.manual.percent) : '', day: '', result: '', approve: '', assigneeId: '', dueAt: '' });
  const [files, setFiles] = useState<Picked[]>([]);
  const up = (x: Partial<typeof f>) => setF((s) => ({ ...s, ...x }));
  const ids = files.map((x) => x.attachmentId);
  const base = `/it/projects/${p._id}`;
  const m = useMutation({
    mutationFn: async (): Promise<ProjectFull> => {
      switch (d.k) {
        case 'state':
          return post<ProjectFull>(`${base}/state`, { state: d.to, ...(f.text ? { reason: f.text } : {}) });
        case 'progress':
          return post<ProjectFull>(`${base}/progress`, { manualPercent: f.percent.trim() === '' ? null : Number(f.percent), reason: f.text });
        case 'item':
          return post<ProjectFull>(`${base}/items`, { kind: d.kind, title: f.text, ...(f.details ? { details: f.details } : {}) });
        case 'close':
          return post<ProjectFull>(`${base}/items/${d.id}/close`, { note: f.text });
        case 'test':
          return post<ProjectFull>(`${base}/tests`, { day: f.day, scope: f.text, result: f.result, notes: f.details, attachmentIds: ids });
        case 'deliverable':
          return post<ProjectFull>(`${base}/deliverables`, { title: f.text, ...(f.details ? { description: f.details } : {}), dueDate: f.day || null });
        case 'submit':
          return post<ProjectFull>(`${base}/deliverables/${d.id}/submit`, { ...(f.text ? { note: f.text } : {}), attachmentIds: ids });
        case 'decide':
          return post<ProjectFull>(`${base}/deliverables/${d.id}/decide`, { approve: f.approve === 'yes', ...(f.text ? { reason: f.text } : {}) });
        case 'task':
          await post('/tasks', { title: f.text, assigneeId: f.assigneeId, ...(f.details ? { description: f.details } : {}), ...(f.dueAt ? { dueAt: localInputToIso(`${f.dueAt}T16:00`) } : {}), source: { type: 'it_project', id: p._id } });
          return get<ProjectFull>(base);
      }
    },
    onSuccess: (next) => {
      qc.setQueryData(['it', 'project', p._id], next);
      qc.invalidateQueries({ queryKey: ['it', 'projects'] });
      toast(t('it.file.done'));
      onClose();
    },
  });
  const e = fieldErrorsFrom(m.error);
  const title =
    d.k === 'state'
      ? t('it.projects.moveTo', { state: stateLabel(d.to) })
      : d.k === 'item'
        ? t(`it.projects.items.${d.kind}`)
        : d.k === 'close' || d.k === 'submit' || d.k === 'decide'
          ? d.title
          : t(`it.projects.dialogs.${d.k}`);
  return (
    <SimpleForm title={title} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      {d.k === 'state' && (
        <>
          {d.to === 'completed' && <p className="text-xs text-slate-500">{t('it.projects.completeHint')}</p>}
          <Field label={t('it.assets.fields.reason')} required={d.to === 'cancelled'} error={e.reason ?? e.state}>
            <Textarea rows={2} value={f.text} onChange={(ev) => up({ text: ev.target.value })} />
          </Field>
        </>
      )}
      {d.k === 'progress' && (
        <>
          <p className="text-xs text-slate-500">{t('it.projects.progressHint')}</p>
          <Field label={t('it.projects.manualPercent')} error={e.manualPercent}>
            <Input dir="ltr" inputMode="numeric" value={f.percent} onChange={(ev) => up({ percent: ev.target.value })} />
          </Field>
          <Field label={t('it.assets.fields.reason')} required error={e.reason}>
            <Textarea rows={2} value={f.text} onChange={(ev) => up({ text: ev.target.value })} />
          </Field>
        </>
      )}
      {(d.k === 'item' || d.k === 'deliverable' || d.k === 'task') && (
        <>
          <Field label={t('it.projects.fields.itemTitle')} required error={e.title}>
            <Input value={f.text} onChange={(ev) => up({ text: ev.target.value })} />
          </Field>
          <Field label={t(d.k === 'item' && d.kind === 'risk' ? 'it.projects.riskDetails' : 'it.projects.fields.details')} error={e.details ?? e.description}>
            <Textarea rows={2} value={f.details} onChange={(ev) => up({ details: ev.target.value })} />
          </Field>
        </>
      )}
      {d.k === 'deliverable' && (
        <Field label={t('it.projects.fields.deliverableDue')} error={e.dueDate}>
          <Input type="date" value={f.day} onChange={(ev) => up({ day: ev.target.value })} />
        </Field>
      )}
      {d.k === 'task' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('it.projects.assignee')} required hint={t('it.projects.assigneeHint')}>
            <Select value={f.assigneeId} onChange={(ev) => up({ assigneeId: ev.target.value })}>
              <option value="">—</option>
              {(meta?.people ?? []).map((x) => (
                <option key={x.userId} value={x.userId}>
                  {x.fullNameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('it.projects.taskDue')}>
            <DateInput value={f.dueAt} onChange={(ev) => up({ dueAt: ev.target.value })} />
          </Field>
        </div>
      )}
      {d.k === 'close' && (
        <Field label={t('it.projects.closeNote')} required error={e.note}>
          <Textarea rows={2} value={f.text} onChange={(ev) => up({ text: ev.target.value })} />
        </Field>
      )}
      {d.k === 'test' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('it.projects.fields.testDay')} required error={e.day}>
              <Input type="date" value={f.day} onChange={(ev) => up({ day: ev.target.value })} />
            </Field>
            <Field label={t('it.projects.fields.result')} required error={e.result}>
              <Select value={f.result} onChange={(ev) => up({ result: ev.target.value })}>
                <option value="">—</option>
                <option value="passed">{t('it.projects.passed')}</option>
                <option value="failed">{t('it.projects.failed')}</option>
              </Select>
            </Field>
          </div>
          <Field label={t('it.projects.fields.scope')} required error={e.scope}>
            <Input value={f.text} onChange={(ev) => up({ text: ev.target.value })} />
          </Field>
          <Field label={t('it.assets.fields.notes')}>
            <Textarea rows={2} value={f.details} onChange={(ev) => up({ details: ev.target.value })} />
          </Field>
        </>
      )}
      {(d.k === 'test' || d.k === 'submit') && (
        <Field label={t('it.contracts.fields.files')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
      )}
      {d.k === 'submit' && (
        <Field label={t('it.assets.fields.note')} hint={t('it.projects.submitHint')}>
          <Textarea rows={2} value={f.text} onChange={(ev) => up({ text: ev.target.value })} />
        </Field>
      )}
      {d.k === 'decide' && (
        <>
          <Field label={t('it.projects.decision')} required error={e.approve}>
            <Select value={f.approve} onChange={(ev) => up({ approve: ev.target.value })}>
              <option value="">—</option>
              <option value="yes">{t('it.projects.approve')}</option>
              <option value="no">{t('it.projects.return')}</option>
            </Select>
          </Field>
          <Field label={t('it.assets.fields.reason')} required={f.approve === 'no'} error={e.reason}>
            <Textarea rows={2} value={f.text} onChange={(ev) => up({ text: ev.target.value })} />
          </Field>
        </>
      )}
    </SimpleForm>
  );
}
