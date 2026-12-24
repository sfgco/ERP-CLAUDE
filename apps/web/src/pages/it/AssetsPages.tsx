import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, patch, post, put } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FilterBar } from '@/shared/ui/FilterBar';
import { Segmented } from '@/shared/ui/Segmented';
import { useToast } from '@/shared/ui/Toast';
import { Row } from '../procurement/_ui';
import { query, itMoney, movementLine } from './_data';
import { FILTER_CARD, TAP, TAP_ROW } from './_ui';

/**
 * «الأجهزة والأصول التقنية» [IT §7.3; DECISIONS §32 Q11–Q16, Q21]: the register, the device's file (holder through HR's
 * custody, movements, maintenance, subscriptions), the devices received through Procurement and the subscriptions with
 * their budget on each device. The server decides who sees and does what; amounts are information (golden rule 5).
 */
export interface AssetsMeta {
  staff: boolean;
  manager: boolean;
  types: { code: string; labelAr: string; infra: boolean }[];
  statuses: { code: string; labelAr: string }[];
  branches: { _id: string; nameAr: string; sites: { _id: string; nameAr: string }[] }[];
  subscriptionKinds: string[];
  periods: { code: string; labelAr: string }[];
}
export const useAssetsMeta = () => useQuery({ queryKey: ['it', 'assets', 'meta'], queryFn: () => get<AssetsMeta>('/it/assets/meta'), staleTime: 60_000 });

interface AssetCard {
  _id: string;
  number: string;
  typeCode: string;
  typeAr: string;
  brand: string;
  model: string;
  serialNumber: string;
  status: 'working' | 'needs_maintenance' | 'damaged';
  statusAr: string;
  holderEmployeeId: string | null;
  holderName: string;
  holderSince: string | null;
  location: { branchId: string; siteId: string | null } | null;
  locationAr: string;
  receivedAt: string;
  warrantyStart: string | null;
  warrantyEnd: string | null;
  warranty: 'expired' | 'soon' | 'valid' | 'none';
  warrantyAr: string;
  costHalalas: number | null;
  costSource: 'procurement' | 'recorded' | null;
  source: { kind: string; orderNumber: string | null };
  retired: boolean;
  retiredAt: string | null;
  retiredReason: string | null;
}
interface AssetFull extends AssetCard {
  notes: string;
  movements: { kind: string; kindAr: string; from: Record<string, unknown> | null; to: Record<string, unknown> | null; note: string; byName: string; at: string }[];
  maintenance: { _id: string; kind: string; kindAr: string; day: string; description: string; byName: string; outcome: string; costHalalas: number | null; superseded: boolean; recordedByName: string; at: string }[];
  preventive: { intervalDays: number | null; lastDay: string | null; dueDay: string | null };
  subscriptions: { _id: string; nameAr: string; kind: string; periodAr: string; shareHalalas: number; costHalalas: number; renewalDate: string }[];
  tickets: { _id: string; number: string; subject: string; state: string }[];
  can: { edit: boolean; move: boolean; return: boolean; retire: boolean; cost: boolean };
}
interface AssetList {
  items: AssetCard[];
  total: number;
  page: number;
  limit: number;
  counts: { total: number; working: number; needs_maintenance: number; damaged: number; held: number; warrantyExpired: number };
}
const STATUS_TONE = { working: 'green', needs_maintenance: 'amber', damaged: 'red' } as const;
const toHalalas = (v: string) => (v.trim() ? Math.round(Number(v) * 100) : null);

function StatusBadges({ a }: { a: Pick<AssetCard, 'status' | 'statusAr' | 'warranty' | 'warrantyAr' | 'retired'> }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap gap-1">
      <Badge tone={STATUS_TONE[a.status]}>{a.statusAr}</Badge>
      {(a.warranty === 'expired' || a.warranty === 'soon') && <Badge tone={a.warranty === 'expired' ? 'slate' : 'amber'}>{a.warrantyAr}</Badge>}
      {a.retired && <Badge tone="slate">{t('it.assets.retired')}</Badge>}
    </span>
  );
}

const FILTERS = ['q', 'typeCode', 'status', 'branchId', 'holder', 'warranty', 'retired'] as const;

/** `/it/assets` — the register with its filters and counts. */
export function ItAssetsPage() {
  const { t } = useTranslation();
  const meta = useAssetsMeta();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const filters = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])) as Record<(typeof FILTERS)[number], string>;
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
    setPage(1);
  };
  const q = useQuery({ queryKey: ['it', 'assets', filters, page], queryFn: () => get<AssetList>(`/it/assets${query({ ...filters, page, limit: 25 })}`), enabled: meta.isSuccess });
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (meta.isLoading || !meta.data) return <Spinner />;
  const m = meta.data;
  const tiles: { key: string; label: string; n?: number; on: () => void; active: boolean }[] = q.data
    ? [
        { key: 'all', label: t('it.assets.count.total'), n: q.data.counts.total, on: () => set('status', ''), active: !filters.status },
        ...m.statuses.map((s) => ({ key: s.code, label: s.labelAr, n: q.data!.counts[s.code as 'working'], on: () => set('status', filters.status === s.code ? '' : s.code), active: filters.status === s.code })),
        { key: 'held', label: t('it.assets.count.held'), n: q.data.counts.held, on: () => set('holder', filters.holder === 'held' ? '' : 'held'), active: filters.holder === 'held' },
        { key: 'expired', label: t('it.assets.count.warrantyExpired'), n: q.data.counts.warrantyExpired, on: () => set('warranty', filters.warranty === 'expired' ? '' : 'expired'), active: filters.warranty === 'expired' },
      ]
    : [];
  return (
    <>
      <PageHeader
        title={t('it.assets.title')}
        subtitle={t('it.assets.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/it/assets/received">
              <Button variant="secondary">{t('it.assets.received.title')}</Button>
            </Link>
            {m.manager && (
              <Button variant="secondary" onClick={() => setImporting(true)}>
                {t('it.assets.import.title')}
              </Button>
            )}
            {m.staff && (
              <Link to="/it/assets/new">
                <Button>{t('it.assets.new')}</Button>
              </Link>
            )}
          </div>
        }
      />
      {!!tiles.length && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {tiles.map((x) => (
            <button key={x.key} type="button" onClick={x.on} className={`min-h-11 rounded-lg border px-3 py-2 text-start ${x.active ? 'border-brand-500 bg-brand-50' : 'border-slate-200 bg-white'}`}>
              <div className="text-xs text-slate-500">{x.label}</div>
              <div className="tabular text-lg font-semibold text-slate-900">{x.n ?? 0}</div>
            </button>
          ))}
        </div>
      )}
      {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M2, M7]; from `md` up the card as it was. */}
      <Card className={FILTER_CARD}>
        <FilterBar
          active={activeFilterCount(filters)}
          onClear={() => {
            setParams(new URLSearchParams(), { replace: true });
            setPage(1);
          }}
        >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <Input placeholder={t('it.assets.search')} value={filters.q} onChange={(e) => set('q', e.target.value)} />
          <Select value={filters.typeCode} onChange={(e) => set('typeCode', e.target.value)} aria-label={t('it.assets.fields.type')}>
            <option value="">{t('it.assets.allTypes')}</option>
            {m.types.map((x) => (
              <option key={x.code} value={x.code}>
                {x.labelAr}
              </option>
            ))}
          </Select>
          <Select value={filters.branchId} onChange={(e) => set('branchId', e.target.value)} aria-label={t('it.assets.fields.location')}>
            <option value="">{t('it.assets.allBranches')}</option>
            {m.branches.map((b) => (
              <option key={b._id} value={b._id}>
                {b.nameAr}
              </option>
            ))}
          </Select>
          <Select value={filters.holder} onChange={(e) => set('holder', e.target.value)} aria-label={t('it.assets.fields.holder')}>
            <option value="">{t('it.assets.anyHolder')}</option>
            <option value="held">{t('it.assets.held')}</option>
            <option value="free">{t('it.assets.free')}</option>
          </Select>
          <Select value={filters.warranty} onChange={(e) => set('warranty', e.target.value)} aria-label={t('it.assets.fields.warranty')}>
            <option value="">{t('it.assets.anyWarranty')}</option>
            {(['valid', 'soon', 'expired', 'none'] as const).map((w) => (
              <option key={w} value={w}>
                {t(`it.assets.warranty.${w}`)}
              </option>
            ))}
          </Select>
        </div>
        <label className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
          <input type="checkbox" checked={filters.retired === 'true'} onChange={(e) => set('retired', e.target.checked ? 'true' : '')} />
          {t('it.assets.showRetired')}
        </label>
        </FilterBar>
      </Card>
      <div className="mt-4">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('it.assets.empty')} />
        ) : (
          <>
            <ul className="space-y-2 md:hidden">
              {q.data.items.map((a) => (
                <li key={a._id}>
                  <Link to={`/it/assets/${a._id}`} className="block rounded-lg border border-slate-200 bg-white p-3 hover:bg-slate-50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-sm" dir="ltr">
                        {a.number}
                      </span>
                      <StatusBadges a={a} />
                    </div>
                    <div className="mt-1 text-sm font-medium text-slate-900">{[a.typeAr, a.brand, a.model].filter(Boolean).join(' ')}</div>
                    <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-500">
                      <span>{a.holderName || t('it.assets.inStock')}</span>
                      {a.locationAr && <span>{a.locationAr}</span>}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table head={[t('it.assets.fields.number'), t('it.assets.fields.type'), t('it.assets.fields.serial'), t('it.assets.fields.holder'), t('it.assets.fields.location'), t('it.assets.fields.warrantyEnd'), t('common.status')]}>
                {q.data.items.map((a) => (
                  <tr key={a._id} className="hover:bg-slate-50">
                    <Td>
                      <Link to={`/it/assets/${a._id}`} className="font-mono text-brand-700 hover:underline" dir="ltr">
                        {a.number}
                      </Link>
                    </Td>
                    <Td>
                      {a.typeAr}
                      <div className="text-xs text-slate-500">{[a.brand, a.model].filter(Boolean).join(' ')}</div>
                    </Td>
                    <Td>
                      <span className="font-mono text-xs" dir="ltr">
                        {a.serialNumber}
                      </span>
                    </Td>
                    <Td>{a.holderName || <span className="text-slate-500">{t('it.assets.inStock')}</span>}</Td>
                    <Td>{a.locationAr || '—'}</Td>
                    <Td>{a.warrantyEnd ?? '—'}</Td>
                    <Td>
                      <StatusBadges a={a} />
                    </Td>
                  </tr>
                ))}
              </Table>
            </div>
            {q.data.total > q.data.limit && (
              <div className="mt-3 flex items-center justify-between text-sm">
                <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  {t('common.prev')}
                </Button>
                <span>{t('common.page', { page, pages: Math.ceil(q.data.total / q.data.limit) })}</span>
                <Button variant="secondary" disabled={page * q.data.limit >= q.data.total} onClick={() => setPage(page + 1)}>
                  {t('common.next')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </>
  );
}

export function LocationPicker({ meta, value, onChange }: { meta: AssetsMeta; value: { branchId: string; siteId: string }; onChange: (v: { branchId: string; siteId: string }) => void }) {
  const { t } = useTranslation();
  const branch = meta.branches.find((b) => b._id === value.branchId);
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Select value={value.branchId} onChange={(e) => onChange({ branchId: e.target.value, siteId: '' })} aria-label={t('it.assets.fields.branch')}>
        <option value="">{t('it.assets.noLocation')}</option>
        {meta.branches.map((b) => (
          <option key={b._id} value={b._id}>
            {b.nameAr}
          </option>
        ))}
      </Select>
      <Select value={value.siteId} disabled={!branch?.sites.length} onChange={(e) => onChange({ ...value, siteId: e.target.value })} aria-label={t('it.assets.fields.site')}>
        <option value="">{t('it.assets.wholeBranch')}</option>
        {(branch?.sites ?? []).map((s) => (
          <option key={s._id} value={s._id}>
            {s.nameAr}
          </option>
        ))}
      </Select>
    </div>
  );
}
const locationBody = (l: { branchId: string; siteId: string }) => (l.branchId ? { branchId: l.branchId, siteId: l.siteId || null } : null);

/** `/it/assets/new` — one device by hand (an imported one keeps its tag). */
export function ItAssetNewPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const meta = useAssetsMeta();
  const [f, setF] = useState({ tag: '', typeCode: '', brand: '', model: '', serialNumber: '', receivedAt: '', warrantyStart: '', warrantyEnd: '', cost: '', notes: '' });
  const [loc, setLoc] = useState({ branchId: '', siteId: '' });
  const m = useMutation({
    mutationFn: () =>
      post<AssetFull>('/it/assets', {
        ...(f.tag.trim() ? { tag: f.tag.trim() } : {}),
        typeCode: f.typeCode,
        brand: f.brand,
        model: f.model,
        serialNumber: f.serialNumber,
        receivedAt: f.receivedAt,
        warrantyStart: f.warrantyStart || null,
        warrantyEnd: f.warrantyEnd || null,
        ...(f.cost.trim() ? { costHalalas: toHalalas(f.cost) } : {}),
        location: locationBody(loc),
        notes: f.notes,
      }),
    onSuccess: (a) => nav(`/it/assets/${a._id}`),
  });
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (meta.isLoading || !meta.data) return <Spinner />;
  const md = meta.data;
  if (!md.staff) return <EmptyState title={t('it.assets.staffOnly')} />;
  const errors = fieldErrorsFrom(m.error);
  const input = (k: keyof typeof f, props: Record<string, unknown> = {}) => <Input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} />;
  return (
    <>
      <PageHeader title={t('it.assets.new')} />
      <Card>
        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          {m.isError && (
            <div className="sm:col-span-2">
              <Alert kind="error">{errorMessage(m.error)}</Alert>
            </div>
          )}
          <Field label={t('it.assets.fields.type')} required error={errors.typeCode}>
            <Select value={f.typeCode} onChange={(e) => setF({ ...f, typeCode: e.target.value })}>
              <option value="">{t('it.assets.pick')}</option>
              {md.types.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('it.assets.fields.serial')} required error={errors.serialNumber}>
            {input('serialNumber', { dir: 'ltr' })}
          </Field>
          <Field label={t('it.assets.fields.brand')} error={errors.brand}>
            {input('brand')}
          </Field>
          <Field label={t('it.assets.fields.model')} error={errors.model}>
            {input('model')}
          </Field>
          <Field label={t('it.assets.fields.tag')} hint={t('it.assets.tagHint')} error={errors.tag}>
            {input('tag', { dir: 'ltr' })}
          </Field>
          <Field label={t('it.assets.fields.receivedAt')} required error={errors.receivedAt}>
            {input('receivedAt', { type: 'date' })}
          </Field>
          <Field label={t('it.assets.fields.warrantyStart')} error={errors.warrantyStart}>
            {input('warrantyStart', { type: 'date' })}
          </Field>
          <Field label={t('it.assets.fields.warrantyEnd')} error={errors.warrantyEnd}>
            {input('warrantyEnd', { type: 'date' })}
          </Field>
          <div className="sm:col-span-2">
            <Field label={t('it.assets.fields.location')} error={errors['location.branchId'] ?? errors['location.siteId']}>
              <LocationPicker meta={md} value={loc} onChange={setLoc} />
            </Field>
          </div>
          {md.manager && (
            <Field label={t('it.assets.fields.recordedCost')} hint={t('it.assets.recordedCostHint')} error={errors.costHalalas}>
              {input('cost', { type: 'number', dir: 'ltr', inputMode: 'decimal', min: '0', step: '0.01' })}
            </Field>
          )}
          <div className="sm:col-span-2">
            <Field label={t('it.assets.fields.notes')} error={errors.notes}>
              <Textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
            </Field>
          </div>
          <FormActions className="sm:col-span-2">
            <Link to="/it/assets">
              <Button type="button" variant="secondary" className="max-md:w-full">
                {t('actions.cancel')}
              </Button>
            </Link>
            <Button type="submit" loading={m.isPending}>
              {t('actions.save')}
            </Button>
          </FormActions>
        </form>
      </Card>
    </>
  );
}

type MoveKind = 'assign' | 'return' | 'move' | 'status' | 'retire' | 'maintenance' | 'edit';

/** `/it/assets/:id` — the device's file. */
export function ItAssetFilePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { formatDateTime } = usePrefs();
  const meta = useAssetsMeta();
  const q = useQuery({ queryKey: ['it', 'asset', id], queryFn: () => get<AssetFull>(`/it/assets/${id}`) });
  const [open, setOpen] = useState<MoveKind | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data || !meta.data) return <Spinner />;
  const a = q.data;
  const cost = a.costHalalas === null ? '—' : itMoney(a.costHalalas);
  const statusName = (code: string) => meta.data!.statuses.find((s) => s.code === code)?.labelAr;
  return (
    <>
      <PageHeader
        title={`${a.number} — ${[a.typeAr, a.brand, a.model].filter(Boolean).join(' ')}`}
        subtitle={a.retired ? t('it.assets.retiredOn', { reason: a.retiredReason ?? '' }) : undefined}
        actions={
          <div className="flex flex-wrap gap-2">
            {a.holderEmployeeId && <PdfButton kind="it.asset-custody" id={a._id} />}
            {a.can.move && !a.holderEmployeeId && a.status !== 'damaged' && <Button onClick={() => setOpen('assign')}>{t('it.assets.move.assign')}</Button>}
            {a.can.return && <Button onClick={() => setOpen('return')}>{t('it.assets.move.return')}</Button>}
            {a.can.move && (
              <Button variant="secondary" onClick={() => setOpen('move')}>
                {t('it.assets.move.move')}
              </Button>
            )}
            {a.can.move && (
              <Button variant="secondary" onClick={() => setOpen('status')}>
                {t('it.assets.move.status')}
              </Button>
            )}
            {a.can.move && (
              <Button variant="secondary" onClick={() => setOpen('maintenance')}>
                {t('it.assets.maintenance.add')}
              </Button>
            )}
            {a.can.edit && (
              <Button variant="secondary" onClick={() => setOpen('edit')}>
                {t('actions.edit')}
              </Button>
            )}
            {a.can.retire && (
              <Button variant="danger" onClick={() => setOpen('retire')}>
                {t('it.assets.move.retire')}
              </Button>
            )}
          </div>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card title={t('it.assets.data')}>
            <Row label={t('common.status')}>
              <StatusBadges a={a} />
            </Row>
            <Row label={t('it.assets.fields.serial')}>
              <span className="font-mono" dir="ltr">
                {a.serialNumber}
              </span>
            </Row>
            <Row label={t('it.assets.fields.holder')}>{a.holderName ? `${a.holderName} — ${formatDateTime(a.holderSince)}` : t('it.assets.inStock')}</Row>
            <Row label={t('it.assets.fields.location')}>{a.locationAr || '—'}</Row>
            <Row label={t('it.assets.fields.receivedAt')}>{a.receivedAt}</Row>
            <Row label={t('it.assets.fields.warranty')}>
              {a.warrantyStart || a.warrantyEnd ? `${a.warrantyStart ?? '…'} → ${a.warrantyEnd ?? '…'}` : '—'} <span className="ms-2 text-xs text-slate-500">{a.warrantyAr}</span>
            </Row>
            <Row label={a.costSource === 'procurement' ? t('it.assets.fields.cost') : t('it.assets.fields.recordedCost')}>
              {cost}
              {a.source.orderNumber && <span className="ms-2 text-xs text-slate-500">{t('it.assets.fromOrder', { number: a.source.orderNumber })}</span>}
            </Row>
            <Row label={t('it.assets.preventive.title')}>{a.preventive.intervalDays ? t('it.assets.preventive.due', { days: a.preventive.intervalDays, day: a.preventive.dueDay }) : t('it.assets.preventive.none')}</Row>
            {a.notes && <Row label={t('it.assets.fields.notes')}>{a.notes}</Row>}
          </Card>
          <Card title={t('it.assets.subscriptions')}>
            {!a.subscriptions.length ? (
              <p className="text-sm text-slate-500">{t('it.assets.noSubscriptions')}</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {a.subscriptions.map((s) => (
                  <li key={s._id} className="flex justify-between gap-2">
                    <span>
                      {s.nameAr} <span className="text-xs text-slate-500">({s.kind} · {s.periodAr})</span>
                    </span>
                    <span className="tabular">
                      {itMoney(s.shareHalalas)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('it.assets.tickets')}>
            {!a.tickets.length ? (
              <p className="text-sm text-slate-500">{t('it.assets.noTickets')}</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {a.tickets.map((x) => (
                  <li key={x._id}>
                    <Link to={`/it/support/ticket/${x._id}`} className={`font-mono text-brand-700 hover:underline ${TAP}`} dir="ltr">
                      {x.number}
                    </Link>{' '}
                    — {x.subject}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('it.assets.movements')}>
            <ol className="space-y-2 text-sm">
              {a.movements.map((mv, i) => (
                <li key={i} className="border-s-2 border-slate-200 ps-3">
                  <div className="font-medium text-slate-800">{mv.kindAr}</div>
                  <div className="text-slate-700">{movementLine(mv, statusName)}</div>
                  <div className="text-xs text-slate-500">
                    {mv.byName} — {formatDateTime(mv.at)}
                  </div>
                  {mv.note && <div className="whitespace-pre-wrap text-slate-700">{mv.note}</div>}
                </li>
              ))}
            </ol>
          </Card>
          <Card title={t('it.assets.maintenance.title')}>
            {!a.maintenance.length ? (
              <p className="text-sm text-slate-500">{t('it.assets.maintenance.empty')}</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {a.maintenance.map((x) => (
                  <li key={x._id} className={`border-s-2 ps-3 ${x.superseded ? 'border-slate-100 text-slate-400 line-through' : 'border-slate-200'}`}>
                    <div className="font-medium">
                      {x.day} — {x.kindAr}
                    </div>
                    <div>{x.description}</div>
                    <div className="text-xs text-slate-500">
                      {x.byName}
                      {x.outcome && ` · ${x.outcome}`}
                      {x.costHalalas !== null && (
                        <>
                          {' · '}
                          {itMoney(x.costHalalas)}
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
      {open === 'edit' ? <EditDialog a={a} onClose={() => setOpen(null)} /> : open === 'maintenance' ? <MaintenanceDialog a={a} onClose={() => setOpen(null)} /> : open ? <MoveDialog a={a} kind={open} meta={meta.data} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function useAssetWrite(a: AssetFull, onClose: () => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return (fn: () => Promise<AssetFull>) => ({
    mutationFn: fn,
    onSuccess: (next: AssetFull) => {
      qc.setQueryData(['it', 'asset', a._id], next);
      qc.invalidateQueries({ queryKey: ['it', 'assets'] });
      toast(t('it.file.done'));
      onClose();
    },
  });
}

export function DialogButtons({ onClose, loading }: { onClose: () => void; loading: boolean }) {
  const { t } = useTranslation();
  return (
    <FormActions>
      <Button type="button" variant="secondary" onClick={onClose}>
        {t('actions.cancel')}
      </Button>
      <Button type="submit" loading={loading}>
        {t('actions.save')}
      </Button>
    </FormActions>
  );
}

function MoveDialog({ a, kind, meta, onClose }: { a: AssetFull; kind: Exclude<MoveKind, 'maintenance' | 'edit'>; meta: AssetsMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const write = useAssetWrite(a, onClose);
  const [search, setSearch] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [status, setStatus] = useState('');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [loc, setLoc] = useState({ branchId: a.location?.branchId ?? '', siteId: a.location?.siteId ?? '' });
  const people = useQuery({ queryKey: ['it', 'employees', search], queryFn: () => get<{ items: { employeeId: string; fullNameAr: string; employeeNumber: string; departmentAr: string }[] }>(`/it/assets/employees${query({ q: search })}`), enabled: kind === 'assign' });
  const m = useMutation(
    write(() => {
      if (kind === 'retire') return post<AssetFull>(`/it/assets/${a._id}/retire`, { reason: text });
      const body =
        kind === 'assign'
          ? { kind, employeeId, ...(note.trim() ? { note } : {}) }
          : kind === 'return'
            ? { kind, ...(text.trim() ? { condition: text } : {}), ...(note.trim() ? { note } : {}) }
            : kind === 'move'
              ? { kind, location: locationBody(loc), ...(note.trim() ? { note } : {}) }
              : { kind, status, reason: text };
      return post<AssetFull>(`/it/assets/${a._id}/moves`, body);
    }),
  );
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t(`it.assets.move.${kind}`)}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        {kind === 'assign' && (
          <Field label={t('it.assets.fields.employee')} required error={errors.employeeId}>
            <Input placeholder={t('it.assets.searchEmployee')} value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select className="mt-2" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">{t('it.assets.pick')}</option>
              {(people.data?.items ?? []).map((p) => (
                <option key={p.employeeId} value={p.employeeId}>
                  {p.fullNameAr} — {p.employeeNumber} {p.departmentAr && `(${p.departmentAr})`}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {kind === 'move' && (
          <Field label={t('it.assets.fields.location')} required error={errors['location.branchId'] ?? errors['location.siteId']}>
            <LocationPicker meta={meta} value={loc} onChange={setLoc} />
          </Field>
        )}
        {kind === 'status' && (
          <Field label={t('common.status')} required error={errors.status}>
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t('it.assets.pick')}</option>
              {meta.statuses
                .filter((s) => s.code !== a.status)
                .map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.labelAr}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        {(kind === 'status' || kind === 'retire' || kind === 'return') && (
          <Field label={kind === 'return' ? t('it.assets.fields.condition') : t('it.assets.fields.reason')} required={kind !== 'return'} error={errors.reason ?? errors.condition}>
            <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        )}
        {kind !== 'status' && kind !== 'retire' && (
          <Field label={t('it.assets.fields.note')} error={errors.note}>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
        <DialogButtons onClose={onClose} loading={m.isPending} />
      </form>
    </Dialog>
  );
}

function MaintenanceDialog({ a, onClose }: { a: AssetFull; onClose: () => void }) {
  const { t } = useTranslation();
  const write = useAssetWrite(a, onClose);
  const it = useQuery({ queryKey: ['it', 'meta'], queryFn: () => get<{ people: { userId: string; fullNameAr: string }[] }>('/it/meta') });
  const [f, setF] = useState({ kind: 'corrective', day: '', description: '', byUserId: '', vendorName: '', outcome: '', cost: '', supersedesId: '' });
  const m = useMutation(
    write(() =>
      post<AssetFull>(`/it/assets/${a._id}/maintenance`, {
        kind: f.kind,
        day: f.day,
        description: f.description,
        byUserId: f.byUserId || null,
        ...(f.vendorName.trim() ? { vendorName: f.vendorName } : {}),
        ...(f.outcome.trim() ? { outcome: f.outcome } : {}),
        costHalalas: toHalalas(f.cost),
        supersedesId: f.supersedesId || null,
      }),
    ),
  );
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('it.assets.maintenance.add')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('it.assets.maintenance.kind')} required>
            <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="corrective">{t('it.assets.maintenance.corrective')}</option>
              <option value="preventive">{t('it.assets.maintenance.preventive')}</option>
            </Select>
          </Field>
          <Field label={t('it.assets.maintenance.day')} required error={errors.day}>
            <Input type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} />
          </Field>
        </div>
        <Field label={t('it.assets.maintenance.description')} required error={errors.description}>
          <Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('it.assets.maintenance.by')} error={errors.byUserId}>
            <Select value={f.byUserId} onChange={(e) => setF({ ...f, byUserId: e.target.value })}>
              <option value="">{t('it.assets.maintenance.vendorInstead')}</option>
              {(it.data?.people ?? []).map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.fullNameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('it.assets.maintenance.vendor')} error={errors.vendorName}>
            <Input value={f.vendorName} disabled={!!f.byUserId} onChange={(e) => setF({ ...f, vendorName: e.target.value })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('it.assets.maintenance.outcome')}>
            <Input value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })} />
          </Field>
          <Field label={t('it.assets.maintenance.cost')} hint={t('it.assets.maintenance.costHint')} error={errors.costHalalas}>
            <Input type="number" dir="ltr" inputMode="decimal" min="0" step="0.01" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />
          </Field>
        </div>
        {!!a.maintenance.length && (
          <Field label={t('it.assets.maintenance.supersedes')} error={errors.supersedesId}>
            <Select value={f.supersedesId} onChange={(e) => setF({ ...f, supersedesId: e.target.value })}>
              <option value="">{t('it.assets.maintenance.newRow')}</option>
              {a.maintenance
                .filter((x) => !x.superseded)
                .map((x) => (
                  <option key={x._id} value={x._id}>
                    {x.day} — {x.description}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <DialogButtons onClose={onClose} loading={m.isPending} />
      </form>
    </Dialog>
  );
}

function EditDialog({ a, onClose }: { a: AssetFull; onClose: () => void }) {
  const { t } = useTranslation();
  const write = useAssetWrite(a, onClose);
  const [f, setF] = useState({ brand: a.brand, model: a.model, warrantyStart: a.warrantyStart ?? '', warrantyEnd: a.warrantyEnd ?? '', notes: a.notes, cost: a.costSource === 'recorded' && a.costHalalas !== null ? String(a.costHalalas / 100) : '' });
  const m = useMutation(
    write(() =>
      patch<AssetFull>(`/it/assets/${a._id}`, {
        brand: f.brand,
        model: f.model,
        warrantyStart: f.warrantyStart || null,
        warrantyEnd: f.warrantyEnd || null,
        notes: f.notes,
        ...(a.can.cost ? { costHalalas: toHalalas(f.cost) } : {}),
      }),
    ),
  );
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('actions.edit')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <p className="text-xs text-slate-500">{t('it.assets.editHint')}</p>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('it.assets.fields.brand')} error={errors.brand}>
            <Input value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} />
          </Field>
          <Field label={t('it.assets.fields.model')} error={errors.model}>
            <Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />
          </Field>
          <Field label={t('it.assets.fields.warrantyStart')} error={errors.warrantyStart}>
            <Input type="date" value={f.warrantyStart} onChange={(e) => setF({ ...f, warrantyStart: e.target.value })} />
          </Field>
          <Field label={t('it.assets.fields.warrantyEnd')} error={errors.warrantyEnd}>
            <Input type="date" value={f.warrantyEnd} onChange={(e) => setF({ ...f, warrantyEnd: e.target.value })} />
          </Field>
        </div>
        {a.can.cost && (
          <Field label={t('it.assets.fields.recordedCost')} hint={t('it.assets.recordedCostHint')} error={errors.costHalalas}>
            <Input type="number" dir="ltr" inputMode="decimal" min="0" step="0.01" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />
          </Field>
        )}
        <Field label={t('it.assets.fields.notes')} error={errors.notes}>
          <Textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        <DialogButtons onClose={onClose} loading={m.isPending} />
      </form>
    </Dialog>
  );
}

/** Rows pasted from Excel: tag, type code, serial, brand, model, received day, warranty end, cost (SAR). */
function ImportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const rows = text
    .split('\n')
    .map((l) => l.split('\t').map((c) => c.trim()))
    .filter((c) => c.some(Boolean))
    .map(([tag, typeCode, serialNumber, brand, model, receivedAt, warrantyEnd, cost]) => ({
      ...(tag ? { tag } : {}),
      typeCode: typeCode ?? '',
      serialNumber: serialNumber ?? '',
      ...(brand ? { brand } : {}),
      ...(model ? { model } : {}),
      receivedAt: receivedAt ?? '',
      warrantyEnd: warrantyEnd || null,
      costHalalas: cost ? toHalalas(cost) : null,
    }));
  const m = useMutation({
    mutationFn: () => post<{ imported: number }>('/it/assets/import', { rows }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['it', 'assets'] });
      toast(t('it.assets.import.done', { n: r.imported }));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('it.assets.import.title')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <p className="text-sm text-slate-600">{t('it.assets.import.hint')}</p>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        {!!Object.keys(errors).length && (
          <ul className="list-inside list-disc text-xs text-red-700">
            {Object.entries(errors).map(([k, v]) => (
              <li key={k}>
                {k}: {v}
              </li>
            ))}
          </ul>
        )}
        <Textarea rows={8} dir="ltr" value={text} onChange={(e) => setText(e.target.value)} />
        <p className="text-xs text-slate-500">{t('it.assets.import.count', { n: rows.length })}</p>
        <DialogButtons onClose={onClose} loading={m.isPending} />
      </form>
    </Dialog>
  );
}

interface ReceivedLine {
  orderId: string;
  orderNumber: string;
  sourceNumber: string;
  supplierName: string;
  lineId: string;
  description: string;
  unit: string;
  unitPriceHalalas: number;
  accepted: number;
  registered: number;
  remaining: number;
  lastReceiptDay: string | null;
  /** IT's own (raised by IT, or of a type the owner counts as IT devices) — DECISIONS §32 Q13. */
  it: boolean;
  departmentAr: string;
  requestTypeAr: string;
}
interface ReceivedQueue {
  scope: 'it' | 'all';
  items: ReceivedLine[];
  done: number;
  skipped: number;
  otherReceipts: number;
  deviceTypesSet: boolean;
}

/**
 * `/it/assets/received` — «أجهزة مستلمة بانتظار التسجيل» (DECISIONS §32 Q13): by default only what IT requested, or a
 * purchase type the owner counts as IT devices; «كل الاستلامات» shows every received line (the owner's walk 2026-12-07,
 * point 4), each with the department that requested it.
 */
export function ItReceivedPage() {
  const { t } = useTranslation();
  const meta = useAssetsMeta();
  const [params, setParams] = useSearchParams();
  const scope = params.get('scope') === 'all' ? 'all' : 'it';
  const q = useQuery({ queryKey: ['it', 'assets', 'received', scope], queryFn: () => get<ReceivedQueue>(`/it/assets/received${query({ scope: scope === 'all' ? 'all' : undefined })}`) });
  const [line, setLine] = useState<ReceivedLine | null>(null);
  const [skip, setSkip] = useState<ReceivedLine | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data || !meta.data) return <Spinner />;
  return (
    <>
      <PageHeader title={t('it.assets.received.title')} subtitle={t('it.assets.received.subtitle')} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented
          label={t('it.assets.received.scopeLabel')}
          items={(['it', 'all'] as const).map((s) => ({ key: s, label: t(`it.assets.received.scopes.${s}`) }))}
          value={scope}
          onChange={(s) => setParams(s === 'all' ? { scope: 'all' } : {})}
        />
      </div>
      <p className="mb-3 text-xs text-slate-500">
        {scope === 'all' ? t('it.assets.received.allHint') : t(q.data.deviceTypesSet ? 'it.assets.received.itHint' : 'it.assets.received.itHintNoTypes', { n: q.data.otherReceipts })}
      </p>
      {!q.data.items.length ? (
        <EmptyState title={t(scope === 'all' ? 'it.assets.received.emptyAll' : 'it.assets.received.empty')} />
      ) : (
        <ul className="space-y-2">
          {q.data.items.map((l) => (
            <li key={`${l.orderId}:${l.lineId}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
              <div>
                <div className="font-medium text-slate-900">
                  {l.description}
                  {scope === 'all' && l.it && (
                    <span className="ms-2">
                      <Badge tone="blue">{t('it.assets.received.itBadge')}</Badge>
                    </span>
                  )}
                </div>
                {scope === 'all' && (
                  <div className="text-xs text-slate-600">{[l.departmentAr, l.requestTypeAr].filter(Boolean).join(' · ') || t('it.assets.received.noDepartment')}</div>
                )}
                <div className="text-xs text-slate-500">
                  <span dir="ltr">{l.orderNumber}</span> · {l.supplierName} · {l.lastReceiptDay} · {itMoney(l.unitPriceHalalas)}
                </div>
                <div className="text-sm">{t('it.assets.received.counts', { accepted: l.accepted, registered: l.registered, remaining: l.remaining })}</div>
              </div>
              {meta.data.staff && (
                <div className="flex flex-wrap gap-2">
                  {l.registered === 0 && (
                    <Button variant="secondary" onClick={() => setSkip(l)}>
                      {t('it.assets.received.skip')}
                    </Button>
                  )}
                  <Button onClick={() => setLine(l)}>{t('it.assets.received.register')}</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!!q.data.skipped && <p className="mt-3 text-xs text-slate-500">{t('it.assets.received.skippedCount', { n: q.data.skipped })}</p>}
      {line && <RegisterDialog line={line} meta={meta.data} onClose={() => setLine(null)} />}
      {skip && <SkipDialog line={skip} onClose={() => setSkip(null)} />}
    </>
  );
}

function SkipDialog({ line, onClose }: { line: ReceivedLine; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => post('/it/assets/received/skip', { orderId: line.orderId, lineId: line.lineId, reason }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['it', 'assets', 'received'] });
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={`${t('it.assets.received.skip')} — ${line.description}`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Field label={t('it.assets.fields.reason')} required error={errors.reason}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <DialogButtons onClose={onClose} loading={m.isPending} />
      </form>
    </Dialog>
  );
}

function RegisterDialog({ line, meta, onClose }: { line: ReceivedLine; meta: AssetsMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ typeCode: '', brand: '', model: '', warrantyEnd: '', serials: '' });
  const [loc, setLoc] = useState({ branchId: '', siteId: '' });
  const serialNumbers = f.serials
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const m = useMutation({
    mutationFn: () => post('/it/assets/received', { orderId: line.orderId, lineId: line.lineId, typeCode: f.typeCode, brand: f.brand, model: f.model, warrantyEnd: f.warrantyEnd || null, location: locationBody(loc), serialNumbers }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['it', 'assets'] });
      toast(t('it.assets.received.done', { n: serialNumbers.length }));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={`${t('it.assets.received.register')} — ${line.description}`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Field label={t('it.assets.fields.type')} required error={errors.typeCode}>
          <Select value={f.typeCode} onChange={(e) => setF({ ...f, typeCode: e.target.value })}>
            <option value="">{t('it.assets.pick')}</option>
            {meta.types.map((x) => (
              <option key={x.code} value={x.code}>
                {x.labelAr}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('it.assets.fields.brand')}>
            <Input value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} />
          </Field>
          <Field label={t('it.assets.fields.model')}>
            <Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />
          </Field>
        </div>
        <Field label={t('it.assets.fields.warrantyEnd')} error={errors.warrantyEnd}>
          <Input type="date" value={f.warrantyEnd} onChange={(e) => setF({ ...f, warrantyEnd: e.target.value })} />
        </Field>
        <Field label={t('it.assets.fields.location')}>
          <LocationPicker meta={meta} value={loc} onChange={setLoc} />
        </Field>
        <Field label={t('it.assets.received.serials', { n: line.remaining })} required error={errors.serialNumbers ?? Object.entries(errors).find(([k]) => k.startsWith('serialNumbers.'))?.[1]}>
          <Textarea rows={4} dir="ltr" value={f.serials} onChange={(e) => setF({ ...f, serials: e.target.value })} />
        </Field>
        <DialogButtons onClose={onClose} loading={m.isPending} />
      </form>
    </Dialog>
  );
}

interface Subscription {
  _id: string;
  // it3: «ITS-#####» — the number a Finance request links to (FIN §11); its spend is Finance's (golden rule 5).
  number: string | null;
  spend: { count: number; approvedHalalas: number; paidHalalas: number } | null;
  nameAr: string;
  kind: string;
  partyId: string | null;
  partyName: string;
  period: string;
  periodAr: string;
  costHalalas: number;
  startDate: string;
  renewalDate: string;
  state: string;
  stateAr: string;
  split: 'equal' | 'per_device';
  devices: { assetId: string; number: string; shareHalalas: number }[];
  notes: string;
}

/** `/it/subscriptions` — «الاشتراكات مع الميزانية على كل جهاز» (DECISIONS §32 Q21). */
export function ItSubscriptionsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['it', 'subscriptions'], queryFn: () => get<{ canEdit: boolean; items: Subscription[] }>('/it/subscriptions') });
  const meta = useAssetsMeta();
  const [editing, setEditing] = useState<Subscription | 'new' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data || !meta.data) return <Spinner />;
  return (
    <>
      <PageHeader title={t('it.subs.title')} subtitle={t('it.subs.subtitle')} actions={q.data.canEdit ? <Button onClick={() => setEditing('new')}>{t('it.subs.new')}</Button> : undefined} />
      {!q.data.items.length ? (
        <EmptyState title={t('it.subs.empty')} />
      ) : (
        <div className="space-y-3">
          {q.data.items.map((s) => (
            <Card
              key={s._id}
              title={s.number ? `${s.number} — ${s.nameAr}` : s.nameAr}
              actions={
                q.data.canEdit ? (
                  <Button variant="secondary" onClick={() => setEditing(s)}>
                    {t('actions.edit')}
                  </Button>
                ) : undefined
              }
            >
              <div className="flex flex-wrap gap-2 text-sm">
                <Badge tone={s.state === 'active' ? 'green' : 'slate'}>{s.stateAr}</Badge>
                <span>{s.kind}</span>
                <span>· {s.periodAr}</span>
                <span>
                  · {itMoney(s.costHalalas)}
                </span>
                <span>· {t('it.subs.renewal', { day: s.renewalDate })}</span>
                {s.partyName && <span>· {s.partyName}</span>}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                {s.spend ? (
                  <>
                    {t('it.subs.spent')} {itMoney(s.spend.approvedHalalas)} · {t('it.contracts.spendPaid')} {itMoney(s.spend.paidHalalas)}
                  </>
                ) : (
                  t('it.contracts.noSpend')
                )}
              </p>
              {!!s.devices.length && (
                <ul className="mt-2 flex flex-wrap gap-2 text-xs">
                  {s.devices.map((d) => (
                    <li key={d.assetId} className="rounded border border-slate-200 px-2 py-1">
                      <Link to={`/it/assets/${d.assetId}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                        {d.number}
                      </Link>{' '}
                      {itMoney(d.shareHalalas)}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}
      {editing && <SubscriptionDialog s={editing === 'new' ? null : editing} meta={meta.data} onClose={() => setEditing(null)} />}
    </>
  );
}

function SubscriptionDialog({ s, meta, onClose }: { s: Subscription | null; meta: AssetsMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const assets = useQuery({ queryKey: ['it', 'assets', 'all'], queryFn: () => get<AssetList>('/it/assets?limit=200') });
  const [f, setF] = useState({
    nameAr: s?.nameAr ?? '',
    kind: s?.kind ?? meta.subscriptionKinds[0] ?? '',
    period: s?.period ?? 'yearly',
    cost: s ? String(s.costHalalas / 100) : '',
    startDate: s?.startDate ?? '',
    renewalDate: s?.renewalDate ?? '',
    notes: s?.notes ?? '',
    split: s?.split ?? ('equal' as 'equal' | 'per_device'),
  });
  const [picked, setPicked] = useState<Record<string, string>>(Object.fromEntries((s?.devices ?? []).map((d) => [d.assetId, String(d.shareHalalas / 100)])));
  const ids = Object.keys(picked);
  const m = useMutation({
    mutationFn: () => {
      const body = {
        nameAr: f.nameAr,
        kind: f.kind,
        partyId: s?.partyId ?? null,
        period: f.period,
        costHalalas: toHalalas(f.cost) ?? 0,
        startDate: f.startDate,
        renewalDate: f.renewalDate,
        assetIds: ids,
        split: f.split,
        perDevice: f.split === 'per_device' ? ids.map((id) => ({ assetId: id, halalas: toHalalas(picked[id]) ?? 0 })) : [],
        notes: f.notes,
      };
      return s ? put(`/it/subscriptions/${s._id}`, body) : post('/it/subscriptions', body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['it', 'subscriptions'] });
      qc.invalidateQueries({ queryKey: ['it', 'asset'] });
      toast(t('it.settings.saved'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={s ? s.nameAr : t('it.subs.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Field label={t('it.subs.name')} required error={errors.nameAr}>
          <Input value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('it.subs.kind')} required error={errors.kind}>
            <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              {meta.subscriptionKinds.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('it.subs.period')} required>
            <Select value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })}>
              {meta.periods.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('it.subs.cost')} hint={t('it.subs.costHint')} required error={errors.costHalalas}>
            <Input type="number" dir="ltr" inputMode="decimal" min="0" step="0.01" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />
          </Field>
          <Field label={t('it.subs.split')}>
            <Select value={f.split} onChange={(e) => setF({ ...f, split: e.target.value as 'equal' | 'per_device' })}>
              <option value="equal">{t('it.subs.equal')}</option>
              <option value="per_device">{t('it.subs.perDevice')}</option>
            </Select>
          </Field>
          <Field label={t('it.subs.start')} required error={errors.startDate}>
            <Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
          </Field>
          <Field label={t('it.subs.renewalDate')} required error={errors.renewalDate}>
            <Input type="date" value={f.renewalDate} onChange={(e) => setF({ ...f, renewalDate: e.target.value })} />
          </Field>
        </div>
        <Field label={t('it.subs.devices')} error={errors.assetIds ?? errors.perDevice}>
          <ul className="max-h-48 space-y-1 overflow-y-auto rounded border border-slate-200 p-2 text-sm">
            {(assets.data?.items ?? []).map((a) => (
              <li key={a._id} className="flex items-center gap-2">
                {/* The box, its number and its words are one label: a 44px row to tick on a phone (DECISIONS §46 M7). */}
                <label className={`flex min-w-0 flex-1 items-center gap-2 ${TAP_ROW}`}>
                  <input
                    type="checkbox"
                    checked={a._id in picked}
                    onChange={(e) => {
                      const next = { ...picked };
                      if (e.target.checked) next[a._id] = '';
                      else delete next[a._id];
                      setPicked(next);
                    }}
                    aria-label={a.number}
                  />
                  <span className="font-mono text-xs" dir="ltr">
                    {a.number}
                  </span>
                  <span className="flex-1 truncate">{[a.typeAr, a.brand, a.model].filter(Boolean).join(' ')}</span>
                </label>
                {f.split === 'per_device' && a._id in picked && <Input className="w-28" type="number" dir="ltr" step="0.01" min="0" value={picked[a._id]} onChange={(e) => setPicked({ ...picked, [a._id]: e.target.value })} aria-label={t('it.subs.share')} />}
              </li>
            ))}
          </ul>
        </Field>
        <Field label={t('it.assets.fields.notes')}>
          <Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        <DialogButtons onClose={onClose} loading={m.isPending} />
      </form>
    </Dialog>
  );
}
