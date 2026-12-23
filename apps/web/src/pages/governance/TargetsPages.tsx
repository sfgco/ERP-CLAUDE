import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { targetChangeSchema, targetInputSchema } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { type Paged } from './_data';
import { FILTER_CARD, GovNumber, When, useGovRefusal } from './_ui';
import { crossedTargetBounds } from './_form';

/** «توزيع المستهدفات» and «نسب الإنجاز والفجوات» [GOV §1.4, §1.5, §1.6; answers a, c; DECISIONS §34 Q16–Q19]. */
interface Measure {
  code: string;
  nameAr: string;
  unit: string;
  direction: 'higher' | 'lower';
  module: string;
  sourced: boolean;
  cumulative: boolean;
  byService: boolean;
}
interface TargetsMeta {
  canCreate: boolean;
  measures: Measure[];
  sites: { id: string; nameAr: string }[];
  classifications: { service: { ref: string; labelAr: string }[] };
  managedDepartmentIds: string[];
}
interface TargetRow {
  _id: string;
  number: string;
  year: number;
  periodKindAr: string;
  period: string;
  periodAr: string;
  departmentNameAr: string;
  siteNameAr: string;
  scopeAr: string | null;
  classification: { kindAr: string; labelAr: string } | null;
  measure: string;
  measureAr: string;
  unit: string;
  direction: 'higher' | 'lower';
  minValue: number | null;
  maxValue: number | null;
  developmentActions: string;
  actual: number | null;
  actualNoteAr: string | null;
  achievementBp: number | null;
  gap: number | null;
  status: string;
  statusAr: string;
  expectedNow: number | null;
  pace: 'ahead' | 'behind' | null;
  version: number;
  updatedByName: string;
  updatedAt: string | null;
}
interface TargetView extends TargetRow {
  canEdit: boolean;
  versions: { version: number; minValue: number | null; maxValue: number | null; previousMin: number | null; previousMax: number | null; developmentActions: string; reason: string; byName: string; byRoleAr: string; at: string }[];
}
const STATUS_TONE: Record<string, 'red' | 'green' | 'blue' | 'slate' | 'amber'> = { below: 'red', achieved: 'green', exceeded: 'blue', no_source: 'slate', no_data: 'amber' };
const STATUSES = ['below', 'achieved', 'exceeded', 'no_data', 'no_source'] as const;

/** Stored unit → what a person reads and types: SAR for halalas, percent for basis points, tons for kilograms stay kg. */
const scale = (unit: string) => (unit === 'halalas' || unit === 'halalas_per_ton' ? 100 : unit === 'bp' ? 100 : 1);
function shown(v: number | null, unit: string, t: (k: string) => string): string {
  if (v === null) return '—';
  const n = v / scale(unit);
  const text = new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 }).format(n);
  const suffix = t(`gov.targets.units.${unit}`);
  return suffix ? `${text} ${suffix}` : text;
}
const toStored = (text: string, unit: string): number | null => (text.trim() === '' ? null : Math.round(Number(text) * scale(unit)));
const toText = (v: number | null, unit: string) => (v === null ? '' : String(v / scale(unit)));
const pct = (bp: number | null) => (bp === null ? '—' : new Intl.NumberFormat('ar-SA', { style: 'percent', maximumFractionDigits: 1 }).format(bp / 10_000));
const YEARS = (() => {
  const y = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date()));
  return [y - 1, y, y + 1];
})();
function periodsOf(kind: string, year: number): string[] {
  if (kind === 'yearly') return [String(year)];
  if (kind === 'quarterly') return [1, 2, 3, 4].map((q) => `${year}-Q${q}`);
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
}

/**
 * The screens of the one target store, through Governance's API or Business Development's (`base`: '/governance' or
 * '/bd' — port P1, bd-b2): the same pages, the same records; each API decides who reads and who writes.
 */
type Base = '/governance' | '/bd';
function useTargetsMeta(base: Base) {
  return useQuery({ queryKey: [base, 'targets', 'meta'], queryFn: () => get<TargetsMeta>(`${base}/targets/meta`) });
}
/** The reader flag and the departments list, from the desk's own meta (both answer the same shape). */
function useDeskMeta(base: Base) {
  return useQuery({ queryKey: [base === '/bd' ? 'bd' : 'governance', 'meta'], queryFn: () => get<{ reader: boolean; departments: { id: string; nameAr: string; code: string }[] }>(`${base}/meta`), staleTime: 60_000 });
}

export function GovTargetsPage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const meta = useDeskMeta(base);
  const tm = useTargetsMeta(base);
  const [sp, setSp] = useSearchParams();
  const qs = sp.toString();
  const list = useQuery({ queryKey: [base, 'targets', 'list', qs], queryFn: () => get<Paged<TargetRow> & { counts: Record<string, number>; canCreate: boolean }>(`${base}/targets?${qs}`) });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setSp(n);
  };
  if (tm.error) return <QueryError error={tm.error} onRetry={() => tm.refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader
        title={sp.get('mine') === 'true' ? t('gov.targets.mineTitle') : t('gov.targets.title')}
        subtitle={t('gov.targets.subtitle')}
        actions={tm.data?.canCreate ? <Link to={`${base}/targets/new`}><Button>{t('gov.targets.new')}</Button></Link> : null}
      />
      {/* On a phone the filters fold behind the filter button; `mine` is the page, not a filter (DECISIONS §46 M1, M8). */}
      <Card className={FILTER_CARD}>
        <FilterBar
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
          active={activeFilterCount(sp, { ignore: ['mine'] })}
          onClear={() => setSp(sp.get('mine') === 'true' ? { mine: 'true' } : {})}
        >
          <Field label={t('gov.targets.year')}>
            <Select value={sp.get('year') ?? ''} onChange={(e) => set('year', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.targets.periodKind')}>
            <Select value={sp.get('periodKind') ?? ''} onChange={(e) => set('periodKind', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              {(['monthly', 'quarterly', 'yearly'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`gov.targets.kinds.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          {meta.data?.reader && (
            <Field label={t('gov.targets.department')}>
              <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">{t('gov.common.all')}</option>
                {meta.data.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('gov.targets.measure')}>
            <Select value={sp.get('measure') ?? ''} onChange={(e) => set('measure', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              {(tm.data?.measures ?? []).map((m) => (
                <option key={m.code} value={m.code}>
                  {m.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.targets.status')}>
            <Select value={sp.get('status') ?? ''} onChange={(e) => set('status', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`gov.targets.statuses.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        </FilterBar>
      </Card>
      {list.data && (
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((s) => (
            <button key={s} type="button" className="min-h-11 rounded-md border border-slate-200 bg-white px-3 text-sm" onClick={() => set('status', sp.get('status') === s ? '' : s)}>
              <Badge tone={STATUS_TONE[s]}>{t(`gov.targets.statuses.${s}`)}</Badge> <span className="ms-1 font-semibold">{list.data.counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
      )}
      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={t('gov.targets.empty')} />
      ) : (
        <Card>
          {/* On a phone: the number, the measure, the period, the department, the actual, the achievement and the state (DECISIONS §46 M8). */}
          <Table primary={[0, 1, 2, 3, 7, 8, 10]} head={[t('gov.targets.number'), t('gov.targets.measure'), t('gov.targets.period'), t('gov.targets.department'), t('gov.targets.site'), t('gov.targets.min'), t('gov.targets.max'), t('gov.targets.actual'), t('gov.targets.achievement'), t('gov.targets.gap'), t('gov.targets.status')]}>
            {list.data.items.map((r) => (
              <tr key={r._id}>
                <Td>
                  <GovNumber value={r.number} to={`${base}/targets/${r._id}`} />
                </Td>
                <Td className="min-w-40">
                  {r.measureAr}
                  {r.classification && <span className="block text-xs text-slate-500">{`${r.classification.kindAr}: ${r.classification.labelAr}`}</span>}
                  {r.scopeAr && <span className="block text-xs text-slate-500">{r.scopeAr}</span>}
                </Td>
                <Td>{r.periodAr}</Td>
                <Td>{r.departmentNameAr}</Td>
                <Td>{r.siteNameAr}</Td>
                <Td>{shown(r.minValue, r.unit, t)}</Td>
                <Td>{shown(r.maxValue, r.unit, t)}</Td>
                <Td>{r.status === 'no_source' ? '—' : shown(r.actual, r.unit, t)}</Td>
                <Td>{pct(r.achievementBp)}</Td>
                <Td>{r.gap ? shown(r.gap, r.unit, t) : '—'}</Td>
                <Td>
                  <Badge tone={STATUS_TONE[r.status] ?? 'slate'}>{r.statusAr}</Badge>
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

export function GovNewTargetPage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const meta = useDeskMeta(base);
  const tm = useTargetsMeta(base);
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState({ year: String(YEARS[1]), periodKind: 'monthly', period: '', departmentId: '', siteId: '', classificationKind: '', classificationRef: '', measure: '', min: '', max: '', developmentActions: '' });
  const measure = useMemo(() => tm.data?.measures.find((m) => m.code === form.measure), [tm.data, form.measure]);
  const unit = measure?.unit ?? 'count';
  const body = {
    year: Number(form.year),
    periodKind: form.periodKind,
    period: form.period,
    departmentId: form.departmentId,
    siteId: form.siteId,
    classificationKind: form.classificationKind,
    classificationRef: form.classificationRef,
    measure: form.measure,
    minValue: toStored(form.min, unit),
    maxValue: toStored(form.max, unit),
    developmentActions: form.developmentActions,
  };
  const { errors, refusal, refused } = useGovRefusal(body, targetInputSchema, crossedTargetBounds);
  const save = useMutation({
    mutationFn: () => post<TargetView>(`${base}/targets`, body),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: [base, 'targets'] });
      nav(`${base}/targets/${r._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading || tm.isLoading) return <Spinner />;
  if (!tm.data?.canCreate || !meta.data) return <Alert kind="warning">{t('gov.targets.membersOnly')}</Alert>;
  const upd = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v, ...(k === 'periodKind' || k === 'year' ? { period: '' } : {}), ...(k === 'classificationKind' ? { classificationRef: '' } : {}) }));
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.targets.new')} subtitle={t('gov.targets.newSubtitle')} />
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Card>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={t('gov.targets.year')} required error={errors.year}>
            <Select value={form.year} onChange={(e) => upd('year', e.target.value)}>
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.targets.periodKind')} required error={errors.periodKind}>
            <Select value={form.periodKind} onChange={(e) => upd('periodKind', e.target.value)}>
              {(['monthly', 'quarterly', 'yearly'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`gov.targets.kinds.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.targets.period')} required error={errors.period}>
            <Select value={form.period} onChange={(e) => upd('period', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              {periodsOf(form.periodKind, Number(form.year)).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.targets.department')} required error={errors.departmentId}>
            <Select value={form.departmentId} onChange={(e) => upd('departmentId', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              {meta.data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.targets.site')} hint={t('gov.targets.siteHint')} error={errors.siteId}>
            <Select value={form.siteId} onChange={(e) => upd('siteId', e.target.value)}>
              <option value="">{t('gov.targets.wholeAssociation')}</option>
              {tm.data.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.targets.measure')} required error={errors.measure} hint={measure && !measure.sourced ? t('gov.targets.noSourceHint') : undefined}>
            <Select value={form.measure} onChange={(e) => upd('measure', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              {tm.data.measures.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.targets.classificationKind')} hint={t('gov.common.optional')} error={errors.classificationKind}>
            <Select value={form.classificationKind} onChange={(e) => upd('classificationKind', e.target.value)}>
              <option value="">{t('gov.common.none')}</option>
              {(['material', 'service', 'project'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`gov.targets.classifications.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          {form.classificationKind === 'service' ? (
            <Field label={t('gov.targets.classificationRef')} required error={errors.classificationRef}>
              <Select value={form.classificationRef} onChange={(e) => upd('classificationRef', e.target.value)}>
                <option value="">{t('gov.common.choose')}</option>
                {tm.data.classifications.service.map((s) => (
                  <option key={s.ref} value={s.ref}>
                    {s.labelAr}
                  </option>
                ))}
              </Select>
            </Field>
          ) : form.classificationKind ? (
            <Field label={t('gov.targets.classificationRef')} required error={errors.classificationRef}>
              <Input value={form.classificationRef} onChange={(e) => upd('classificationRef', e.target.value)} />
            </Field>
          ) : null}
          <Field label={`${t('gov.targets.min')} ${t(`gov.targets.unitHint.${unit}`)}`} required={measure?.direction !== 'lower'} error={errors.minValue}>
            <Input inputMode="decimal" value={form.min} onChange={(e) => upd('min', e.target.value)} />
          </Field>
          <Field label={`${t('gov.targets.max')} ${t(`gov.targets.unitHint.${unit}`)}`} required={measure?.direction === 'lower'} error={errors.maxValue}>
            <Input inputMode="decimal" value={form.max} onChange={(e) => upd('max', e.target.value)} />
          </Field>
          <div className="md:col-span-3">
            <Field label={t('gov.targets.developmentActions')} hint={t('gov.common.optional')} error={errors.developmentActions}>
              <Textarea rows={3} value={form.developmentActions} onChange={(e) => upd('developmentActions', e.target.value)} />
            </Field>
          </div>
        </div>
        {measure && <p className="mt-3 text-sm text-slate-500">{t(measure.direction === 'higher' ? 'gov.targets.higherHint' : 'gov.targets.lowerHint')}</p>}
        {/* On a phone the bar stays at the bottom while the form scrolls; from `md` up where it was (DECISIONS §46 M8). */}
        <FormActions className="mt-4 md:justify-start">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('gov.common.save')}
          </Button>
          <Link to={`${base}/targets`}>
            <Button variant="secondary" className="max-md:w-full">
              {t('gov.common.cancel')}
            </Button>
          </Link>
        </FormActions>
      </Card>
    </div>
  );
}

function ChangeTarget({ target, base }: { target: TargetView; base: Base }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({ min: toText(target.minValue, target.unit), max: toText(target.maxValue, target.unit), developmentActions: target.developmentActions, reason: '' });
  const body = { minValue: toStored(form.min, target.unit), maxValue: toStored(form.max, target.unit), developmentActions: form.developmentActions, reason: form.reason, version: target.version };
  const { errors, refusal, refused, clear } = useGovRefusal(body, targetChangeSchema, crossedTargetBounds);
  const save = useMutation({
    mutationFn: () => post<TargetView>(`${base}/targets/${target._id}/versions`, body),
    onSuccess: (r) => {
      qc.setQueryData([base, 'target', target._id], r);
      void qc.invalidateQueries({ queryKey: [base, 'targets'] });
      setForm((f) => ({ ...f, reason: '' }));
      clear();
    },
    onError: refused,
  });
  return (
    <Card title={t('gov.targets.change')}>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={`${t('gov.targets.min')} ${t(`gov.targets.unitHint.${target.unit}`)}`} error={errors.minValue}>
          <Input inputMode="decimal" value={form.min} onChange={(e) => setForm((f) => ({ ...f, min: e.target.value }))} />
        </Field>
        <Field label={`${t('gov.targets.max')} ${t(`gov.targets.unitHint.${target.unit}`)}`} error={errors.maxValue}>
          <Input inputMode="decimal" value={form.max} onChange={(e) => setForm((f) => ({ ...f, max: e.target.value }))} />
        </Field>
        <div className="md:col-span-2">
          <Field label={t('gov.targets.developmentActions')} error={errors.developmentActions}>
            <Textarea rows={3} value={form.developmentActions} onChange={(e) => setForm((f) => ({ ...f, developmentActions: e.target.value }))} />
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field label={t('gov.targets.reason')} required error={errors.reason}>
            <Input value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
          </Field>
        </div>
      </div>
      <div className="mt-3">
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          {t('gov.targets.saveVersion')}
        </Button>
      </div>
    </Card>
  );
}

export function GovTargetPage({ base = '/governance' }: { base?: Base }) {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: [base, 'target', id], queryFn: () => get<TargetView>(`${base}/targets/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={r.measureAr} subtitle={[r.departmentNameAr, r.periodAr, r.siteNameAr, r.scopeAr].filter(Boolean).join(' · ')} actions={<Badge tone={STATUS_TONE[r.status] ?? 'slate'}>{r.statusAr}</Badge>} />
      <Card title={<GovNumber value={r.number} />}>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-slate-500">{t('gov.targets.min')}</dt>
            <dd className="font-semibold">{shown(r.minValue, r.unit, t)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.targets.max')}</dt>
            <dd className="font-semibold">{shown(r.maxValue, r.unit, t)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.targets.actual')}</dt>
            <dd className="font-semibold">{r.status === 'no_source' ? r.statusAr : shown(r.actual, r.unit, t)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.targets.achievement')}</dt>
            <dd>{pct(r.achievementBp)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.targets.gap')}</dt>
            <dd>{r.gap ? shown(r.gap, r.unit, t) : '—'}</dd>
          </div>
          {r.expectedNow !== null && (
            <div>
              <dt className="text-slate-500">{t('gov.targets.pace')}</dt>
              <dd>
                {shown(r.expectedNow, r.unit, t)} · <Badge tone={r.pace === 'behind' ? 'red' : 'green'}>{t(`gov.targets.paces.${r.pace ?? 'ahead'}`)}</Badge>
              </dd>
            </div>
          )}
          {r.classification && (
            <div>
              <dt className="text-slate-500">{t('gov.targets.classificationKind')}</dt>
              <dd>{`${r.classification.kindAr}: ${r.classification.labelAr}`}</dd>
            </div>
          )}
          {r.scopeAr && (
            <div>
              <dt className="text-slate-500">{t('gov.targets.scope')}</dt>
              <dd>{r.scopeAr}</dd>
            </div>
          )}
          <div className="sm:col-span-3">
            <dt className="text-slate-500">{t('gov.targets.developmentActions')}</dt>
            <dd className="whitespace-pre-wrap">{r.developmentActions || '—'}</dd>
          </div>
        </dl>
        {r.actualNoteAr && r.status !== 'no_source' && <p className="mt-2 text-sm text-slate-500">{r.actualNoteAr}</p>}
        <p className="mt-2 text-xs text-slate-500">{t('gov.targets.actualFrom')}</p>
      </Card>
      {r.canEdit && <ChangeTarget key={r.version} target={r} base={base} />}
      <Card title={t('gov.targets.versions')}>
        {/* On a phone every column, the date too: a details button for one value is not worth a tap (DECISIONS §46 M8). */}
        <Table primary={[0, 1, 2, 3, 4, 5]} head={[t('gov.targets.version'), t('gov.targets.min'), t('gov.targets.max'), t('gov.targets.reason'), t('gov.targets.by'), t('gov.targets.at')]}>
          {r.versions.map((v) => (
            <tr key={v.version}>
              <Td>{v.version}</Td>
              <Td>
                {shown(v.minValue, r.unit, t)}
                {v.version > 1 && v.previousMin !== v.minValue && <span className="block text-xs text-slate-500">{t('gov.targets.was', { v: shown(v.previousMin, r.unit, t) })}</span>}
              </Td>
              <Td>
                {shown(v.maxValue, r.unit, t)}
                {v.version > 1 && v.previousMax !== v.maxValue && <span className="block text-xs text-slate-500">{t('gov.targets.was', { v: shown(v.previousMax, r.unit, t) })}</span>}
              </Td>
              <Td className="min-w-40">{v.reason || '—'}</Td>
              <Td>{`${v.byName} · ${v.byRoleAr}`}</Td>
              <Td>
                <When at={v.at} />
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
