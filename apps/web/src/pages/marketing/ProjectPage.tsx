import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import { MKT_PROJECT_STATES, MKT_SEGMENTS } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { isoDatesInText } from '@/lib/dates';
import { labelOf } from '@/lib/labels';
import { usePrefs } from '@/lib/preferences';
import {
  Alert,
  Badge,
  Button,
  Card,
  cx,
  DateInput,
  Dialog,
  EmptyState,
  Field,
  FormActions,
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader } from '@/shared/files/FileUploader';
import { Tabs } from '@/shared/ui/Tabs';
import { useTasks } from '../tasks/_data';
import {
  projectTone,
  sar,
  useCampaigns,
  useMarketingMeta,
  usePlans,
  useProject,
  type HistoryEvent,
  type MarketingMeta,
  type ProjectFull,
} from './_data';
import { CheckList } from './ProjectsPage';
import { AccountsTab } from './ProjectFileTabs';
import { ProjectFoldersTab, downloadProjectFile } from './ProjectFolders';
import { AnalysisTab } from './ProjectAnalysisTab';
import { CampaignDialog } from './CampaignsPage';
import { ContentList } from './ContentPage';

import { ProjectExpensesTab, ProjectTicketsTab } from './RequestsPages';
import { TAP, TAP_LINE } from './_ui';
const TABS = [
  'data',
  'accounts',
  'campaigns',
  'plan',
  'documents',
  'content',
  'tasks',
  'expenses',
  'procurement',
  'analysis',
  'history',
] as const;
type Tab = (typeof TABS)[number];

/**
 * ملف المشروع [MKT §7.1, closing note]: the project is the unit that ties its plan, campaigns, platforms, budget, tasks,
 * contracts, reports and indicators. Someone outside the project sees the basic card only (DECISIONS §25 Q13).
 */
export function ProjectPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useProject(id);
  const meta = useMarketingMeta();
  const [editing, setEditing] = useState(false);
  const [stateDialog, setStateDialog] = useState(false);
  const asked = (TABS as readonly string[]).includes(params.get('tab') ?? '')
    ? (params.get('tab') as Tab)
    : 'data';
  const setTab = (next: Tab) => {
    const p = new URLSearchParams(params);
    p.set('tab', next);
    setParams(p, { replace: true });
  };
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const p = q.data;
  if (p.restricted)
    return (
      <>
        <PageHeader
          title={p.nameAr}
          subtitle={p.number}
          actions={<Badge tone={projectTone[p.state]}>{p.stateAr}</Badge>}
        />
        <Alert kind="info">
          <span className="flex items-center gap-2">
            <Lock className="size-4" aria-hidden /> {t('mkt.projects.restricted')}
          </span>
        </Alert>
        <div className="mt-4">
          <BasicCard p={p} />
        </div>
      </>
    );
  const tabs = TABS.filter((x) => x !== 'accounts' || p.can?.accounts);
  const tab = tabs.includes(asked) ? asked : 'data'; // a tab the user cannot see falls back to the data tab
  return (
    <>
      <PageHeader
        title={p.nameAr}
        subtitle={p.number}
        actions={
          <>
            <Badge tone={projectTone[p.state]}>{p.stateAr}</Badge>
            {p.can?.manage && (
              <Button variant="secondary" onClick={() => setStateDialog(true)}>
                {t('mkt.projects.changeState')}
              </Button>
            )}
            {p.can?.edit && <Button onClick={() => setEditing(true)}>{t('actions.edit')}</Button>}
          </>
        }
      />
      {/* The shared tab row [DECISIONS §46 M1, M6]: the same bar from `md` up; on a phone 44px tabs scrolling inside it. */}
      <Tabs
        items={tabs.map((x) => ({ key: x, label: t(`mkt.projects.tabs.${x}`) }))}
        value={tab}
        onChange={setTab}
      />
      {tab === 'data' && <DataTab p={p} />}
      {tab === 'accounts' && p.can?.accounts && meta.data && (
        <AccountsTab projectId={p._id} meta={meta.data} />
      )}
      {tab === 'campaigns' && <CampaignsTab p={p} meta={meta.data} />}
      {tab === 'plan' && <PlanTab projectId={p._id} />}
      {/* MKT-r2 (c): the project's files as the team's five Teams folders [DECISIONS §25 MKT-r2]. */}
      {tab === 'documents' && meta.data && <ProjectFoldersTab projectId={p._id} meta={meta.data} />}
      {tab === 'content' && (
        <ContentList projectId={p._id} canAdd={!!p.can?.addContent} platforms={p.platforms} />
      )}
      {tab === 'tasks' && <TasksTab projectId={p._id} />}
      {tab === 'expenses' && <ProjectExpensesTab projectId={p._id} />}
      {tab === 'procurement' && <ProjectTicketsTab projectId={p._id} />}
      {tab === 'analysis' && <AnalysisTab projectId={p._id} />}
      {tab === 'history' && <HistoryTab projectId={p._id} />}
      {editing && meta.data && <EditDialog p={p} meta={meta.data} onClose={() => setEditing(false)} />}
      {stateDialog && <StateDialog p={p} onClose={() => setStateDialog(false)} />}
    </>
  );
}

function BasicCard({ p }: { p: ProjectFull }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  return (
    <Card title={t('mkt.projects.basic')}>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <Row label={t('mkt.projects.owner')} value={p.ownerName} />
        <Row
          label={t('mkt.projects.dates')}
          value={`${formatDate(p.startDate)} — ${p.endDate ? formatDate(p.endDate) : t('mkt.projects.open')}`}
        />
        <Row label={t('mkt.projects.platforms')} value={p.platforms.join(t('common.listSeparator')) || '—'} />
        <Row
          label={t('mkt.projects.segments')}
          value={p.segments.map((s) => t(`mkt.segments.${s}`)).join(t('common.listSeparator')) || '—'}
        />
      </dl>
    </Card>
  );
}
const Row = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex gap-2">
    <dt className="shrink-0 text-slate-500">{label}:</dt>
    <dd className="text-slate-900">{value}</dd>
  </div>
);

function DataTab({ p }: { p: ProjectFull }) {
  const { t } = useTranslation();
  const toast = useToast();
  return (
    <div className="space-y-4">
      <BasicCard p={p} />
      {p.logoAttachmentId && (
        <Button
          variant="secondary"
          onClick={() =>
            void downloadProjectFile(p._id, p.logoAttachmentId!).catch((e) => toast(errorMessage(e), 'error'))
          }
        >
          {t('mkt.projects.openLogo')}
        </Button>
      )}
      <Card title={t('mkt.projects.strategy')}>
        <p className="whitespace-pre-wrap text-sm text-slate-800">{p.strategy || t('mkt.common.none')}</p>
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t('mkt.projects.team')}>
          <ul className="space-y-1 text-sm">
            <li>
              {p.ownerName} <Badge tone="brand">{t('mkt.projects.owner')}</Badge>
            </li>
            {p.members?.map((m) => (
              <li key={m.userId}>{m.fullNameAr}</li>
            ))}
          </ul>
        </Card>
        <Card title={t('mkt.projects.money')}>
          <dl className="space-y-2 text-sm">
            <Row
              label={t('mkt.projects.plannedBudget')}
              value={<span className="tabular">{sar(p.plannedBudgetHalalas)}</span>}
            />
            <p className="text-xs text-slate-500">{t('mkt.projects.plannedBudgetHint')}</p>
            {/* MKT §6.7: revenue is read-only and comes from Finance; nothing is typed here. */}
            <Row label={t('mkt.projects.revenue')} value={t('mkt.projects.noFinanceData')} />
          </dl>
        </Card>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(['campaigns', 'contracts', 'accounts', 'openTasks'] as const).map((k) => (
          <div key={k} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="text-xs text-slate-500">{t(`mkt.projects.counts.${k}`)}</div>
            <div className="text-2xl font-bold tabular">{p.counts?.[k] ?? 0}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CampaignsTab({ p, meta }: { p: ProjectFull; meta?: MarketingMeta }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useCampaigns({ projectId: p._id });
  const [adding, setAdding] = useState(false);
  return (
    <Card
      title={t('mkt.campaigns.title')}
      actions={
        p.can?.addCampaign && <Button onClick={() => setAdding(true)}>{t('mkt.campaigns.new')}</Button>
      }
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.campaigns.empty')} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.items.map((c) => (
            <li key={c._id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <Link
                  to={`/marketing/campaigns/${c._id}`}
                  className={cx('font-medium text-brand-700 hover:underline', TAP)}
                >
                  {c.nameAr}
                </Link>
                <div className="text-xs text-slate-500 tabular">
                  {c.number} · {c.kind} · {formatDate(c.startDate)} — {formatDate(c.endDate)}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                <Badge tone={projectTone[c.state]}>{c.stateAr}</Badge>
                {(c.report.status === 'due' || c.report.status === 'overdue') && (
                  <Badge tone={c.report.status === 'overdue' ? 'red' : 'amber'}>
                    {t(`mkt.campaigns.report.${c.report.status}`)}
                  </Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {adding && meta && <CampaignDialog meta={meta} projectId={p._id} onClose={() => setAdding(false)} />}
    </Card>
  );
}

/** «الخطة التشغيلية» of the project [MKT §6.5–6.6, §7.1]: its operating plans with the adherence ratio. */
function PlanTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const q = usePlans({ kind: 'operating', projectId });
  return (
    <Card
      title={t('mkt.plans.kinds.operating')}
      actions={
        <Link
          to={`/marketing/plans?kind=operating`}
          className={cx('text-sm text-brand-700 hover:underline', TAP)}
        >
          {t('nav.mktPlans')}
        </Link>
      }
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.plans.noProjectPlan')} hint={t('mkt.plans.noProjectPlanHint')} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.items.map((pl) => (
            <li key={pl._id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <Link
                to={`/marketing/plans/${pl._id}`}
                className={cx('font-medium text-brand-700 hover:underline', TAP, 'max-md:gap-x-1')}
              >
                {pl.title} <span className="text-xs text-slate-500 tabular">v{pl.version}</span>
              </Link>
              <div className="flex items-center gap-2 text-sm">
                <span className="tabular text-slate-600">
                  {t('mkt.plans.adherenceShort', { done: pl.adherence.done, due: pl.adherence.due })}
                </span>
                <Badge tone={projectTone[pl.state]}>{pl.stateAr}</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function TasksTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  // The tasks store has no source filter; the Marketing department's tasks are few enough to narrow here.
  const q = useTasks({ limit: 500 });
  const items = (q.data?.items ?? []).filter(
    (x) => x.source?.type === 'marketing_project' && x.source.id === projectId,
  );
  return (
    <Card
      title={t('mkt.projects.tabs.tasks')}
      actions={
        <Link
          to={`/marketing/tasks?link=marketing_project:${projectId}`}
          className={cx('text-sm text-brand-700 hover:underline', TAP)}
        >
          {t('mkt.tasks.add')}
        </Link>
      }
    >
      {q.isLoading ? (
        <Spinner />
      ) : !items.length ? (
        <EmptyState title={t('mkt.tasks.none')} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((x) => (
            <li key={x._id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <Link
                to={`/tasks/${x._id}`}
                className={cx('min-w-0 truncate text-brand-700 hover:underline', TAP_LINE)}
              >
                {x.title}
              </Link>
              <span className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-slate-500 tabular">{x.dueAt ? formatDate(x.dueAt) : '—'}</span>
                <Badge>{t(`tasks.status.${x.status}`)}</Badge>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** «سجل العمليات والتعديلات» [MKT §15.5]. */
export function HistoryList({ items }: { items: HistoryEvent[] }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  if (!items.length) return <EmptyState title={t('mkt.history.empty')} />;
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e) => (
        <li key={e._id} className="rounded-lg border border-slate-100 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-800">
              {labelOf('mkt.history.types', e.type)}
              {e.to &&
                ['state_changed', 'item_status'].includes(e.type) &&
                ` → ${t(`mkt.history.values.${e.to}`, { defaultValue: e.to })}`}
            </span>
            <span className="text-xs text-slate-500 tabular">{formatDateTime(e.at)}</span>
          </div>
          <div className="text-xs text-slate-500">
            {e.byName}
            {e.note && ` — ${isoDatesInText(e.note, formatDateTime)}`}
            {e.scheduledAt && ` — ${t('mkt.history.publishAt', { at: formatDateTime(e.scheduledAt) })}`}
          </div>
        </li>
      ))}
    </ol>
  );
}
function HistoryTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['mkt', 'project', projectId, 'history'],
    queryFn: () => get<{ items: HistoryEvent[] }>(`/marketing/projects/${projectId}/history`),
  });
  return (
    <Card title={t('mkt.projects.tabs.history')}>
      {q.isLoading || !q.data ? <Spinner /> : <HistoryList items={q.data.items} />}
    </Card>
  );
}

function EditDialog({ p, meta, onClose }: { p: ProjectFull; meta: MarketingMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({
    nameAr: p.nameAr,
    strategy: p.strategy ?? '',
    ownerUserId: p.ownerUserId,
    startDate: p.startDate,
    endDate: p.endDate ?? '',
    budget: typeof p.plannedBudgetHalalas === 'number' ? String(p.plannedBudgetHalalas / 100) : '',
  });
  const [platforms, setPlatforms] = useState(p.platforms);
  const [segments, setSegments] = useState(p.segments);
  const [members, setMembers] = useState((p.members ?? []).map((m) => m.userId));
  const [logo, setLogo] = useState('');
  const manage = !!p.can?.manage;
  const save = useMutation({
    mutationFn: () =>
      patch(`/marketing/projects/${p._id}`, {
        nameAr: f.nameAr,
        strategy: f.strategy,
        platforms,
        segments,
        startDate: f.startDate,
        endDate: f.endDate || null,
        ...(logo ? { logoAttachmentId: logo } : {}),
        // The team and the planned budget are the manager's fields; they are not sent by anyone else.
        ...(manage
          ? {
              ownerUserId: f.ownerUserId,
              memberUserIds: members.filter((m) => m !== f.ownerUserId),
              plannedBudgetHalalas: f.budget ? Math.round(Number(f.budget) * 100) : null,
            }
          : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.projects.edit')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t('mkt.projects.name')} required>
          <Input value={f.nameAr} onChange={up('nameAr')} required minLength={2} />
        </Field>
        <Field label={t('mkt.projects.strategy')}>
          <Textarea rows={4} value={f.strategy} onChange={up('strategy')} />
        </Field>
        <FileUploader onUploaded={(a) => setLogo(a.attachmentId)} label={t('mkt.projects.logo')} />
        {manage && (
          <>
            <Field label={t('mkt.projects.owner')} required>
              <Select value={f.ownerUserId} onChange={up('ownerUserId')}>
                {meta.members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.fullNameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('mkt.projects.members')}>
              <CheckList
                options={meta.members
                  .filter((m) => m.userId !== f.ownerUserId)
                  .map((m) => ({ value: m.userId, label: m.fullNameAr }))}
                value={members}
                onChange={setMembers}
              />
            </Field>
            <Field label={t('mkt.projects.plannedBudget')} hint={t('mkt.projects.plannedBudgetHint')}>
              <Input type="number" dir="ltr" min={0} step="0.01" value={f.budget} onChange={up('budget')} />
            </Field>
          </>
        )}
        <Field label={t('mkt.projects.platforms')}>
          <CheckList
            options={[...new Set([...meta.lists.platforms.values, ...platforms])].map((x) => ({
              value: x,
              label: x,
            }))}
            value={platforms}
            onChange={setPlatforms}
          />
        </Field>
        <Field label={t('mkt.projects.segments')}>
          <CheckList
            options={MKT_SEGMENTS.map((s) => ({ value: s, label: t(`mkt.segments.${s}`) }))}
            value={segments}
            onChange={setSegments}
          />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.projects.startDate')} required>
            <DateInput value={f.startDate} onChange={up('startDate')} required />
          </Field>
          <Field label={t('mkt.projects.endDate')}>
            <DateInput value={f.endDate} onChange={up('endDate')} />
          </Field>
        </div>
        <FormActions className="pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function StateDialog({ p, onClose }: { p: ProjectFull; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [state, setState] = useState(p.state);
  const [reason, setReason] = useState('');
  const needsReason = state === 'paused' || state === 'cancelled';
  const save = useMutation({
    mutationFn: () => post(`/marketing/projects/${p._id}/state`, { state, reason: reason || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('mkt.projects.changeState')}>
      <div className="space-y-3">
        <Field label={t('mkt.projects.state')}>
          <Select value={state} onChange={(e) => setState(e.target.value)}>
            {MKT_PROJECT_STATES.map((s) => (
              <option key={s} value={s}>
                {t(`mkt.projectStates.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('mkt.common.reason')} required={needsReason}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button
            onClick={() => save.mutate()}
            loading={save.isPending}
            disabled={state === p.state || (needsReason && !reason.trim())}
          >
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
