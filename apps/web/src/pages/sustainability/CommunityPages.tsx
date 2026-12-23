import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SUS_ANNUAL_SECTIONS, SUS_ANNUAL_SECTION_AR, SUS_PLAN_KINDS, SUS_PLAN_KIND_AR, SUS_VOLUNTEERING_STATES, SUS_VOLUNTEERING_STATE_AR, type SusAnnualSection } from '@eayni/shared';
import { api, del, get, patch, post, put } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { activeFilterCount, Alert, Badge, Button, Card, cx, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { kg, num, query, sar, tons, useSusMeta, type LogRow, type Tone } from './_data';
import { Attachments, FilesInput, LogList, Row, Stat, SusTabs, TAP, TAP_ROW, useFiles } from './_ui';
import { IssuedReportPanel, type IssuedMeta, type IssuedPanelData } from './_coding';

/**
 * التطوع [SUS §12]، الخطة التشغيلية والاستراتيجية [SUS §5.5]، وتقرير الاستدامة السنوي [SUS §4]. Volunteering
 * opportunities are registered on the national platform: here we follow them with counts only. «المصروفات» is shown as
 * a Finance figure and has no input (golden rule 5).
 */
const V_TONE: Record<string, Tone> = { planned: 'slate', published: 'blue', in_progress: 'amber', completed: 'green', cancelled: 'slate' };
const pct = (bp: number | null) => (bp === null ? '—' : `${num(bp / 100)}%`);
interface VolCard {
  _id: string;
  number: string;
  nameAr: string;
  platform: string;
  startDate: string;
  endDate: string;
  durationDays: number;
  targetVolunteers: number;
  registeredVolunteers: number | null;
  actualParticipants: number | null;
  achievementBp: number | null;
  beneficiaries: number | null;
  departmentIds: string[];
  departmentNames: string[];
  region: string;
  state: string;
  stateAr: string;
}
interface VolFull extends VolCard {
  idea: string;
  description: string;
  platformReference: string;
  platformUrl: string;
  expectedResult: string;
  actualResult: string;
  notes: string;
  cancelReason: string | null;
  attachmentIds: string[];
  requesterName: string;
  expenses: { source: 'finance'; amountHalalas: number | null };
  nextStates: { state: string; labelAr: string }[];
  can: { edit: boolean; results: boolean; closed: boolean };
  log: LogRow[];
}
interface VolSummary {
  opportunities: number;
  completed: number;
  registeredVolunteers: number;
  actualParticipants: number;
  targetVolunteers: number;
  achievementBp: number | null;
  beneficiaries: number | null;
}
interface VolMeta {
  departments: { _id: string; nameAr: string }[];
  regions: string[];
  can: { create: boolean; remove: boolean };
}
const useVolMeta = (enabled = true) => useQuery({ queryKey: ['sus', 'volunteering', 'meta'], queryFn: () => get<VolMeta>('/sustainability/volunteering/meta'), enabled, staleTime: 5 * 60_000 });

export function VolunteeringPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [sp, setSp] = useSearchParams();
  // «تسجيل جديد» (SR2, DECISIONS §43 Q6): `?new=1` opens the form.
  const [creating, setCreating] = useState(() => sp.get('new') === '1');
  const f = { state: sp.get('state') ?? '', year: sp.get('year') ?? riyadhToday().slice(0, 4), q: sp.get('q') ?? '' };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    setSp(next, { replace: true });
  };
  const q = useQuery({ queryKey: ['sus', 'volunteering', f], queryFn: () => get<{ items: VolCard[]; total: number; summary: VolSummary; can: { create: boolean } }>(`/sustainability/volunteering${query(f)}`) });
  const s = q.data?.summary;
  return (
    <>
      <PageHeader title={t('sus.vol.title')} subtitle={t('sus.vol.subtitle')} actions={q.data?.can.create && <Button onClick={() => setCreating(true)}>{t('sus.vol.add')}</Button>} />
      <Alert kind="info">{t('sus.vol.platformNote')}</Alert>
      {s && (
        <div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Stat label={t('sus.vol.count')} value={s.opportunities} />
          <Stat label={t('sus.vol.registered')} value={num(s.registeredVolunteers)} />
          <Stat label={t('sus.vol.actual')} value={num(s.actualParticipants)} />
          <Stat label={t('sus.vol.achievement')} value={pct(s.achievementBp)} />
          <Stat label={t('sus.vol.beneficiaries')} value={s.beneficiaries === null ? '—' : num(s.beneficiaries)} />
        </div>
      )}
      {/* On a phone the year and the state fold behind the filter button [DECISIONS §46 M1, M6]; this year is not a filter. */}
      <FilterBar
        className="mb-3 flex flex-wrap items-center gap-2"
        active={activeFilterCount({ year: f.year, state: f.state }, { defaults: { year: riyadhToday().slice(0, 4) } })}
        onClear={() => {
          const next = new URLSearchParams(sp);
          next.delete('year');
          next.delete('state');
          setSp(next, { replace: true });
        }}
      >
        <Input className="max-w-28" type="number" dir="ltr" aria-label={t('sus.vol.year')} value={f.year} onChange={(e) => set('year', e.target.value)} />
        <Select className="max-w-xs" value={f.state} aria-label={t('sus.vol.state')} onChange={(e) => set('state', e.target.value)}>
          <option value="">{t('sus.requests.allStates')}</option>
          {SUS_VOLUNTEERING_STATES.map((x) => (
            <option key={x} value={x}>
              {SUS_VOLUNTEERING_STATE_AR[x]}
            </option>
          ))}
        </Select>
        <span className="text-xs text-slate-500">{t('sus.common.provisionalLabels')}</span>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('sus.vol.empty')} />
      ) : (
        // A phone card: the number, the name, the dates, the achievement and the state (DECISIONS §46 M6).
        <Table primary={[0, 1, 2, 7, 8]} head={[t('sus.requests.number'), t('sus.vol.name'), t('sus.vol.dates'), t('sus.common.region'), t('sus.vol.target'), t('sus.vol.registered'), t('sus.vol.actual'), t('sus.vol.achievement'), t('sus.vol.state')]}>
          {q.data.items.map((v) => (
            <tr key={v._id}>
              <Td>
                <Link to={`/sustainability/volunteering/${v._id}`} className="font-medium text-brand-700 hover:underline tabular">
                  {v.number}
                </Link>
              </Td>
              <Td>
                <div className="font-medium">{v.nameAr}</div>
                <div className="text-xs text-slate-500">{v.platform}</div>
              </Td>
              <Td className="tabular">{`${formatDate(v.startDate)} — ${formatDate(v.endDate)}`}</Td>
              <Td>{v.region}</Td>
              <Td className="tabular">{v.targetVolunteers}</Td>
              <Td className="tabular">{v.registeredVolunteers ?? '—'}</Td>
              <Td className="tabular">{v.actualParticipants ?? '—'}</Td>
              <Td className="tabular">{pct(v.achievementBp)}</Td>
              <Td>
                <Badge tone={V_TONE[v.state]}>{v.stateAr}</Badge>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && <VolunteeringDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function VolunteeringDialog({ record, onClose }: { record?: VolFull; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const meta = useVolMeta();
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [f, setF] = useState({
    nameAr: record?.nameAr ?? '',
    idea: record?.idea ?? '',
    description: record?.description ?? '',
    platform: record?.platform ?? t('sus.vol.nationalPlatform'),
    platformReference: record?.platformReference ?? '',
    platformUrl: record?.platformUrl ?? '',
    startDate: record?.startDate ?? '',
    endDate: record?.endDate ?? '',
    targetVolunteers: record ? String(record.targetVolunteers) : '',
    departmentIds: record?.departmentIds ?? ([] as string[]),
    expectedResult: record?.expectedResult ?? '',
    region: record?.region ?? '',
    notes: record?.notes ?? '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  const save = useMutation({
    mutationFn: () => {
      const body = { nameAr: f.nameAr.trim(), idea: f.idea.trim(), description: opt(f.description), platform: f.platform.trim(), platformReference: opt(f.platformReference), platformUrl: opt(f.platformUrl), startDate: f.startDate, endDate: f.endDate, targetVolunteers: Number(f.targetVolunteers), departmentIds: f.departmentIds, expectedResult: opt(f.expectedResult), region: f.region, notes: opt(f.notes) };
      return record ? patch<VolFull>(`/sustainability/volunteering/${record._id}`, { ...body, ...(files.length ? { addAttachmentIds: files.map((x) => x.attachmentId) } : {}) }) : post<VolFull>('/sustainability/volunteering', { ...body, attachmentIds: files.map((x) => x.attachmentId) });
    },
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
      if (!record) nav(`/sustainability/volunteering/${v._id}`);
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={record ? t('actions.edit') : t('sus.vol.add')}>
      <div className="space-y-3">
        <Field label={t('sus.vol.name')} required error={errors.nameAr}>
          <Input value={f.nameAr} onChange={set('nameAr')} />
        </Field>
        <Field label={t('sus.vol.idea')} required error={errors.idea}>
          <Textarea rows={2} value={f.idea} onChange={set('idea')} />
        </Field>
        <Field label={t('sus.vol.description')}>
          <Textarea rows={2} value={f.description} onChange={set('description')} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('sus.vol.platform')} required error={errors.platform}>
            <Input value={f.platform} onChange={set('platform')} />
          </Field>
          <Field label={t('sus.vol.reference')}>
            <Input dir="ltr" value={f.platformReference} onChange={set('platformReference')} />
          </Field>
          <Field label={t('sus.vol.link')} error={errors.platformUrl}>
            <Input dir="ltr" inputMode="url" placeholder="https://" value={f.platformUrl} onChange={set('platformUrl')} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label={t('sus.vol.start')} required error={errors.startDate}>
            <DateInput value={f.startDate} onChange={set('startDate')} />
          </Field>
          <Field label={t('sus.vol.end')} required error={errors.endDate}>
            <DateInput value={f.endDate} onChange={set('endDate')} />
          </Field>
          <Field label={t('sus.vol.target')} required error={errors.targetVolunteers}>
            <Input type="number" dir="ltr" min="1" step="1" value={f.targetVolunteers} onChange={set('targetVolunteers')} />
          </Field>
          <Field label={t('sus.common.region')} required error={errors.region}>
            <Select value={f.region} onChange={set('region')}>
              <option value="">{t('sus.common.choose')}</option>
              {meta.data?.regions.map((x) => <option key={x}>{x}</option>)}
            </Select>
          </Field>
        </div>
        <Field label={t('sus.vol.departments')} error={errors.departmentIds}>
          <div className="flex flex-wrap gap-3">
            {meta.data?.departments.map((d) => (
              <label key={d._id} className={cx('flex items-center gap-1.5 text-sm', TAP_ROW)}>
                <input type="checkbox" checked={f.departmentIds.includes(d._id)} onChange={(e) => setF((s) => ({ ...s, departmentIds: e.target.checked ? [...s.departmentIds, d._id] : s.departmentIds.filter((x) => x !== d._id) }))} />
                {d.nameAr}
              </label>
            ))}
          </div>
        </Field>
        <Field label={t('sus.vol.expected')}>
          <Textarea rows={2} value={f.expectedResult} onChange={set('expectedResult')} />
        </Field>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.notes} onChange={set('notes')} />
        </Field>
        <Field label={t('sus.vol.files')}>
          <FilesInput files={files} onChange={setFiles} />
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

export function VolunteeringOpportunityPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDate } = usePrefs();
  const susMeta = useSusMeta();
  const meta = useVolMeta(!!susMeta.data?.can.viewVolunteering);
  const q = useQuery({ queryKey: ['sus', 'volunteering', id], queryFn: () => get<VolFull>(`/sustainability/volunteering/${id}`), enabled: !!id });
  const [sheet, setSheet] = useState<'edit' | 'results' | null>(null);
  const [moving, setMoving] = useState<{ state: string; labelAr: string } | null>(null);
  const remove = useMutation({
    mutationFn: () => del(`/sustainability/volunteering/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      nav('/sustainability/volunteering');
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const v = q.data;
  return (
    <>
      <PageHeader title={`${v.nameAr} — ${v.number}`} subtitle={`${v.platform} · ${v.region}`} actions={<Badge tone={V_TONE[v.state]}>{v.stateAr}</Badge>} />
      <div className="mb-4 flex flex-wrap gap-2">
        {v.nextStates.map((s) => (
          <Button key={s.state} variant={s.state === 'cancelled' || s.state === 'planned' ? 'secondary' : 'primary'} onClick={() => setMoving(s)}>
            {s.labelAr}
          </Button>
        ))}
        {v.can.results && <Button variant="secondary" onClick={() => setSheet('results')}>{t('sus.vol.recordResults')}</Button>}
        {v.can.edit && !v.can.closed && <Button variant="secondary" onClick={() => setSheet('edit')}>{t('actions.edit')}</Button>}
        {meta.data?.can.remove && ['planned', 'cancelled'].includes(v.state) && (
          <Button variant="secondary" loading={remove.isPending} onClick={() => window.confirm(t('sus.vol.confirmDelete')) && remove.mutate()}>
            {t('actions.delete')}
          </Button>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card title={t('sus.vol.data')}>
            <Row label={t('sus.vol.idea')}>{v.idea}</Row>
            {v.description && <Row label={t('sus.vol.description')}>{v.description}</Row>}
            <Row label={t('sus.vol.platform')}>
              {v.platform}
              {v.platformReference && <span className="ms-2 tabular text-slate-500">{v.platformReference}</span>}
              {v.platformUrl && (
                <a className={cx('ms-2 text-brand-700 hover:underline', TAP)} href={v.platformUrl} target="_blank" rel="noreferrer noopener">
                  {t('sus.requests.openMap')}
                </a>
              )}
            </Row>
            <Row label={t('sus.vol.dates')}>{<span className="tabular">{`${formatDate(v.startDate)} — ${formatDate(v.endDate)}`}</span>}</Row>
            <Row label={t('sus.vol.duration')}>{t('sus.vol.days', { n: v.durationDays })}</Row>
            <Row label={t('sus.vol.departments')}>{v.departmentNames.length ? v.departmentNames.join(t('common.listSeparator')) : '—'}</Row>
            <Row label={t('sus.common.region')}>{v.region}</Row>
            {v.notes && <Row label={t('sus.common.notes')}>{v.notes}</Row>}
            {v.cancelReason && <Row label={t('sus.common.reason')}>{v.cancelReason}</Row>}
            <div className="pt-2">
              <div className="mb-1 text-sm text-slate-500">{t('sus.vol.files')}</div>
              <Attachments ids={v.attachmentIds} />
            </div>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('sus.vol.results')}>
            <Row label={t('sus.vol.target')}>{<span className="tabular">{v.targetVolunteers}</span>}</Row>
            <Row label={t('sus.vol.registered')}>{<span className="tabular">{v.registeredVolunteers ?? '—'}</span>}</Row>
            <Row label={t('sus.vol.actual')}>{<span className="tabular">{v.actualParticipants ?? '—'}</span>}</Row>
            <Row label={t('sus.vol.achievement')}>{<span className="font-semibold tabular">{pct(v.achievementBp)}</span>}</Row>
            <Row label={t('sus.vol.beneficiaries')}>{<span className="tabular">{v.beneficiaries ?? '—'}</span>}</Row>
            <Row label={t('sus.vol.expected')}>{v.expectedResult || '—'}</Row>
            <Row label={t('sus.vol.actualResult')}>{v.actualResult || '—'}</Row>
            {/* Expenses [SUS §12]: a Finance figure, never typed here (golden rule 5; DECISIONS §26 Q19). */}
            <Row label={t('sus.vol.expenses')}>
              {v.expenses.amountHalalas === null ? <span className="text-slate-500">{t('sus.vol.expensesFromFinance')}</span> : <span className="tabular">{sar(v.expenses.amountHalalas)}</span>}
            </Row>
          </Card>
          <Card title={t('sus.common.log')}>
            <LogList items={v.log} />
          </Card>
        </div>
      </div>
      {sheet === 'edit' && <VolunteeringDialog record={v} onClose={() => setSheet(null)} />}
      {sheet === 'results' && <ResultsDialog v={v} onClose={() => setSheet(null)} />}
      {moving && <VolStateDialog v={v} to={moving} onClose={() => setMoving(null)} />}
    </>
  );
}

function ResultsDialog({ v, onClose }: { v: VolFull; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const s = (n: number | null) => (n === null ? '' : String(n));
  const [f, setF] = useState({ registered: s(v.registeredVolunteers), actual: s(v.actualParticipants), beneficiaries: s(v.beneficiaries), actualResult: v.actualResult });
  const [files, setFiles] = useFiles();
  const int = (x: string) => (x.trim() === '' ? undefined : Number(x));
  const save = useMutation({
    mutationFn: () => patch(`/sustainability/volunteering/${v._id}`, { registeredVolunteers: int(f.registered), actualParticipants: int(f.actual), beneficiaries: int(f.beneficiaries), ...(f.actualResult.trim() ? { actualResult: f.actualResult.trim() } : {}), ...(files.length ? { addAttachmentIds: files.map((x) => x.attachmentId) } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('sus.vol.recordResults')}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.vol.countsOnly')}</Alert>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('sus.vol.registered')}>
            <Input type="number" dir="ltr" min="0" step="1" value={f.registered} onChange={(e) => setF((x) => ({ ...x, registered: e.target.value }))} />
          </Field>
          <Field label={t('sus.vol.actual')}>
            <Input type="number" dir="ltr" min="0" step="1" value={f.actual} onChange={(e) => setF((x) => ({ ...x, actual: e.target.value }))} />
          </Field>
          <Field label={t('sus.vol.beneficiaries')} hint={t('sus.vol.ifAvailable')}>
            <Input type="number" dir="ltr" min="0" step="1" value={f.beneficiaries} onChange={(e) => setF((x) => ({ ...x, beneficiaries: e.target.value }))} />
          </Field>
        </div>
        <Field label={t('sus.vol.actualResult')}>
          <Textarea rows={3} value={f.actualResult} onChange={(e) => setF((x) => ({ ...x, actualResult: e.target.value }))} />
        </Field>
        <Field label={t('sus.vol.files')}>
          <FilesInput files={files} onChange={setFiles} />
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

function VolStateDialog({ v, to, onClose }: { v: VolFull; to: { state: string; labelAr: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const cancel = to.state === 'cancelled';
  const run = useMutation({
    mutationFn: () => post(`/sustainability/volunteering/${v._id}/state`, { state: to.state, ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={`${to.labelAr} — ${v.number}`}>
      <div className="space-y-3">
        {to.state === 'completed' && <Alert kind="info">{t('sus.vol.completeHint')}</Alert>}
        <Field label={cancel ? t('sus.common.reason') : t('sus.common.notes')} required={cancel}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => run.mutate()} loading={run.isPending} disabled={cancel && !note.trim()}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

// ---- «الخطة التشغيلية والاستراتيجية» [SUS §5.5] -----------------------------------------------------------
interface PlanRow {
  _id: string;
  kind: 'operating' | 'strategic';
  kindAr: string;
  title: string;
  fromYear: number;
  toYear: number;
  version: number;
  fileAttachmentId: string;
  notes: string;
  byName: string;
  at: string;
  current: boolean;
}
interface ActualRow {
  _id: string;
  period: string;
  value: number;
  previousValue: number | null;
  source: string;
  note: string;
  byName: string;
  at: string;
  current: boolean;
}

export function SustainabilityPlansPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['sus', 'plans'], queryFn: () => get<{ items: PlanRow[]; can: { upload: boolean } }>('/sustainability/plans') });
  const actuals = useQuery({ queryKey: ['sus', 'kpi-actuals'], queryFn: () => get<{ items: ActualRow[]; can: { edit: boolean } }>('/sustainability/kpi-actuals?kpiCode=sus.awareness_beneficiaries') });
  const [sheet, setSheet] = useState<'plan' | 'actual' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  return (
    <>
      <PageHeader
        title={t('sus.plans.title')}
        subtitle={t('sus.plans.subtitle')}
        actions={
          <>
            <Link to="/sustainability/targets"><Button variant="secondary">{t('nav.susTargets')}</Button></Link>
            <Link to="/sustainability/annual-report"><Button variant="secondary">{t('nav.susAnnualReport')}</Button></Link>
            {q.data.can.upload && <Button onClick={() => setSheet('plan')}>{t('sus.plans.upload')}</Button>}
          </>
        }
      />
      <div className="space-y-4">
        <Card title={t('sus.plans.files')}>
          {!q.data.items.length ? (
            <EmptyState title={t('sus.plans.empty')} />
          ) : (
            <Table head={[t('sus.plans.kind'), t('sus.plans.name'), t('sus.plans.period'), t('sus.impact.version'), t('sus.plans.uploadedBy'), '']}>
              {q.data.items.map((p) => (
                <tr key={p._id} className={p.current ? '' : 'opacity-60'}>
                  <Td>{p.kindAr}</Td>
                  <Td className="font-medium">
                    {p.title}
                    {p.notes && <div className="text-xs font-normal text-slate-500">{p.notes}</div>}
                  </Td>
                  <Td className="tabular">{p.fromYear === p.toYear ? p.fromYear : `${p.fromYear} — ${p.toYear}`}</Td>
                  <Td className="tabular">
                    {p.version}
                    {p.current && <Badge tone="green">{t('sus.plans.current')}</Badge>}
                  </Td>
                  <Td>{`${p.byName} — ${formatDateTime(p.at)}`}</Td>
                  <Td>
                    <Button variant="secondary" onClick={() => downloadAttachment(p.fileAttachmentId)}>
                      {t('sus.plans.open')}
                    </Button>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title={t('sus.plans.targets')} actions={<Link className={cx('text-sm text-brand-700 hover:underline', TAP)} to="/sustainability/targets">{t('nav.susTargets')}</Link>}>
          <p className="text-sm text-slate-600">{t('sus.plans.targetsHint')}</p>
        </Card>
        <Card title={t('sus.plans.awareness')} actions={actuals.data?.can.edit && <Button variant="secondary" onClick={() => setSheet('actual')}>{t('sus.plans.recordAwareness')}</Button>}>
          <p className="mb-2 text-sm text-slate-600">{t('sus.plans.awarenessHint')}</p>
          {!actuals.data?.items.length ? (
            <EmptyState title={t('sus.plans.noAwareness')} />
          ) : (
            <Table head={[t('sus.targets.period'), t('sus.plans.value'), t('sus.targets.previous'), t('sus.impact.source'), t('sus.targets.by')]}>
              {actuals.data.items.map((a) => (
                <tr key={a._id} className={a.current ? '' : 'opacity-60'}>
                  <Td className="tabular">{a.period}</Td>
                  <Td className="font-semibold tabular">{num(a.value)}</Td>
                  <Td className="tabular">{a.previousValue === null ? '—' : num(a.previousValue)}</Td>
                  <Td>
                    {a.source}
                    {a.note && <div className="text-xs text-slate-500">{a.note}</div>}
                  </Td>
                  <Td>{`${a.byName} — ${formatDateTime(a.at)}`}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
      {sheet === 'plan' && <PlanDialog onClose={() => setSheet(null)} />}
      {sheet === 'actual' && <AwarenessDialog onClose={() => setSheet(null)} />}
    </>
  );
}

function PlanDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const y = riyadhToday().slice(0, 4);
  const [f, setF] = useState({ kind: 'operating', title: '', fromYear: y, toYear: y, notes: '' });
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post('/sustainability/plans', { kind: f.kind, title: f.title.trim(), fromYear: Number(f.fromYear), toYear: Number(f.kind === 'operating' ? f.fromYear : f.toYear), fileAttachmentId: files[files.length - 1]?.attachmentId, ...(f.notes.trim() ? { notes: f.notes.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={t('sus.plans.upload')}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.plans.versionHint')}</Alert>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('sus.plans.kind')} required>
            <Select value={f.kind} onChange={(e) => setF((s) => ({ ...s, kind: e.target.value }))}>
              {SUS_PLAN_KINDS.map((k) => (
                <option key={k} value={k}>
                  {SUS_PLAN_KIND_AR[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t(f.kind === 'operating' ? 'sus.vol.year' : 'sus.plans.fromYear')} required>
            <Input type="number" dir="ltr" value={f.fromYear} onChange={(e) => setF((s) => ({ ...s, fromYear: e.target.value }))} />
          </Field>
          {f.kind === 'strategic' && (
            <Field label={t('sus.plans.toYear')} required error={errors.toYear}>
              <Input type="number" dir="ltr" value={f.toYear} onChange={(e) => setF((s) => ({ ...s, toYear: e.target.value }))} />
            </Field>
          )}
        </div>
        <Field label={t('sus.plans.name')} required error={errors.title}>
          <Input value={f.title} onChange={(e) => setF((s) => ({ ...s, title: e.target.value }))} />
        </Field>
        <Field label={t('sus.plans.file')} required>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.notes} onChange={(e) => setF((s) => ({ ...s, notes: e.target.value }))} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!files.length || f.title.trim().length < 2}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function AwarenessDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const today = riyadhToday();
  const [f, setF] = useState({ period: `${today.slice(0, 4)}-Q${Math.ceil(Number(today.slice(5, 7)) / 3)}`, value: '', source: '', note: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post('/sustainability/kpi-actuals', { kpiCode: 'sus.awareness_beneficiaries', period: f.period.trim(), value: Number(f.value), source: f.source.trim(), ...(f.note.trim() ? { note: f.note.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={t('sus.plans.recordAwareness')}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('sus.targets.period')} required error={errors.period} hint={t('sus.plans.quarterHint')}>
            <Input dir="ltr" value={f.period} onChange={(e) => setF((s) => ({ ...s, period: e.target.value }))} />
          </Field>
          <Field label={t('sus.plans.value')} required>
            <Input type="number" dir="ltr" min="0" step="1" value={f.value} onChange={(e) => setF((s) => ({ ...s, value: e.target.value }))} />
          </Field>
        </div>
        <Field label={t('sus.impact.source')} required error={errors.source}>
          <Input value={f.source} onChange={(e) => setF((s) => ({ ...s, source: e.target.value }))} />
        </Field>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.note} onChange={(e) => setF((s) => ({ ...s, note: e.target.value }))} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={f.value === '' || f.source.trim().length < 3}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

// ---- تقرير الاستدامة السنوي [SUS §4] ---------------------------------------------------------------------------
interface Annual {
  year: number;
  sections: Record<SusAnnualSection, string>;
  updatedByName: string | null;
  updatedAt: string | null;
  weights: { totalKg: number; byMaterial: { materialName: string; kg: number }[]; months: { period: string; totalKg: number }[] };
  impact: { indicatorCode: string; nameAr: string; unit: string; value: number | null; missingMaterials: string[] }[];
  initiatives: { registered: number; done: number; destructionDone: number; certificates: number };
  partnerships: { active: number; registered: number; agreementsSigned: number; reviews: number };
  grants: { applications: number; accepted: number; awardedHalalas: number };
  volunteering: VolSummary;
  awareness: number | null;
  can: { edit: boolean };
}

/**
 * «إصدار نهائي» (POL-ADM-001; DECISIONS §47 NUM2): the manager issues a finished year as a snapshot with its code
 * `RPT-ANN-…`; `?issued=<id>` shows that copy, read-only, whose figures never change.
 */
export function AnnualReportPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDateTime } = usePrefs();
  const [sp, setSp] = useSearchParams();
  const year = sp.get('year') ?? riyadhToday().slice(0, 4);
  const issuedId = sp.get('issued');
  const q = useQuery({ queryKey: ['sus', 'annual', year], queryFn: () => get<Annual & IssuedPanelData>(`/sustainability/annual-report/${year}`), enabled: /^\d{4}$/.test(year) });
  const copy = useQuery({ queryKey: ['sus', 'issued', issuedId], queryFn: () => get<IssuedMeta & { report: Annual }>(`/sustainability/reports/issued/${issuedId}`), enabled: !!issuedId });
  const view = (id: string | null) => setSp({ year, ...(id ? { issued: id } : {}) }, { replace: true });
  const [text, setText] = useState<Record<SusAnnualSection, string> | null>(null);
  useEffect(() => setText(q.data ? { ...q.data.sections } : null), [q.data]);
  const save = useMutation({
    mutationFn: () => put(`/sustainability/annual-report/${year}`, { sections: Object.fromEntries(Object.entries(text ?? {}).filter(([, v]) => v.trim())) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus', 'annual'] });
      toast(t('sus.common.saved'));
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const print = useMutation({
    mutationFn: async () => {
      const res = await api<Response>(`/sustainability/annual-report/${year}/print`, { raw: true });
      const url = URL.createObjectURL(new Blob([await res.blob()], { type: 'text/html' }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const excel = useMutation({
    mutationFn: async () => {
      const res = await api<Response>(`/sustainability/annual-report/${year}/xlsx`, { raw: true });
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `annual-report-${year}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const live = q.data;
  // An issued copy is read as the live report is, with nothing to write.
  // The copy is shown only on its own page: an annual report of this year (another id is an error, never a crash).
  const foreign = !!copy.data && (copy.data.kind !== 'annual' || copy.data.period !== year);
  const d: Annual | undefined = issuedId ? (copy.data && !foreign ? { ...copy.data.report, can: { edit: false } } : undefined) : live;
  const failed = issuedId ? copy : q;
  return (
    <>
      <PageHeader
        title={`${t('sus.annual.title')} ${year}`}
        subtitle={t('sus.annual.subtitle')}
        actions={
          <>
            <Input className="max-w-28" type="number" dir="ltr" aria-label={t('sus.vol.year')} value={year} onChange={(e) => setSp({ year: e.target.value }, { replace: true })} />
            {!issuedId && (
              <Button variant="secondary" onClick={() => print.mutate()} loading={print.isPending} disabled={!d}>
                {t('sus.annual.print')}
              </Button>
            )}
            {/* SR5 [DECISIONS §43 Q10 (c)]: the page's sections in Excel, without the impact section. */}
            {live?.can.edit && !issuedId && (
              <Button variant="secondary" onClick={() => excel.mutate()} loading={excel.isPending}>
                {t('sus.annual.excel')}
              </Button>
            )}
          </>
        }
      />
      <SusTabs group="reports" />
      {failed.isError ? (
        <QueryError error={failed.error} onRetry={() => failed.refetch()} />
      ) : issuedId && foreign ? (
        <div className="space-y-2">
          <Alert kind="error">{t('sus.coding.foreignCopy')}</Alert>
          <Button variant="secondary" onClick={() => view(null)}>
            {t('sus.coding.viewLive')}
          </Button>
        </div>
      ) : failed.isLoading || !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {live && <IssuedReportPanel kind="annual" period={year} data={live} viewing={issuedId} onView={view} canExport={live.can.edit} />}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label={t('sus.annual.diverted')} value={tons(d.weights.totalKg)} />
            <Stat label={t('sus.annual.initiativesDone')} value={d.initiatives.done} />
            <Stat label={t('sus.annual.activePartnerships')} value={d.partnerships.active} />
            <Stat label={t('sus.grants.totalAwarded')} value={sar(d.grants.awardedHalalas)} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={t('sus.annual.weights')}>
              {!d.weights.byMaterial.length ? <EmptyState title={t('sus.reports.empty')} /> : d.weights.byMaterial.map((m) => <Row key={m.materialName} label={m.materialName}>{<span className="tabular">{`${tons(m.kg)} · ${kg(m.kg)}`}</span>}</Row>)}
              <p className="pt-2 text-xs text-slate-500">{t('sus.annual.weightsNote')}</p>
            </Card>
            <Card title={t('sus.annual.impact')}>
              {d.impact.map((i) => (
                <Row key={i.indicatorCode} label={i.nameAr}>
                  {i.value === null ? <span className="text-amber-700">{t('sus.impact.notSet')}</span> : <span className="tabular">{`${num(i.value)} ${i.unit}`}</span>}
                  {i.value !== null && i.missingMaterials.length > 0 && <span className="ms-2 text-xs text-amber-700">{`${t('sus.impact.missing')}: ${i.missingMaterials.join(t('common.listSeparator'))}`}</span>}
                </Row>
              ))}
            </Card>
            <Card title={t('sus.annual.initiatives')}>
              <Row label={t('sus.annual.registered')}>{<span className="tabular">{d.initiatives.registered}</span>}</Row>
              <Row label={t('sus.annual.initiativesDone')}>{<span className="tabular">{d.initiatives.done}</span>}</Row>
              <Row label={t('sus.annual.destructionDone')}>{<span className="tabular">{d.initiatives.destructionDone}</span>}</Row>
              <Row label={t('sus.annual.certificates')}>{<span className="tabular">{d.initiatives.certificates}</span>}</Row>
            </Card>
            <Card title={t('sus.annual.partnerships')}>
              <Row label={t('sus.annual.activePartnerships')}>{<span className="tabular">{d.partnerships.active}</span>}</Row>
              <Row label={t('sus.annual.newPartnerships')}>{<span className="tabular">{d.partnerships.registered}</span>}</Row>
              <Row label={t('sus.annual.agreementsSigned')}>{<span className="tabular">{d.partnerships.agreementsSigned}</span>}</Row>
              <Row label={t('sus.annual.reviews')}>{<span className="tabular">{d.partnerships.reviews}</span>}</Row>
              <Row label={t('sus.annual.grantApplications')}>{<span className="tabular">{d.grants.applications}</span>}</Row>
              <Row label={t('sus.grants.totalAwarded')}>{<span className="tabular">{sar(d.grants.awardedHalalas)}</span>}</Row>
            </Card>
            <Card title={t('sus.annual.volunteering')}>
              <Row label={t('sus.vol.count')}>{<span className="tabular">{d.volunteering.opportunities}</span>}</Row>
              <Row label={t('sus.vol.registered')}>{<span className="tabular">{num(d.volunteering.registeredVolunteers)}</span>}</Row>
              <Row label={t('sus.vol.actual')}>{<span className="tabular">{num(d.volunteering.actualParticipants)}</span>}</Row>
              <Row label={t('sus.vol.achievement')}>{<span className="tabular">{pct(d.volunteering.achievementBp)}</span>}</Row>
              <Row label={t('sus.annual.awareness')}>{<span className="tabular">{d.awareness === null ? '—' : num(d.awareness)}</span>}</Row>
            </Card>
            <Card title={t('sus.annual.text')} actions={d.can.edit && <Button onClick={() => save.mutate()} loading={save.isPending}>{t('actions.save')}</Button>}>
              <div className="space-y-3">
                {SUS_ANNUAL_SECTIONS.map((s) => (
                  <Field key={s} label={SUS_ANNUAL_SECTION_AR[s]}>
                    {d.can.edit ? <Textarea rows={3} value={text?.[s] ?? ''} onChange={(e) => setText((x) => (x ? { ...x, [s]: e.target.value } : x))} /> : <p className="whitespace-pre-wrap text-sm">{d.sections[s] || '—'}</p>}
                  </Field>
                ))}
                {d.updatedByName && <p className="text-xs text-slate-500">{`${d.updatedByName} — ${formatDateTime(d.updatedAt)}`}</p>}
              </div>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
