import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { OPS_VEHICLE_STATUSES, OPS_VEHICLE_STATUS_AR } from '@eayni/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { localInputToIso } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount, cx } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { jobPath, query, useOpsMeta, type Tone } from './_data';
import { LogList, Row, TAP } from './_ui';
import { groupByHomeRegion } from './vehicleGroups';

/**
 * «صفحة إدارة السيارات وتوفرها ومواقعها» [OPS §2.3 ثالثاً, §8.5], availability [§2.3 رابعاً], deliveries [§2.3 خامساً, §8.3].
 * OR8 [DECISIONS §44 Q42 (b)]: the vehicles list grouped by home region; «التوفر حسب المنطقة» stays its own page.
 */
export const VEHICLE_TONE: Record<string, Tone> = { available: 'green', on_mission: 'blue', maintenance: 'amber', unavailable: 'slate' };

export interface VehicleCard {
  _id: string;
  plate: string;
  typeLabel: string;
  serviceTypes: string[];
  capacity: { value: number; unit: string } | null;
  homeRegion: string;
  homeCity: string;
  serviceAreas: { region: string; city: string }[];
  status: string;
  statusAr: string;
  statusReason: string;
  driverName: string;
  km?: number | null;
}
interface Booking {
  _id: string;
  from: string;
  to: string;
  stateAr: string;
  state: string;
  visitId: string | null;
  visitNumber: string;
  beneficiaryName: string;
  driverName: string;
  notes: string;
}

export function VehiclesPage() {
  const { t } = useTranslation();
  const meta = useOpsMeta();
  // The filters live in the URL so a dashboard card («السيارات المتاحة / المشغولة») opens the same list it counts [OPS §5].
  const [sp, setSp] = useSearchParams();
  const region = sp.get('region') ?? '';
  const status = sp.get('status') ?? '';
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['ops', 'vehicles', region, status], queryFn: () => get<{ items: VehicleCard[]; types: string[]; can: { add: boolean; book: boolean } }>(`/ops/vehicles${query({ region, status })}`) });
  return (
    <>
      <PageHeader title={t('ops.vehicles.title')} subtitle={t('ops.vehicles.subtitle')} actions={q.data?.can.add ? <Button onClick={() => setAdding(true)}>{t('ops.vehicles.add')}</Button> : undefined} />
      {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M2]. */}
      <FilterBar className="mb-3 grid max-w-xl grid-cols-1 gap-2 sm:grid-cols-2" active={activeFilterCount({ region, status })} onClear={() => setSp(new URLSearchParams(), { replace: true })}>
        <Select value={region} onChange={(e) => set('region', e.target.value)} aria-label={t('ops.jobs.region')}>
          <option value="">{t('ops.jobs.allRegions')}</option>
          {meta.data?.regions.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => set('status', e.target.value)} aria-label={t('ops.vehicles.status')}>
          <option value="">{t('ops.vehicles.allStatuses')}</option>
          {OPS_VEHICLE_STATUSES.map((x) => (
            <option key={x} value={x}>
              {OPS_VEHICLE_STATUS_AR[x]}
            </option>
          ))}
        </Select>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('ops.vehicles.empty')} />
      ) : (
        // OR8 [DECISIONS §44 Q42 (b)]: under a heading for each home region, with its count; the type on every row.
        <div className="space-y-4">
          {groupByHomeRegion(q.data.items, meta.data?.regions).map((g) => (
            <Card key={g.region || '-'} title={`${g.region || t('ops.vehicles.noRegion')} — ${t('ops.vehicles.groupCount', { count: g.items.length })}`}>
              <Table primary={[0, 1, 5, 6]} head={[t('ops.vehicles.plate'), t('ops.vehicles.type'), t('ops.vehicles.capacity'), t('ops.vehicles.home'), t('ops.vehicles.areas'), t('ops.vehicles.driver'), t('ops.vehicles.status')]}>
                {g.items.map((v) => (
                  <tr key={v._id}>
                    <Td>
                      <Link to={`/ops/vehicles/${v._id}`} className="text-brand-700 hover:underline">
                        {v.plate}
                      </Link>
                    </Td>
                    <Td>{v.typeLabel}</Td>
                    <Td>{v.capacity ? `${v.capacity.value} ${v.capacity.unit}` : '—'}</Td>
                    <Td>{[v.homeRegion, v.homeCity].filter(Boolean).join(' — ') || '—'}</Td>
                    <Td>{v.serviceAreas.map((a) => [a.region, a.city].filter(Boolean).join(' — ')).join(t('ops.common.sep')) || '—'}</Td>
                    <Td>{v.driverName || '—'}</Td>
                    <Td>
                      <Badge tone={VEHICLE_TONE[v.status] ?? 'slate'}>{v.statusAr}</Badge>
                    </Td>
                  </tr>
                ))}
              </Table>
            </Card>
          ))}
        </div>
      )}
      {adding && q.data && <AddVehicle types={q.data.types} onClose={() => setAdding(false)} />}
    </>
  );
}

function AddVehicle({ types, onClose }: { types: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const meta = useOpsMeta();
  const [f, setF] = useState({ plate: '', typeLabel: types[0] ?? '', services: '', cap: '', unit: t('ops.units.ton'), homeRegion: '', homeCity: '', areas: [] as string[], driver: '' });
  const m = useMutation({
    mutationFn: () =>
      post('/ops/vehicles', {
        plate: f.plate,
        typeLabel: f.typeLabel,
        serviceTypes: f.services.split(/[\u060C,]/).map((x) => x.trim()).filter(Boolean),
        ...(f.cap ? { capacity: { value: Number(f.cap), unit: f.unit } } : {}),
        ...(f.homeRegion ? { homeRegion: f.homeRegion } : {}),
        ...(f.homeCity ? { homeCity: f.homeCity } : {}),
        serviceAreas: f.areas.map((region) => ({ region })),
        ...(f.driver ? { driverUserId: f.driver } : {}),
      }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ['ops', 'vehicles'] }), onClose()),
  });
  return (
    <Dialog open onClose={onClose} title={t('ops.vehicles.add')}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        <Field label={t('ops.vehicles.plate')} required>
          <Input value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} />
        </Field>
        <Field label={t('ops.vehicles.type')} required hint={types.length ? undefined : t('ops.vehicles.typesHint')}>
          {types.length ? (
            <Select value={f.typeLabel} onChange={(e) => setF({ ...f, typeLabel: e.target.value })}>
              {types.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </Select>
          ) : (
            <Input value={f.typeLabel} onChange={(e) => setF({ ...f, typeLabel: e.target.value })} />
          )}
        </Field>
        <Field label={t('ops.vehicles.services')}>
          <Input value={f.services} onChange={(e) => setF({ ...f, services: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('ops.vehicles.capacity')}>
            <Input type="number" dir="ltr" value={f.cap} onChange={(e) => setF({ ...f, cap: e.target.value })} />
          </Field>
          <Field label={t('ops.containers.unit')}>
            <Input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('ops.vehicles.home')}>
            <Select value={f.homeRegion} onChange={(e) => setF({ ...f, homeRegion: e.target.value })}>
              <option value="">—</option>
              {meta.data?.regions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('ops.jobs.city')}>
            <Input value={f.homeCity} onChange={(e) => setF({ ...f, homeCity: e.target.value })} />
          </Field>
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-slate-700">{t('ops.vehicles.areas')}</legend>
          <div className="grid grid-cols-2 gap-1">
            {meta.data?.regions.map((r) => (
              <label key={r} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={f.areas.includes(r)} onChange={(e) => setF({ ...f, areas: e.target.checked ? [...f.areas, r] : f.areas.filter((x) => x !== r) })} />
                {r}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={t('ops.vehicles.driver')}>
          <Select value={f.driver} onChange={(e) => setF({ ...f, driver: e.target.value })}>
            <option value="">—</option>
            {meta.data?.people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
              </option>
            ))}
          </Select>
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending || !f.plate || !f.typeLabel}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

export function VehiclePage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ops', 'vehicle', id], queryFn: () => get<VehicleCard & { bookings: Booking[]; events: { type: string; from: string | null; to: string | null; note: string; byName: string; at: string }[]; can: { edit: boolean; status: boolean; retire: boolean; book: boolean } }>(`/ops/vehicles/${id}`) });
  const [booking, setBooking] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const setS = useMutation({ mutationFn: () => post(`/ops/vehicles/${id}/status`, { status, ...(reason ? { reason } : {}) }), onSuccess: () => (qc.invalidateQueries({ queryKey: ['ops'] }), setStatus(null), setReason('')) });
  const cancel = useMutation({ mutationFn: (b: string) => post(`/ops/vehicles/bookings/${b}/cancel`, { reason: t('ops.vehicles.cancelBooking') }), onSuccess: () => qc.invalidateQueries({ queryKey: ['ops'] }) });
  const v = q.data;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!v) return <Spinner />;
  return (
    <>
      <PageHeader title={v.plate} subtitle={v.typeLabel} actions={v.can.book ? <Button onClick={() => setBooking(true)}>{t('ops.vehicles.book')}</Button> : undefined} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <Badge tone={VEHICLE_TONE[v.status] ?? 'slate'}>{v.statusAr}</Badge> {v.statusReason && <span className="text-sm text-slate-600">{v.statusReason}</span>}
            {v.can.status && (
              <div className="mt-3 flex flex-wrap gap-2">
                {(['available', 'maintenance', ...(v.can.retire ? ['unavailable'] : [])] as const).map((s) => (
                  <Button key={s} variant="secondary" onClick={() => setStatus(s)}>
                    {t(`ops.vehicles.to.${s}`)}
                  </Button>
                ))}
              </div>
            )}
          </Card>
          <Card title={t('ops.visits.data')}>
            <Row label={t('ops.vehicles.services')}>{v.serviceTypes.join(t('ops.common.sep')) || '—'}</Row>
            <Row label={t('ops.vehicles.capacity')}>{v.capacity ? `${v.capacity.value} ${v.capacity.unit}` : '—'}</Row>
            <Row label={t('ops.vehicles.home')}>{[v.homeRegion, v.homeCity].filter(Boolean).join(' — ') || '—'}</Row>
            <Row label={t('ops.vehicles.areas')}>{v.serviceAreas.map((a) => [a.region, a.city].filter(Boolean).join(' — ')).join(t('ops.common.sep')) || '—'}</Row>
            <Row label={t('ops.vehicles.driver')}>{v.driverName || '—'}</Row>
          </Card>
          <Card title={t('ops.vehicles.bookings')}>
            <ul className="divide-y divide-slate-100 text-sm">
              {v.bookings.map((b) => (
                <li key={b._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {`${formatDateTime(b.from)} — ${formatDateTime(b.to)}`}{' '}
                    {b.visitId && (
                      <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/ops/visits/${b.visitId}`}>{`${b.visitNumber} — ${b.beneficiaryName}`}</Link>
                    )}{' '}
                    {b.driverName && `— ${b.driverName}`}
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge tone="slate">{b.stateAr}</Badge>
                    {v.can.book && b.state === 'booked' && (
                      <Button variant="ghost" onClick={() => cancel.mutate(b._id)}>
                        {t('ops.vehicles.cancelBooking')}
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Card title={t('ops.visits.log')}>
          <LogList items={v.events.map((e) => ({ at: e.at, byName: e.byName, labelAr: t(`ops.vehicles.event.${e.type}`, { defaultValue: e.type }), note: [e.from && e.to ? `${e.from} ← ${e.to}` : e.to ?? '', e.note].filter(Boolean).join(' — ') }))} />
        </Card>
      </div>
      {booking && <BookDialog vehicleId={v._id} onClose={() => setBooking(false)} />}
      {status && (
        <Dialog open onClose={() => setStatus(null)} title={t(`ops.vehicles.to.${status}`)}>
          <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), setS.mutate())}>
            <Field label={t('ops.job.reason')} required={status !== 'available'}>
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            {setS.isError && <Alert kind="error">{errorMessage(setS.error)}</Alert>}
            <FormActions>
              <Button type="submit" disabled={setS.isPending}>
                {t('actions.confirm')}
              </Button>
            </FormActions>
          </form>
        </Dialog>
      )}
    </>
  );
}

/** A booking for a time window, optionally for a visit (the visit page books with its own times). */
export function BookDialog({ vehicleId, visitId, defaultFrom, defaultTo, onClose }: { vehicleId?: string; visitId?: string; defaultFrom?: string; defaultTo?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const meta = useOpsMeta();
  const vehicles = useQuery({ queryKey: ['ops', 'vehicles', ''], queryFn: () => get<{ items: VehicleCard[] }>('/ops/vehicles'), enabled: !vehicleId });
  const [vid, setVid] = useState(vehicleId ?? '');
  const [from, setFrom] = useState(defaultFrom ?? '');
  const [to, setTo] = useState(defaultTo ?? '');
  const [driver, setDriver] = useState('');
  const m = useMutation({ mutationFn: () => post('/ops/vehicles/bookings', { vehicleId: vid, from: localInputToIso(from), to: localInputToIso(to), ...(visitId ? { visitId } : {}), ...(driver ? { driverUserId: driver } : {}) }), onSuccess: () => (qc.invalidateQueries({ queryKey: ['ops'] }), onClose()) });
  return (
    <Dialog open onClose={onClose} title={t('ops.vehicles.book')}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        {!vehicleId && (
          <Field label={t('ops.vehicles.plate')} required>
            <Select value={vid} onChange={(e) => setVid(e.target.value)}>
              <option value="">—</option>
              {vehicles.data?.items
                .filter((v) => v.status === 'available' || v.status === 'on_mission')
                .map((v) => (
                  <option key={v._id} value={v._id}>
                    {`${v.plate} — ${v.typeLabel} — ${v.statusAr}`}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t('ops.vehicles.from')} required>
            <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label={t('ops.vehicles.until')} required>
            <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <Field label={t('ops.vehicles.driver')}>
          <Select value={driver} onChange={(e) => setDriver(e.target.value)}>
            <option value="">—</option>
            {meta.data?.people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
              </option>
            ))}
          </Select>
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending || !vid || !from || !to}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

interface Availability {
  containers: { region: string; available: number; inCity: number; enough: boolean; byCity: { city: string; count: number }[]; otherRegions: { region: string; count: number; nearestKm: number | null }[] };
  vehicles: { inRegion: VehicleCard[]; otherRegions: VehicleCard[]; enough: boolean };
}
/** «تحديد التوفر حسب المنطقة» [OPS §2.3 رابعاً]. */
export function AvailabilityPage() {
  const { t } = useTranslation();
  const meta = useOpsMeta();
  const types = useQuery({ queryKey: ['ops', 'containers', 'types'], queryFn: () => get<{ types: string[] }>('/ops/containers?limit=1') });
  const [f, setF] = useState({ region: '', city: '', address: '', typeLabel: '', count: '1', vehicleType: '', at: '' });
  const [run, setRun] = useState<typeof f | null>(null);
  const q = useQuery({ queryKey: ['ops', 'availability', run], queryFn: () => get<Availability>(`/ops/availability${query({ ...run!, at: run!.at ? localInputToIso(run!.at) : undefined })}`), enabled: !!run?.region });
  return (
    <>
      <PageHeader title={t('ops.availability.title')} subtitle={t('ops.availability.subtitle')} />
      <Card>
        <form className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => (e.preventDefault(), setRun({ ...f }))}>
          <Field label={t('ops.availability.region')} required>
            <Select value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })}>
              <option value="">—</option>
              {meta.data?.regions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('ops.availability.city')}>
            <Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
          </Field>
          <Field label={t('ops.availability.address')}>
            <Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
          </Field>
          <Field label={t('ops.availability.type')}>
            <Select value={f.typeLabel} onChange={(e) => setF({ ...f, typeLabel: e.target.value })}>
              <option value="">{t('ops.containers.allTypes')}</option>
              {types.data?.types.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('ops.availability.count')}>
            <Input type="number" dir="ltr" min="1" value={f.count} onChange={(e) => setF({ ...f, count: e.target.value })} />
          </Field>
          <Field label={t('ops.availability.vehicleType')}>
            <Input value={f.vehicleType} onChange={(e) => setF({ ...f, vehicleType: e.target.value })} />
          </Field>
          <Field label={t('ops.availability.at')}>
            <Input type="datetime-local" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} />
          </Field>
          <div className="flex items-end">
            <Button type="submit" disabled={!f.region}>
              {t('ops.availability.search')}
            </Button>
          </div>
        </form>
      </Card>
      {q.isError && <QueryError error={q.error} />}
      {q.data && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title={t('ops.availability.containersIn')}>
            <div className="text-2xl font-bold tabular">{q.data.containers.available}</div>
            <Badge tone={q.data.containers.enough ? 'green' : 'red'}>{q.data.containers.enough ? t('ops.availability.enough') : t('ops.availability.notEnough')}</Badge>
            <ul className="mt-2 text-sm">
              {q.data.containers.byCity.map((c) => (
                <li key={c.city}>{`${c.city || '—'}: ${c.count}`}</li>
              ))}
            </ul>
            <h3 className="mt-3 text-sm font-semibold">{t('ops.availability.otherRegions')}</h3>
            <ul className="text-sm">
              {q.data.containers.otherRegions.map((o) => (
                <li key={o.region}>{`${o.region || '—'}: ${o.count}${o.nearestKm != null ? ` — ${t('ops.availability.km', { n: o.nearestKm })}` : ''}`}</li>
              ))}
            </ul>
          </Card>
          <Card title={t('ops.availability.vehiclesIn')}>
            <ul className="text-sm">
              {q.data.vehicles.inRegion.map((v) => (
                <li key={v._id}>
                  <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/ops/vehicles/${v._id}`}>{`${v.plate} — ${v.typeLabel}`}</Link>
                </li>
              ))}
            </ul>
            <h3 className="mt-3 text-sm font-semibold">{t('ops.availability.vehiclesOther')}</h3>
            <ul className="text-sm">
              {/* OR8 (Q42 (b)): the type of every vehicle the search returns, in the other regions too. */}
              {q.data.vehicles.otherRegions.map((v) => (
                <li key={v._id}>
                  <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/ops/vehicles/${v._id}`}>{[v.plate, v.typeLabel, v.homeRegion || t('ops.vehicles.noRegion')].join(' — ')}</Link>
                  {v.km != null && ` — ${t('ops.availability.km', { n: v.km })}`}
                </li>
              ))}
            </ul>
          </Card>
          <p className="text-xs text-slate-500 lg:col-span-2">{t('ops.availability.moveHint')}</p>
        </div>
      )}
    </>
  );
}

/** «صفحة إدارة توصيل الحاويات» [OPS §2.3 خامساً, §8.3]. */
export function DeliveriesPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['ops', 'deliveries'], queryFn: () => get<{ items: { sourceType: string; sourceId: string; number: string; serviceAr: string; beneficiaryName: string; region: string; city: string; stateAr: string; reserved: number; delivered: number; returnDue: number }[] }>('/ops/deliveries') });
  return (
    <>
      <PageHeader title={t('ops.deliveries.title')} subtitle={t('ops.deliveries.subtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('ops.deliveries.empty')} />
      ) : (
        <Table primary={[0, 2, 4, 6, 7]} head={[t('ops.jobs.number'), t('ops.jobs.service'), t('ops.jobs.beneficiary'), t('ops.jobs.region'), t('ops.jobs.state'), t('ops.deliveries.reserved'), t('ops.deliveries.delivered'), t('ops.deliveries.returnDue')]}>
          {q.data.items.map((j) => (
            <tr key={j.sourceId}>
              <Td>
                <Link className="font-mono text-brand-700 hover:underline" dir="ltr" to={jobPath(j)}>
                  {j.number}
                </Link>
              </Td>
              <Td>{j.serviceAr}</Td>
              <Td>{j.beneficiaryName}</Td>
              <Td>{[j.region, j.city].filter(Boolean).join(' — ')}</Td>
              <Td>{j.stateAr}</Td>
              <Td>{j.reserved}</Td>
              <Td>{j.delivered}</Td>
              <Td>{j.returnDue ? <Badge tone="red">{j.returnDue}</Badge> : 0}</Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
