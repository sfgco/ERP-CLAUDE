import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_SOURCE_DEPARTMENT, OPS_VISIT_STATES, OPS_VISIT_STATE_AR, OPS_VISIT_TYPES, OPS_VISIT_TYPE_AR, type OpsSourceType } from '@eayni/shared';
import { get, patch, post, type Paged } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { isoToLocalInput, localInputToIso, riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { Alert, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount, cx } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { PhotoThumbs } from '@/shared/ui/PhotoThumbs';
import { PdfButton } from '@/shared/ui/PdfButton';
import { jobPath, kg, mapsLink, query, useOpsMeta, visitEventNote, type Tone, type VisitEvent } from './_data';
import { FILTER_CARD, FilesInput, LogList, Row, SheetLabel, Stat, TAP, WeightLines, toLines, type Picked } from './_ui';
import { VisitResources } from './VisitResources';
import { DiscussionPanel } from '../discussions/DiscussionsPage';

/**
 * «صفحة الزيارات والمهام الميدانية» [OPS §2.4, §8.6] and the field employee's phone screen (DECISIONS §28 Q6, Q7, Q17).
 * Location is read from the phone only when the employee presses start or finish; a refusal is recorded as such.
 */
export const VISIT_TONE: Record<string, Tone> = { scheduled: 'slate', confirmed: 'blue', in_progress: 'brand', done: 'green', not_done: 'red', postponed: 'amber', cancelled: 'slate' };
export const TYPE_TONE: Record<string, Tone> = { collect: 'green', inspect: 'amber', receive: 'blue', deliver: 'brand' };

export interface VisitCard {
  _id: string;
  number: string;
  sourceType: string;
  sourceId: string;
  sourceNumber: string;
  departmentAr: string;
  type: string;
  typeAr: string;
  finishRuleAr: string;
  beneficiaryName: string;
  contact: { name: string; phone: string };
  region: string;
  city: string;
  address: string;
  locationUrl: string;
  lat: number | null;
  lng: number | null;
  scheduledStart: string;
  scheduledEnd: string;
  assignees: { userId: string; fullNameAr: string }[];
  teamId: string | null;
  teamName: string;
  final: boolean;
  state: string;
  stateAr: string;
  reason: string;
  late: boolean;
}
interface Receipt {
  _id: string;
  number: string;
  receivedOn: string;
  lines: { materialCode: string; materialName: string; weightKg: number }[];
  totalKg: number;
  corrected: boolean;
  byName: string;
}
interface VisitFull extends VisitCard {
  notes: string;
  recommendations: string;
  findings: { materialType?: string; estimatedQuantity?: string; estimatedWeightKg?: number; result?: string };
  photosBefore: string[];
  photosAfter: string[];
  /** OR10 [DECISIONS §44 N11, Q43]: «صور الجمع» … and its named fields with their photos. */
  photoTitleAr: string;
  photoFields: { key: string; labelAr: string; required: boolean; attachmentIds: string[] }[];
  receiptReportAttachmentId: string | null;
  proofAttachmentId: string | null;
  startLocation: { lat?: number; lng?: number; denied?: boolean; at: string } | null;
  finishLocation: { lat?: number; lng?: number; denied?: boolean; at: string } | null;
  sourceNotice: string;
  vehicle: { vehicleId: string; plate: string; typeLabel: string; from: string; to: string; state: string } | null;
  receipts: Receipt[];
  totalKg: number;
  requireLocation: boolean;
  can: Record<'confirm' | 'start' | 'work' | 'finish' | 'notDone' | 'postpone' | 'reschedule' | 'cancel' | 'move' | 'openJob', boolean>;
  events: VisitEvent[];
}

const key = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
/** The phone's position, only when asked; a refusal or no support is recorded as «لم يُسمح بتحديد الموقع» (Q6). */
function readLocation(): Promise<{ lat: number; lng: number; accuracyM: number } | { denied: true }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ denied: true });
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)), accuracyM: Math.round(p.coords.accuracy) }),
      () => resolve({ denied: true }),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  });
}

export function VisitItem({ v }: { v: VisitCard }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const map = mapsLink(v.lat, v.lng, v.locationUrl);
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to={`/ops/visits/${v._id}`} className={cx('font-mono text-sm text-brand-700 hover:underline', TAP)} dir="ltr">
          {v.number}
        </Link>
        <span className="flex flex-wrap gap-1">
          <Badge tone={TYPE_TONE[v.type] ?? 'slate'}>{v.typeAr}</Badge>
          <Badge tone={VISIT_TONE[v.state] ?? 'slate'}>{v.stateAr}</Badge>
          {v.late && <Badge tone="red">{t('ops.visits.late')}</Badge>}
        </span>
      </div>
      <div className="mt-1 text-sm font-medium">{v.beneficiaryName || '—'}</div>
      <div className="text-xs text-slate-500">
        {formatDateTime(v.scheduledStart)} — {[v.region, v.city, v.address].filter(Boolean).join(' — ')}
      </div>
      {(v.teamName || v.assignees.length > 0) && (
        <div className="text-xs text-slate-500">{[v.teamName, ...v.assignees.map((a) => a.fullNameAr)].filter(Boolean).join(t('ops.common.sep'))}</div>
      )}
      {/* QA owner FLW-13: a cancelled visit says why on the day's card (its request cancelled or withdrawn, or the desk's reason). */}
      {v.state === 'cancelled' && v.reason && <p className="mt-1 break-words text-xs text-slate-600">{v.reason}</p>}
      <div className="mt-2 flex flex-wrap gap-2 text-sm">
        {v.contact.phone && (
          <a href={`tel:${v.contact.phone}`} className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-3" dir="ltr">
            {v.contact.phone}
          </a>
        )}
        {map && (
          <a href={map} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-3">
            {t('ops.job.openMaps')}
          </a>
        )}
        {v.state === 'in_progress' && (
          // OR10: the camera on the visit's first empty photo field.
          <Link to={`/ops/visits/${v._id}?photo=1`} className="inline-flex min-h-11 items-center rounded-lg border border-brand-600 px-3 text-brand-700">
            {t('ops.visits.takePhoto')}
          </Link>
        )}
        <Link to={`/ops/visits/${v._id}`} className="inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-3 text-white">
          {t('ops.visits.open')}
        </Link>
      </div>
    </div>
  );
}

interface DayGroup {
  key: string;
  kind: 'employee' | 'team' | 'none';
  nameAr: string;
  items: VisitCard[];
}
interface DayView {
  day: string;
  view: 'mine' | 'team';
  items: VisitCard[];
  earlierOpen: VisitCard[];
  groups?: DayGroup[];
  canMove?: boolean;
}

/**
 * «مهامي اليوم» — the field employee's phone screen; for the desk (the manager and «موظف التشغيل») it opens on the
 * department's day by employee and team, one press away from their own visits (OR3, DECISIONS §44 Q9, Q10). A visit is
 * created from its request, never here.
 */
export function FieldDayPage() {
  const { t } = useTranslation();
  const meta = useOpsMeta();
  const [day, setDay] = useState(riyadhToday());
  const [mine, setMine] = useState(false);
  const desk = !!meta.data?.desk;
  const view = desk && !mine ? 'team' : 'mine';
  const q = useQuery({
    queryKey: ['ops', 'day', day, view],
    queryFn: () => get<DayView>(`/ops/visits/day?day=${day}${view === 'team' ? '&view=team' : ''}`),
    enabled: !!meta.data,
    refetchInterval: 60_000,
  });
  const groupName = (g: DayGroup) => (g.kind === 'none' ? t('ops.field.unassigned') : g.kind === 'team' ? t('ops.field.teamGroup', { name: g.nameAr }) : g.nameAr);
  return (
    <>
      <PageHeader title={t('ops.field.title')} subtitle={view === 'team' ? t('ops.field.deskSubtitle') : t('ops.field.subtitle')} />
      {desk && (
        <p className="mb-3 text-sm text-slate-600">
          {t('ops.field.where')}{' '}
          <Link to="/ops/requests" className="text-brand-700 hover:underline">
            {t('ops.field.openIntake')}
          </Link>
        </p>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="w-full max-w-xs">
          <DateInput value={day} onChange={(e) => setDay(e.target.value || riyadhToday())} aria-label={t('ops.field.day')} />
        </div>
        {desk && (
          <div className="flex gap-2" role="group">
            <Button variant={view === 'team' ? 'primary' : 'secondary'} onClick={() => setMine(false)} aria-pressed={view === 'team'}>
              {t('ops.field.viewTeam')}
            </Button>
            <Button variant={view === 'mine' ? 'primary' : 'secondary'} onClick={() => setMine(true)} aria-pressed={view === 'mine'}>
              {t('ops.field.viewMine')}
            </Button>
          </div>
        )}
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {!q.data.items.length ? (
            <EmptyState title={view === 'team' ? t('ops.field.noneTeam') : t('ops.field.none')} />
          ) : view === 'team' && q.data.groups ? (
            q.data.groups.map((g) => (
              <Card key={g.key} title={`${groupName(g)} — ${t('ops.field.count', { count: g.items.length })}`}>
                <ul className="space-y-2">
                  {g.items.map((v) => (
                    <li key={v._id}>
                      <VisitItem v={v} />
                    </li>
                  ))}
                </ul>
              </Card>
            ))
          ) : (
            <ul className="space-y-2">
              {q.data.items.map((v) => (
                <li key={v._id}>
                  <VisitItem v={v} />
                </li>
              ))}
            </ul>
          )}
          {q.data.earlierOpen.length > 0 && (
            <Card title={t('ops.field.earlierOpen')}>
              <ul className="space-y-2">
                {q.data.earlierOpen.map((v) => (
                  <li key={v._id}>
                    <VisitItem v={v} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

const LIST_LIMIT = 100;
/**
 * «صفحة الزيارات والمهام الميدانية» — the list of records a dashboard figure, a report line or a stored link opens
 * (OR8, DECISIONS §44 N7: the menu's view is «التقويم التشغيلي», which carries the same filters). Its count is the
 * server's total, so a month here counts what the calendar's month shows.
 */
export function VisitsPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const meta = useOpsMeta();
  const [sp, setSp] = useSearchParams();
  const f = { from: sp.get('from') ?? '', to: sp.get('to') ?? '', state: sp.get('state') ?? '', type: sp.get('type') ?? '', region: sp.get('region') ?? '', assigneeUserId: sp.get('assigneeUserId') ?? '', open: sp.get('open') ?? '', late: sp.get('late') ?? '', mine: sp.get('mine') ?? '', notCancelled: sp.get('notCancelled') ?? '' };
  // OR8: the page is in the link too, and a new filter starts again at its first page; the total is the server's.
  const page = Math.max(1, Math.floor(Number(sp.get('page'))) || 1);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  const q = useQuery({ queryKey: ['ops', 'visits', f, page], queryFn: () => get<Paged<VisitCard>>(`/ops/visits${query({ ...f, page, limit: LIST_LIMIT })}`), refetchInterval: 60_000 });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.limit)) : 1;
  return (
    <>
      <PageHeader title={t('ops.visits.title')} subtitle={t('ops.visits.subtitle')} />
      {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M2]; from `md` up the card as it was. */}
      <Card className={FILTER_CARD}>
        <FilterBar active={activeFilterCount(f)} onClear={() => setSp(new URLSearchParams(), { replace: true })}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <SheetLabel label={t('ops.visits.from')}>
              <DateInput value={f.from} onChange={(e) => set('from', e.target.value)} aria-label={t('ops.visits.from')} />
            </SheetLabel>
            <SheetLabel label={t('ops.visits.to')}>
              <DateInput value={f.to} onChange={(e) => set('to', e.target.value)} aria-label={t('ops.visits.to')} />
            </SheetLabel>
            <Select value={f.state} onChange={(e) => set('state', e.target.value)} aria-label={t('ops.visits.state')}>
              <option value="">{t('ops.visits.allStates')}</option>
              {OPS_VISIT_STATES.map((s) => (
                <option key={s} value={s}>
                  {OPS_VISIT_STATE_AR[s]}
                </option>
              ))}
            </Select>
            <Select value={f.type} onChange={(e) => set('type', e.target.value)} aria-label={t('ops.visits.type')}>
              <option value="">{t('ops.visits.allTypes')}</option>
              {OPS_VISIT_TYPES.map((s) => (
                <option key={s} value={s}>
                  {OPS_VISIT_TYPE_AR[s]}
                </option>
              ))}
            </Select>
            <Select value={f.region} onChange={(e) => set('region', e.target.value)} aria-label={t('ops.jobs.region')}>
              <option value="">{t('ops.jobs.allRegions')}</option>
              {meta.data?.regions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
            {meta.data?.reader && (
              <Select value={f.assigneeUserId} onChange={(e) => set('assigneeUserId', e.target.value)} aria-label={t('ops.jobs.assignee')}>
                <option value="">{t('ops.jobs.anyAssignee')}</option>
                {meta.data.people.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.fullNameAr}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-sm">
            {/* OR1: "not cancelled" is what the dashboard card of scheduled visits counts, so the card and its list agree. */}
            {(['open', 'late', 'mine', 'notCancelled'] as const).map((k) => (
              <label key={k} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3">
                <input type="checkbox" checked={f[k] === 'true'} onChange={(e) => set(k, e.target.checked ? 'true' : '')} />
                {t(`ops.visits.only.${k}`)}
              </label>
            ))}
          </div>
        </FilterBar>
      </Card>
      <div className="mt-4">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('ops.visits.empty')} />
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <span className="font-medium text-slate-700">{t('ops.visits.total', { count: q.data.total })}</span>
              {pages > 1 && (
                <>
                  <Button variant="secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
                    {t('ops.common.previous')}
                  </Button>
                  <span>{t('ops.visits.page', { page, pages })}</span>
                  <Button variant="secondary" disabled={page >= pages} onClick={() => set('page', String(page + 1))}>
                    {t('ops.common.next')}
                  </Button>
                </>
              )}
            </div>
            <ul className="space-y-2 md:hidden">
              {q.data.items.map((v) => (
                <li key={v._id}>
                  <VisitItem v={v} />
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table head={[t('ops.visits.number'), t('ops.visits.type'), t('ops.jobs.beneficiary'), t('ops.visits.when'), t('ops.jobs.region'), t('ops.visits.people'), t('ops.visits.state')]}>
                {q.data.items.map((v) => (
                  <tr key={v._id}>
                    <Td>
                      <Link to={`/ops/visits/${v._id}`} className="font-mono text-brand-700 hover:underline" dir="ltr">
                        {v.number}
                      </Link>
                    </Td>
                    <Td>
                      <Badge tone={TYPE_TONE[v.type] ?? 'slate'}>{v.typeAr}</Badge>
                    </Td>
                    <Td>{v.beneficiaryName}</Td>
                    <Td>{formatDateTime(v.scheduledStart)}</Td>
                    <Td>{[v.region, v.city].filter(Boolean).join(' — ')}</Td>
                    <Td>{[v.teamName, ...v.assignees.map((a) => a.fullNameAr)].filter(Boolean).join(t('ops.common.sep'))}</Td>
                    <Td>
                      <span className="flex flex-wrap gap-1">
                        <Badge tone={VISIT_TONE[v.state] ?? 'slate'}>{v.stateAr}</Badge>
                        {v.late && <Badge tone="red">{t('ops.visits.late')}</Badge>}
                      </span>
                    </Td>
                  </tr>
                ))}
              </Table>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/** One visit: phone-first actions for the people assigned; the desk postpones, reschedules, cancels. */
export function VisitPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['ops', 'visit', id], queryFn: () => get<VisitFull>(`/ops/visits/${id}`) });
  const [dialog, setDialog] = useState<'finish' | 'not_done' | 'postpone' | 'reschedule' | 'cancel' | 'weights' | 'docs' | null>(null);
  const [moving, setMoving] = useState(false);
  // OR10: «التقاط صورة» from «مهامي اليوم» opens the photos on the first empty field.
  const [sp] = useSearchParams();
  const wantsPhoto = sp.get('photo') === '1';
  useEffect(() => {
    if (wantsPhoto && q.data?.can.work) setDialog('docs');
  }, [wantsPhoto, q.data?.can.work]);
  const done = (v: VisitFull) => {
    qc.setQueryData(['ops', 'visit', id], v);
    qc.invalidateQueries({ queryKey: ['ops', 'visits'] });
    qc.invalidateQueries({ queryKey: ['ops', 'day'] });
  };
  const simple = useMutation({
    mutationFn: async (action: 'confirm' | 'start') => post<VisitFull>(`/ops/visits/${id}/actions`, { action, idempotencyKey: key(), ...(action === 'start' ? { location: await readLocation() } : {}) }),
    onSuccess: (v) => (done(v), toast(t('ops.job.done'))),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const v = q.data;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!v) return <Spinner />;
  const map = mapsLink(v.lat, v.lng, v.locationUrl);
  const loc = (l: VisitFull['startLocation']) => (!l ? '—' : l.denied ? t('ops.job.locationDenied') : `${l.lat}, ${l.lng}`);
  return (
    <>
      <PageHeader
        title={`${v.number} — ${v.typeAr}`}
        subtitle={`${v.beneficiaryName} — ${v.departmentAr}`}
        actions={
          <>
            {v.can.openJob && (
              <Link to={jobPath(v)} className={cx('text-sm text-brand-700 hover:underline', TAP)}>
                {t('ops.visits.openRequest', { number: v.sourceNumber })}
              </Link>
            )}
            {/* DECISIONS §52 ط: «تقرير الزيارة» (and a scrap visit's «محضر الاستلام») as the page shows it to the reader. */}
            <PdfButton kind="ops.visit" id={v._id} />
          </>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={VISIT_TONE[v.state] ?? 'slate'}>{v.stateAr}</Badge>
              {v.late && <Badge tone="red">{t('ops.visits.late')}</Badge>}
              {v.final && <Badge tone="brand">{t('ops.visits.final')}</Badge>}
            </div>
            {v.reason && <p className="mt-2 text-sm text-amber-800">{v.reason}</p>}
            {v.sourceNotice && (
              <div className="mt-2">
                <Alert kind="warning">{v.sourceNotice}</Alert>
              </div>
            )}
            {v.finishRuleAr && <p className="mt-2 text-xs text-slate-500">{t('ops.visits.finishRule', { rule: v.finishRuleAr })}</p>}
            {/* Big, phone-friendly buttons (OPS §7). */}
            <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {v.can.confirm && <Button onClick={() => simple.mutate('confirm')} disabled={simple.isPending}>{t('ops.visits.confirm')}</Button>}
              {v.can.start && <Button onClick={() => simple.mutate('start')} disabled={simple.isPending}>{t('ops.visits.start')}</Button>}
              {v.can.work && <Button variant="secondary" onClick={() => setDialog('docs')}>{t('ops.visits.document')}</Button>}
              {v.can.work && <Button variant="secondary" onClick={() => setDialog('weights')}>{t('ops.visits.weights')}</Button>}
              {v.can.finish && <Button onClick={() => setDialog('finish')}>{t('ops.visits.finish')}</Button>}
              {v.can.notDone && <Button variant="secondary" onClick={() => setDialog('not_done')}>{t('ops.visits.notDone')}</Button>}
              {v.can.postpone && <Button variant="secondary" onClick={() => setDialog('postpone')}>{t('ops.visits.postpone')}</Button>}
              {v.can.reschedule && <Button variant="secondary" onClick={() => setDialog('reschedule')}>{t('ops.visits.reschedule')}</Button>}
              {v.can.move && <Button variant="secondary" onClick={() => setMoving(true)}>{t('ops.visits.move')}</Button>}
              {v.can.cancel && <Button variant="danger" onClick={() => setDialog('cancel')}>{t('ops.visits.cancel')}</Button>}
            </div>
          </Card>
          <Card title={t('ops.visits.data')}>
            <Row label={t('ops.visits.when')}>{`${formatDateTime(v.scheduledStart)} — ${formatDateTime(v.scheduledEnd)}`}</Row>
            <Row label={t('ops.jobs.department')}>{v.departmentAr}</Row>
            <Row label={t('ops.visits.contact')}>
              {v.contact.name} {v.contact.phone && <a href={`tel:${v.contact.phone}`} dir="ltr" className={cx('text-brand-700', TAP)}>{v.contact.phone}</a>}
            </Row>
            <Row label={t('ops.jobs.region')}>{[v.region, v.city].filter(Boolean).join(' — ') || '—'}</Row>
            <Row label={t('ops.job.address')}>{v.address || '—'}</Row>
            {map && (
              <a href={map} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
                {t('ops.job.openMaps')}
              </a>
            )}
            <Row label={t('ops.visits.people')}>{[v.teamName, ...v.assignees.map((a) => a.fullNameAr)].filter(Boolean).join(t('ops.common.sep')) || '—'}</Row>
            <Row label={t('ops.visits.startLocation')}>{loc(v.startLocation)}</Row>
            <Row label={t('ops.visits.finishLocation')}>{loc(v.finishLocation)}</Row>
          </Card>
          <Card title={t('ops.visits.findingsTitle')}>
            {v.findings.result && <Row label={t('ops.visits.result')}>{v.findings.result}</Row>}
            {v.findings.materialType && <Row label={t('ops.visits.materialType')}>{v.findings.materialType}</Row>}
            {v.findings.estimatedWeightKg != null && <Row label={t('ops.visits.estimatedWeight')}>{kg(v.findings.estimatedWeightKg)}</Row>}
            {v.notes && <Row label={t('ops.visits.notes')}>{v.notes}</Row>}
            {v.recommendations && <Row label={t('ops.visits.recommendations')}>{v.recommendations}</Row>}
            <PhotoFields v={v} />
            {v.receiptReportAttachmentId && <Photos title={t('ops.visits.receiptReport')} ids={[v.receiptReportAttachmentId]} />}
            {v.proofAttachmentId && <Photos title={t('ops.visits.proof')} ids={[v.proofAttachmentId]} />}
          </Card>
          <VisitResources v={v} />
          {/* OR2 [DECISIONS §44 Q6]: the matters of this visit, with the referring department by default. */}
          <DiscussionPanel recordType="ops_visit" recordId={v._id} defaultDepartmentCode={OPS_SOURCE_DEPARTMENT[v.sourceType as OpsSourceType]} />
          <Card title={t('ops.visits.weightsTitle')}>
            <Stat label={t('ops.weights.total')} value={kg(v.totalKg)} />
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {v.receipts.map((r) => (
                <li key={r._id} className="py-1.5">
                  <span className="font-mono" dir="ltr">
                    {r.number}
                  </span>{' '}
                  — {r.lines.map((l) => `${l.materialName}: ${kg(l.weightKg)}`).join(t('ops.common.sep'))} {r.corrected && <Badge tone="amber">{t('ops.visits.corrected')}</Badge>}
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Card title={t('ops.visits.log')}>
          <LogList items={v.events.map((e) => ({ at: e.at, byName: e.byName, labelAr: t(`ops.visits.event.${e.type}`, { defaultValue: e.type }), note: visitEventNote(e, formatDateTime) }))} />
        </Card>
      </div>
      {dialog && <VisitDialog v={v} kind={dialog} onClose={() => setDialog(null)} onDone={done} />}
      {moving && <MoveDialog v={v} onClose={() => setMoving(false)} onDone={(x) => (done(x), setMoving(false), toast(t('ops.visits.moved')))} />}
    </>
  );
}

/** «نقل الزيارة» (OR3, Q11): the manager, before the visit starts, to other employees and/or a team, with a reason. */
function MoveDialog({ v, onClose, onDone }: { v: VisitFull; onClose: () => void; onDone: (v: VisitFull) => void }) {
  const { t } = useTranslation();
  const meta = useOpsMeta();
  const [people, setPeople] = useState<string[]>(v.assignees.map((a) => a.userId));
  const [teamId, setTeamId] = useState(v.teamId ?? '');
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => post<VisitFull>(`/ops/visits/${v._id}/move`, { assigneeUserIds: people, teamId: teamId || null, reason: reason.trim() }),
    onSuccess: onDone,
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('ops.visits.moveTitle')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <p className="text-sm text-slate-600">{t('ops.visits.moveHint')}</p>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-slate-700">{t('ops.visits.people')}</legend>
          {meta.data?.people.map((p) => (
            <label key={p.userId} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={people.includes(p.userId)} onChange={(e) => setPeople(e.target.checked ? [...people, p.userId] : people.filter((x) => x !== p.userId))} />
              {p.fullNameAr}
              {!p.desk && <span className="text-xs text-slate-500">— {t('ops.job.fieldStaff')}</span>}
            </label>
          ))}
          {errors.assigneeUserIds && <p className="text-xs text-red-600">{errors.assigneeUserIds}</p>}
        </fieldset>
        {!!meta.data?.teams.length && (
          <Field label={t('ops.job.team')} error={errors.teamId}>
            <Select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">—</option>
              {meta.data.teams.map((tm) => (
                <option key={tm._id} value={tm._id}>
                  {tm.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('ops.visits.moveReason')} required error={errors.reason}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {m.error && !Object.keys(errors).length && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending} disabled={!reason.trim()}>
            {t('ops.visits.move')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

/** OR10: the photos under the visit type's name, a field each, as thumbnails (Q43). */
function PhotoFields({ v }: { v: VisitFull }) {
  const { t } = useTranslation();
  return (
    <div className="mt-3">
      <div className="text-sm font-medium text-slate-700">{v.photoTitleAr}</div>
      {v.photoFields.map((f) => (
        <div key={f.key} className="mt-2">
          <div className="text-xs text-slate-500">
            {f.labelAr}
            {f.required && <span className="ms-1 text-red-700">{t('ops.visits.photoRequired')}</span>}
          </div>
          {f.attachmentIds.length ? (
            <div className="mt-1">
              <PhotoThumbs ids={f.attachmentIds} />
            </div>
          ) : (
            <p className="mt-1 text-xs text-slate-400">{t('ops.visits.noPhoto')}</p>
          )}
        </div>
      ))}
    </div>
  );
}
function Photos({ title, ids }: { title: string; ids: string[] }) {
  const { t } = useTranslation();
  if (!ids.length) return null;
  return (
    <div className="mt-2">
      <div className="text-xs text-slate-500">{title}</div>
      <div className="mt-1 flex flex-wrap gap-2">
        {ids.map((a, i) => (
          <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
            {t('ops.common.attachment', { n: i + 1 })}
          </Button>
        ))}
      </div>
    </div>
  );
}

function VisitDialog({ v, kind, onClose, onDone }: { v: VisitFull; kind: 'finish' | 'not_done' | 'postpone' | 'reschedule' | 'cancel' | 'weights' | 'docs'; onClose: () => void; onDone: (v: VisitFull) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const meta = useOpsMeta();
  const [idem] = useState(key);
  const [reason, setReason] = useState('');
  const [start, setStart] = useState(isoToLocalInput(v.scheduledStart));
  const [notes, setNotes] = useState(v.notes);
  const [recommendations, setRecommendations] = useState(v.recommendations);
  const [report, setReport] = useState<Picked[]>([]);
  const [proof, setProof] = useState<Picked[]>([]);
  const [fieldFiles, setFieldFiles] = useState<Record<string, Picked[]>>({});
  const [findings, setFindings] = useState({ materialType: v.findings.materialType ?? '', estimatedWeightKg: v.findings.estimatedWeightKg != null ? String(v.findings.estimatedWeightKg) : '', result: v.findings.result ?? '' });
  const [lines, setLines] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [receivedAt, setReceivedAt] = useState(riyadhToday());
  const m = useMutation({
    mutationFn: async () => {
      if (kind === 'weights') return post<VisitFull>(`/ops/visits/${v._id}/weights`, { receivedAt, lines: toLines(lines), photoAttachmentIds: photos.map((p) => p.attachmentId), idempotencyKey: idem });
      if (kind === 'docs')
        return patch<VisitFull>(`/ops/visits/${v._id}`, {
          ...(Object.values(fieldFiles).some((l) => l.length)
            ? { photos: Object.entries(fieldFiles).filter(([, l]) => l.length).map(([field, l]) => ({ field, attachmentIds: l.map((p) => p.attachmentId) })) }
            : {}),
          findings: { ...(findings.materialType ? { materialType: findings.materialType } : {}), ...(findings.estimatedWeightKg ? { estimatedWeightKg: Number(findings.estimatedWeightKg) } : {}), ...(findings.result ? { result: findings.result } : {}) },
          notes,
          recommendations,
          idempotencyKey: idem,
        });
      const body: Record<string, unknown> = { action: kind, idempotencyKey: idem, ...(reason.trim() ? { reason: reason.trim() } : {}) };
      if (kind === 'finish') Object.assign(body, { location: await readLocation(), notes, recommendations, ...(report[0] ? { receiptReportAttachmentId: report[0].attachmentId } : {}), ...(proof[0] ? { proofAttachmentId: proof[0].attachmentId } : {}) });
      if (kind === 'reschedule' || (kind === 'postpone' && start !== isoToLocalInput(v.scheduledStart))) body.scheduledStart = localInputToIso(start);
      return post<VisitFull>(`/ops/visits/${v._id}/actions`, body);
    },
    onSuccess: (x) => (onDone(x), toast(t('ops.job.done')), onClose()),
  });
  const errors = fieldErrorsFrom(m.error);
  const title = t(`ops.visits.dialog.${kind}`);
  return (
    <Dialog open onClose={onClose} title={title}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {kind === 'weights' && (
          <>
            <Field label={t('ops.weights.receivedAt')} required>
              <DateInput value={receivedAt} max={riyadhToday()} onChange={(e) => setReceivedAt(e.target.value)} />
            </Field>
            <WeightLines meta={meta.data} lines={lines} onChange={setLines} />
            <FilesInput files={photos} onChange={setPhotos} label={t('ops.weights.photos')} camera />
          </>
        )}
        {kind === 'docs' && (
          <>
            <div className="text-sm font-medium text-slate-700">{v.photoTitleAr}</div>
            {v.photoFields
              // «بعد التنفيذ» is taken while the visit runs, as before.
              .filter((f) => f.key !== 'after' || v.state === 'in_progress')
              .map((f, _i, shown) => (
                <div key={f.key} className={f.key === shown.find((x) => !x.attachmentIds.length)?.key ? 'rounded-lg ring-2 ring-brand-300 p-1' : ''}>
                  <Field label={f.labelAr} required={f.required} error={errors[`photos.${f.key}`]}>
                    <FilesInput files={fieldFiles[f.key] ?? []} onChange={(l) => setFieldFiles({ ...fieldFiles, [f.key]: l })} label={t('ops.visits.takePhoto')} camera />
                  </Field>
                </div>
              ))}
            {v.type === 'inspect' && (
              <>
                <Field label={t('ops.visits.result')} error={errors['findings.result']}>
                  <Textarea rows={2} value={findings.result} onChange={(e) => setFindings({ ...findings, result: e.target.value })} />
                </Field>
                <Field label={t('ops.visits.materialType')}>
                  <Input value={findings.materialType} onChange={(e) => setFindings({ ...findings, materialType: e.target.value })} />
                </Field>
                <Field label={t('ops.visits.estimatedWeight')}>
                  <Input type="number" dir="ltr" inputMode="numeric" min="0" value={findings.estimatedWeightKg} onChange={(e) => setFindings({ ...findings, estimatedWeightKg: e.target.value })} />
                </Field>
              </>
            )}
            <Field label={t('ops.visits.notes')}>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            <Field label={t('ops.visits.recommendations')}>
              <Textarea rows={2} value={recommendations} onChange={(e) => setRecommendations(e.target.value)} />
            </Field>
          </>
        )}
        {kind === 'finish' && (
          <>
            <p className="text-sm text-slate-600">{t('ops.visits.finishRule', { rule: v.finishRuleAr })}</p>
            <Field label={t('ops.visits.receiptReport')}>
              <FilesInput files={report} onChange={setReport} />
            </Field>
            {v.type === 'deliver' && (
              <Field label={t('ops.visits.proof')} required error={errors.proofAttachmentId}>
                <FilesInput files={proof} onChange={setProof} camera />
              </Field>
            )}
            <Field label={t('ops.visits.notes')}>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            <Field label={t('ops.visits.recommendations')}>
              <Textarea rows={2} value={recommendations} onChange={(e) => setRecommendations(e.target.value)} />
            </Field>
            <p className="text-xs text-slate-500">{t('ops.visits.locationHint')}</p>
          </>
        )}
        {(kind === 'reschedule' || kind === 'postpone') && (
          <Field label={kind === 'reschedule' ? t('ops.visits.newTime') : t('ops.visits.postponedTo')} required={kind === 'reschedule'}>
            <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
        )}
        {['not_done', 'postpone', 'cancel', 'reschedule'].includes(kind) && (
          <Field label={t('ops.job.reason')} required={kind !== 'reschedule'} error={errors.reason}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <p className="text-xs text-slate-500">{t('ops.visits.offlineHint')}</p>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending}>
            {m.isPending ? t('ops.visits.sending') : t('actions.confirm')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
