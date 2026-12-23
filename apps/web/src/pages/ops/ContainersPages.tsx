import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_CONTAINER_STATUSES, OPS_CONTAINER_STATUS_AR } from '@eayni/shared';
import { api as apiFetch, get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount, cx } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { PageLink } from '@/shared/layout/guards';
import { PhotoThumbs } from '@/shared/ui/PhotoThumbs';
import { mapsLink, query, useOpsMeta, type Tone } from './_data';
import { FILTER_CARD, FilesInput, Row, Stat, TAP, TAP_BOX, type Picked } from './_ui';

/**
 * «قاعدة بيانات لمخزون الحاويات وأنواعها ومواقعها» [OPS §2.3 ثانياً, §8.4; DECISIONS §28 Q3, Q9]: the registry, a
 * container and its movements, the starting stock, receipts from suppliers, QR labels and the scanner.
 */
export const CONTAINER_TONE: Record<string, Tone> = { available: 'green', reserved: 'blue', delivered: 'brand', maintenance: 'amber', unfit: 'red' };

interface Place {
  region: string;
  city: string;
  address: string;
  lat: number | null;
  lng: number | null;
  siteId: string | null;
}
export interface ContainerCard {
  _id: string;
  number: string;
  typeLabel: string;
  size: string;
  capacity: { value: number; unit: string } | null;
  status: string;
  statusAr: string;
  location: Place;
  holder: { name: string; sourceType: string | null; sourceId: string | null; sourceNumber: string } | null;
  reservedFor: { visitId: string; sourceNumber: string } | null;
  deliveredAt: string | null;
  expectedReturnAt: string | null;
  returnedAt: string | null;
  returnDue: boolean;
  conditionNote: string;
}
interface Counts {
  byStatus: Record<string, number>;
  byType: ({ typeLabel: string } & Record<string, number>)[];
  byRegion: ({ region: string } & Record<string, number>)[];
}
interface ListResult {
  items: ContainerCard[];
  total: number;
  counts: Counts | null;
  types: string[];
  can: { add: boolean; move: boolean; unfit: boolean };
}

export function ContainersPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = useOpsMeta();
  const [sp, setSp] = useSearchParams();
  const f = { status: sp.get('status') ?? '', typeLabel: sp.get('typeLabel') ?? '', region: sp.get('region') ?? '', q: sp.get('q') ?? '', returnDue: sp.get('returnDue') ?? '', inUse: sp.get('inUse') ?? '', noPhoto: sp.get('noPhoto') ?? '' };
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const q = useQuery({ queryKey: ['ops', 'containers', f], queryFn: () => get<ListResult>(`/ops/containers${query({ ...f, limit: 300 })}`) });
  const [dialog, setDialog] = useState<'add' | 'import' | 'receive' | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const nav = useNavigate();
  const d = q.data;
  return (
    <>
      <PageHeader
        title={t('ops.containers.title')}
        subtitle={t('ops.containers.subtitle')}
        actions={
          d && (
            <>
              {d.can.add && <Button onClick={() => setDialog('add')}>{t('ops.containers.add')}</Button>}
              {d.can.add && <Button variant="secondary" onClick={() => setDialog('import')}>{t('ops.containers.import')}</Button>}
              {d.can.move && <Button variant="secondary" onClick={() => setDialog('receive')}>{t('ops.containers.receive')}</Button>}
              {d.can.move && picked.length > 0 && <Button variant="secondary" onClick={() => nav(`/ops/containers/labels?ids=${picked.join(',')}`)}>{`${t('ops.containers.labels')} (${picked.length})`}</Button>}
            </>
          )
        }
      />
      {d?.counts && (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {OPS_CONTAINER_STATUSES.map((s) => (
            <button key={s} type="button" onClick={() => set('status', f.status === s ? '' : s)} className="text-start">
              <Stat label={OPS_CONTAINER_STATUS_AR[s]} value={d.counts!.byStatus[s] ?? 0} />
            </button>
          ))}
        </div>
      )}
      {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M2]; from `md` up the card as it was. */}
      <Card className={FILTER_CARD}>
        <FilterBar active={activeFilterCount(f)} onClear={() => setSp(new URLSearchParams(), { replace: true })}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Input placeholder={t('ops.containers.number')} value={f.q} onChange={(e) => set('q', e.target.value)} />
            <Select value={f.typeLabel} onChange={(e) => set('typeLabel', e.target.value)} aria-label={t('ops.containers.type')}>
              <option value="">{t('ops.containers.allTypes')}</option>
              {d?.types.map((x) => (
                <option key={x} value={x}>
                  {x}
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
            <label className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
              <input type="checkbox" checked={f.returnDue === 'true'} onChange={(e) => set('returnDue', e.target.checked ? 'true' : '')} />
              {t('ops.containers.onlyReturnDue')}
            </label>
            <label className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
              <input type="checkbox" checked={f.inUse === 'true'} onChange={(e) => set('inUse', e.target.checked ? 'true' : '')} />
              {t('ops.containers.onlyInUse')}
            </label>
            {/* OR10 (Q44 (b)): the containers still without a photo. */}
            <label className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
              <input type="checkbox" checked={f.noPhoto === 'true'} onChange={(e) => set('noPhoto', e.target.checked ? 'true' : '')} />
              {t('ops.containers.noPhoto')}
            </label>
          </div>
        </FilterBar>
      </Card>
      <div className="mt-4">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !d ? (
          <Spinner />
        ) : !d.items.length ? (
          <EmptyState title={t('ops.containers.empty')} />
        ) : (
          <Table head={['', t('ops.containers.number'), t('ops.containers.type'), t('ops.containers.status'), t('ops.containers.location'), t('ops.containers.holder'), t('ops.containers.expectedReturnAt')]}>
            {d.items.map((c) => (
              <tr key={c._id}>
                <Td>
                  {/* A 44px label on a phone (DECISIONS §46 M2); from `md` up the box as it was. */}
                  <label className={TAP_BOX}>
                    <input type="checkbox" aria-label={c.number} checked={picked.includes(c._id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c._id] : picked.filter((x) => x !== c._id))} />
                  </label>
                </Td>
                <Td>
                  <Link to={`/ops/containers/${c._id}`} className="font-mono text-brand-700 hover:underline" dir="ltr">
                    {c.number}
                  </Link>
                </Td>
                <Td>{c.typeLabel}</Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <Badge tone={CONTAINER_TONE[c.status] ?? 'slate'}>{c.statusAr}</Badge>
                    {c.returnDue && <Badge tone="red">{t('ops.containers.returnDue')}</Badge>}
                  </span>
                </Td>
                <Td>{[c.location.region, c.location.city, c.location.address].filter(Boolean).join(' — ')}</Td>
                <Td>{c.holder ? `${c.holder.name} — ${c.holder.sourceNumber}` : c.reservedFor ? `${t('ops.containers.reserved')}: ${c.reservedFor.sourceNumber}` : '—'}</Td>
                <Td>{c.expectedReturnAt ? formatDate(c.expectedReturnAt) : '—'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      {dialog === 'add' && d && <AddDialog types={d.types} onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} />}
      {dialog === 'receive' && d && <ReceiveDialog types={d.types} onClose={() => setDialog(null)} />}
    </>
  );
}

/** The place picker: a site of the org chart, or a region / city / address typed. */
function PlaceFields({ value, onChange }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const meta = useOpsMeta();
  const cities = meta.data?.cities[value.region ?? ''] ?? [];
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      <Field label={t('ops.jobs.region')}>
        <Select value={value.region ?? ''} onChange={(e) => onChange({ ...value, region: e.target.value })}>
          <option value="">—</option>
          {meta.data?.regions.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('ops.jobs.city')}>
        {cities.length ? (
          <Select value={value.city ?? ''} onChange={(e) => onChange({ ...value, city: e.target.value })}>
            <option value="">—</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        ) : (
          <Input value={value.city ?? ''} onChange={(e) => onChange({ ...value, city: e.target.value })} />
        )}
      </Field>
      <Field label={t('ops.job.address')}>
        <Input value={value.address ?? ''} onChange={(e) => onChange({ ...value, address: e.target.value })} />
      </Field>
    </div>
  );
}
const placeBody = (p: Record<string, string>) => Object.fromEntries(Object.entries(p).filter(([, v]) => v));

function AddDialog({ types, onClose }: { types: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({ number: '', typeLabel: types[0] ?? '', size: '', cap: '', unit: t('ops.units.liter'), status: 'available', conditionNote: '' });
  const [place, setPlace] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Picked[]>([]);
  const m = useMutation({
    mutationFn: () => post('/ops/containers', { ...(form.number ? { number: form.number } : {}), typeLabel: form.typeLabel, ...(form.size ? { size: form.size } : {}), ...(form.cap ? { capacity: { value: Number(form.cap), unit: form.unit } } : {}), status: form.status, ...(form.conditionNote ? { conditionNote: form.conditionNote } : {}), ...placeBody(place), photoIds: photos.map((p) => p.attachmentId) }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ['ops', 'containers'] }), onClose()),
  });
  return (
    <Dialog open onClose={onClose} title={t('ops.containers.add')}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        <Field label={t('ops.containers.number')} hint={t('ops.containers.numberHint')}>
          <Input dir="ltr" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} />
        </Field>
        <Field label={t('ops.containers.type')} required>
          <Select value={form.typeLabel} onChange={(e) => setForm({ ...form, typeLabel: e.target.value })}>
            {types.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label={t('ops.containers.size')}>
            <Input value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })} />
          </Field>
          <Field label={t('ops.containers.capacity')}>
            <Input type="number" dir="ltr" value={form.cap} onChange={(e) => setForm({ ...form, cap: e.target.value })} />
          </Field>
          <Field label={t('ops.containers.unit')}>
            <Input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
          </Field>
        </div>
        <PlaceFields value={place} onChange={setPlace} />
        <Field label={t('ops.containers.status')}>
          <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            {(['available', 'maintenance', 'unfit'] as const).map((s) => (
              <option key={s} value={s}>
                {OPS_CONTAINER_STATUS_AR[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('ops.containers.condition')}>
          <Textarea rows={2} value={form.conditionNote} onChange={(e) => setForm({ ...form, conditionNote: e.target.value })} />
        </Field>
        <FilesInput files={photos} onChange={setPhotos} label={t('ops.containers.photos')} camera />
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [b64, setB64] = useState('');
  const [result, setResult] = useState<{ rows: number; valid: number; imported: number; errors: { row: number; errors: string[] }[] } | null>(null);
  const m = useMutation({
    mutationFn: (dryRun: boolean) => post<NonNullable<typeof result>>('/ops/containers/import', { fileBase64: b64, dryRun }),
    onSuccess: (r) => {
      setResult(r);
      if (r.imported) qc.invalidateQueries({ queryKey: ['ops', 'containers'] });
    },
  });
  const pick = async (file?: File) => {
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    setB64(btoa(s));
    setResult(null);
  };
  const template = async () => {
    const res = await apiFetch<Response>('/ops/containers/import/template', { raw: true });
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'containers-template.xlsx';
    a.click();
  };
  return (
    <Dialog open onClose={onClose} title={t('ops.containers.import')}>
      <div className="space-y-3">
        <Button variant="secondary" onClick={template}>
          {t('ops.containers.import_.template')}
        </Button>
        <Field label={t('ops.containers.import_.file')}>
          <input type="file" accept=".xlsx" onChange={(e) => pick(e.target.files?.[0])} />
        </Field>
        {result && (
          <Alert kind={result.errors.length ? 'warning' : 'success'}>
            {`${t('ops.containers.import_.rows', { n: result.rows })} — ${t('ops.containers.import_.valid', { n: result.valid })}${result.imported ? ` — ${t('ops.containers.import_.done', { n: result.imported })}` : ''}`}
            <ul className="mt-1 list-disc ps-5">
              {result.errors.map((e) => (
                <li key={e.row}>{`${t('ops.containers.import_.row', { n: e.row })}: ${e.errors.join(t('ops.common.sep'))}`}</li>
              ))}
            </ul>
          </Alert>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button variant="secondary" disabled={!b64 || m.isPending} onClick={() => m.mutate(true)}>
            {t('ops.containers.import_.check')}
          </Button>
          <Button disabled={!b64 || m.isPending || !result || result.errors.length > 0 || result.imported > 0} onClick={() => m.mutate(false)}>
            {t('ops.containers.import_.run')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function ReceiveDialog({ types, onClose }: { types: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ supplierName: '', typeLabel: types[0] ?? '', count: '1', numbers: '', size: '', receivedAt: riyadhToday(), notes: '' });
  const [place, setPlace] = useState<Record<string, string>>({});
  const [doc, setDoc] = useState<Picked[]>([]);
  // P3 [DECISIONS §31 Q18]: containers ordered by Procurement arrive on their purchase-order line.
  const orders = useQuery({ queryKey: ['ops', 'registryOrders'], queryFn: () => get<{ items: RegistryOrder[] }>('/ops/containers/receive/orders') });
  const [line, setLine] = useState('');
  const picked = (orders.data?.items ?? []).flatMap((o) => o.lines.map((l) => ({ ...l, orderId: o.orderId, number: o.number, supplierName: o.supplierName }))).find((l) => l.lineId === line);
  const m = useMutation({
    mutationFn: () => {
      const numbers = form.numbers.split('\n').map((x) => x.trim()).filter(Boolean);
      return post<{ numbers: string[] }>('/ops/containers/receive', { ...(picked ? { order: { orderId: picked.orderId, lineId: picked.lineId } } : { supplierName: form.supplierName }), documentAttachmentId: doc[0]?.attachmentId, typeLabel: form.typeLabel, count: Number(form.count), ...(numbers.length ? { numbers } : {}), ...(form.size ? { size: form.size } : {}), receivedAt: form.receivedAt, ...(form.notes ? { notes: form.notes } : {}), ...placeBody(place) });
    },
    onSuccess: (r) => (qc.invalidateQueries({ queryKey: ['ops'] }), toast(r.numbers.join(t('ops.common.sep'))), onClose()),
  });
  return (
    <Dialog open onClose={onClose} title={t('ops.containers.receive')}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        {(orders.data?.items.length ?? 0) > 0 && (
          <Field label={t('ops.containers.receive_.order')} hint={t('ops.containers.receive_.orderHint')}>
            <Select
              value={line}
              onChange={(e) => {
                setLine(e.target.value);
                const next = (orders.data?.items ?? []).flatMap((o) => o.lines).find((l) => l.lineId === e.target.value);
                if (next) setForm({ ...form, typeLabel: next.registryType, count: String(next.remaining) });
              }}
            >
              <option value="">{t('ops.containers.receive_.noOrder')}</option>
              {orders.data!.items.flatMap((o) =>
                o.lines.map((l) => (
                  <option key={l.lineId} value={l.lineId}>
                    {`${o.number} — ${o.supplierName} — ${l.description} (${l.remaining})`}
                  </option>
                )),
              )}
            </Select>
          </Field>
        )}
        {!picked && (
          <Field label={t('ops.containers.receive_.supplier')} required>
            <Input value={form.supplierName} onChange={(e) => setForm({ ...form, supplierName: e.target.value })} />
          </Field>
        )}
        <Field label={t('ops.containers.receive_.document')} required>
          <FilesInput files={doc} onChange={setDoc} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('ops.containers.type')} required>
            <Select value={form.typeLabel} disabled={!!picked} onChange={(e) => setForm({ ...form, typeLabel: e.target.value })}>
              {types.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('ops.containers.receive_.count')} required>
            <Input type="number" dir="ltr" min="1" value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} />
          </Field>
        </div>
        <Field label={t('ops.containers.receive_.numbers')}>
          <Textarea rows={2} dir="ltr" value={form.numbers} onChange={(e) => setForm({ ...form, numbers: e.target.value })} />
        </Field>
        <Field label={t('ops.containers.receive_.receivedAt')} required>
          <DateInput value={form.receivedAt} onChange={(e) => setForm({ ...form, receivedAt: e.target.value })} />
        </Field>
        <PlaceFields value={place} onChange={setPlace} />
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending || !doc.length || (!form.supplierName && !picked)}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

interface RegistryOrder {
  orderId: string;
  number: string;
  sourceNumber: string;
  supplierName: string;
  expectedDeliveryDate: string;
  lines: { lineId: string; description: string; registryType: string; quantity: number; remaining: number }[];
}

interface ContainerFull extends ContainerCard {
  qrUrl: string;
  qrSvg: string;
  photoIds: string[];
  movements: { _id: string; kind: string; kindAr: string; fromStatusAr: string; toStatusAr: string; to: Place | null; holderName: string; condition: string; reason: string; supplierName: string; visitId: string | null; byName: string; at: string }[];
  can: { edit: boolean; move: boolean; unfit: boolean; photos?: boolean };
}

/** «إضافة صور» (OR10; Q44 (b)): the desk adds photos to the container's record; nothing is replaced or removed. */
function AddContainerPhotos({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [files, setFiles] = useState<Picked[]>([]);
  const m = useMutation({
    mutationFn: () => post(`/ops/containers/${id}/photos`, { attachmentIds: files.map((f) => f.attachmentId) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ops'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title={t('ops.containers.addPhotos')}>
      <div className="space-y-3">
        <FilesInput files={files} onChange={setFiles} label={t('ops.visits.takePhoto')} camera />
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Button disabled={!files.length || m.isPending} onClick={() => m.mutate()}>
          {t('actions.save')}
        </Button>
      </div>
    </Dialog>
  );
}

export function ContainerPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['ops', 'container', id], queryFn: () => get<ContainerFull>(`/ops/containers/${id}`) });
  const [move, setMove] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const c = q.data;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!c) return <Spinner />;
  const map = mapsLink(c.location.lat, c.location.lng);
  const moves: Record<string, string[]> = { available: ['moved', 'to_maintenance', 'unfit'], reserved: ['released', 'moved', 'to_maintenance', 'unfit'], maintenance: ['from_maintenance', 'moved', 'unfit'], unfit: ['moved'], delivered: [] };
  return (
    <>
      <PageHeader title={c.number} subtitle={c.typeLabel} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={CONTAINER_TONE[c.status] ?? 'slate'}>{c.statusAr}</Badge>
              {c.returnDue && <Badge tone="red">{t('ops.containers.returnDue')}</Badge>}
            </div>
            {c.can.move && (
              <div className="mt-3 flex flex-wrap gap-2">
                {(moves[c.status] ?? [])
                  .filter((k) => k !== 'unfit' || c.can.unfit)
                  .map((k) => (
                    <Button key={k} variant="secondary" onClick={() => setMove(k)}>
                      {t(`ops.containers.move.${k}`)}
                    </Button>
                  ))}
              </div>
            )}
          </Card>
          <Card title={t('ops.visits.data')}>
            <Row label={t('ops.containers.size')}>{c.size || '—'}</Row>
            <Row label={t('ops.containers.capacity')}>{c.capacity ? `${c.capacity.value} ${c.capacity.unit}` : '—'}</Row>
            <Row label={t('ops.containers.location')}>{[c.location.region, c.location.city, c.location.address].filter(Boolean).join(' — ') || '—'}</Row>
            {map && (
              <a href={map} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
                {t('ops.job.openMaps')}
              </a>
            )}
            <Row label={t('ops.containers.holder')}>
              {c.holder ? (
                c.holder.sourceType && c.holder.sourceId ? (
                  // QA-c OPS-2 [OPS §7]: the request opens for Operations' readers; field staff read the holder's name.
                  <PageLink className={cx('text-brand-700 hover:underline', TAP)} to={`/ops/requests/${c.holder.sourceType}/${c.holder.sourceId}`}>{`${c.holder.name} — ${c.holder.sourceNumber}`}</PageLink>
                ) : (
                  c.holder.name
                )
              ) : (
                '—'
              )}
            </Row>
            {c.reservedFor && (
              <Row label={t('ops.containers.reserved')}>
                <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/ops/visits/${c.reservedFor.visitId}`}>
                  {c.reservedFor.sourceNumber}
                </Link>
              </Row>
            )}
            <Row label={t('ops.containers.deliveredAt')}>{c.deliveredAt ? formatDate(c.deliveredAt) : '—'}</Row>
            <Row label={t('ops.containers.expectedReturnAt')}>{c.expectedReturnAt ? formatDate(c.expectedReturnAt) : '—'}</Row>
            <Row label={t('ops.containers.returnedAt')}>{c.returnedAt ? formatDate(c.returnedAt) : '—'}</Row>
            <Row label={t('ops.containers.condition')}>{c.conditionNote || '—'}</Row>
            <div className="mt-2 space-y-2">
              <div className="text-xs text-slate-500">{t('ops.containers.photos')}</div>
              {c.photoIds.length ? <PhotoThumbs ids={c.photoIds} /> : <p className="text-xs text-slate-400">{t('ops.containers.noPhotoYet')}</p>}
              {c.can.photos && (
                <Button variant="secondary" onClick={() => setAdding(true)}>
                  {t('ops.containers.addPhotos')}
                </Button>
              )}
            </div>
            {adding && <AddContainerPhotos id={c._id} onClose={() => setAdding(false)} />}
          </Card>
          <Card title={t('ops.containers.movements')}>
            <ol className="space-y-2 text-sm">
              {c.movements.map((m) => (
                <li key={m._id} className="border-s-2 border-slate-200 ps-3">
                  <div className="font-medium">{`${m.kindAr}${m.toStatusAr ? ` — ${m.toStatusAr}` : ''}`}</div>
                  <div className="text-xs text-slate-500">{`${m.byName} — ${formatDateTime(m.at)}`}</div>
                  <div className="text-slate-700">{[m.holderName, m.to ? [m.to.region, m.to.city, m.to.address].filter(Boolean).join(' — ') : '', m.condition, m.reason, m.supplierName].filter(Boolean).join(' — ')}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <Card title={t('ops.containers.qr')}>
          <QrImage svg={c.qrSvg} />
          <p className="mt-2 break-all text-xs text-slate-500" dir="ltr">
            {c.qrUrl}
          </p>
        </Card>
      </div>
      {move && <MoveDialog container={c} kind={move} onClose={() => setMove(null)} />}
    </>
  );
}

/** The QR as the API draws it (an SVG of the opaque URL only). */
export function QrImage({ svg }: { svg: string }) {
  return <div className="mx-auto w-40" aria-hidden dangerouslySetInnerHTML={{ __html: svg }} />;
}

function MoveDialog({ container, kind, onClose }: { container: ContainerFull; kind: string; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [place, setPlace] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [condition, setCondition] = useState('');
  const m = useMutation({
    mutationFn: () => post('/ops/containers/move', { kind, containerIds: [container._id], ...(reason ? { reason } : {}), ...(condition ? { condition } : {}), ...(kind === 'moved' ? placeBody(place) : {}) }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ['ops'] }), onClose()),
  });
  return (
    <Dialog open onClose={onClose} title={t(`ops.containers.move.${kind}`)}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        {kind === 'moved' && <PlaceFields value={place} onChange={setPlace} />}
        <Field label={t('ops.containers.condition')}>
          <Input value={condition} onChange={(e) => setCondition(e.target.value)} />
        </Field>
        <Field label={t('ops.job.reason')} required={kind === 'to_maintenance' || kind === 'unfit'}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

/** «طباعة ملصقات QR»: a printable sheet; the browser prints it (or saves it as PDF). */
export function LabelsPage() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const ids = (sp.get('ids') ?? '').split(',').filter(Boolean);
  const q = useQuery({ queryKey: ['ops', 'labels', ids], queryFn: () => post<{ items: { number: string; typeLabel: string; svg: string }[] }>('/ops/containers/labels', { ids }), enabled: ids.length > 0 });
  return (
    <>
      <PageHeader title={t('ops.containers.labels')} actions={<Button onClick={() => window.print()}>{t('ops.containers.labels')}</Button>} />
      {!q.data ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4">
          {q.data.items.map((l) => (
            <div key={l.number} className="break-inside-avoid rounded-lg border border-slate-300 p-2 text-center">
              {/* The SVG comes from our API (QR of an opaque URL only). */}
              <div className="mx-auto w-32" dangerouslySetInnerHTML={{ __html: l.svg }} />
              <div className="font-mono text-sm" dir="ltr">
                {l.number}
              </div>
              <div className="text-xs">{l.typeLabel}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** `/ops/c/:token` — what the QR code opens: the container card after login. */
export function QrLandingPage() {
  const { token = '' } = useParams();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['ops', 'qr-token', token], queryFn: () => get<{ id: string }>(`/ops/containers/by-token/${encodeURIComponent(token)}`) });
  useEffect(() => {
    if (q.data?.id) nav(`/ops/containers/${q.data.id}`, { replace: true });
  }, [q.data, nav]);
  return q.isError ? <QueryError error={q.error} /> : <Spinner />;
}

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
/** «مسح رمز حاوية»: the browser's barcode detector where the phone has one; the number typed otherwise. */
export function ScanPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [number, setNumber] = useState('');
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window;
  const open = (value: string) => {
    const tokenOrNumber = value.includes('/ops/c/') ? value.split('/ops/c/').pop()! : value.trim();
    if (tokenOrNumber) nav(`/ops/c/${encodeURIComponent(tokenOrNumber)}`);
  };
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (!video.current) return;
      video.current.srcObject = stream;
      await video.current.play();
      const Ctor = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
      const detector = new Ctor({ formats: ['qr_code'] });
      const tick = async () => {
        if (!video.current) return;
        const codes = await detector.detect(video.current).catch(() => []);
        if (codes[0]?.rawValue) {
          stream.getTracks().forEach((tr) => tr.stop());
          open(codes[0].rawValue);
        } else requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <>
      <PageHeader title={t('ops.scan.title')} subtitle={t('ops.scan.subtitle')} />
      <Card>
        {supported ? <Button onClick={start}>{t('ops.scan.start')}</Button> : <Alert kind="info">{t('ops.scan.unsupported')}</Alert>}
        <video ref={video} className="mt-3 w-full max-w-md rounded-lg" muted playsInline />
        {error && <Alert kind="error">{error}</Alert>}
        <form className="mt-3 flex gap-2" onSubmit={(e) => (e.preventDefault(), open(number))}>
          <Input dir="ltr" placeholder={t('ops.scan.number')} value={number} onChange={(e) => setNumber(e.target.value)} />
          <Button type="submit">{t('ops.scan.open')}</Button>
        </form>
      </Card>
    </>
  );
}

