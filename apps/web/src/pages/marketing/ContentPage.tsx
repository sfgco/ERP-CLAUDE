import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { del, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { activeFilterCount, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { MKT_CONTENT_STATES } from '@eayni/shared';
import { ContentAnalysisCard } from './GrowthPages';
import { ScheduleDialog } from './SocialPages';
import { projectTone, useCampaigns, useContent, useMarketingMeta, useProjects, type ContentItem } from './_data';

/**
 * المحتوى [MKT §4 ملاحظة تقنية, §2.7]: one row per piece with its platform and type, so posts, photos, videos and reels
 * are counted per platform by the system. Staff add pieces and send them for approval; the Marketing manager approves
 * (brand compliance) or rejects with a reason, and only approved material is marked «منشور» (M3).
 */
export function ContentList({ projectId, campaignId, period, platform, contentType, state, canAdd, platforms, showProject }: { projectId?: string; campaignId?: string; period?: string; platform?: string; contentType?: string; state?: string; canAdd: boolean; platforms?: string[]; showProject?: boolean }) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useContent({ projectId, campaignId, period, platform, contentType, state });
  const [adding, setAdding] = useState(false);
  const [publishing, setPublishing] = useState<ContentItem | null>(null);
  const [url, setUrl] = useState('');
  const done = { onSuccess: () => qc.invalidateQueries({ queryKey: ['mkt'] }), onError: (e: unknown) => toast(errorMessage(e), 'error') };
  const publish = useMutation({
    mutationFn: (item: ContentItem) => post(`/marketing/content/${item._id}/publish`, { publishedUrl: url || undefined }),
    ...done,
    onSuccess: () => {
      done.onSuccess();
      setPublishing(null);
      setUrl('');
      toast(t('mkt.content.published'));
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/marketing/content/${id}`), ...done });
  const submit = useMutation({ mutationFn: (id: string) => post(`/marketing/content/${id}/submit`), ...done });
  const [rejecting, setRejecting] = useState<ContentItem | null>(null);
  const [scheduling, setScheduling] = useState<ContentItem | null>(null);
  const [reason, setReason] = useState('');
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean; reason?: string }) => post(`/marketing/content/${v.id}/decision`, { approve: v.approve, reason: v.reason }),
    ...done,
    onSuccess: () => {
      done.onSuccess();
      setRejecting(null);
      setReason('');
    },
  });
  return (
    <Card title={`${t('mkt.content.title')}${q.data ? ` (${q.data.total})` : ''}`} actions={canAdd && projectId && <Button onClick={() => setAdding(true)}>{t('mkt.content.add')}</Button>}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.content.empty')} />
      ) : (
        <Table head={[t('mkt.content.piece'), ...(showProject ? [t('mkt.common.project')] : []), t('mkt.common.platform'), t('mkt.content.type'), t('mkt.common.status'), t('mkt.content.publishedAt'), '']}>
          {q.data.items.map((c) => (
            <tr key={c._id} className="border-t border-slate-100">
              <Td>
                <div className="font-medium">{c.title}</div>
                <div className="text-xs text-slate-500">
                  {c.createdByName}
                  {c.campaignName && ` · ${c.campaignName}`}
                </div>
              </Td>
              {showProject && (
                <Td>
                  <Link to={`/marketing/projects/${c.projectId}?tab=content`} className="text-brand-700 hover:underline">
                    {c.projectName}
                  </Link>
                </Td>
              )}
              <Td>{c.platform}</Td>
              <Td>{c.contentTypeAr}</Td>
              <Td>
                <Badge tone={projectTone[c.state]}>{c.stateAr}</Badge>
                {c.state === 'rejected' && c.decisionReason && <div className="max-w-48 text-xs text-slate-500">{c.decisionReason}</div>}
                {c.scheduledAt && (
                  <div className="mt-1 text-xs text-slate-600 tabular">
                    {t(c.publishAuto ? 'mkt.social.scheduledAuto' : 'mkt.social.scheduledManual')} {formatDateTime(c.scheduledAt)}
                  </div>
                )}
                {c.lastPublishError && (
                  <div className={`max-w-56 text-xs ${c.publishFailed ? 'font-medium text-red-700' : 'text-amber-700'}`}>
                    {t(c.publishFailed ? 'mkt.social.publishFailed' : 'mkt.social.publishRetrying', { n: c.publishAttempts })}: {c.lastPublishError}
                  </div>
                )}
                {c.publishedVia && <div className="text-xs text-slate-500">{t('mkt.social.publishedAuto')}</div>}
              </Td>
              <Td className="tabular">
                {c.publishedAt ? formatDate(c.publishedAt) : '—'}
                {c.publishedUrl && (
                  <a href={c.publishedUrl} target="_blank" rel="noreferrer" className="ms-2 text-xs text-brand-700 hover:underline">
                    {t('mkt.content.link')}
                  </a>
                )}
              </Td>
              <Td>
                {c.canSubmit && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => submit.mutate(c._id)}>
                    {t('mkt.content.submit')}
                  </Button>
                )}
                {c.canDecide && (
                  <>
                    <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => decide.mutate({ id: c._id, approve: true })}>
                      {t('mkt.content.approve')}
                    </Button>
                    <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700 max-md:min-h-11" onClick={() => setRejecting(c)}>
                      {t('mkt.content.reject')}
                    </Button>
                  </>
                )}
                {c.canSchedule && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => setScheduling(c)}>
                    {t(c.scheduledAt ? 'mkt.social.reschedule' : 'mkt.social.schedule')}
                  </Button>
                )}
                {c.canPublish && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => setPublishing(c)}>
                    {t('mkt.content.markPublished')}
                  </Button>
                )}
                {['draft', 'rejected'].includes(c.state) && canAdd && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700 max-md:min-h-11" onClick={() => window.confirm(t('common.deleteConfirm')) && remove.mutate(c._id)}>
                    {t('actions.delete')}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {adding && projectId && q.data && <ContentDialog projectId={projectId} campaignId={campaignId} platforms={platforms} types={q.data.contentTypes} onClose={() => setAdding(false)} />}
      {scheduling && <ScheduleDialog item={scheduling} onClose={() => setScheduling(null)} />}
      <Dialog open={!!rejecting} onClose={() => setRejecting(null)} title={t('mkt.content.reject')}>
        <div className="space-y-3">
          <p className="text-sm text-slate-700">{rejecting?.title}</p>
          <Field label={t('mkt.common.reason')} required>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <FormActions>
            <Button variant="secondary" onClick={() => setRejecting(null)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={() => rejecting && decide.mutate({ id: rejecting._id, approve: false, reason })} loading={decide.isPending} disabled={!reason.trim()}>
              {t('mkt.content.reject')}
            </Button>
          </FormActions>
        </div>
      </Dialog>
      <Dialog open={!!publishing} onClose={() => setPublishing(null)} title={t('mkt.content.markPublished')}>
        <div className="space-y-3">
          <p className="text-sm text-slate-700">{publishing?.title}</p>
          <p className="text-xs text-slate-500">{t('mkt.content.publishHint')}</p>
          <Field label={t('mkt.content.url')}>
            <Input dir="ltr" type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
          </Field>
          <FormActions>
            <Button variant="secondary" onClick={() => setPublishing(null)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={() => publishing && publish.mutate(publishing)} loading={publish.isPending}>
              {t('actions.confirm')}
            </Button>
          </FormActions>
        </div>
      </Dialog>
    </Card>
  );
}

function ContentDialog({ projectId, campaignId, platforms, types, onClose }: { projectId: string; campaignId?: string; platforms?: string[]; types: { code: string; labelAr: string }[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useMarketingMeta();
  const campaigns = useCampaigns({ projectId }, !campaignId);
  const all = [...new Set([...(platforms ?? []), ...(meta.data?.lists.platforms.values ?? [])])];
  const [f, setF] = useState({ title: '', platform: all[0] ?? '', contentType: types[0]?.code ?? 'post', campaignId: campaignId ?? '' });
  const save = useMutation({
    mutationFn: () => post('/marketing/content', { projectId, title: f.title, platform: f.platform || all[0], contentType: f.contentType, campaignId: f.campaignId || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.content.add')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t('mkt.content.piece')} required>
          <Input value={f.title} onChange={up('title')} required minLength={2} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.common.platform')} required>
            <Select value={f.platform || all[0]} onChange={up('platform')}>
              {all.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.content.type')} required>
            <Select value={f.contentType} onChange={up('contentType')}>
              {types.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.labelAr}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {!campaignId && (
          <Field label={t('mkt.common.campaign')}>
            <Select value={f.campaignId} onChange={up('campaignId')}>
              <option value="">—</option>
              {campaigns.data?.items.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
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

/** The list behind the content cards of the dashboard: published pieces of a month, by project, platform and type. */
export function ContentPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const meta = useMarketingMeta();
  const projects = useProjects();
  const get = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const types = useContent({ state: 'rejected' }); // an empty list that still carries the content-type list
  return (
    <>
      <PageHeader title={t('mkt.content.title')} subtitle={t('mkt.content.subtitle')} />
      {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M6]; from `md` up the row as it was. */}
      <FilterBar
        className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-5"
        active={activeFilterCount(params)}
        onClear={() => setParams(new URLSearchParams(), { replace: true })}
      >
        <Select value={get('state')} onChange={(e) => set('state', e.target.value)} aria-label={t('mkt.common.status')}>
          <option value="">{t('mkt.projects.allStates')}</option>
          {MKT_CONTENT_STATES.map((s) => (
            <option key={s} value={s}>
              {t(`mkt.contentStates.${s}`)}
            </option>
          ))}
        </Select>
        <DateInput type="month" value={get('period')} onChange={(e) => set('period', e.target.value)} aria-label={t('mkt.common.period')} />
        <Select value={get('projectId')} onChange={(e) => set('projectId', e.target.value)} aria-label={t('mkt.common.project')}>
          <option value="">{t('mkt.dashboard.allProjects')}</option>
          {(projects.data?.items ?? [])
            .filter((p) => p.canOpen)
            .map((p) => (
              <option key={p._id} value={p._id}>
                {p.nameAr}
              </option>
            ))}
        </Select>
        <Select value={get('platform')} onChange={(e) => set('platform', e.target.value)} aria-label={t('mkt.common.platform')}>
          <option value="">{t('mkt.analysis.allPlatforms')}</option>
          {meta.data?.lists.platforms.values.map((p) => <option key={p}>{p}</option>)}
        </Select>
        <Select value={get('contentType')} onChange={(e) => set('contentType', e.target.value)} aria-label={t('mkt.content.type')}>
          <option value="">{t('mkt.content.allTypes')}</option>
          {types.data?.contentTypes.map((x) => (
            <option key={x.code} value={x.code}>
              {x.labelAr}
            </option>
          ))}
        </Select>
      </FilterBar>
      {get('period') && <p className="mb-2 text-xs text-slate-500">{t('mkt.content.periodNote')}</p>}
      <ContentList projectId={get('projectId') || undefined} campaignId={get('campaignId') || undefined} period={get('period') || undefined} platform={get('platform') || undefined} contentType={get('contentType') || undefined} state={get('state') || undefined} canAdd={!!get('projectId')} showProject />
      <div className="mt-4">
        <ContentAnalysisCard period={get('period') || undefined} projectId={get('projectId') || undefined} campaignId={get('campaignId') || undefined} />
      </div>
    </>
  );
}
