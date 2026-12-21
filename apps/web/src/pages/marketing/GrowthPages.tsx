import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MKT_ASSET_KINDS, MKT_ASSET_STATES, MKT_TRACKING_METRICS, type MktTrackingMetric } from '@eayni/shared';
import { del, get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { activeFilterCount, Alert, Badge, Button, Card, cx, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { pct, query, useCampaigns, useProjects } from './_data';
import { CampaignFilesPanel } from './CampaignFilesPanel';
import { TAP } from './_ui';

/**
 * Marketing M3 screens: tracking links and promo codes of a campaign with their results [MKT §2.4, MKT-01], leads
 * referred to Sales [MKT §4, §14], the brand guide and asset library [MKT-03] and content analysis [MKT §16].
 */
type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';
const SOURCE_TONE: Record<string, Tone> = { imported: 'blue', manual: 'slate' };
const currentPeriod = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' }).slice(0, 7);

// ---- Tracking links and promo codes -------------------------------------------------------------
interface ResultCell {
  value: number;
  source: string;
  sourceDetail: string | null;
  at: string | null;
  byName: string | null;
  all: { source: string; value: number; sourceDetail: string | null }[];
}
interface TrackingItem {
  _id: string;
  kind: 'utm' | 'promo';
  kindAr: string;
  label: string;
  platform: string;
  url: string | null;
  promoCode: string | null;
  notes: string;
  active: boolean;
  createdByName: string;
  results: Record<MktTrackingMetric, ResultCell | null>;
}
interface TrackingView {
  period: string;
  items: TrackingItem[];
  totals: Record<MktTrackingMetric, number>;
  can: { create: boolean; manage: boolean };
  integrations: { code: string; connected: boolean; manualPathAr: string; waitsForAr: string }[];
}

/** «تخصيص رابط تتبع أو رمز ترويجي لكل حملة لقياس التحميلات والتسجيلات والطلبات الناتجة عنها» [MKT §2.4]. */
export function TrackingCard({ campaignId }: { campaignId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [period, setPeriod] = useState(currentPeriod());
  const q = useQuery({ queryKey: ['mkt', 'tracking', campaignId, period], queryFn: () => get<TrackingView>(`/marketing/campaigns/${campaignId}/tracking${query({ period })}`) });
  const [adding, setAdding] = useState(false);
  const [recording, setRecording] = useState<TrackingItem | null>(null);
  const [importing, setImporting] = useState(false);
  const toggle = useMutation({
    mutationFn: (x: TrackingItem) => post(`/marketing/tracking/${x._id}/active`, { active: !x.active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mkt'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(t('mkt.tracking.copied'));
    } catch {
      toast(text);
    }
  };
  const d = q.data;
  return (
    <Card
      title={t('mkt.tracking.title')}
      actions={
        d?.can.create && (
          <span className="flex gap-2">
            <Button variant="secondary" onClick={() => setImporting(true)}>
              {t('mkt.tracking.import')}
            </Button>
            <Button onClick={() => setAdding(true)}>{t('mkt.tracking.add')}</Button>
          </span>
        )
      }
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          {d.integrations.some((i) => !i.connected) && <Alert kind="info">{t('mkt.tracking.manualNote')}</Alert>}
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <span>{t('mkt.common.period')}</span>
            <Input type="month" dir="ltr" className="max-w-44" value={period} onChange={(e) => setPeriod(e.target.value || currentPeriod())} aria-label={t('mkt.common.period')} />
          </label>
          {!d.items.length ? (
            <EmptyState title={t('mkt.tracking.empty')} />
          ) : (
            <Table primary={[0, ...MKT_TRACKING_METRICS.map((_, n) => n + 1)]} head={[t('mkt.tracking.linkOrCode'), ...MKT_TRACKING_METRICS.map((m) => t(`mkt.tracking.metrics.${m}`)), '']}>
              {d.items.map((x) => (
                <tr key={x._id} className={`border-t border-slate-100 ${x.active ? '' : 'opacity-60'}`}>
                  <Td>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{x.label}</span>
                      <Badge tone={x.kind === 'promo' ? 'brand' : 'blue'}>{x.kindAr}</Badge>
                      {!x.active && <Badge>{t('mkt.tracking.inactive')}</Badge>}
                    </div>
                    {x.promoCode && (
                      <button type="button" className="mt-1 font-mono text-sm text-brand-700 hover:underline" dir="ltr" onClick={() => copy(x.promoCode!)}>
                        {x.promoCode}
                      </button>
                    )}
                    {x.url && (
                      <button type="button" className="mt-1 block max-w-72 truncate text-start text-xs text-brand-700 hover:underline" dir="ltr" title={x.url} onClick={() => copy(x.url!)}>
                        {x.url}
                      </button>
                    )}
                    {x.platform && <div className="text-xs text-slate-500">{x.platform}</div>}
                  </Td>
                  {MKT_TRACKING_METRICS.map((m) => {
                    const r = x.results[m];
                    return (
                      <Td key={m} className="tabular">
                        {r ? (
                          <>
                            <span className="font-semibold">{r.value}</span>{' '}
                            <Badge tone={SOURCE_TONE[r.source] ?? 'slate'}>{t(`mkt.sources.${r.source}`)}</Badge>
                            {r.all.length > 1 && <div className="text-xs text-slate-500">{r.all.slice(1).map((o) => `${t(`mkt.sources.${o.source}`)}: ${o.value}`).join(t('common.listSeparator'))}</div>}
                            {r.sourceDetail && <div className="max-w-40 truncate text-xs text-slate-500" title={r.sourceDetail}>{r.sourceDetail}</div>}
                          </>
                        ) : (
                          '—'
                        )}
                      </Td>
                    );
                  })}
                  <Td>
                    {d.can.create && x.active && (
                      <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => setRecording(x)}>
                        {t('mkt.tracking.record')}
                      </Button>
                    )}
                    {d.can.manage && (
                      <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => toggle.mutate(x)}>
                        {t(x.active ? 'mkt.tracking.deactivate' : 'mkt.tracking.activate')}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
              <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
                <Td>{t('mkt.tracking.campaignTotal')}</Td>
                {MKT_TRACKING_METRICS.map((m) => (
                  <Td key={m} className="tabular">
                    {d.totals[m]}
                  </Td>
                ))}
                <Td />
              </tr>
            </Table>
          )}
          <p className="text-xs text-slate-500">{t('mkt.tracking.totalNote')}</p>
        </div>
      )}
      {adding && <TrackingDialog campaignId={campaignId} onClose={() => setAdding(false)} />}
      {recording && <ResultDialog item={recording} period={period} onClose={() => setRecording(null)} />}
      {importing && d && <ImportDialog campaignId={campaignId} period={period} items={d.items} onClose={() => setImporting(false)} />}
    </Card>
  );
}

function TrackingDialog({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ kind: 'utm', label: '', platform: '', baseUrl: '', utmSource: '', utmMedium: 'social', utmCampaign: '', utmContent: '', promoCode: '', notes: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const utm = f.kind === 'utm';
  const save = useMutation({
    mutationFn: () =>
      post(`/marketing/campaigns/${campaignId}/tracking`, {
        kind: f.kind,
        label: f.label,
        platform: f.platform || undefined,
        notes: f.notes || undefined,
        ...(utm ? { baseUrl: f.baseUrl, utmSource: f.utmSource, utmMedium: f.utmMedium, utmCampaign: f.utmCampaign, utmContent: f.utmContent || undefined } : { promoCode: f.promoCode }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      toast(errorMessage(e), 'error');
    },
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.tracking.add')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('mkt.tracking.kind')}>
            <Select value={f.kind} onChange={up('kind')}>
              <option value="utm">{t('mkt.tracking.kinds.utm')}</option>
              <option value="promo">{t('mkt.tracking.kinds.promo')}</option>
            </Select>
          </Field>
          <Field label={t('mkt.tracking.label')}>
            <Input value={f.label} onChange={up('label')} required minLength={2} />
          </Field>
        </div>
        {utm ? (
          <>
            <Field label={t('mkt.tracking.baseUrl')} hint={t('mkt.tracking.baseUrlHint')} error={errors.baseUrl}>
              <Input dir="ltr" type="url" value={f.baseUrl} onChange={up('baseUrl')} required />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('mkt.tracking.utmSource')} error={errors.utmSource}>
                <Input dir="ltr" value={f.utmSource} onChange={up('utmSource')} required />
              </Field>
              <Field label={t('mkt.tracking.utmMedium')} error={errors.utmMedium}>
                <Input dir="ltr" value={f.utmMedium} onChange={up('utmMedium')} required />
              </Field>
              <Field label={t('mkt.tracking.utmCampaign')} error={errors.utmCampaign}>
                <Input dir="ltr" value={f.utmCampaign} onChange={up('utmCampaign')} required />
              </Field>
              <Field label={t('mkt.tracking.utmContent')} error={errors.utmContent}>
                <Input dir="ltr" value={f.utmContent} onChange={up('utmContent')} />
              </Field>
            </div>
            <p className="text-xs text-slate-500">{t('mkt.tracking.utmHint')}</p>
          </>
        ) : (
          <Field label={t('mkt.tracking.promoCode')} hint={t('mkt.tracking.promoHint')} error={errors.promoCode}>
            <Input dir="ltr" value={f.promoCode} onChange={up('promoCode')} required minLength={3} />
          </Field>
        )}
        <Field label={t('mkt.common.platform')}>
          <Input value={f.platform} onChange={up('platform')} />
        </Field>
        <Field label={t('mkt.requests.notes')}>
          <Textarea rows={2} value={f.notes} onChange={up('notes')} />
        </Field>
        <FormActions>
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

function ResultDialog({ item, period, onClose }: { item: TrackingItem; period: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: async () => {
      for (const m of MKT_TRACKING_METRICS) if (values[m] !== undefined && values[m] !== '') await post(`/marketing/tracking/${item._id}/results`, { period, metricCode: m, value: Number(values[m]) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={`${t('mkt.tracking.record')} — ${item.label}`}>
      <div className="space-y-3">
        <p className="text-xs text-slate-500">{t('mkt.tracking.recordHint', { period })}</p>
        <div className="grid grid-cols-2 gap-3">
          {MKT_TRACKING_METRICS.map((m) => (
            <Field key={m} label={t(`mkt.tracking.metrics.${m}`)}>
              <Input type="number" dir="ltr" min="0" step="1" value={values[m] ?? ''} placeholder={item.results[m] ? String(item.results[m]!.value) : ''} onChange={(e) => setValues((s) => ({ ...s, [m]: e.target.value }))} />
            </Field>
          ))}
        </div>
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

/** Import from a store or attribution export: the source is named and kept beside the figures [MKT §12.2 ملاحظة]. */
function ImportDialog({ campaignId, period, items, onClose }: { campaignId: string; period: string; items: TrackingItem[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [sourceDetail, setSource] = useState('');
  const [rows, setRows] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      post(`/marketing/campaigns/${campaignId}/tracking/import`, {
        period,
        sourceDetail,
        rows: Object.entries(rows)
          .filter(([, v]) => v !== '')
          .map(([k, v]) => ({ trackingId: k.split('|')[0], metricCode: k.split('|')[1], value: Number(v) })),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('mkt.tracking.import')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t('mkt.tracking.importSource')} hint={t('mkt.tracking.importHint', { period })}>
          <Input value={sourceDetail} onChange={(e) => setSource(e.target.value)} required minLength={2} />
        </Field>
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {items.filter((x) => x.active).map((x) => (
            <div key={x._id} className="rounded-lg border border-slate-200 p-2">
              <div className="mb-1 text-sm font-medium">{x.promoCode ?? x.label}</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {MKT_TRACKING_METRICS.map((m) => (
                  <Input key={m} type="number" dir="ltr" min="0" step="1" aria-label={t(`mkt.tracking.metrics.${m}`)} placeholder={t(`mkt.tracking.metrics.${m}`)} value={rows[`${x._id}|${m}`] ?? ''} onChange={(e) => setRows((s) => ({ ...s, [`${x._id}|${m}`]: e.target.value }))} />
                ))}
              </div>
            </div>
          ))}
        </div>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!Object.values(rows).some((v) => v !== '')}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

// ---- Leads referred to Sales ----------------------------------------------------------------------
interface MktLead {
  _id: string;
  number: string;
  customerName: string;
  interest: string;
  marketingLabel: string;
  referredAt: string;
  referredByName: string;
  assigneeName: string;
  state: string;
  stateAr: string;
  outcome: string;
  converted: boolean;
}
const LEAD_TONE: Record<string, Tone> = { new: 'slate', converted: 'green', not_interested: 'red', closed: 'slate' };

/** «العملاء المحتملون المحولون إلى قسم المبيعات» [MKT §4, §5, §14]: referred with their campaign; state and outcome come back from Sales. */
export function MarketingLeadsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [params, setParams] = useSearchParams();
  const val = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const projects = useProjects();
  const filters = { projectId: val('projectId'), campaignId: val('campaignId'), period: val('period') };
  const q = useQuery({ queryKey: ['mkt', 'leads', filters], queryFn: () => get<{ items: MktLead[]; total: number; toSales: number; canRefer: boolean }>(`/marketing/leads${query(filters)}`) });
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title={t('mkt.leads.title')} subtitle={t('mkt.leads.subtitle')} actions={q.data?.canRefer && <Button onClick={() => setAdding(true)}>{t('mkt.leads.refer')}</Button>} />
      {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M6]; from `md` up the row as it was. */}
      <FilterBar
        className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3"
        active={activeFilterCount(filters)}
        onClear={() => setParams(new URLSearchParams(), { replace: true })}
      >
        <Select value={filters.projectId} onChange={(e) => set('projectId', e.target.value)} aria-label={t('mkt.common.project')}>
          <option value="">{t('mkt.dashboard.allProjects')}</option>
          {(projects.data?.items ?? []).filter((p) => p.canOpen).map((p) => (
            <option key={p._id} value={p._id}>
              {p.nameAr}
            </option>
          ))}
        </Select>
        <Input type="month" dir="ltr" value={filters.period} onChange={(e) => set('period', e.target.value)} aria-label={t('mkt.common.period')} />
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.leads.empty')} />
      ) : (
        <>
          <Table head={[t('mkt.leads.lead'), t('mkt.leads.origin'), t('mkt.leads.referredAt'), t('mkt.leads.referredBy'), t('mkt.leads.assignee'), t('mkt.common.status'), t('mkt.leads.outcome')]}>
            {q.data.items.map((l) => (
              <tr key={l._id} className="border-t border-slate-100">
                <Td>
                  <div className="font-medium">{l.customerName}</div>
                  <div className="text-xs text-slate-500">
                    <span className="tabular">{l.number}</span> — {l.interest}
                  </div>
                </Td>
                <Td>{l.marketingLabel}</Td>
                <Td className="tabular">{formatDate(l.referredAt)}</Td>
                <Td>{l.referredByName}</Td>
                <Td>{l.assigneeName || '—'}</Td>
                <Td>
                  <Badge tone={LEAD_TONE[l.state] ?? 'blue'}>{l.stateAr}</Badge>
                </Td>
                <Td>{l.outcome || '—'}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-sm text-slate-600">{t('mkt.leads.total', { count: q.data.toSales })}</p>
        </>
      )}
      {/* MKT-r (a) [DECISIONS §25 MKT-r]: the campaigns' Excel files of leads for Sales. */}
      <div className="mt-6">
        <CampaignFilesPanel side="marketing" />
      </div>
      {adding && <ReferLeadDialog projectId={filters.projectId || undefined} campaignId={filters.campaignId || undefined} onClose={() => setAdding(false)} />}
    </>
  );
}

function ReferLeadDialog({ projectId, campaignId, onClose }: { projectId?: string; campaignId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const projects = useProjects();
  const [f, setF] = useState({ projectId: projectId ?? '', campaignId: campaignId ?? '', customerName: '', contactName: '', phone: '', email: '', interest: '', notes: '' });
  const campaigns = useCampaigns({ projectId: f.projectId || undefined });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post('/marketing/leads', Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''))),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.leads.referred'));
      onClose();
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      toast(errorMessage(e), 'error');
    },
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value, ...(k === 'projectId' ? { campaignId: '' } : {}) }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.leads.refer')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('mkt.common.project')} error={errors.projectId}>
            <Select value={f.projectId} onChange={up('projectId')} required>
              <option value="">{t('mkt.requests.pickProject')}</option>
              {(projects.data?.items ?? []).filter((p) => p.canOpen).map((p) => (
                <option key={p._id} value={p._id}>
                  {p.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.common.campaign')} error={errors.campaignId}>
            <Select value={f.campaignId} onChange={up('campaignId')} disabled={!f.projectId}>
              <option value="">—</option>
              {(campaigns.data?.items ?? []).map((c) => (
                <option key={c._id} value={c._id}>
                  {c.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.leads.customerName')} error={errors.customerName}>
            <Input value={f.customerName} onChange={up('customerName')} required minLength={2} />
          </Field>
          <Field label={t('mkt.leads.contactName')}>
            <Input value={f.contactName} onChange={up('contactName')} />
          </Field>
          <Field label={t('mkt.leads.phone')} error={errors.phone}>
            <Input dir="ltr" value={f.phone} onChange={up('phone')} />
          </Field>
          <Field label={t('mkt.leads.email')} error={errors.email}>
            <Input dir="ltr" type="email" value={f.email} onChange={up('email')} />
          </Field>
        </div>
        <Field label={t('mkt.leads.interest')} error={errors.interest}>
          <Textarea rows={2} value={f.interest} onChange={up('interest')} required />
        </Field>
        <Field label={t('mkt.requests.notes')}>
          <Textarea rows={2} value={f.notes} onChange={up('notes')} />
        </Field>
        <p className="text-xs text-slate-500">{t('mkt.leads.referNote')}</p>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('mkt.leads.refer')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

// ---- Brand guide and asset library ---------------------------------------------------------------
interface Asset {
  _id: string;
  version: number;
  current: boolean;
  kind: string;
  kindAr: string;
  title: string;
  description: string;
  tags: string[];
  attachmentId: string;
  state: string;
  stateAr: string;
  uploadedByName: string;
  uploadedAt: string;
  mine: boolean;
  decisionReason: string | null;
}
const ASSET_TONE: Record<string, Tone> = { pending: 'amber', approved: 'green', rejected: 'red' };

/** «دليل الهوية البصرية ومكتبة للمواد التسويقية المعتمدة» [MKT-03]. */
export function AssetsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const val = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const filters = { kind: val('kind'), state: val('state'), q: val('q') };
  const q = useQuery({ queryKey: ['mkt', 'assets', filters], queryFn: () => get<{ items: Asset[]; brandGuide: Asset | null; pending: number; can: { upload: boolean; approve: boolean } }>(`/marketing/assets${query(filters)}`) });
  const [adding, setAdding] = useState<{ replaces?: Asset } | null>(null);
  const [rejecting, setRejecting] = useState<Asset | null>(null);
  const [reason, setReason] = useState('');
  const done = {
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      setRejecting(null);
      setReason('');
    },
    onError: (e: unknown) => toast(errorMessage(e), 'error'),
  };
  const decide = useMutation({ mutationFn: (v: { id: string; approve: boolean; reason?: string }) => post(`/marketing/assets/${v.id}/decision`, { approve: v.approve, reason: v.reason }), ...done });
  const remove = useMutation({ mutationFn: (id: string) => del(`/marketing/assets/${id}`), ...done });
  const d = q.data;
  return (
    <>
      <PageHeader title={t('mkt.assets.title')} subtitle={t('mkt.assets.subtitle')} actions={d?.can.upload && <Button onClick={() => setAdding({})}>{t('mkt.assets.upload')}</Button>} />
      {d?.brandGuide ? (
        <Card title={t('mkt.assets.brandGuide')}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              {d.brandGuide.title} <span className="text-xs text-slate-500 tabular">v{d.brandGuide.version}</span>
            </span>
            <Button variant="secondary" onClick={() => downloadAttachment(d.brandGuide!.attachmentId)}>
              {t('mkt.assets.open')}
            </Button>
          </div>
        </Card>
      ) : (
        d && <Alert kind="info">{t('mkt.assets.noGuide')}</Alert>
      )}
      {!!d?.pending && <p className="mt-3 text-sm text-amber-700">{t('mkt.assets.pendingCount', { count: d.pending })}</p>}
      {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M6]; from `md` up the row as it was. */}
      <FilterBar
        className="my-4 grid grid-cols-1 gap-2 sm:grid-cols-3"
        active={activeFilterCount(filters)}
        onClear={() => setParams(new URLSearchParams(), { replace: true })}
      >
        <Input value={filters.q} onChange={(e) => set('q', e.target.value)} placeholder={t('mkt.assets.search')} aria-label={t('mkt.assets.search')} />
        <Select value={filters.kind} onChange={(e) => set('kind', e.target.value)} aria-label={t('mkt.assets.kind')}>
          <option value="">{t('mkt.assets.allKinds')}</option>
          {MKT_ASSET_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`mkt.assets.kinds.${k}`)}
            </option>
          ))}
        </Select>
        <Select value={filters.state} onChange={(e) => set('state', e.target.value)} aria-label={t('mkt.common.status')}>
          <option value="">{t('mkt.projects.allStates')}</option>
          {MKT_ASSET_STATES.map((s) => (
            <option key={s} value={s}>
              {t(`mkt.assets.states.${s}`)}
            </option>
          ))}
        </Select>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : !d.items.length ? (
        <EmptyState title={t('mkt.assets.empty')} />
      ) : (
        <Table head={[t('mkt.assets.asset'), t('mkt.assets.kind'), t('mkt.assets.uploadedBy'), t('mkt.common.status'), '']}>
          {d.items.map((a) => (
            <tr key={a._id} className="border-t border-slate-100">
              <Td>
                <div className="font-medium">
                  {a.title} <span className="text-xs font-normal text-slate-500 tabular">v{a.version}</span>
                </div>
                {a.description && <div className="max-w-80 truncate text-xs text-slate-500">{a.description}</div>}
                {!!a.tags.length && <div className="text-xs text-slate-500">{a.tags.join(t('common.listSeparator'))}</div>}
              </Td>
              <Td>{a.kindAr}</Td>
              <Td>
                {a.uploadedByName}
                <div className="text-xs text-slate-500 tabular">{formatDate(a.uploadedAt)}</div>
              </Td>
              <Td>
                <Badge tone={ASSET_TONE[a.state]}>{a.stateAr}</Badge>
                {a.decisionReason && <div className="max-w-48 text-xs text-slate-500">{a.decisionReason}</div>}
              </Td>
              <Td>
                <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => downloadAttachment(a.attachmentId)}>
                  {t('mkt.assets.open')}
                </Button>
                {d.can.approve && a.state === 'pending' && (
                  <>
                    <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => decide.mutate({ id: a._id, approve: true })}>
                      {t('mkt.assets.approve')}
                    </Button>
                    <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700 max-md:min-h-11" onClick={() => setRejecting(a)}>
                      {t('mkt.assets.reject')}
                    </Button>
                  </>
                )}
                {d.can.upload && a.state === 'approved' && a.current && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => setAdding({ replaces: a })}>
                    {t('mkt.assets.newVersion')}
                  </Button>
                )}
                {(d.can.approve || (a.mine && a.state === 'pending')) && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700 max-md:min-h-11" onClick={() => window.confirm(t('common.deleteConfirm')) && remove.mutate(a._id)}>
                    {t('actions.delete')}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {adding && d && <AssetDialog replaces={adding.replaces} canGuide={d.can.approve} onClose={() => setAdding(null)} />}
      <Dialog open={!!rejecting} onClose={() => setRejecting(null)} title={t('mkt.assets.reject')}>
        <div className="space-y-3">
          <p className="text-sm text-slate-700">{rejecting?.title}</p>
          <Field label={t('mkt.requests.reason')}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <FormActions>
            <Button variant="secondary" onClick={() => setRejecting(null)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={() => rejecting && decide.mutate({ id: rejecting._id, approve: false, reason })} loading={decide.isPending} disabled={!reason.trim()}>
              {t('mkt.assets.reject')}
            </Button>
          </FormActions>
        </div>
      </Dialog>
    </>
  );
}

function AssetDialog({ replaces, canGuide, onClose }: { replaces?: Asset; canGuide: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ kind: replaces?.kind ?? 'image', title: replaces?.title ?? '', description: replaces?.description ?? '', tags: (replaces?.tags ?? []).join(' ') });
  const [file, setFile] = useState<{ attachmentId: string; fileName: string } | null>(null);
  const save = useMutation({
    mutationFn: () => post('/marketing/assets', { kind: f.kind, title: f.title, description: f.description || undefined, tags: f.tags.split(/\s+/).filter(Boolean), attachmentId: file!.attachmentId, replacesId: replaces?._id }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t(replaces ? 'mkt.assets.newVersion' : 'mkt.assets.upload')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('mkt.assets.kind')}>
            <Select value={f.kind} onChange={up('kind')} disabled={!!replaces}>
              {MKT_ASSET_KINDS.filter((k) => k !== 'brand_guide' || canGuide).map((k) => (
                <option key={k} value={k}>
                  {t(`mkt.assets.kinds.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.assets.assetTitle')}>
            <Input value={f.title} onChange={up('title')} required minLength={2} />
          </Field>
        </div>
        <Field label={t('mkt.assets.description')}>
          <Textarea rows={2} value={f.description} onChange={up('description')} />
        </Field>
        <Field label={t('mkt.assets.tags')} hint={t('mkt.assets.tagsHint')}>
          <Input value={f.tags} onChange={up('tags')} />
        </Field>
        <Field label={t('mkt.assets.file')} hint={t('mkt.assets.fileHint')}>
          <FileUploader allowVideo onUploaded={(a) => setFile(a)} />
          {file && <div className="text-xs text-slate-600">{file.fileName}</div>}
        </Field>
        {!canGuide && <p className="text-xs text-slate-500">{t('mkt.assets.pendingNote')}</p>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!file}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

// ---- Content analysis ------------------------------------------------------------------------------
interface AnalysisLine {
  key: string;
  label: string;
  planned: number;
  created: number;
  awaiting: number;
  approved: number;
  rejected: number;
  published: number;
  shareBp: number | null;
  adherenceBp: number | null;
  avgApprovalHours: number | null;
}
/** «تحليل المحتوى» [MKT §16]: what was planned, prepared, approved and published per content type and per platform. */
export function ContentAnalysisCard({ period, projectId, campaignId }: { period?: string; projectId?: string; campaignId?: string }) {
  const { t } = useTranslation();
  const month = period || currentPeriod();
  const q = useQuery({ queryKey: ['mkt', 'content', 'analysis', month, projectId, campaignId], queryFn: () => get<{ byType: AnalysisLine[]; byPlatform: AnalysisLine[]; totals: { published: number; planned: number; awaiting: number; rejected: number } }>(`/marketing/content/analysis${query({ from: month, to: month, projectId, campaignId })}`) });
  const table = (title: string, first: string, lines: AnalysisLine[]) => (
    <div>
      <h3 className="mb-1 text-sm font-semibold text-slate-700">{title}</h3>
      {!lines.length ? (
        <p className="text-sm text-slate-500">{t('mkt.content.empty')}</p>
      ) : (
        <Table primary={[0, 1, 2, 6, 8]} head={[first, t('mkt.contentAnalysis.planned'), t('mkt.contentAnalysis.created'), t('mkt.contentAnalysis.awaiting'), t('mkt.contentAnalysis.approved'), t('mkt.contentAnalysis.rejected'), t('mkt.contentAnalysis.published'), t('mkt.contentAnalysis.share'), t('mkt.contentAnalysis.adherence'), t('mkt.contentAnalysis.approvalHours')]}>
          {lines.map((l) => (
            <tr key={l.key} className="border-t border-slate-100">
              <Td>{l.label}</Td>
              {[l.planned, l.created, l.awaiting, l.approved, l.rejected, l.published].map((n, i) => (
                <Td key={i} className="tabular">
                  {n}
                </Td>
              ))}
              <Td className="tabular">{pct(l.shareBp)}</Td>
              <Td className="tabular">{pct(l.adherenceBp)}</Td>
              <Td className="tabular">{l.avgApprovalHours ?? '—'}</Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
  return (
    <Card title={`${t('mkt.contentAnalysis.title')} — ${month}`}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {table(t('mkt.contentAnalysis.byType'), t('mkt.content.type'), q.data.byType)}
          {table(t('mkt.contentAnalysis.byPlatform'), t('mkt.common.platform'), q.data.byPlatform)}
        </div>
      )}
    </Card>
  );
}

/** Shortcut used on the campaign page. */
export function CampaignLeadsLink({ projectId, campaignId }: { projectId: string; campaignId: string }) {
  const { t } = useTranslation();
  return (
    <Link to={`/marketing/leads?projectId=${projectId}&campaignId=${campaignId}`} className={cx('text-sm text-brand-700 hover:underline', TAP)}>
      {t('mkt.leads.title')}
    </Link>
  );
}
