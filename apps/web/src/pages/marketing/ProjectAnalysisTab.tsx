import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { MktMetricUnit } from '@eayni/shared';
import { api, get, post, put } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { useToast } from '@/shared/ui/Toast';
import i18n from '@/i18n';
import { currentPeriod, figure, fromStored, pct, query, sourceTone, statusTone, toStored, useMarketingMeta, type ProjectAnalysis } from './_data';
import { CheckList } from './ProjectsPage';

const unitHint = (unit: MktMetricUnit) => (unit === 'bp' ? '(%)' : unit === 'halalas' ? `(${i18n.t('common.currency')})` : '');

/**
 * «التقارير والتحليل» of a project [MKT §12]: the manager designs the follow-up form (which metrics), sets monthly
 * targets, and the team records actual results per platform and campaign. Typed, imported and system-counted numbers
 * are shown apart with their source and date [§12.2 ملاحظة]; months are kept for comparison; the report exports.
 */
export function AnalysisTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const period = params.get('period') || currentPeriod();
  const campaignId = params.get('campaignId') ?? '';
  const platform = params.get('platform') ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const meta = useMarketingMeta();
  const key = ['mkt', 'project', projectId, 'analysis', period, campaignId, platform];
  const q = useQuery({ queryKey: key, queryFn: () => get<ProjectAnalysis>(`/marketing/projects/${projectId}/analysis${query({ period, campaignId, platform })}`) });
  const [dialog, setDialog] = useState<'form' | 'actual' | 'import' | 'note' | { target: string } | null>(null);
  // The same report as the Excel file, in the export builder's printable format for «تنزيل PDF» [DECISIONS §52 ط].
  const report = (format: 'xlsx' | 'pdf') => ({ resource: 'marketing.report.target_vs_actual', fields: ['period', 'scope', 'metric', 'target', 'actual', 'achievementBp', 'remaining', 'status', 'sources'], filters: { from: q.data?.history[0]?.period ?? period, to: period, projectId }, format, limit: 5000 });
  const download = useMutation({
    mutationFn: async () => {
      const res = await api<Response>('/export', {
        method: 'POST',
        raw: true,
        body: report('xlsx'),
      });
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `analysis-${period}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const d = q.data;
  const platforms = [...new Set([...(meta.data?.lists.platforms.values ?? []), ...d.project.platforms])];
  const unitOf = (code: string) => d.cards.find((c) => c.code === code)?.unit ?? 'count';
  const nameOf = (code: string) => d.cards.find((c) => c.code === code)?.nameAr ?? d.available.find((m) => m.code === code)?.nameAr ?? code;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('mkt.common.period')}</span>
          <DateInput type="month" value={period} onChange={(e) => e.target.value && set('period', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('mkt.common.campaign')}</span>
          <Select value={campaignId} onChange={(e) => set('campaignId', e.target.value)}>
            <option value="">{t('mkt.analysis.allCampaigns')}</option>
            {d.campaigns.map((c) => (
              <option key={c._id} value={c._id}>
                {c.nameAr}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('mkt.common.platform')}</span>
          <Select value={platform} onChange={(e) => set('platform', e.target.value)}>
            <option value="">{t('mkt.analysis.allPlatforms')}</option>
            {platforms.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </Select>
        </label>
        <div className="ms-auto flex flex-wrap gap-2">
          {d.can.design && (
            <Button variant="secondary" onClick={() => setDialog('form')}>
              {t('mkt.analysis.design')}
            </Button>
          )}
          {d.can.record && (
            <>
              <Button variant="secondary" onClick={() => setDialog('import')}>
                {t('mkt.analysis.import')}
              </Button>
              <Button onClick={() => setDialog('actual')}>{t('mkt.analysis.record')}</Button>
            </>
          )}
          <PdfButton load={async () => (await api<Response>('/export', { method: 'POST', raw: true, body: report('pdf') })).blob()} />
          <Button variant="secondary" onClick={() => download.mutate()} loading={download.isPending}>
            {t('mkt.analysis.export')}
          </Button>
        </div>
      </div>
      {!d.form.designed && <p className="text-xs text-slate-500">{t('mkt.analysis.notDesigned')}</p>}
      {d.form.designed && <p className="text-xs text-slate-500">{t('mkt.analysis.formInfo', { v: d.form.version, name: d.form.byName ?? '', date: formatDateTime(d.form.at) })}</p>}

      <Card title={t('mkt.analysis.targetVsActual')}>
        <Table primary={[0, 1, 2, 3, 5]} head={[t('mkt.analysis.metric'), t('mkt.kpi.target'), t('mkt.analysis.actual'), t('mkt.kpi.achievement'), t('mkt.kpi.remaining'), t('mkt.common.status'), t('mkt.analysis.source'), '']}>
          {d.cards.map((c) => (
            <tr key={c.code} className="border-t border-slate-100">
              <Td className="font-medium">{c.nameAr}</Td>
              <Td className="tabular">{figure(c.unit, c.target)}</Td>
              <Td className="tabular font-semibold">{figure(c.unit, c.actual)}</Td>
              <Td className="tabular">{pct(c.achievementBp)}</Td>
              <Td className="tabular">{figure(c.unit, c.remaining)}</Td>
              <Td>
                <Badge tone={statusTone[c.status]}>{c.statusAr}</Badge>
              </Td>
              <Td>
                <span className="flex flex-wrap gap-1">
                  {c.sources.map((s) => (
                    <Badge key={s} tone={sourceTone[s]}>
                      {t(`mkt.sources.${s}`)}
                    </Badge>
                  ))}
                </span>
              </Td>
              <Td>
                {d.can.setTargets && !campaignId && !platform && (
                  <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => setDialog({ target: c.code })}>
                    {t('mkt.analysis.setTarget')}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t('mkt.analysis.byPlatformCampaign')}>
        {!d.cells.length ? (
          <EmptyState title={t('mkt.analysis.noActuals')} />
        ) : (
          <Table primary={[0, 1, 2, 3]} head={[t('mkt.analysis.metric'), t('mkt.common.platform'), t('mkt.common.campaign'), t('mkt.analysis.shown'), t('mkt.analysis.allSources')]}>
            {d.cells.map((c, i) => (
              <tr key={i} className="border-t border-slate-100">
                <Td>{nameOf(c.metricCode)}</Td>
                <Td>{c.platform ?? t('mkt.analysis.noPlatform')}</Td>
                <Td>{c.campaignName ?? '—'}</Td>
                <Td className="tabular font-semibold">
                  {figure(unitOf(c.metricCode), c.value)} <Badge tone={sourceTone[c.source]}>{t(`mkt.sources.${c.source}`)}</Badge>
                </Td>
                <Td>
                  <ul className="space-y-0.5 text-xs text-slate-600 tabular">
                    {c.all.map((x, j) => (
                      <li key={j}>
                        {t(`mkt.sources.${x.source}`)}: {figure(unitOf(c.metricCode), x.value)}
                        {x.sourceDetail && ` — ${x.sourceDetail}`}
                        {x.asOf && ` — ${formatDateTime(x.asOf)}`}
                        {x.byName && ` — ${x.byName}`}
                      </li>
                    ))}
                  </ul>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title={t('mkt.analysis.months')}>
        {/* A matrix (a metric by month): on a phone it scrolls sideways inside its box (DECISIONS §46 M1, M6). */}
        <Table cards={false} head={[t('mkt.analysis.metric'), ...d.history.map((h) => h.period)]}>
          {d.cards.map((c) => (
            <tr key={c.code} className="border-t border-slate-100">
              <Td className="font-medium">{c.nameAr}</Td>
              {d.history.map((h) => (
                <Td key={h.period} className="tabular">
                  {figure(c.unit, h.values[c.code]?.actual)}
                  {h.values[c.code]?.target !== null && h.values[c.code]?.target !== undefined && <span className="text-xs text-slate-400"> / {figure(c.unit, h.values[c.code]?.target)}</span>}
                </Td>
              ))}
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t('mkt.analysis.notesTitle')} actions={d.can.record && <Button variant="secondary" onClick={() => setDialog('note')}>{t('mkt.analysis.writeNote')}</Button>}>
        {!d.note ? (
          <EmptyState title={t('mkt.analysis.noNote')} />
        ) : (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-slate-500">{t('mkt.analysis.topRegions')}:</span>
              {d.note.topRegions.map((r) => (
                <Badge key={r}>{r}</Badge>
              ))}
            </div>
            <p className="whitespace-pre-wrap text-slate-800">{d.note.notes}</p>
            <p className="text-xs text-slate-500">
              {d.note.byName} · {formatDateTime(d.note.at)}
            </p>
          </div>
        )}
      </Card>

      {dialog === 'form' && <FormDialog projectId={projectId} data={d} onClose={() => setDialog(null)} />}
      {dialog === 'actual' && <ActualDialog projectId={projectId} data={d} period={period} platforms={platforms} onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog projectId={projectId} data={d} period={period} platforms={platforms} onClose={() => setDialog(null)} />}
      {dialog === 'note' && <NoteDialog projectId={projectId} data={d} period={period} campaignId={campaignId} platform={platform} onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && <TargetDialog scope="project" scopeId={projectId} period={period} metricCode={dialog.target} metricName={nameOf(dialog.target)} unit={unitOf(dialog.target)} current={d.cards.find((c) => c.code === dialog.target && c.targetFrom === 'project')?.target ?? null} onClose={() => setDialog(null)} />}
    </div>
  );
}

function useDone(onClose: () => void) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  return {
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e: unknown) => toast(errorMessage(e), 'error'),
  };
}

/** «يستطيع مدير القسم اختيار الحقول المطلوبة لكل مشروع» and «إضافة مؤشرات جديدة عند الحاجة» [MKT §12.2]. */
function FormDialog({ projectId, data, onClose }: { projectId: string; data: ProjectAnalysis; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [codes, setCodes] = useState(data.form.metricCodes);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [unit, setUnit] = useState<MktMetricUnit>('count');
  const [extra, setExtra] = useState<{ code: string; nameAr: string }[]>([]);
  const save = useMutation({ mutationFn: () => put(`/marketing/projects/${projectId}/analysis/form`, { metricCodes: codes }), ...useDone(onClose) });
  const add = useMutation({
    mutationFn: () => post<{ code: string }>('/marketing/metrics', { nameAr: name, unit, description: desc || undefined }),
    onSuccess: (m) => {
      setExtra((s) => [...s, { code: m.code, nameAr: name }]);
      setCodes((s) => [...s, m.code]);
      setName('');
      setDesc('');
      qc.invalidateQueries({ queryKey: ['mkt', 'metrics'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('mkt.analysis.design')}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">{t('mkt.analysis.designHint')}</p>
        <CheckList options={[...data.available, ...extra].map((m) => ({ value: m.code, label: m.nameAr }))} value={codes} onChange={setCodes} />
        <div className="rounded-lg border border-dashed border-slate-300 p-3">
          <h3 className="mb-2 text-sm font-semibold">{t('mkt.analysis.newMetric')}</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Field label={t('mkt.analysis.metricName')}>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t('mkt.analysis.unit')}>
              <Select value={unit} onChange={(e) => setUnit(e.target.value as MktMetricUnit)}>
                {(['count', 'bp', 'halalas'] as const).map((u) => (
                  <option key={u} value={u}>
                    {t(`mkt.units.${u}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={t('mkt.analysis.metricDescription')} hint={t('mkt.analysis.metricDescriptionHint')}>
            <Input value={desc} onChange={(e) => setDesc(e.target.value)} />
          </Field>
          <Button variant="secondary" className="mt-2" onClick={() => add.mutate()} loading={add.isPending} disabled={name.trim().length < 2}>
            {t('mkt.analysis.addMetric')}
          </Button>
        </div>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!codes.length}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/** «تسجيل النتائج الفعلية لكل منصة وحملة» [MKT §12.2]: a typed number is stored as «إدخال يدوي» with who and when. */
function ActualDialog({ projectId, data, period, platforms, onClose }: { projectId: string; data: ProjectAnalysis; period: string; platforms: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ metricCode: data.entryMetrics[0]?.code ?? '', campaignId: '', platform: '', value: '', note: '' });
  const metric = data.entryMetrics.find((m) => m.code === f.metricCode);
  const save = useMutation({
    mutationFn: () => post('/marketing/actuals', { projectId, period, metricCode: f.metricCode, campaignId: f.campaignId || undefined, platform: f.platform || undefined, value: toStored(metric?.unit ?? 'count', Number(f.value)), note: f.note || undefined, source: 'manual' }),
    ...useDone(onClose),
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={`${t('mkt.analysis.record')} — ${period}`}>
      <div className="space-y-3">
        <Field label={t('mkt.analysis.metric')} required hint={metric?.counted ? t('mkt.analysis.countedHint') : undefined}>
          <Select value={f.metricCode} onChange={up('metricCode')}>
            {data.entryMetrics.map((m) => (
              <option key={m.code} value={m.code}>
                {m.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.common.platform')}>
            <Select value={f.platform} onChange={up('platform')}>
              <option value="">{t('mkt.analysis.noPlatform')}</option>
              {platforms.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.common.campaign')}>
            <Select value={f.campaignId} onChange={up('campaignId')}>
              <option value="">—</option>
              {data.campaigns.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={`${t('mkt.analysis.value')} ${unitHint(metric?.unit ?? 'count')}`} required>
          <Input type="number" dir="ltr" min={0} step={metric?.unit === 'count' ? 1 : 0.01} value={f.value} onChange={up('value')} />
        </Field>
        <Field label={t('mkt.common.notes')}>
          <Input value={f.note} onChange={up('note')} />
        </Field>
        <p className="text-xs text-slate-500">{t('mkt.analysis.correctionHint')}</p>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!f.metricCode || f.value === ''}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/**
 * Import [MKT §12.2 ملاحظة, §17 «ربط أدوات التحليل التسويقي مستقبلاً»]: numbers copied from a platform export are stored
 * as «مستورد» with the name of the file or tool, and never added to typed numbers.
 */
function ImportDialog({ projectId, data, period, platforms, onClose }: { projectId: string; data: ProjectAnalysis; period: string; platforms: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [sourceDetail, setSource] = useState('');
  const [platform, setPlatform] = useState(platforms[0] ?? '');
  const [campaignId, setCampaign] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const rows = data.entryMetrics.filter((m) => values[m.code] !== undefined && values[m.code] !== '').map((m) => ({ metricCode: m.code, platform: platform || undefined, campaignId: campaignId || undefined, value: toStored(m.unit, Number(values[m.code])) }));
  const save = useMutation({ mutationFn: () => post('/marketing/actuals/import', { projectId, period, sourceDetail, rows }), ...useDone(onClose) });
  return (
    <Dialog open onClose={onClose} title={`${t('mkt.analysis.import')} — ${period}`}>
      <div className="space-y-3">
        <Field label={t('mkt.analysis.importSource')} required hint={t('mkt.analysis.importSourceHint')}>
          <Input value={sourceDetail} onChange={(e) => setSource(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.common.platform')}>
            <Select value={platform} onChange={(e) => setPlatform(e.target.value)}>
              <option value="">{t('mkt.analysis.noPlatform')}</option>
              {platforms.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.common.campaign')}>
            <Select value={campaignId} onChange={(e) => setCampaign(e.target.value)}>
              <option value="">—</option>
              {data.campaigns.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {data.entryMetrics.map((m) => (
            <Field key={m.code} label={`${m.nameAr} ${unitHint(m.unit)}`}>
              <Input type="number" dir="ltr" min={0} value={values[m.code] ?? ''} onChange={(e) => setValues((s) => ({ ...s, [m.code]: e.target.value }))} />
            </Field>
          ))}
        </div>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={sourceDetail.trim().length < 2 || !rows.length}>
            {t('mkt.analysis.importRows', { n: rows.length })}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function NoteDialog({ projectId, data, period, campaignId, platform, onClose }: { projectId: string; data: ProjectAnalysis; period: string; campaignId: string; platform: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [regions, setRegions] = useState((data.note?.topRegions ?? []).join(t('common.listSeparator')));
  const [notes, setNotes] = useState(data.note?.notes ?? '');
  const save = useMutation({
    mutationFn: () =>
      post(`/marketing/projects/${projectId}/analysis/notes`, {
        period,
        campaignId: campaignId || undefined,
        platform: platform || undefined,
        topRegions: regions
          .split(/[\u060C,]/)
          .map((r) => r.trim())
          .filter(Boolean),
        notes: notes || undefined,
      }),
    ...useDone(onClose),
  });
  return (
    <Dialog open onClose={onClose} title={t('mkt.analysis.writeNote')}>
      <div className="space-y-3">
        <Field label={t('mkt.analysis.topRegions')} hint={t('mkt.analysis.topRegionsHint')}>
          <Input value={regions} onChange={(e) => setRegions(e.target.value)} />
        </Field>
        <Field label={t('mkt.analysis.notesField')}>
          <Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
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

/** A monthly target [MKT §4, §12.2]: every change is a new version and says why. */
export function TargetDialog({ scope, scopeId, period, metricCode, metricName, unit, current, onClose }: { scope: 'department' | 'project' | 'campaign'; scopeId?: string; period: string; metricCode: string; metricName: string; unit: MktMetricUnit; current: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(current === null ? '' : String(fromStored(unit, current)));
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => post('/marketing/targets', { metricCode, period, scope, scopeId, value: toStored(unit, Number(value)), reason: reason || undefined }),
    ...useDone(onClose),
  });
  return (
    <Dialog open onClose={onClose} title={`${t('mkt.analysis.setTarget')} — ${metricName}`}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600 tabular">
          {period}
          {current !== null && ` · ${t('mkt.targets.current')}: ${figure(unit, current)}`}
        </p>
        <Field label={`${t('mkt.kpi.target')} ${unitHint(unit)}`} required>
          <Input type="number" dir="ltr" min={0} step={unit === 'count' ? 1 : 0.01} value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label={t('mkt.targets.reason')} required={current !== null} hint={t('mkt.targets.reasonHint')}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={value === '' || (current !== null && !reason.trim())}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
