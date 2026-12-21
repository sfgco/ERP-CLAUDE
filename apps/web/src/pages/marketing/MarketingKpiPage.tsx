import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { KpiFreshness } from '@eayni/shared';
import { get, patch, post, put } from '@/lib/api';
import { DashboardFreshness } from '@/shared/ui/KpiDelta';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { currentPeriod, figure, query, sourceTone, useMarketingMeta, type KpiCard, type ListMeta, type MetricRow, type TargetRow } from './_data';
import { KpiGrid } from './KpiCards';
import { TargetDialog } from './ProjectAnalysisTab';

interface KpiResponse extends KpiFreshness {
  period: string;
  kpis: KpiCard[];
  contentByPlatform: { platform: string; posts: number; photos: number; videos: number; reels: number; sources: ('manual' | 'imported' | 'computed')[] }[];
  canSetTargets: boolean;
  scopeWide: boolean;
}

/**
 * مؤشرات الأداء الرئيسية [MKT §4]: the ten indicators with their monthly targets (set and changed by the Marketing
 * manager, every change kept as a version), the separate boxes for photos, videos and reels per platform, the metric
 * definitions the manager may extend, and the Marketing lists.
 */
export function MarketingKpiPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const period = params.get('period') || currentPeriod();
  const meta = useMarketingMeta();
  const q = useQuery({ queryKey: ['mkt', 'kpi', period], queryFn: () => get<KpiResponse>(`/marketing/kpi${query({ period })}`, { cache: 'no-store' }) });
  const targets = useQuery({ queryKey: ['mkt', 'targets', period], queryFn: () => get<{ items: TargetRow[]; history?: TargetRow[]; canEdit: boolean }>(`/marketing/targets${query({ period, history: true })}`) });
  const metrics = useQuery({ queryKey: ['mkt', 'metrics'], queryFn: () => get<{ items: MetricRow[]; canEdit: boolean }>('/marketing/metrics') });
  const [target, setTarget] = useState<KpiCard | null>(null);
  const [withdraw, setWithdraw] = useState<TargetRow | null>(null);
  const [reason, setReason] = useState('');
  const [list, setList] = useState<ListMeta | null>(null);
  const done = { onSuccess: () => qc.invalidateQueries({ queryKey: ['mkt'] }), onError: (e: unknown) => toast(errorMessage(e), 'error') };
  const doWithdraw = useMutation({
    mutationFn: () => post(`/marketing/targets/${withdraw!._id}/withdraw`, { reason }),
    ...done,
    onSuccess: () => {
      done.onSuccess();
      setWithdraw(null);
      setReason('');
    },
  });
  const toggle = useMutation({ mutationFn: (m: MetricRow) => patch(`/marketing/metrics/${m.code}`, { active: !m.active }), ...done });
  return (
    <>
      <PageHeader title={t('mkt.kpi.title')} subtitle={t('mkt.kpi.subtitle')} actions={<DashboardFreshness computedAt={q.data?.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />} />
      <div className="mb-4 max-w-xs">
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('mkt.common.period')}</span>
          <Input
            type="month"
            dir="ltr"
            value={period}
            onChange={(e) => {
              if (!e.target.value) return;
              const next = new URLSearchParams(params);
              next.set('period', e.target.value);
              setParams(next, { replace: true });
            }}
          />
        </label>
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          <KpiGrid cards={q.data.kpis} window={q.data.comparison} />
          {q.data.canSetTargets && (
            <Card title={t('mkt.kpi.setDepartmentTargets')}>
              <div className="flex flex-wrap gap-2">
                {q.data.kpis
                  .filter((k) => !k.pendingSlice)
                  .map((k) => (
                    <Button key={k.code} variant="secondary" onClick={() => setTarget(k)}>
                      {k.nameAr}
                    </Button>
                  ))}
              </div>
            </Card>
          )}
          <Card title={t('mkt.kpi.contentByPlatform')}>
            <p className="mb-2 text-xs text-slate-500">{t('mkt.kpi.contentByPlatformHint')}</p>
            <Table primary={[0, 1, 2, 3, 4]} head={[t('mkt.common.platform'), t('mkt.kpi.posts'), t('mkt.kpi.photos'), t('mkt.kpi.videos'), t('mkt.kpi.reels'), t('mkt.analysis.source')]}>
              {q.data.contentByPlatform.map((p) => (
                <tr key={p.platform} className="border-t border-slate-100">
                  <Td className="font-medium">{p.platform}</Td>
                  <Td className="tabular">{p.posts}</Td>
                  <Td className="tabular">{p.photos}</Td>
                  <Td className="tabular">{p.videos}</Td>
                  <Td className="tabular">{p.reels}</Td>
                  <Td>
                    <span className="flex flex-wrap gap-1">
                      {p.sources.map((s) => (
                        <Badge key={s} tone={sourceTone[s]}>
                          {t(`mkt.sources.${s}`)}
                        </Badge>
                      ))}
                    </span>
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title={t('mkt.targets.title')}>
            {!targets.data?.history?.length ? (
              <EmptyState title={t('mkt.targets.empty')} />
            ) : (
              <Table primary={[0, 1, 4]} head={[t('mkt.analysis.metric'), t('mkt.targets.scope'), t('mkt.targets.version'), t('mkt.targets.previous'), t('mkt.kpi.target'), t('mkt.targets.reason'), t('mkt.targets.by'), '']}>
                {targets.data.history.map((r) => {
                  const current = targets.data!.items.some((x) => x._id === r._id);
                  return (
                    <tr key={r._id} className="border-t border-slate-100">
                      <Td>{r.metricNameAr}</Td>
                      <Td>
                        {r.scope === 'department' ? t('mkt.targets.department') : r.scopeName}
                        {r.platform && ` · ${r.platform}`}
                      </Td>
                      <Td className="tabular">
                        v{r.version} {r.withdrawn ? <Badge tone="red">{t('mkt.targets.withdrawn')}</Badge> : current && <Badge tone="green">{t('mkt.targets.currentBadge')}</Badge>}
                      </Td>
                      <Td className="tabular">{figure(r.unit, r.previousValue)}</Td>
                      <Td className="tabular font-semibold">{figure(r.unit, r.value)}</Td>
                      <Td className="text-xs">{r.reason ?? '—'}</Td>
                      <Td className="text-xs text-slate-600">
                        {r.byName} · {formatDateTime(r.at)}
                      </Td>
                      <Td>
                        {current && targets.data!.canEdit && (
                          <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700 max-md:min-h-11" onClick={() => setWithdraw(r)}>
                            {t('mkt.targets.withdraw')}
                          </Button>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>
          <Card title={t('mkt.metrics.title')}>
            <p className="mb-2 text-xs text-slate-500">{t('mkt.metrics.hint')}</p>
            <Table head={[t('mkt.analysis.metric'), t('mkt.analysis.unit'), t('mkt.metrics.entry'), t('mkt.common.status'), '']}>
              {metrics.data?.items.map((m) => (
                <tr key={m.code} className="border-t border-slate-100">
                  <Td>
                    <div className="font-medium">{m.nameAr}</div>
                    {m.description && <div className="text-xs text-slate-500">{m.description}</div>}
                  </Td>
                  <Td>{t(`mkt.units.${m.unit}`)}</Td>
                  <Td>
                    {t(`mkt.metrics.entries.${m.entry}`)} {m.kind === 'custom' && <Badge tone="blue">{t('mkt.metrics.custom')}</Badge>}
                  </Td>
                  <Td>
                    <Badge tone={m.active ? 'green' : 'slate'}>{m.active ? t('common.active') : t('common.inactive')}</Badge>
                  </Td>
                  <Td>
                    {metrics.data.canEdit && (
                      <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => toggle.mutate(m)}>
                        {m.active ? t('mkt.metrics.deactivate') : t('mkt.metrics.activate')}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
          {meta.data && (
            <Card title={t('mkt.lists.title')}>
              <ul className="divide-y divide-slate-100">
                {Object.values(meta.data.lists).map((l) => (
                  <li key={l.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium">
                        {l.labelAr} {l.provisional && <Badge tone="amber">{t('mkt.lists.provisional')}</Badge>}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">{l.values.length ? l.values.map((v) => <Badge key={v}>{v}</Badge>) : <span className="text-xs text-slate-500">{t('mkt.common.none')}</span>}</div>
                    </div>
                    {meta.data.can.manageLists && (
                      <Button variant="secondary" onClick={() => setList(l)}>
                        {t('actions.edit')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
      {target && <TargetDialog scope="department" period={period} metricCode={target.code} metricName={target.nameAr} unit={target.unit} current={target.targetFrom === 'department' ? target.target : null} onClose={() => setTarget(null)} />}
      <Dialog open={!!withdraw} onClose={() => setWithdraw(null)} title={t('mkt.targets.withdraw')}>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{withdraw?.metricNameAr}</p>
          <Field label={t('mkt.targets.reason')} required>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <FormActions>
            <Button variant="secondary" onClick={() => setWithdraw(null)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={() => doWithdraw.mutate()} loading={doWithdraw.isPending} disabled={reason.trim().length < 2}>
              {t('actions.confirm')}
            </Button>
          </FormActions>
        </div>
      </Dialog>
      {list && <ListDialog list={list} onClose={() => setList(null)} />}
    </>
  );
}

function ListDialog({ list, onClose }: { list: ListMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [text, setText] = useState(list.values.join('\n'));
  const save = useMutation({
    mutationFn: () =>
      put(`/marketing/lists/${list.key.replace('marketing.', '')}`, {
        values: text
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      qc.invalidateQueries({ queryKey: ['calendar', 'shared'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={list.labelAr}>
      <div className="space-y-3">
        <Field label={t('mkt.lists.values')} hint={t('mkt.lists.valuesHint')}>
          <Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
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
