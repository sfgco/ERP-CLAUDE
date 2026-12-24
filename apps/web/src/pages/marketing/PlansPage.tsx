import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { MKT_PLAN_KINDS, MKT_PLAN_STATES, type MktPlanKind } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { riyadhParts } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { activeFilterCount, Alert, Badge, Button, Card, cx, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { pct, projectTone, useContent, useMarketingMeta, usePlans, useProjects, type PlanFull, type PlanItem } from './_data';
import { HistoryList } from './ProjectPage';
import { Progress } from './KpiCards';
import { TAP } from './_ui';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * الخطط [MKT §2.1, §6.5–6.6]: the annual marketing plan, the monthly content calendar and the operating plan, prepared
 * by the Marketing manager and approved by top management. An approved plan changes only through a new version.
 */
export function PlansPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [params, setParams] = useSearchParams();
  const now = riyadhParts();
  const kind = params.get('kind') ?? '';
  const year = params.get('year') ?? String(now.year);
  const state = params.get('state') ?? '';
  const month = params.get('month') ?? '';
  const q = usePlans({ kind: kind || undefined, year: state ? undefined : year, state: state || undefined, month: month || undefined });
  const awaiting = usePlans({ awaitingMe: true });
  const [creating, setCreating] = useState(false);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  return (
    <>
      <PageHeader title={t('mkt.plans.title')} subtitle={t('mkt.plans.subtitle')} actions={q.data?.canCreate && <Button onClick={() => setCreating(true)}>{t('mkt.plans.new')}</Button>} />
      {!!awaiting.data?.items.length && (
        <div className="mb-4">
          <Alert kind="info">
            {t('mkt.plans.awaitingYou', { n: awaiting.data.items.length })}{' '}
            {awaiting.data.items.map((p) => (
              <Link key={p._id} to={`/marketing/plans/${p._id}`} className="ms-2 font-medium underline">
                {p.title}
              </Link>
            ))}
          </Alert>
        </div>
      )}
      {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M6]; this year is not a filter. */}
      <FilterBar
        className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-4"
        active={activeFilterCount({ kind, year, state, month }, { defaults: { year: String(now.year) } })}
        onClear={() => setParams(new URLSearchParams(), { replace: true })}
      >
        <Select value={kind} onChange={(e) => set('kind', e.target.value)} aria-label={t('mkt.plans.kind')}>
          <option value="">{t('mkt.plans.allKinds')}</option>
          {MKT_PLAN_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`mkt.plans.kinds.${k}`)}
            </option>
          ))}
        </Select>
        <Input type="number" dir="ltr" min={2020} max={2100} value={year} onChange={(e) => set('year', e.target.value)} aria-label={t('mkt.plans.year')} />
        <Select value={state} onChange={(e) => set('state', e.target.value)} aria-label={t('mkt.common.status')}>
          <option value="">{t('mkt.projects.allStates')}</option>
          {MKT_PLAN_STATES.map((s) => (
            <option key={s} value={s}>
              {t(`mkt.planStates.${s}`)}
            </option>
          ))}
        </Select>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.plans.empty')} />
      ) : (
        <Table head={[t('mkt.plans.plan'), t('mkt.plans.kind'), t('mkt.plans.periodCol'), t('mkt.plans.version'), t('mkt.common.status'), t('mkt.plans.adherence'), t('mkt.plans.approval')]}>
          {q.data.items.map((p) => (
            <tr key={p._id} className={cx('border-t border-slate-100', !p.current && 'opacity-60')}>
              <Td>
                <Link to={`/marketing/plans/${p._id}`} className="font-medium text-brand-700 hover:underline">
                  {p.title}
                </Link>
                <div className="text-xs text-slate-500 tabular">{p.number}</div>
              </Td>
              <Td>{p.kindAr}</Td>
              <Td className="tabular">{p.month ? `${p.year}-${pad(p.month)}` : p.year}</Td>
              <Td className="tabular">
                v{p.version} {!p.current && <Badge>{t('mkt.plans.superseded')}</Badge>}
              </Td>
              <Td>
                <Badge tone={projectTone[p.state]}>{p.stateAr}</Badge>
              </Td>
              <Td className="tabular">{p.state === 'approved' ? `${pct(p.adherence.bp)} (${p.adherence.done}/${p.adherence.due})` : '—'}</Td>
              <Td className="text-xs text-slate-600">{p.decidedAt ? `${p.decidedByName ?? ''} · ${formatDate(p.decidedAt)}` : '—'}</Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && <NewPlanDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function NewPlanDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const now = riyadhParts();
  const projects = useProjects();
  const [kind, setKind] = useState<MktPlanKind>('annual');
  const [year, setYear] = useState(String(now.year));
  const [month, setMonth] = useState(String(now.month));
  const [projectId, setProject] = useState('');
  const [title, setTitle] = useState('');
  const save = useMutation({
    mutationFn: () => post<{ _id: string }>('/marketing/plans', { kind, year: Number(year), month: kind === 'content_month' ? Number(month) : undefined, projectId: kind === 'operating' && projectId ? projectId : undefined, title: title || `${t(`mkt.plans.kinds.${kind}`)} ${kind === 'content_month' ? `${year}-${pad(Number(month))}` : year}`, items: [] }),
    onSuccess: (p) => nav(`/marketing/plans/${p._id}`),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('mkt.plans.new')}>
      <div className="space-y-3">
        <Field label={t('mkt.plans.kind')} required>
          <Select value={kind} onChange={(e) => setKind(e.target.value as MktPlanKind)}>
            {MKT_PLAN_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`mkt.plans.kinds.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.plans.year')} required>
            <Input type="number" dir="ltr" min={2020} max={2100} value={year} onChange={(e) => setYear(e.target.value)} />
          </Field>
          {kind === 'content_month' && (
            <Field label={t('mkt.plans.month')} required>
              <Input type="number" dir="ltr" min={1} max={12} value={month} onChange={(e) => setMonth(e.target.value)} />
            </Field>
          )}
        </div>
        {kind === 'operating' && (
          <Field label={t('mkt.common.project')} hint={t('mkt.plans.operatingHint')}>
            <Select value={projectId} onChange={(e) => setProject(e.target.value)}>
              <option value="">{t('mkt.plans.departmentPlan')}</option>
              {(projects.data?.items ?? []).map((p) => (
                <option key={p._id} value={p._id}>
                  {p.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('mkt.plans.titleField')}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {t('mkt.plans.createAndFill')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

type Draft = { _id?: string; title: string; date: string; platform: string; contentType: string; projectId: string; campaignId: string; ownerUserId: string; notes: string };
const toDraft = (i: PlanItem): Draft => ({ _id: i._id, title: i.title, date: i.date, platform: i.platform ?? '', contentType: i.contentType ?? '', projectId: i.projectId ?? '', campaignId: i.campaignId ?? '', ownerUserId: i.ownerUserId ?? '', notes: i.notes });

export function PlanPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['mkt', 'plan', id], queryFn: () => get<PlanFull>(`/marketing/plans/${id}`), enabled: !!id });
  const [editing, setEditing] = useState(false);
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['mkt'] });
  const fail = (e: unknown) => toast(errorMessage(e), 'error');
  const submit = useMutation({ mutationFn: () => post(`/marketing/plans/${id}/submit`), onSuccess: refresh, onError: fail });
  const decide = useMutation({
    mutationFn: (body: { approve: boolean; reason?: string }) => post(`/marketing/plans/${id}/decision`, body),
    onSuccess: () => {
      refresh();
      setReturning(false);
    },
    onError: fail,
  });
  const version = useMutation({ mutationFn: () => post<{ _id: string }>(`/marketing/plans/${id}/versions`), onSuccess: (p) => nav(`/marketing/plans/${p._id}`), onError: fail });
  const mark = useMutation({ mutationFn: (v: { itemId: string; status: string }) => post(`/marketing/plans/${id}/items/${v.itemId}/status`, { status: v.status }), onSuccess: refresh, onError: fail });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const p = q.data;
  const content = p.kind === 'content_month';
  const can = (code: string) => p.transitions.some((x) => x.code === code);
  return (
    <>
      <PageHeader
        title={p.title}
        subtitle={`${p.number} · ${p.kindAr} · ${p.month ? `${p.year}-${pad(p.month)}` : p.year} · v${p.version}`}
        actions={
          <>
            <Badge tone={projectTone[p.state]}>{p.stateAr}</Badge>
            <PdfButton kind="marketing.plan" id={p._id} />
            {p.can.edit && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {t('mkt.plans.editItems')}
              </Button>
            )}
            {can('submit') && (
              <Button onClick={() => submit.mutate()} loading={submit.isPending}>
                {t('mkt.plans.submit')}
              </Button>
            )}
            {can('return') && (
              <Button variant="secondary" onClick={() => setReturning(true)}>
                {t('mkt.plans.return')}
              </Button>
            )}
            {can('approve') && (
              <Button onClick={() => decide.mutate({ approve: true })} loading={decide.isPending}>
                {t('mkt.plans.approve')}
              </Button>
            )}
            {p.can.newVersion && (
              <Button variant="secondary" onClick={() => version.mutate()} loading={version.isPending}>
                {t('mkt.plans.newVersion')}
              </Button>
            )}
          </>
        }
      />
      <div className="space-y-4">
        {p.state === 'returned' && p.decisionReason && <Alert kind="error">{t('mkt.plans.returnedBecause', { name: p.decidedByName ?? '', reason: p.decisionReason })}</Alert>}
        {p.state === 'approved' && <Alert kind={p.current ? 'success' : 'info'}>{p.current ? t('mkt.plans.approvedBy', { name: p.decidedByName ?? '', date: formatDateTime(p.decidedAt) }) : t('mkt.plans.supersededNote')}</Alert>}
        {p.state === 'awaiting_executive' && <Alert kind="info">{t('mkt.plans.awaitingNote', { date: formatDateTime(p.submittedAt) })}</Alert>}
        {p.state === 'approved' && p.current && (
          <Card title={t('mkt.plans.adherence')}>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <span className="text-2xl font-bold tabular">{pct(p.adherence.bp)}</span>
              <span className="text-slate-600 tabular">{t('mkt.plans.adherenceLong', { done: p.adherence.done, due: p.adherence.due, total: p.adherence.total, overdue: p.adherence.overdue })}</span>
            </div>
            <div className="mt-2">
              <Progress bp={p.adherence.bp} />
            </div>
          </Card>
        )}
        {p.attachmentId && (
          <Card title={t('mkt.plans.file')}>
            <Button variant="secondary" onClick={() => downloadAttachment(p.attachmentId!)}>
              {t('mkt.plans.openFile')}
            </Button>
          </Card>
        )}
        <Card title={`${t('mkt.plans.items')} (${p.items.length})`}>
          {!p.items.length ? (
            <EmptyState title={t('mkt.plans.noItems')} hint={p.can.edit ? t('mkt.plans.noItemsHint') : undefined} />
          ) : content ? (
            <ContentGrid plan={p} onMark={(itemId, status) => mark.mutate({ itemId, status })} />
          ) : (
            <Table head={[t('mkt.plans.item'), t('mkt.common.date'), t('mkt.common.project'), t('mkt.plans.itemOwner'), t('mkt.common.status'), '']}>
              {p.items.map((i) => (
                <tr key={i._id} className="border-t border-slate-100">
                  <Td>
                    <div className="font-medium">{i.title}</div>
                    {i.notes && <div className="text-xs text-slate-500">{i.notes}</div>}
                  </Td>
                  <Td className="tabular">{formatDate(i.date)}</Td>
                  <Td>{i.projectName ?? '—'}</Td>
                  <Td>{i.ownerName ?? '—'}</Td>
                  <Td>
                    <Badge tone={i.status === 'done' ? 'green' : i.overdue || i.status === 'missed' ? 'red' : 'slate'}>{i.overdue ? t('mkt.plans.itemOverdue') : t(`mkt.plans.itemStatuses.${i.status}`)}</Badge>
                  </Td>
                  <Td>
                    {i.canMark && (
                      <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => mark.mutate({ itemId: i._id, status: i.status === 'done' ? 'planned' : 'done' })}>
                        {i.status === 'done' ? t('mkt.plans.undo') : t('mkt.plans.markDone')}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        {p.versions.length > 1 && (
          <Card title={t('mkt.plans.versions')}>
            <ul className="flex flex-wrap gap-2 text-sm">
              {p.versions.map((v) => (
                <li key={v._id}>
                  <Link to={`/marketing/plans/${v._id}`} className={cx('rounded-lg border px-3 py-1.5 tabular', TAP, v._id === p._id ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:bg-slate-50')}>
                    v{v.version} · {t(`mkt.planStates.${v.state}`)} {v.current && v.state === 'approved' && `· ${t('mkt.plans.inForce')}`}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card title={t('mkt.projects.tabs.history')}>
          <HistoryList items={p.history} />
        </Card>
      </div>
      {editing && <ItemsDialog plan={p} onClose={() => setEditing(false)} />}
      <Dialog open={returning} onClose={() => setReturning(false)} title={t('mkt.plans.return')}>
        <div className="space-y-3">
          <Field label={t('mkt.common.reason')} required>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <FormActions>
            <Button variant="secondary" onClick={() => setReturning(false)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={() => decide.mutate({ approve: false, reason })} loading={decide.isPending} disabled={!reason.trim()}>
              {t('actions.confirm')}
            </Button>
          </FormActions>
        </div>
      </Dialog>
    </>
  );
}

/** «تقويم المحتوى الشهري» as a month grid: each day shows what is planned on which platform and whether it was published. */
function ContentGrid({ plan, onMark }: { plan: PlanFull; onMark: (itemId: string, status: string) => void }) {
  const { t } = useTranslation();
  const days = new Date(Date.UTC(plan.year, plan.month ?? 1, 0)).getUTCDate();
  const offset = new Date(Date.UTC(plan.year, (plan.month ?? 1) - 1, 1)).getUTCDay();
  const byDay = new Map<number, PlanItem[]>();
  for (const i of plan.items) {
    const d = Number(i.date.slice(8));
    byDay.set(d, [...(byDay.get(d) ?? []), i]);
  }
  return (
    <>
      <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 md:grid">
        {(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const).map((d) => (
          <div key={d} className="bg-slate-50 px-2 py-1 text-xs font-medium text-slate-600">
            {t(`mkt.weekdays.${d}`)}
          </div>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <div key={`e${i}`} className="min-h-24 bg-white" />
        ))}
        {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
          <div key={d} className="min-h-24 bg-white p-1.5">
            <div className="mb-1 text-xs text-slate-500 tabular">{d}</div>
            <ul className="space-y-1">
              {(byDay.get(d) ?? []).map((i) => (
                <li key={i._id} className={cx('rounded-md border-s-4 bg-slate-50 px-1.5 py-1 text-xs', i.status === 'done' ? 'border-s-emerald-500' : i.overdue ? 'border-s-red-500' : 'border-s-slate-300')} title={i.title}>
                  <div className="truncate font-medium">{i.title}</div>
                  <div className="truncate text-slate-500">
                    {i.platform} · {i.contentTypeAr}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <ul className="divide-y divide-slate-100 md:mt-4">
        {plan.items.map((i) => (
          <li key={i._id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <span className="font-medium">{i.title}</span>
              <div className="text-xs text-slate-500 tabular">
                {i.date} · {i.platform} · {i.contentTypeAr} · {i.projectName}
                {i.ownerName && ` · ${i.ownerName}`}
              </div>
            </div>
            <span className="flex items-center gap-1">
              <Badge tone={i.status === 'done' ? 'green' : i.overdue ? 'red' : 'slate'}>{i.status === 'done' ? t('mkt.plans.publishedItem') : i.overdue ? t('mkt.plans.itemOverdue') : t('mkt.plans.itemStatuses.planned')}</Badge>
              {i.canMark && i.status !== 'done' && (
                <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => onMark(i._id, 'done')}>
                  {t('mkt.plans.markDone')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function ItemsDialog({ plan, onClose }: { plan: PlanFull; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useMarketingMeta();
  const projects = useProjects();
  const types = useContent({ state: 'rejected' });
  const content = plan.kind === 'content_month';
  const first = content ? `${plan.year}-${pad(plan.month ?? 1)}-01` : `${plan.year}-01-01`;
  const blank = (): Draft => ({ title: '', date: first, platform: meta.data?.lists.platforms.values[0] ?? '', contentType: 'post', projectId: plan.projectId ?? '', campaignId: '', ownerUserId: '', notes: '' });
  const [items, setItems] = useState<Draft[]>(plan.items.length ? plan.items.map(toDraft) : [blank()]);
  const [attachmentId, setAttachment] = useState(''); // sent only when a new file is uploaded
  const save = useMutation({
    mutationFn: () =>
      patch(`/marketing/plans/${plan._id}`, {
        attachmentId: attachmentId || undefined,
        items: items
          .filter((i) => i.title.trim())
          .map((i) => ({ ...(i._id ? { _id: i._id } : {}), title: i.title, date: i.date, ...(content ? { platform: i.platform, contentType: i.contentType } : {}), projectId: i.projectId || undefined, campaignId: i.campaignId || undefined, ownerUserId: i.ownerUserId || undefined, notes: i.notes || undefined })),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const up = (idx: number, k: keyof Draft, v: string) => setItems((s) => s.map((it, i) => (i === idx ? { ...it, [k]: v } : it)));
  return (
    <Dialog open onClose={onClose} title={t('mkt.plans.editItems')}>
      <div className="space-y-3">
        <FileUploader onUploaded={(a) => setAttachment(a.attachmentId)} label={t('mkt.plans.uploadFile')} />
        <ul className="space-y-3">
          {items.map((it, idx) => (
            <li key={idx} className="space-y-2 rounded-lg border border-slate-200 p-3">
              <div className="flex gap-2">
                <Input aria-label={t('mkt.plans.item')} placeholder={t('mkt.plans.item')} value={it.title} onChange={(e) => up(idx, 'title', e.target.value)} />
                <button type="button" className="rounded-md p-2 text-red-700 hover:bg-red-50 max-md:p-3.5" aria-label={t('actions.remove')} onClick={() => setItems((s) => s.filter((_, i) => i !== idx))}>
                  <Trash2 className="size-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <DateInput aria-label={t('mkt.common.date')} value={it.date} onChange={(e) => up(idx, 'date', e.target.value)} />
                <Select aria-label={t('mkt.common.project')} value={it.projectId} onChange={(e) => up(idx, 'projectId', e.target.value)}>
                  <option value="">{t('mkt.common.project')}</option>
                  {(projects.data?.items ?? [])
                    .filter((p) => ['planned', 'in_progress', 'paused'].includes(p.state) || p._id === it.projectId)
                    .map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.nameAr}
                    </option>
                  ))}
                </Select>
                {content && (
                  <>
                    <Select aria-label={t('mkt.common.platform')} value={it.platform} onChange={(e) => up(idx, 'platform', e.target.value)}>
                      {meta.data?.lists.platforms.values.map((p) => <option key={p}>{p}</option>)}
                    </Select>
                    <Select aria-label={t('mkt.content.type')} value={it.contentType} onChange={(e) => up(idx, 'contentType', e.target.value)}>
                      {types.data?.contentTypes.map((x) => (
                        <option key={x.code} value={x.code}>
                          {x.labelAr}
                        </option>
                      ))}
                    </Select>
                  </>
                )}
                <Select aria-label={t('mkt.plans.itemOwner')} value={it.ownerUserId} onChange={(e) => up(idx, 'ownerUserId', e.target.value)}>
                  <option value="">{t('mkt.plans.itemOwner')}</option>
                  {meta.data?.members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.fullNameAr}
                    </option>
                  ))}
                </Select>
              </div>
            </li>
          ))}
        </ul>
        <Button variant="secondary" onClick={() => setItems((s) => [...s, blank()])}>
          <Plus className="size-4" aria-hidden /> {t('mkt.plans.addItem')}
        </Button>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
