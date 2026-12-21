import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MKT_CAMPAIGN_STATES, MKT_SEGMENTS } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { activeFilterCount, Alert, Badge, Button, Card, cx, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { projectTone, sar, useCampaigns, useMarketingMeta, useProjects, type Campaign, type MarketingMeta } from './_data';
import { CheckList } from './ProjectsPage';
import { HistoryList } from './ProjectPage';
import { ContentList } from './ContentPage';
import { CampaignLeadsLink, TrackingCard } from './GrowthPages';
import { TAP, TAP_ROW } from './_ui';

const reportTone = { submitted: 'green', not_due: 'slate', due: 'amber', overdue: 'red' } as const;

/**
 * الحملات [MKT §2.3, §2.6]: digital, field and awareness campaigns, each inside a project. The analytical report is due
 * within the configured days after the campaign ends; the list shows which reports are due and which are late.
 */
export function CampaignsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [params, setParams] = useSearchParams();
  const state = params.get('state') ?? '';
  const projectId = params.get('projectId') ?? '';
  const reportDue = params.get('reportDue') === 'true';
  const period = params.get('period') ?? '';
  const q = useCampaigns({ state: state || undefined, projectId: projectId || undefined, reportDue: reportDue || undefined, period: period || undefined });
  const projects = useProjects();
  const meta = useMarketingMeta();
  const [creating, setCreating] = useState(false);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const openProjects = (projects.data?.items ?? []).filter((p) => p.canOpen);
  return (
    <>
      <PageHeader title={t('mkt.campaigns.title')} subtitle={t('mkt.campaigns.subtitle', { days: meta.data?.campaignReportDays ?? 7 })} actions={!!openProjects.length && <Button onClick={() => setCreating(true)}>{t('mkt.campaigns.new')}</Button>} />
      {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M6]; from `md` up the row as it was. */}
      <FilterBar
        className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-4"
        active={activeFilterCount({ projectId, state, period, reportDue })}
        onClear={() => setParams(new URLSearchParams(), { replace: true })}
      >
        <Select value={projectId} onChange={(e) => set('projectId', e.target.value)} aria-label={t('mkt.common.project')}>
          <option value="">{t('mkt.dashboard.allProjects')}</option>
          {openProjects.map((p) => (
            <option key={p._id} value={p._id}>
              {p.nameAr}
            </option>
          ))}
        </Select>
        <Select value={state} onChange={(e) => set('state', e.target.value)} aria-label={t('mkt.common.status')}>
          <option value="">{t('mkt.projects.allStates')}</option>
          {MKT_CAMPAIGN_STATES.map((s) => (
            <option key={s} value={s}>
              {t(`mkt.campaignStates.${s}`)}
            </option>
          ))}
        </Select>
        <Input type="month" dir="ltr" value={period} onChange={(e) => set('period', e.target.value)} aria-label={t('mkt.common.period')} />
        <label className={cx('flex items-center gap-2 text-sm text-slate-700', TAP_ROW)}>
          <input type="checkbox" className="size-4" checked={reportDue} onChange={(e) => set('reportDue', e.target.checked ? 'true' : '')} />
          {t('mkt.campaigns.reportDueOnly')}
        </label>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.campaigns.empty')} />
      ) : (
        // A phone card: the campaign, the project, the dates, the state and the report (DECISIONS §46 M6).
        <Table primary={[0, 1, 3, 5, 6]} head={[t('mkt.campaigns.name'), t('mkt.common.project'), t('mkt.campaigns.kind'), t('mkt.projects.dates'), t('mkt.projects.owner'), t('mkt.common.status'), t('mkt.campaigns.report.title')]}>
          {q.data.items.map((c) => (
            <tr key={c._id} className="border-t border-slate-100">
              <Td>
                <Link to={`/marketing/campaigns/${c._id}`} className="font-medium text-brand-700 hover:underline">
                  {c.nameAr}
                </Link>
                <div className="text-xs text-slate-500 tabular">{c.number}</div>
              </Td>
              <Td>
                <Link to={`/marketing/projects/${c.projectId}`} className="text-brand-700 hover:underline">
                  {c.projectName}
                </Link>
              </Td>
              <Td>{c.kind}</Td>
              <Td className="tabular">
                {formatDate(c.startDate)} — {formatDate(c.endDate)}
              </Td>
              <Td>{c.ownerName}</Td>
              <Td>
                <Badge tone={projectTone[c.state]}>{c.stateAr}</Badge>
              </Td>
              <Td>
                <Badge tone={reportTone[c.report.status]}>{t(`mkt.campaigns.report.${c.report.status}`)}</Badge>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && meta.data && <CampaignDialog meta={meta.data} projects={openProjects} projectId={projectId || undefined} onClose={() => setCreating(false)} />}
    </>
  );
}

export function CampaignDialog({ meta, projectId, projects, campaign, onClose }: { meta: MarketingMeta; projectId?: string; projects?: { _id: string; nameAr: string }[]; campaign?: Campaign; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState({
    projectId: campaign?.projectId ?? projectId ?? projects?.[0]?._id ?? '',
    nameAr: campaign?.nameAr ?? '',
    kind: campaign?.kind ?? meta.lists.campaignKinds.values[0] ?? '',
    ownerUserId: campaign?.ownerUserId ?? '',
    startDate: campaign?.startDate ?? riyadhToday(),
    endDate: campaign?.endDate ?? riyadhToday(),
    budget: typeof campaign?.plannedBudgetHalalas === 'number' ? String(campaign.plannedBudgetHalalas / 100) : '',
    description: campaign?.description ?? '',
  });
  const [platforms, setPlatforms] = useState<string[]>(campaign?.platforms ?? []);
  const [segments, setSegments] = useState<string[]>(campaign?.segments ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const manage = meta.can.createProject;
  const save = useMutation({
    mutationFn: () => {
      const common = { nameAr: f.nameAr, kind: f.kind, platforms, segments, startDate: f.startDate, endDate: f.endDate, description: f.description || undefined, ...(manage && f.ownerUserId ? { ownerUserId: f.ownerUserId } : {}), ...(manage && f.budget ? { plannedBudgetHalalas: Math.round(Number(f.budget) * 100) } : {}) };
      return campaign ? patch<{ _id: string }>(`/marketing/campaigns/${campaign._id}`, common) : post<{ _id: string }>('/marketing/campaigns', { ...common, projectId: f.projectId });
    },
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
      if (!campaign) nav(`/marketing/campaigns/${c._id}`);
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      toast(errorMessage(e), 'error');
    },
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={campaign ? t('mkt.campaigns.edit') : t('mkt.campaigns.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {!campaign && projects && (
          <Field label={t('mkt.common.project')} required hint={t('mkt.campaigns.projectHint')}>
            <Select value={f.projectId} onChange={up('projectId')} required>
              {projects.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('mkt.campaigns.name')} required error={errors.nameAr}>
          <Input value={f.nameAr} onChange={up('nameAr')} required minLength={2} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.campaigns.kind')} required error={errors.kind}>
            <Select value={f.kind} onChange={up('kind')}>
              {meta.lists.campaignKinds.values.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </Select>
          </Field>
          {manage && (
            <Field label={t('mkt.projects.owner')}>
              <Select value={f.ownerUserId} onChange={up('ownerUserId')}>
                <option value="">{t('mkt.campaigns.ownerMe')}</option>
                {meta.members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.fullNameAr}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('mkt.projects.startDate')} required>
            <DateInput value={f.startDate} onChange={up('startDate')} required />
          </Field>
          <Field label={t('mkt.projects.endDate')} required error={errors.endDate}>
            <DateInput value={f.endDate} onChange={up('endDate')} required />
          </Field>
        </div>
        <Field label={t('mkt.projects.platforms')}>
          <CheckList options={meta.lists.platforms.values.map((p) => ({ value: p, label: p }))} value={platforms} onChange={setPlatforms} />
        </Field>
        <Field label={t('mkt.projects.segments')}>
          <CheckList options={MKT_SEGMENTS.map((s) => ({ value: s, label: t(`mkt.segments.${s}`) }))} value={segments} onChange={setSegments} />
        </Field>
        {manage && (
          <Field label={t('mkt.projects.plannedBudget')} hint={t('mkt.projects.plannedBudgetHint')}>
            <Input type="number" dir="ltr" min={0} step="0.01" value={f.budget} onChange={up('budget')} />
          </Field>
        )}
        <Field label={t('mkt.campaigns.description')}>
          <Textarea rows={2} value={f.description} onChange={up('description')} />
        </Field>
        <FormActions className="pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!campaign && !f.projectId}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

const NEXT: Record<string, string[]> = { planned: ['running', 'cancelled'], running: ['ended', 'cancelled'], ended: [], cancelled: [] };

export function CampaignPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useMarketingMeta();
  const q = useQuery({ queryKey: ['mkt', 'campaign', id], queryFn: () => get<Campaign>(`/marketing/campaigns/${id}`), enabled: !!id });
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const move = useMutation({
    mutationFn: (body: { state: string; reason?: string }) => post(`/marketing/campaigns/${id}/state`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      setCancelling(false);
      toast(t('mkt.common.saved'));
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const c = q.data;
  const canReport = c.can?.submitReport && c.state !== 'cancelled' && c.report.status !== 'submitted' && c.report.status !== 'not_due';
  return (
    <>
      <PageHeader
        title={c.nameAr}
        subtitle={`${c.number} · ${c.kind}`}
        actions={
          <>
            <Badge tone={projectTone[c.state]}>{c.stateAr}</Badge>
            {c.can?.edit &&
              NEXT[c.state].map((s) => (
                <Button key={s} variant="secondary" onClick={() => (s === 'cancelled' ? setCancelling(true) : move.mutate({ state: s }))}>
                  {t(`mkt.campaigns.moves.${s}`)}
                </Button>
              ))}
            {c.can?.edit && c.state !== 'cancelled' && <Button onClick={() => setEditing(true)}>{t('actions.edit')}</Button>}
          </>
        }
      />
      <div className="space-y-4">
        {c.report.status === 'overdue' && <Alert kind="error">{t('mkt.campaigns.report.overdueAlert', { date: formatDate(c.report.dueAt) })}</Alert>}
        {c.report.status === 'due' && <Alert kind="info">{t('mkt.campaigns.report.dueAlert', { date: formatDate(c.report.dueAt) })}</Alert>}
        <Card title={t('mkt.projects.basic')}>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="inline text-slate-500">{t('mkt.common.project')}: </dt>
              <dd className="inline">
                <Link to={`/marketing/projects/${c.projectId}`} className={cx('text-brand-700 hover:underline', TAP)}>
                  {c.projectName}
                </Link>
              </dd>
            </div>
            <div>
              <dt className="inline text-slate-500">{t('mkt.projects.owner')}: </dt>
              <dd className="inline">{c.ownerName}</dd>
            </div>
            <div className="tabular">
              <dt className="inline text-slate-500">{t('mkt.projects.dates')}: </dt>
              <dd className="inline">
                {formatDate(c.startDate)} — {formatDate(c.endDate)}
              </dd>
            </div>
            <div className="tabular">
              <dt className="inline text-slate-500">{t('mkt.projects.plannedBudget')}: </dt>
              <dd className="inline">{sar(c.plannedBudgetHalalas)}</dd>
            </div>
            <div>
              <dt className="inline text-slate-500">{t('mkt.projects.platforms')}: </dt>
              <dd className="inline">{c.platforms.join(t('common.listSeparator')) || '—'}</dd>
            </div>
            <div>
              <dt className="inline text-slate-500">{t('mkt.projects.segments')}: </dt>
              <dd className="inline">{c.segments.map((s) => t(`mkt.segments.${s}`)).join(t('common.listSeparator')) || '—'}</dd>
            </div>
          </dl>
          {c.description && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{c.description}</p>}
        </Card>
        <Card title={t('mkt.campaigns.report.title')} actions={canReport && <Button onClick={() => setReporting(true)}>{t('mkt.campaigns.report.submit')}</Button>}>
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={reportTone[c.report.status]}>{t(`mkt.campaigns.report.${c.report.status}`)}</Badge>
              {c.report.dueAt && <span className="text-slate-600 tabular">{t('mkt.campaigns.report.dueBy')} {formatDate(c.report.dueAt)}</span>}
            </div>
            {c.report.submittedAt && (
              <>
                <p className="text-slate-600 tabular">{t('mkt.campaigns.report.submittedAt', { date: formatDateTime(c.report.submittedAt) })}</p>
                {c.report.summary && <p className="whitespace-pre-wrap text-slate-800">{c.report.summary}</p>}
                {c.report.attachmentId && (
                  <Button variant="secondary" onClick={() => downloadAttachment(c.report.attachmentId!)}>
                    {t('mkt.campaigns.report.open')}
                  </Button>
                )}
              </>
            )}
          </div>
        </Card>
        <div className="lg:col-span-2">
          <TrackingCard campaignId={c._id} />
        </div>
        <Card title={t('mkt.leads.title')}>
          <CampaignLeadsLink projectId={c.projectId} campaignId={c._id} />
        </Card>
        <ContentList projectId={c.projectId} campaignId={c._id} canAdd={!!c.can?.edit} platforms={c.platforms} />
        <Card title={t('mkt.projects.tabs.analysis')}>
          <Link to={`/marketing/projects/${c.projectId}?tab=analysis&campaignId=${c._id}`} className={cx('text-sm text-brand-700 hover:underline', TAP)}>
            {t('mkt.campaigns.openAnalysis')}
          </Link>
        </Card>
        <Card title={t('mkt.projects.tabs.history')}>
          <HistoryList items={c.history ?? []} />
        </Card>
      </div>
      {editing && meta.data && <CampaignDialog meta={meta.data} campaign={c} onClose={() => setEditing(false)} />}
      {reporting && <ReportDialog id={c._id} onClose={() => setReporting(false)} />}
      <Dialog open={cancelling} onClose={() => setCancelling(false)} title={t('mkt.campaigns.moves.cancelled')}>
        <div className="space-y-3">
          <Field label={t('mkt.common.reason')} required>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <FormActions>
            <Button variant="secondary" onClick={() => setCancelling(false)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={() => move.mutate({ state: 'cancelled', reason })} loading={move.isPending} disabled={!reason.trim()}>
              {t('actions.confirm')}
            </Button>
          </FormActions>
        </div>
      </Dialog>
    </>
  );
}

function ReportDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [attachmentId, setAttachment] = useState('');
  const [summary, setSummary] = useState('');
  const save = useMutation({
    mutationFn: () => post(`/marketing/campaigns/${id}/report`, { attachmentId, summary: summary || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('mkt.campaigns.report.submit')}>
      <div className="space-y-3">
        <FileUploader onUploaded={(a) => setAttachment(a.attachmentId)} label={t('mkt.campaigns.report.file')} />
        <Field label={t('mkt.campaigns.report.summary')}>
          <Textarea rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!attachmentId}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
