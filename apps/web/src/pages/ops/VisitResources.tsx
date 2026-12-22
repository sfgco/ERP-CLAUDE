import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_BOOKING_STATE_AR, type OpsBookingState } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { isoToLocalInput } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, Field, FormActions, Input, Select, cx } from '@/shared/ui';
import { useOpsMeta } from './_data';
import { TAP } from './_ui';
import { CONTAINER_TONE, type ContainerCard } from './ContainersPages';
import { BookDialog } from './VehiclesPages';

interface VisitRef {
  _id: string;
  type: string;
  state: string;
  sourceId: string;
  scheduledStart: string;
  scheduledEnd: string;
  vehicle: { vehicleId: string; plate: string; typeLabel: string; from: string; to: string; state: string } | null;
  can: { work: boolean; reschedule: boolean; cancel: boolean };
}

/**
 * The containers and the vehicle of a visit [OPS §2.3 خامساً 3–8]: the desk reserves containers and books a vehicle;
 * finishing a «تسليم» visit delivers what was reserved; on a «استلام» visit the people assigned recover containers held
 * by the beneficiary, with their condition and the new storage place.
 */
export function VisitResources({ v }: { v: VisitRef }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const meta = useOpsMeta();
  const desk = !!meta.data?.desk;
  const open = ['scheduled', 'confirmed', 'in_progress', 'postponed'].includes(v.state);
  const reserved = useQuery({ queryKey: ['ops', 'containers', 'visit', v._id], queryFn: () => get<{ items: ContainerCard[] }>(`/ops/containers?visitId=${v._id}`) });
  const held = useQuery({ queryKey: ['ops', 'containers', 'held', v.sourceId], queryFn: () => get<{ items: ContainerCard[] }>(`/ops/containers?sourceId=${v.sourceId}&status=delivered`), enabled: v.type === 'receive' });
  const [dialog, setDialog] = useState<'reserve' | 'recover' | 'book' | null>(null);
  return (
    <Card title={t('ops.visits.resources')}>
      {v.vehicle && (
        <p className="mb-2 text-sm">
          <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/ops/vehicles/${v.vehicle.vehicleId}`}>{`${v.vehicle.plate} — ${v.vehicle.typeLabel}`}</Link>
          {` — ${formatDateTime(v.vehicle.from)} — ${formatDateTime(v.vehicle.to)} `}
          <Badge tone="slate">{OPS_BOOKING_STATE_AR[v.vehicle.state as OpsBookingState]}</Badge>
        </p>
      )}
      <ul className="space-y-1 text-sm">
        {reserved.data?.items.map((c) => (
          <li key={c._id}>
            <Link className={cx('font-mono text-brand-700 hover:underline', TAP)} dir="ltr" to={`/ops/containers/${c._id}`}>
              {c.number}
            </Link>{' '}
            — {c.typeLabel} <Badge tone={CONTAINER_TONE[c.status] ?? 'slate'}>{c.statusAr}</Badge>
          </li>
        ))}
        {v.type === 'receive' &&
          held.data?.items.map((c) => (
            <li key={c._id}>
              <span className="font-mono" dir="ltr">
                {c.number}
              </span>{' '}
              — {t('ops.containers.atHolder')}
            </li>
          ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        {desk && open && v.type === 'deliver' && (
          <Button variant="secondary" onClick={() => setDialog('reserve')}>
            {t('ops.containers.reserve')}
          </Button>
        )}
        {v.can.work && v.type === 'receive' && !!held.data?.items.length && (
          <Button variant="secondary" onClick={() => setDialog('recover')}>
            {t('ops.containers.recover')}
          </Button>
        )}
        {desk && open && !v.vehicle && (
          <Button variant="secondary" onClick={() => setDialog('book')}>
            {t('ops.vehicles.book')}
          </Button>
        )}
      </div>
      {dialog === 'reserve' && <PickContainers visitId={v._id} kind="reserved" candidatesUrl="/ops/containers?status=available&limit=300" onClose={() => setDialog(null)} />}
      {dialog === 'recover' && <PickContainers visitId={v._id} kind="recovered" candidates={held.data?.items ?? []} onClose={() => setDialog(null)} />}
      {dialog === 'book' && <BookDialog visitId={v._id} defaultFrom={isoToLocalInput(v.scheduledStart)} defaultTo={isoToLocalInput(v.scheduledEnd)} onClose={() => setDialog(null)} />}
    </Card>
  );
}

function PickContainers({ visitId, kind, candidatesUrl, candidates, onClose }: { visitId: string; kind: 'reserved' | 'recovered'; candidatesUrl?: string; candidates?: ContainerCard[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const meta = useOpsMeta();
  const list = useQuery({ queryKey: ['ops', 'containers', 'pick', candidatesUrl], queryFn: () => get<{ items: ContainerCard[] }>(candidatesUrl!), enabled: !!candidatesUrl });
  const items = candidates ?? list.data?.items ?? [];
  const [picked, setPicked] = useState<string[]>([]);
  const [condition, setCondition] = useState('');
  const [region, setRegion] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const m = useMutation({
    mutationFn: () => post('/ops/containers/move', { kind, visitId, containerIds: picked, ...(kind === 'recovered' ? { condition, region, ...(city ? { city } : {}), ...(address ? { address } : {}) } : {}) }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ['ops'] }), onClose()),
  });
  return (
    <Dialog open onClose={onClose} title={kind === 'reserved' ? t('ops.containers.reserve') : t('ops.containers.recover')}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {items.map((c) => (
            <label key={c._id} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={picked.includes(c._id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c._id] : picked.filter((x) => x !== c._id))} />
              <span className="font-mono" dir="ltr">
                {c.number}
              </span>
              — {c.typeLabel} — {[c.location.region, c.location.city].filter(Boolean).join(' — ')}
            </label>
          ))}
        </div>
        {kind === 'recovered' && (
          <>
            <Field label={t('ops.containers.condition')} required>
              <Input value={condition} onChange={(e) => setCondition(e.target.value)} />
            </Field>
            <Field label={t('ops.containers.storage')} required>
              <Select value={region} onChange={(e) => setRegion(e.target.value)}>
                <option value="">—</option>
                {meta.data?.regions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Input placeholder={t('ops.jobs.city')} value={city} onChange={(e) => setCity(e.target.value)} />
              <Input placeholder={t('ops.job.address')} value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
          </>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending || !picked.length}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
