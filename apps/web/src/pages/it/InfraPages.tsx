import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { localInputToIso, isoToLocalInput, riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { Attachments, FilesInput, Row, type Picked } from '../procurement/_ui';
import { DialogButtons, LocationPicker, useAssetsMeta, type AssetsMeta } from './AssetsPages';
import { query, useItMeta, itMoney } from './_data';
import { TAP, TAP_ROW } from './_ui';

/**
 * it3 screens [IT §7.4, §7.5 «الأنظمة والمنصات», §7.6; DECISIONS §32 Q17–Q20, Q22–Q24]: vendor contracts (computed
 * state, renewals, ratings, Finance's spend), systems and their updates, outages, and one card per branch and operating
 * site. The server decides who sees and does what; contract values are agreed figures, spending is Finance's.
 */
type Loc = { branchId: string; siteId: string | null; nameAr: string };
type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';
const CONTRACT_TONE: Record<string, Tone> = { active: 'green', needs_renewal: 'amber', expired: 'slate' };
const toHalalas = (v: string) => (v.trim() === '' ? NaN : Math.round(Number(v) * 100));
// Times are entered and shown in Riyadh time whatever the browser's zone (review C13, H3).
const isoOf = (local: string) => localInputToIso(local) ?? '';
const nowLocal = () => isoToLocalInput(new Date());
const locBody = (l: { branchId: string; siteId: string }) => ({ branchId: l.branchId, siteId: l.siteId || null });

/** Counting tiles that filter the list below; the chosen one is announced as pressed, not by its colour only (QA-e PRC-1). */
export function Tiles({ items }: { items: { key: string; label: string; n: number; active: boolean; on: () => void }[] }) {
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map((x) => (
        <button
          key={x.key}
          type="button"
          aria-pressed={x.active}
          onClick={x.on}
          className={`rounded-lg border px-3 py-2 text-start ${x.active ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white hover:border-slate-300'}`}
        >
          <div className="text-xs text-slate-500">{x.label}</div>
          <div className="text-xl font-semibold text-slate-900">{x.n}</div>
        </button>
      ))}
    </div>
  );
}
function LocationsInput({ meta, value, onChange }: { meta: AssetsMeta; value: { branchId: string; siteId: string }[]; onChange: (v: { branchId: string; siteId: string }[]) => void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      {value.map((l, i) => (
        <div key={i} className="flex items-start gap-2">
          <div className="flex-1">
            <LocationPicker meta={meta} value={l} onChange={(v) => onChange(value.map((x, j) => (j === i ? v : x)))} />
          </div>
          <Button type="button" variant="secondary" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            {t('actions.remove')}
          </Button>
        </div>
      ))}
      <Button type="button" variant="secondary" onClick={() => onChange([...value, { branchId: '', siteId: '' }])}>
        {t('it.infra.addLocation')}
      </Button>
    </div>
  );
}
function LocList({ items }: { items: Loc[] }) {
  const { t } = useTranslation();
  return <>{items.length ? items.map((l) => l.nameAr).join(t('common.listSeparator')) : t('it.infra.noLocations')}</>;
}

// ================================================================================================================
// «الموردون والعقود التقنية» [IT §7.4]
// ================================================================================================================
interface ContractsMeta {
  manager: boolean;
  services: { code: string; labelAr: string }[];
  /** NUM2: the registry's `CTR-*` (stopped ones flagged) and each service's default classification. */
  classifications: { code: string; nameAr: string; active: boolean }[];
  defaultClassifications: Record<string, string>;
  states: { code: string; labelAr: string }[];
  suppliers: { _id: string; nameAr: string }[];
  renewalAlertDays: number | null;
}
interface ContractCard {
  _id: string;
  /** The record's number `ITC-…`: the internal reference under the official code (DECISIONS §47 C2). */
  number: string;
  /** NUM2 [POL-ADM-001; DECISIONS §47]: the official code issued at the recording; null on a contract recorded before NUM2. */
  code: string | null;
  codeClassification: string | null;
  codeClassificationAr: string;
  partyId: string;
  partyName: string;
  serviceCode: string;
  serviceAr: string;
  titleAr: string;
  contact: { name: string; jobTitle: string; phone: string; email: string };
  valueHalalas: number;
  startDate: string;
  endDate: string;
  responseTimeText: string;
  responseHours: number | null;
  locations: Loc[];
  state: 'active' | 'expired' | 'needs_renewal';
  stateAr: string;
  renewalMark: { byName: string; at: string; reason: string } | null;
  renewedBy: { _id: string; number: string; code: string | null } | null;
  previous: { _id: string; number: string; code: string | null } | null;
  ratings: { count: number; last: { quality: number; commitment: number; at: string } | null };
  attachmentIds: string[];
  notes: string;
}
interface ContractFull extends ContractCard {
  ratingsLog: { quality: number; commitment: number; note: string; byName: string; at: string }[];
  spend: { count: number; approvedHalalas: number; paidHalalas: number } | null;
  outages: { _id: string; number: string; title: string; startedAt: string; ongoing: boolean; answerMinutes: number | null; withinAgreed: boolean | null }[];
  systems: { _id: string; nameAr: string }[];
  can: { edit: boolean; mark: boolean; renew: boolean; rate: boolean };
}
const useContractsMeta = () => useQuery({ queryKey: ['it', 'contracts', 'meta'], queryFn: () => get<ContractsMeta>('/it/contracts/meta'), staleTime: 60_000 });
/** How a contract is named wherever it is referred to: its official code, else its record number (NUM2). */
const contractRef = (c: { code?: string | null; number: string }) => c.code ?? c.number;

/**
 * A contract's number as the coding policy shows it [POL-ADM-001; DECISIONS §47 «NUM2: التقنية»]: the official code first,
 * the record's own number under it as the internal reference; a contract recorded before NUM2 keeps only its record
 * number, marked as not an official code.
 */
function ContractNumber({ c, link = false }: { c: { _id: string; code: string | null; number: string }; link?: boolean }) {
  const { t } = useTranslation();
  const main = contractRef(c);
  return (
    <span className="inline-flex min-w-0 flex-col">
      {link ? (
        <Link to={`/it/contracts/${c._id}`} className="break-all font-mono text-brand-700" dir="ltr">
          {main}
        </Link>
      ) : (
        <span className="break-all font-mono" dir="ltr">
          {main}
        </span>
      )}
      <span className={`text-xs ${c.code ? 'text-slate-500' : 'text-amber-700'}`}>{c.code ? t('it.contracts.coding.internalRef', { number: c.number }) : t('it.contracts.coding.noCode')}</span>
    </span>
  );
}

/**
 * «تصنيف الترميز» on the contract and renewal forms: the author's choice among the active `CTR-*`, shown from the start as
 * the default the server would take (by the service, or the previous contract's) — a stopped default is shown as such,
 * and the server refuses it until another is chosen.
 */
function ClassificationField({ meta, value, fallback, onChange, error, hint }: { meta: ContractsMeta; value: string; fallback: string; onChange: (v: string) => void; error?: string; hint: string }) {
  const { t } = useTranslation();
  const shown = value || fallback;
  return (
    <Field label={t('it.contracts.coding.classification')} hint={hint} error={error}>
      <Select value={shown} onChange={(ev) => onChange(ev.target.value)}>
        {!shown && <option value="">{t('it.contracts.coding.pickService')}</option>}
        {meta.classifications
          .filter((c) => c.active || c.code === shown)
          .map((c) => (
            <option key={c.code} value={c.code}>
              {`${c.code} — ${c.nameAr}${c.active ? '' : ` (${t('it.contracts.coding.stopped')})`}`}
            </option>
          ))}
      </Select>
    </Field>
  );
}

/** `/it/contracts` — «الموردون والعقود التقنية». */
export function ItContractsPage() {
  const { t } = useTranslation();
  const meta = useContractsMeta();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const state = params.get('state') ?? '';
  const service = params.get('serviceCode') ?? '';
  // NUM2: the search finds a contract by its official code as by its record number, its description or its vendor.
  const search = params.get('q') ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const q = useQuery({
    queryKey: ['it', 'contracts', state, service, search],
    queryFn: () => get<{ canCreate: boolean; counts: Record<string, number>; items: ContractCard[] }>(`/it/contracts${query({ state, serviceCode: service, q: search.trim() })}`),
    // The page stays (and the search box keeps its focus) while the next answer loads.
    placeholderData: keepPreviousData,
  });
  if (q.isError || meta.isError) return <QueryError error={q.error ?? meta.error} onRetry={() => q.refetch()} />;
  if (!q.data || !meta.data) return <Spinner />;
  return (
    <>
      <PageHeader title={t('it.contracts.title')} subtitle={t('it.contracts.subtitle')} actions={q.data.canCreate ? <Button onClick={() => setCreating(true)}>{t('it.contracts.new')}</Button> : undefined} />
      <Tiles items={meta.data.states.map((s) => ({ key: s.code, label: s.labelAr, n: q.data!.counts[s.code] ?? 0, active: state === s.code, on: () => set('state', state === s.code ? '' : s.code) }))} />
      <div className="mb-3 grid grid-cols-1 gap-2 sm:max-w-2xl sm:grid-cols-2">
        <Input type="search" placeholder={t('it.contracts.coding.search')} aria-label={t('it.contracts.coding.search')} value={search} onChange={(e) => set('q', e.target.value)} />
        <Select value={service} onChange={(e) => set('serviceCode', e.target.value)} aria-label={t('it.contracts.fields.service')}>
          <option value="">{t('it.contracts.allServices')}</option>
          {meta.data.services.map((s) => (
            <option key={s.code} value={s.code}>
              {s.labelAr}
            </option>
          ))}
        </Select>
      </div>
      {meta.data.renewalAlertDays === null && <p className="mb-3 text-xs text-slate-500">{t('it.contracts.noDays')}</p>}
      {!q.data.items.length ? (
        <EmptyState title={t('it.contracts.empty')} />
      ) : (
        <Table primary={[0, 1, 3, 4, 5]} head={[t('it.contracts.fields.number'), t('it.contracts.fields.vendor'), t('it.contracts.fields.service'), t('it.contracts.fields.value'), t('it.contracts.fields.end'), t('it.contracts.fields.state')]}>
          {q.data.items.map((c) => (
            <tr key={c._id} className="border-t border-slate-100">
              <Td>
                <ContractNumber c={c} link />
                <div className="text-xs text-slate-500">{c.titleAr}</div>
              </Td>
              <Td>{c.partyName}</Td>
              <Td>{c.serviceAr}</Td>
              <Td>
                {itMoney(c.valueHalalas)}
              </Td>
              <Td>{c.endDate}</Td>
              <Td>
                <Badge tone={CONTRACT_TONE[c.state]}>{c.stateAr}</Badge>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && <ContractDialog meta={meta.data} onClose={() => setCreating(false)} />}
    </>
  );
}

function ContractDialog({ meta, onClose }: { meta: ContractsMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const assetsMeta = useAssetsMeta();
  const [f, setF] = useState({ partyId: '', serviceCode: '', codeClassification: '', titleAr: '', name: '', jobTitle: '', phone: '', email: '', value: '', startDate: '', endDate: '', responseTimeText: '', responseHours: '', notes: '' });
  // NUM2: the classification shown is the author's, else the service's default — the one the server takes.
  const classification = f.codeClassification || meta.defaultClassifications[f.serviceCode] || '';
  const [locs, setLocs] = useState<{ branchId: string; siteId: string }[]>([]);
  const [files, setFiles] = useState<Picked[]>([]);
  const up = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const m = useMutation({
    mutationFn: () =>
      post<ContractFull>('/it/contracts', {
        partyId: f.partyId,
        serviceCode: f.serviceCode,
        codeClassification: classification || undefined,
        titleAr: f.titleAr,
        contact: { name: f.name, jobTitle: f.jobTitle, phone: f.phone, email: f.email },
        valueHalalas: toHalalas(f.value),
        startDate: f.startDate,
        endDate: f.endDate,
        responseTimeText: f.responseTimeText,
        responseHours: f.responseHours ? Number(f.responseHours) : null,
        locations: locs.filter((l) => l.branchId).map(locBody),
        attachmentIds: files.map((x) => x.attachmentId),
        notes: f.notes,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['it', 'contracts'] });
      onClose();
    },
  });
  const e = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('it.contracts.new')}>
      <form
        className="space-y-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Field label={t('it.contracts.fields.vendor')} required hint={t('it.contracts.vendorHint')} error={e.partyId}>
          <Select value={f.partyId} onChange={(ev) => up({ partyId: ev.target.value })}>
            <option value="">—</option>
            {meta.suppliers.map((p) => (
              <option key={p._id} value={p._id}>
                {p.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('it.contracts.fields.service')} required error={e.serviceCode}>
            <Select value={f.serviceCode} onChange={(ev) => up({ serviceCode: ev.target.value })}>
              <option value="">—</option>
              {meta.services.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('it.contracts.fields.value')} required hint={t('it.contracts.valueHint')} error={e.valueHalalas}>
            <Input dir="ltr" inputMode="decimal" value={f.value} onChange={(ev) => up({ value: ev.target.value })} />
          </Field>
        </div>
        <ClassificationField meta={meta} value={f.codeClassification} fallback={meta.defaultClassifications[f.serviceCode] ?? ''} onChange={(v) => up({ codeClassification: v })} error={e.codeClassification} hint={t('it.contracts.coding.classificationHint')} />
        <Field label={t('it.contracts.fields.title')} required error={e.titleAr}>
          <Input value={f.titleAr} onChange={(ev) => up({ titleAr: ev.target.value })} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('it.contracts.fields.contact')} required error={e['contact.name'] ?? e.contact}>
            <Input value={f.name} onChange={(ev) => up({ name: ev.target.value })} />
          </Field>
          <Field label={t('it.contracts.fields.jobTitle')} error={e['contact.jobTitle']}>
            <Input value={f.jobTitle} onChange={(ev) => up({ jobTitle: ev.target.value })} />
          </Field>
          <Field label={t('it.contracts.fields.phone')} error={e['contact.phone']}>
            <Input dir="ltr" value={f.phone} onChange={(ev) => up({ phone: ev.target.value })} />
          </Field>
          <Field label={t('it.contracts.fields.email')} error={e['contact.email']}>
            <Input dir="ltr" value={f.email} onChange={(ev) => up({ email: ev.target.value })} />
          </Field>
          <Field label={t('it.contracts.fields.start')} required error={e.startDate}>
            <Input type="date" value={f.startDate} onChange={(ev) => up({ startDate: ev.target.value })} />
          </Field>
          <Field label={t('it.contracts.fields.end')} required error={e.endDate}>
            <Input type="date" value={f.endDate} onChange={(ev) => up({ endDate: ev.target.value })} />
          </Field>
          <Field label={t('it.contracts.fields.response')} error={e.responseTimeText}>
            <Input value={f.responseTimeText} onChange={(ev) => up({ responseTimeText: ev.target.value })} />
          </Field>
          <Field label={t('it.contracts.fields.responseHours')} error={e.responseHours}>
            <Input dir="ltr" inputMode="numeric" value={f.responseHours} onChange={(ev) => up({ responseHours: ev.target.value })} />
          </Field>
        </div>
        {assetsMeta.data && (
          <Field label={t('it.contracts.fields.locations')} error={e.locations}>
            <LocationsInput meta={assetsMeta.data} value={locs} onChange={setLocs} />
          </Field>
        )}
        <Field label={t('it.contracts.fields.files')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <Field label={t('it.assets.fields.notes')}>
          <Textarea rows={2} value={f.notes} onChange={(ev) => up({ notes: ev.target.value })} />
        </Field>
        <DialogButtons onClose={onClose} loading={m.isPending} />
      </form>
    </Dialog>
  );
}

/** `/it/contracts/:id` — the contract, its ratings, its renewal chain and what Finance spent on it. */
export function ItContractPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['it', 'contract', id], queryFn: () => get<ContractFull>(`/it/contracts/${id}`) });
  const [dialog, setDialog] = useState<'mark' | 'renew' | 'rate' | 'notes' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const c = q.data;
  return (
    <>
      <PageHeader
        title={`${contractRef(c)} — ${c.titleAr}`}
        subtitle={[c.partyName, c.code ? t('it.contracts.coding.internalRef', { number: c.number }) : t('it.contracts.coding.noCode')].filter(Boolean).join(' · ')}
        actions={
          <div className="flex flex-wrap gap-2">
            {c.can.rate && (
              <Button variant="secondary" onClick={() => setDialog('rate')}>
                {t('it.contracts.rate')}
              </Button>
            )}
            {c.can.mark && (
              <Button variant="secondary" onClick={() => setDialog('mark')}>
                {c.renewalMark ? t('it.contracts.unmark') : t('it.contracts.mark')}
              </Button>
            )}
            {c.can.renew && <Button onClick={() => setDialog('renew')}>{t('it.contracts.renew')}</Button>}
            {c.can.rate && (
              <Button variant="secondary" onClick={() => setDialog('notes')}>
                {t('it.contracts.addNotes')}
              </Button>
            )}
          </div>
        }
      />
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title={t('it.contracts.data')}>
          <Row label={t('it.contracts.coding.officialCode')}>
            {c.code ? (
              <span className="break-all font-mono font-medium" dir="ltr">
                {c.code}
              </span>
            ) : (
              <span className="text-amber-700">{t('it.contracts.coding.noCodeHint')}</span>
            )}
          </Row>
          <Row label={t('it.contracts.coding.classification')}>{c.codeClassification ? `${c.codeClassification} — ${c.codeClassificationAr}` : '—'}</Row>
          <Row label={t('it.contracts.coding.recordNumber')}>
            <span className="font-mono text-slate-600" dir="ltr">
              {c.number}
            </span>
          </Row>
          <Row label={t('it.contracts.fields.state')}>
            <Badge tone={CONTRACT_TONE[c.state]}>{c.stateAr}</Badge>
          </Row>
          {c.renewalMark && <Row label={t('it.contracts.markedBy')}>{`${c.renewalMark.byName} — ${c.renewalMark.reason}`}</Row>}
          <Row label={t('it.contracts.fields.service')}>{c.serviceAr}</Row>
          <Row label={t('it.contracts.fields.value')}>
            {itMoney(c.valueHalalas)}
          </Row>
          <Row label={t('it.contracts.fields.period')}>{`${c.startDate} ← ${c.endDate}`}</Row>
          <Row label={t('it.contracts.fields.response')}>{[c.responseTimeText, c.responseHours ? t('it.contracts.hours', { n: c.responseHours }) : ''].filter(Boolean).join(' — ') || '—'}</Row>
          <Row label={t('it.contracts.fields.contact')}>{[c.contact.name, c.contact.jobTitle].filter(Boolean).join(' — ')}</Row>
          {c.contact.phone && (
            <Row label={t('it.contracts.fields.phone')}>
              <span dir="ltr">{c.contact.phone}</span>
            </Row>
          )}
          {c.contact.email && (
            <Row label={t('it.contracts.fields.email')}>
              <span dir="ltr">{c.contact.email}</span>
            </Row>
          )}
          <Row label={t('it.contracts.fields.locations')}>
            <LocList items={c.locations} />
          </Row>
          {c.previous && (
            <Row label={t('it.contracts.previous')}>
              <Link to={`/it/contracts/${c.previous._id}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                {contractRef(c.previous)}
              </Link>
            </Row>
          )}
          {c.renewedBy && (
            <Row label={t('it.contracts.renewedBy')}>
              <Link to={`/it/contracts/${c.renewedBy._id}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                {contractRef(c.renewedBy)}
              </Link>
            </Row>
          )}
          {c.notes && <Row label={t('it.assets.fields.notes')}>{c.notes}</Row>}
          <div className="mt-2">
            <Attachments ids={c.attachmentIds} />
          </div>
        </Card>
        <Card title={t('it.contracts.spend')}>
          {c.spend ? (
            <>
              <Row label={t('it.contracts.spendCount')}>{c.spend.count}</Row>
              <Row label={t('it.contracts.spendApproved')}>
                {itMoney(c.spend.approvedHalalas)}
              </Row>
              <Row label={t('it.contracts.spendPaid')}>
                {itMoney(c.spend.paidHalalas)}
              </Row>
            </>
          ) : (
            <p className="text-sm text-slate-500">{t('it.contracts.noSpend')}</p>
          )}
          <p className="mt-2 text-xs text-slate-500">{c.code ? t('it.contracts.coding.spendHint', { code: c.code, number: c.number }) : t('it.contracts.spendHint', { number: c.number })}</p>
        </Card>
        <Card title={t('it.contracts.ratingsTitle')}>
          {!c.ratingsLog.length ? (
            <p className="text-sm text-slate-500">{t('it.contracts.noRatings')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {c.ratingsLog.map((r, i) => (
                <li key={i} className="border-b border-slate-100 pb-1 last:border-0">
                  {t('it.contracts.ratingLine', { quality: r.quality, commitment: r.commitment })} · {r.byName} · {formatDate(r.at)}
                  {r.note && <div className="text-xs text-slate-500">{r.note}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('it.contracts.outagesTitle')}>
          {!c.outages.length ? (
            <p className="text-sm text-slate-500">{t('it.outages.empty')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {c.outages.map((o) => (
                <li key={o._id}>
                  <Link to={`/it/outages/${o._id}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                    {o.number}
                  </Link>{' '}
                  {o.title} · {formatDateTime(o.startedAt)}
                  {o.answerMinutes !== null && <span> · {t('it.outages.answeredIn', { n: o.answerMinutes })}</span>}
                  {o.withinAgreed !== null && <Badge tone={o.withinAgreed ? 'green' : 'red'}>{o.withinAgreed ? t('it.outages.within') : t('it.outages.beyond')}</Badge>}
                </li>
              ))}
            </ul>
          )}
          {!!c.systems.length && (
            <p className="mt-2 text-sm">
              {t('it.contracts.systems')}: {c.systems.map((s) => s.nameAr).join(t('common.listSeparator'))}
            </p>
          )}
        </Card>
      </div>
      {dialog === 'mark' && <MarkDialog c={c} onClose={() => setDialog(null)} />}
      {dialog === 'renew' && <RenewDialog c={c} onClose={() => setDialog(null)} />}
      {dialog === 'rate' && <RateDialog c={c} onClose={() => setDialog(null)} />}
      {dialog === 'notes' && <ContractNotesDialog c={c} onClose={() => setDialog(null)} />}
    </>
  );
}

function useContractWrite(c: ContractFull, onClose: () => void, navigateTo?: (next: ContractFull) => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return {
    onSuccess: (next: ContractFull) => {
      qc.setQueryData(['it', 'contract', next._id], next);
      qc.invalidateQueries({ queryKey: ['it', 'contracts'] });
      qc.invalidateQueries({ queryKey: ['it', 'contract', c._id] });
      toast(t('it.file.done'));
      onClose();
      navigateTo?.(next);
    },
  };
}
export function SimpleForm({ title, error, loading, onClose, onSubmit, children }: { title: string; error: unknown; loading: boolean; onClose: () => void; onSubmit: () => void; children: ReactNode }) {
  return (
    <Dialog open onClose={onClose} title={title}>
      <form
        className="space-y-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          onSubmit();
        }}
      >
        {!!error && <Alert kind="error">{errorMessage(error)}</Alert>}
        {children}
        <DialogButtons onClose={onClose} loading={loading} />
      </form>
    </Dialog>
  );
}
function MarkDialog({ c, onClose }: { c: ContractFull; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => post<ContractFull>(`/it/contracts/${c._id}/mark`, { needsRenewal: !c.renewalMark, reason }), ...useContractWrite(c, onClose) });
  const e = fieldErrorsFrom(m.error);
  return (
    <SimpleForm title={c.renewalMark ? t('it.contracts.unmark') : t('it.contracts.mark')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <Field label={t('it.assets.fields.reason')} required error={e.reason}>
        <Textarea rows={2} value={reason} onChange={(ev) => setReason(ev.target.value)} />
      </Field>
    </SimpleForm>
  );
}
function RenewDialog({ c, onClose }: { c: ContractFull; onClose: () => void }) {
  const { t } = useTranslation();
  const meta = useContractsMeta();
  const [f, setF] = useState({ startDate: '', endDate: '', value: (c.valueHalalas / 100).toFixed(2), responseTimeText: c.responseTimeText, notes: '', codeClassification: '' });
  const [files, setFiles] = useState<Picked[]>([]);
  const navigate = useNavigate();
  // NUM2: the new contract takes the previous one's classification unless another is chosen (a contract recorded before
  // NUM2 has none: its service's default).
  const fallback = c.codeClassification ?? meta.data?.defaultClassifications[c.serviceCode] ?? '';
  const m = useMutation({
    mutationFn: () => post<ContractFull>(`/it/contracts/${c._id}/renew`, { startDate: f.startDate, endDate: f.endDate, valueHalalas: toHalalas(f.value), responseTimeText: f.responseTimeText, attachmentIds: files.map((x) => x.attachmentId), notes: f.notes, codeClassification: (f.codeClassification || fallback) || undefined }),
    ...useContractWrite(c, onClose, (next) => navigate(`/it/contracts/${next._id}`)),
  });
  const e = fieldErrorsFrom(m.error);
  return (
    <SimpleForm title={t('it.contracts.renew')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <p className="text-xs text-slate-500">{t('it.contracts.renewHint', { number: contractRef(c) })}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('it.contracts.fields.start')} required error={e.startDate}>
          <Input type="date" value={f.startDate} onChange={(ev) => setF({ ...f, startDate: ev.target.value })} />
        </Field>
        <Field label={t('it.contracts.fields.end')} required error={e.endDate}>
          <Input type="date" value={f.endDate} onChange={(ev) => setF({ ...f, endDate: ev.target.value })} />
        </Field>
        <Field label={t('it.contracts.fields.value')} required error={e.valueHalalas}>
          <Input dir="ltr" inputMode="decimal" value={f.value} onChange={(ev) => setF({ ...f, value: ev.target.value })} />
        </Field>
        <Field label={t('it.contracts.fields.response')} error={e.responseTimeText}>
          <Input value={f.responseTimeText} onChange={(ev) => setF({ ...f, responseTimeText: ev.target.value })} />
        </Field>
      </div>
      {meta.data && <ClassificationField meta={meta.data} value={f.codeClassification} fallback={fallback} onChange={(v) => setF({ ...f, codeClassification: v })} error={e.codeClassification} hint={t('it.contracts.coding.renewClassificationHint')} />}
      <Field label={t('it.contracts.fields.files')}>
        <FilesInput files={files} onChange={setFiles} />
      </Field>
      <Field label={t('it.assets.fields.notes')}>
        <Textarea rows={2} value={f.notes} onChange={(ev) => setF({ ...f, notes: ev.target.value })} />
      </Field>
    </SimpleForm>
  );
}
function RateDialog({ c, onClose }: { c: ContractFull; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ quality: '', commitment: '', note: '' });
  const m = useMutation({ mutationFn: () => post<ContractFull>(`/it/contracts/${c._id}/ratings`, { quality: Number(f.quality), commitment: Number(f.commitment), note: f.note }), ...useContractWrite(c, onClose) });
  const e = fieldErrorsFrom(m.error);
  const stars = (v: string, on: (v: string) => void, label: string) => (
    <Select value={v} onChange={(ev) => on(ev.target.value)} aria-label={label}>
      <option value="">—</option>
      {[1, 2, 3, 4, 5].map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </Select>
  );
  return (
    <SimpleForm title={t('it.contracts.rate')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('it.contracts.quality')} required error={e.quality}>
          {stars(f.quality, (v) => setF({ ...f, quality: v }), t('it.contracts.quality'))}
        </Field>
        <Field label={t('it.contracts.commitment')} required error={e.commitment}>
          {stars(f.commitment, (v) => setF({ ...f, commitment: v }), t('it.contracts.commitment'))}
        </Field>
      </div>
      <Field label={t('it.assets.fields.notes')} error={e.note}>
        <Textarea rows={2} value={f.note} onChange={(ev) => setF({ ...f, note: ev.target.value })} />
      </Field>
      <p className="text-xs text-slate-500">{t('it.contracts.rateHint')}</p>
    </SimpleForm>
  );
}
function ContractNotesDialog({ c, onClose }: { c: ContractFull; onClose: () => void }) {
  const { t } = useTranslation();
  const [notes, setNotes] = useState(c.notes);
  const [files, setFiles] = useState<Picked[]>([]);
  const m = useMutation({
    mutationFn: () => patch<ContractFull>(`/it/contracts/${c._id}`, { notes, ...(files.length ? { attachmentIds: [...c.attachmentIds, ...files.map((x) => x.attachmentId)] } : {}) }),
    ...useContractWrite(c, onClose),
  });
  return (
    <SimpleForm title={t('it.contracts.addNotes')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <Field label={t('it.assets.fields.notes')}>
        <Textarea rows={4} value={notes} onChange={(ev) => setNotes(ev.target.value)} />
      </Field>
      <Field label={t('it.contracts.fields.files')}>
        <FilesInput files={files} onChange={setFiles} />
      </Field>
    </SimpleForm>
  );
}

// ================================================================================================================
// «الأنظمة والمنصات» [IT §7.5]
// ================================================================================================================
interface SystemCard {
  _id: string;
  nameAr: string;
  kindCode: string;
  kindAr: string;
  ownerUserId: string | null;
  ownerName: string;
  contractId: string | null;
  contractNumber: string;
  contractCode: string | null;
  hosting: string;
  hostAssetId: string | null;
  hostAssetNumber: string;
  locations: Loc[];
  version: string;
  critical: boolean;
  notes: string;
  state: 'up' | 'down';
  stateAr: string;
  openOutages: { _id: string; number: string }[];
  lastUpdate: { day: string; version: string } | null;
}
interface SystemFull extends SystemCard {
  releases: { _id: string; day: string; version: string; description: string; plannedDowntimeMinutes: number | null; byName: string }[];
  outages: { _id: string; number: string; title: string; startedAt: string; endedAt: string | null; ongoing: boolean; cause: string }[];
  downMinutesThisMonth: number;
  canEdit: boolean;
}

/** `/it/systems` — «الأنظمة والمنصات». */
export function ItSystemsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const kind = params.get('kindCode') ?? '';
  const state = params.get('state') ?? '';
  // «أنظمة حرجة» (QA-e IT-2): the list is not paginated (the API returns every system), so the tile filters it here.
  const critical = params.get('critical') === 'true';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const all = () => {
    const next = new URLSearchParams(params);
    next.delete('state');
    next.delete('critical');
    setParams(next, { replace: true });
  };
  const q = useQuery({
    queryKey: ['it', 'systems', kind, state],
    queryFn: () => get<{ canEdit: boolean; counts: { total: number; down: number; critical: number }; kinds: { code: string; labelAr: string }[]; items: SystemCard[] }>(`/it/systems${query({ kindCode: kind, state })}`),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const items = critical ? q.data.items.filter((s) => s.critical) : q.data.items;
  return (
    <>
      <PageHeader title={t('it.systems.title')} subtitle={t('it.systems.subtitle')} actions={q.data.canEdit ? <Button onClick={() => setCreating(true)}>{t('it.systems.new')}</Button> : undefined} />
      <Tiles
        items={[
          { key: 'all', label: t('it.systems.total'), n: q.data.counts.total, active: !state && !critical, on: all },
          { key: 'down', label: t('it.systems.down'), n: q.data.counts.down, active: state === 'down', on: () => set('state', state === 'down' ? '' : 'down') },
          { key: 'critical', label: t('it.systems.critical'), n: q.data.counts.critical, active: critical, on: () => set('critical', critical ? '' : 'true') },
        ]}
      />
      <div className="mb-3 max-w-xs">
        <Select value={kind} onChange={(e) => set('kindCode', e.target.value)} aria-label={t('it.systems.fields.kind')}>
          <option value="">{t('it.systems.allKinds')}</option>
          {q.data.kinds.map((k) => (
            <option key={k.code} value={k.code}>
              {k.labelAr}
            </option>
          ))}
        </Select>
      </div>
      {!items.length ? (
        <EmptyState title={t('it.systems.empty')} />
      ) : (
        <Table head={[t('it.systems.fields.name'), t('it.systems.fields.kind'), t('it.systems.fields.owner'), t('it.systems.fields.version'), t('it.systems.fields.state')]}>
          {items.map((s) => (
            <tr key={s._id} className="border-t border-slate-100">
              <Td>
                <Link to={`/it/systems/${s._id}`} className="text-brand-700">
                  {s.nameAr}
                </Link>
                {s.critical && (
                  <span className="ms-2">
                    <Badge tone="amber">{t('it.systems.criticalBadge')}</Badge>
                  </span>
                )}
              </Td>
              <Td>{s.kindAr}</Td>
              <Td>{s.ownerName || '—'}</Td>
              <Td>
                <span dir="ltr">{s.version || '—'}</span>
              </Td>
              <Td>
                <Badge tone={s.state === 'up' ? 'green' : 'red'}>{s.stateAr}</Badge>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && <SystemDialog s={null} kinds={q.data.kinds} onClose={() => setCreating(false)} />}
    </>
  );
}

function SystemDialog({ s, kinds, onClose }: { s: SystemFull | null; kinds: { code: string; labelAr: string }[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const it = useItMeta();
  const assetsMeta = useAssetsMeta();
  const contracts = useQuery({ queryKey: ['it', 'contracts', '', ''], queryFn: () => get<{ items: ContractCard[] }>('/it/contracts') });
  const [f, setF] = useState({ nameAr: s?.nameAr ?? '', kindCode: s?.kindCode ?? '', ownerUserId: s?.ownerUserId ?? '', contractId: s?.contractId ?? '', hosting: s?.hosting ?? '', version: s?.version ?? '', critical: s?.critical ?? false, notes: s?.notes ?? '' });
  const [locs, setLocs] = useState<{ branchId: string; siteId: string }[]>((s?.locations ?? []).map((l) => ({ branchId: l.branchId, siteId: l.siteId ?? '' })));
  const up = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const m = useMutation({
    mutationFn: () => {
      const b = { ...f, ownerUserId: f.ownerUserId || null, contractId: f.contractId || null, locations: locs.filter((l) => l.branchId).map(locBody) };
      return s ? patch<SystemFull>(`/it/systems/${s._id}`, b) : post<SystemFull>('/it/systems', b);
    },
    onSuccess: (next) => {
      qc.setQueryData(['it', 'system', next._id], next);
      qc.invalidateQueries({ queryKey: ['it', 'systems'] });
      toast(t('it.file.done'));
      onClose();
    },
  });
  const e = fieldErrorsFrom(m.error);
  return (
    <SimpleForm title={s ? t('actions.edit') : t('it.systems.new')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('it.systems.fields.name')} required error={e.nameAr}>
          <Input value={f.nameAr} onChange={(ev) => up({ nameAr: ev.target.value })} />
        </Field>
        <Field label={t('it.systems.fields.kind')} required error={e.kindCode}>
          <Select value={f.kindCode} onChange={(ev) => up({ kindCode: ev.target.value })}>
            <option value="">—</option>
            {kinds.map((k) => (
              <option key={k.code} value={k.code}>
                {k.labelAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.systems.fields.owner')} error={e.ownerUserId}>
          <Select value={f.ownerUserId} onChange={(ev) => up({ ownerUserId: ev.target.value })}>
            <option value="">—</option>
            {(it.data?.people ?? []).map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.systems.fields.contract')} error={e.contractId}>
          <Select value={f.contractId} onChange={(ev) => up({ contractId: ev.target.value })}>
            <option value="">—</option>
            {(contracts.data?.items ?? []).map((c) => (
              <option key={c._id} value={c._id}>
                {`${contractRef(c)} — ${c.titleAr}`}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.systems.fields.hosting')} hint={t('it.systems.hostingHint')} error={e.hosting}>
          <Input value={f.hosting} onChange={(ev) => up({ hosting: ev.target.value })} />
        </Field>
        <Field label={t('it.systems.fields.version')} error={e.version}>
          <Input dir="ltr" value={f.version} onChange={(ev) => up({ version: ev.target.value })} />
        </Field>
      </div>
      <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
        <input type="checkbox" checked={f.critical} onChange={(ev) => up({ critical: ev.target.checked })} />
        {t('it.systems.fields.critical')}
      </label>
      {assetsMeta.data && (
        <Field label={t('it.systems.fields.locations')} error={e.locations}>
          <LocationsInput meta={assetsMeta.data} value={locs} onChange={setLocs} />
        </Field>
      )}
      <Field label={t('it.assets.fields.notes')}>
        <Textarea rows={2} value={f.notes} onChange={(ev) => up({ notes: ev.target.value })} />
      </Field>
    </SimpleForm>
  );
}

/** `/it/systems/:id` — the system, its updates and its outages. */
export function ItSystemPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['it', 'system', id], queryFn: () => get<SystemFull>(`/it/systems/${id}`) });
  const kinds = useQuery({ queryKey: ['it', 'systems', '', ''], queryFn: () => get<{ kinds: { code: string; labelAr: string }[] }>('/it/systems') });
  const [dialog, setDialog] = useState<'edit' | 'release' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const s = q.data;
  return (
    <>
      <PageHeader
        title={s.nameAr}
        subtitle={s.kindAr}
        actions={
          s.canEdit ? (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setDialog('edit')}>
                {t('actions.edit')}
              </Button>
              <Button onClick={() => setDialog('release')}>{t('it.systems.addRelease')}</Button>
            </div>
          ) : undefined
        }
      />
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title={t('it.systems.data')}>
          <Row label={t('it.systems.fields.state')}>
            <Badge tone={s.state === 'up' ? 'green' : 'red'}>{s.stateAr}</Badge>
          </Row>
          <Row label={t('it.systems.fields.owner')}>{s.ownerName || '—'}</Row>
          <Row label={t('it.systems.fields.version')}>
            <span dir="ltr">{s.version || '—'}</span>
          </Row>
          <Row label={t('it.systems.fields.critical')}>{s.critical ? t('common.yes') : t('common.no')}</Row>
          <Row label={t('it.systems.fields.hosting')}>{[s.hosting, s.hostAssetNumber].filter(Boolean).join(' — ') || '—'}</Row>
          <Row label={t('it.systems.fields.contract')}>
            {s.contractId ? (
              <Link to={`/it/contracts/${s.contractId}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                {s.contractCode ?? s.contractNumber}
              </Link>
            ) : (
              '—'
            )}
          </Row>
          <Row label={t('it.systems.fields.locations')}>
            <LocList items={s.locations} />
          </Row>
          <Row label={t('it.systems.downThisMonth')}>{t('it.systems.minutes', { n: s.downMinutesThisMonth })}</Row>
          {s.notes && <Row label={t('it.assets.fields.notes')}>{s.notes}</Row>}
        </Card>
        <Card title={t('it.systems.releases')}>
          {!s.releases.length ? (
            <p className="text-sm text-slate-500">{t('it.systems.noReleases')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {s.releases.map((r) => (
                <li key={r._id} className="border-b border-slate-100 pb-1 last:border-0">
                  <span className="font-medium">{r.day}</span> {r.version && <span dir="ltr">({r.version})</span>} — {r.description}
                  <div className="text-xs text-slate-500">
                    {r.byName}
                    {r.plannedDowntimeMinutes ? ` · ${t('it.systems.plannedDowntime', { n: r.plannedDowntimeMinutes })}` : ''}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('it.outages.title')}>
          {!s.outages.length ? (
            <p className="text-sm text-slate-500">{t('it.outages.empty')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {s.outages.map((o) => (
                <li key={o._id}>
                  <Link to={`/it/outages/${o._id}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                    {o.number}
                  </Link>{' '}
                  {o.title} · {formatDateTime(o.startedAt)} <Badge tone={o.ongoing ? 'red' : 'slate'}>{o.ongoing ? t('it.outages.ongoing') : t('it.outages.ended')}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {dialog === 'edit' && kinds.data && <SystemDialog s={s} kinds={kinds.data.kinds} onClose={() => setDialog(null)} />}
      {dialog === 'release' && <ReleaseDialog s={s} onClose={() => setDialog(null)} />}
    </>
  );
}
function ReleaseDialog({ s, onClose }: { s: SystemFull; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({ day: '', version: '', description: '', minutes: '' });
  const m = useMutation({
    mutationFn: () => post<SystemFull>(`/it/systems/${s._id}/releases`, { day: f.day, version: f.version, description: f.description, plannedDowntimeMinutes: f.minutes ? Number(f.minutes) : null }),
    onSuccess: (next) => {
      qc.setQueryData(['it', 'system', s._id], next);
      qc.invalidateQueries({ queryKey: ['it', 'systems'] });
      onClose();
    },
  });
  const e = fieldErrorsFrom(m.error);
  return (
    <SimpleForm title={t('it.systems.addRelease')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('it.systems.fields.day')} required error={e.day}>
          <Input type="date" value={f.day} onChange={(ev) => setF({ ...f, day: ev.target.value })} />
        </Field>
        <Field label={t('it.systems.fields.version')} error={e.version}>
          <Input dir="ltr" value={f.version} onChange={(ev) => setF({ ...f, version: ev.target.value })} />
        </Field>
        <Field label={t('it.systems.fields.downtime')} error={e.plannedDowntimeMinutes}>
          <Input dir="ltr" inputMode="numeric" value={f.minutes} onChange={(ev) => setF({ ...f, minutes: ev.target.value })} />
        </Field>
      </div>
      <Field label={t('it.systems.fields.description')} required error={e.description}>
        <Textarea rows={3} value={f.description} onChange={(ev) => setF({ ...f, description: ev.target.value })} />
      </Field>
    </SimpleForm>
  );
}

// ================================================================================================================
// «الأعطال والانقطاعات» [IT §7.6]
// ================================================================================================================
interface OutageCard {
  _id: string;
  number: string;
  kindCode: string;
  kindAr: string;
  title: string;
  systems: { _id: string; nameAr: string }[];
  assets: { _id: string; number: string }[];
  location: Loc | null;
  startedAt: string;
  endedAt: string | null;
  state: 'ongoing' | 'ended';
  stateAr: string;
  durationMinutes: number;
  details: string;
  cause: string;
  actions: string;
  contract: { _id: string; number: string; code: string | null; responseHours: number | null } | null;
  vendorCalledAt: string | null;
  vendorAnsweredAt: string | null;
  vendorAnswerMinutes: number | null;
  withinAgreed: boolean | null;
  requests: number;
}
interface OutageFull extends OutageCard {
  updates: { note: string; byName: string; at: string }[];
  linked: { sourceType: string; sourceId: string; label: string; link: string }[];
  canEdit: boolean;
}

/** `/it/outages` — «الأعطال والانقطاعات». */
export function ItOutagesPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const state = params.get('state') ?? '';
  // «هذا الشهر» filters on the API's own `from` (the first day of the Riyadh month), the figure its count is (QA-e).
  const monthFirst = `${riyadhToday().slice(0, 8)}01`;
  const from = params.get('from') ?? '';
  const q = useQuery({
    queryKey: ['it', 'outages', state, from],
    queryFn: () => get<{ canEdit: boolean; counts: { ongoing: number; thisMonth: number }; kinds: { code: string; labelAr: string }[]; items: OutageCard[] }>(`/it/outages${query({ state, from })}`),
  });
  const set = (k: 'state' | 'from', v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  return (
    <>
      <PageHeader title={t('it.outages.title')} subtitle={t('it.outages.subtitle')} actions={q.data.canEdit ? <Button onClick={() => setCreating(true)}>{t('it.outages.new')}</Button> : undefined} />
      <Tiles
        items={[
          { key: 'ongoing', label: t('it.outages.ongoing'), n: q.data.counts.ongoing, active: state === 'ongoing', on: () => set('state', state === 'ongoing' ? '' : 'ongoing') },
          { key: 'month', label: t('it.outages.thisMonth'), n: q.data.counts.thisMonth, active: from === monthFirst, on: () => set('from', from === monthFirst ? '' : monthFirst) },
        ]}
      />
      {!q.data.items.length ? (
        <EmptyState title={t('it.outages.empty')} />
      ) : (
        <Table primary={[0, 2, 3, 5]} head={[t('it.outages.fields.number'), t('it.outages.fields.kind'), t('it.outages.fields.hit'), t('it.outages.fields.started'), t('it.outages.fields.duration'), t('it.outages.fields.state')]}>
          {q.data.items.map((o) => (
            <tr key={o._id} className="border-t border-slate-100">
              <Td>
                <Link to={`/it/outages/${o._id}`} className="font-mono text-brand-700" dir="ltr">
                  {o.number}
                </Link>
                <div className="text-xs text-slate-500">{o.title}</div>
              </Td>
              <Td>{o.kindAr}</Td>
              <Td className="text-xs">{[...o.systems.map((s) => s.nameAr), ...o.assets.map((a) => a.number), o.location?.nameAr].filter(Boolean).join(t('common.listSeparator'))}</Td>
              <Td>{formatDateTime(o.startedAt)}</Td>
              <Td>{t('it.systems.minutes', { n: o.durationMinutes })}</Td>
              <Td>
                <Badge tone={o.state === 'ongoing' ? 'red' : 'slate'}>{o.stateAr}</Badge>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && <OutageDialog kinds={q.data.kinds} onClose={() => setCreating(false)} />}
    </>
  );
}

function OutageDialog({ kinds, onClose }: { kinds: { code: string; labelAr: string }[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const assetsMeta = useAssetsMeta();
  const systems = useQuery({ queryKey: ['it', 'systems', '', ''], queryFn: () => get<{ items: SystemCard[] }>('/it/systems') });
  const [f, setF] = useState({ kindCode: '', title: '', startedAt: nowLocal(), details: '' });
  const [systemIds, setSystemIds] = useState<string[]>([]);
  const [loc, setLoc] = useState({ branchId: '', siteId: '' });
  const m = useMutation({
    mutationFn: () => post<OutageFull>('/it/outages', { kindCode: f.kindCode, title: f.title, startedAt: isoOf(f.startedAt), details: f.details, systemIds, location: loc.branchId ? locBody(loc) : null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['it', 'outages'] });
      qc.invalidateQueries({ queryKey: ['it', 'systems'] });
      onClose();
    },
  });
  const e = fieldErrorsFrom(m.error);
  return (
    <SimpleForm title={t('it.outages.new')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('it.outages.fields.kind')} required error={e.kindCode}>
          <Select value={f.kindCode} onChange={(ev) => setF({ ...f, kindCode: ev.target.value })}>
            <option value="">—</option>
            {kinds.map((k) => (
              <option key={k.code} value={k.code}>
                {k.labelAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.outages.fields.started')} required error={e.startedAt}>
          <Input type="datetime-local" value={f.startedAt} onChange={(ev) => setF({ ...f, startedAt: ev.target.value })} />
        </Field>
      </div>
      <Field label={t('it.outages.fields.title')} required error={e.title}>
        <Input value={f.title} onChange={(ev) => setF({ ...f, title: ev.target.value })} />
      </Field>
      <Field label={t('it.outages.fields.systems')} hint={t('it.outages.hitHint')} error={e.systemIds}>
        <ul className="max-h-40 space-y-1 overflow-y-auto rounded border border-slate-200 p-2 text-sm">
          {(systems.data?.items ?? []).map((s) => (
            <li key={s._id}>
              <label className={`flex items-center gap-2 ${TAP_ROW}`}>
                <input type="checkbox" checked={systemIds.includes(s._id)} onChange={(ev) => setSystemIds(ev.target.checked ? [...systemIds, s._id] : systemIds.filter((x) => x !== s._id))} />
                {s.nameAr}
              </label>
            </li>
          ))}
        </ul>
      </Field>
      {assetsMeta.data && (
        <Field label={t('it.outages.fields.location')} error={e.location ?? e['location.branchId']}>
          <LocationPicker meta={assetsMeta.data} value={loc} onChange={setLoc} />
        </Field>
      )}
      <Field label={t('it.outages.fields.details')}>
        <Textarea rows={2} value={f.details} onChange={(ev) => setF({ ...f, details: ev.target.value })} />
      </Field>
    </SimpleForm>
  );
}

/** `/it/outages/:id` — the outage, its log, the vendor's answer, the requests it produced, and ending it. */
export function ItOutagePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['it', 'outage', id], queryFn: () => get<OutageFull>(`/it/outages/${id}`) });
  const [dialog, setDialog] = useState<'note' | 'end' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const o = q.data;
  return (
    <>
      <PageHeader
        title={`${o.number} — ${o.title}`}
        subtitle={o.kindAr}
        actions={
          o.canEdit ? (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setDialog('note')}>
                {t('it.outages.addNote')}
              </Button>
              {o.state === 'ongoing' && <Button onClick={() => setDialog('end')}>{t('it.outages.end')}</Button>}
            </div>
          ) : undefined
        }
      />
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title={t('it.outages.data')}>
          <Row label={t('it.outages.fields.state')}>
            <Badge tone={o.state === 'ongoing' ? 'red' : 'slate'}>{o.stateAr}</Badge>
          </Row>
          <Row label={t('it.outages.fields.started')}>{formatDateTime(o.startedAt)}</Row>
          {o.endedAt && <Row label={t('it.outages.fields.ended')}>{formatDateTime(o.endedAt)}</Row>}
          <Row label={t('it.outages.fields.duration')}>{t('it.systems.minutes', { n: o.durationMinutes })}</Row>
          <Row label={t('it.outages.fields.systems')}>
            {o.systems.length
              ? o.systems.map((s, i) => (
                  <span key={s._id}>
                    {i > 0 && t('common.listSeparator')}
                    <Link to={`/it/systems/${s._id}`} className={`text-brand-700 ${TAP}`}>
                      {s.nameAr}
                    </Link>
                  </span>
                ))
              : '—'}
          </Row>
          <Row label={t('it.outages.fields.assets')}>
            {o.assets.length
              ? o.assets.map((a, i) => (
                  <span key={a._id}>
                    {i > 0 && t('common.listSeparator')}
                    <Link to={`/it/assets/${a._id}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                      {a.number}
                    </Link>
                  </span>
                ))
              : '—'}
          </Row>
          <Row label={t('it.outages.fields.location')}>{o.location?.nameAr ?? '—'}</Row>
          {o.details && <Row label={t('it.outages.fields.details')}>{o.details}</Row>}
          {o.cause && <Row label={t('it.outages.fields.cause')}>{o.cause}</Row>}
          {o.actions && <Row label={t('it.outages.fields.actions')}>{o.actions}</Row>}
        </Card>
        <Card title={t('it.outages.vendor')}>
          <Row label={t('it.systems.fields.contract')}>
            {o.contract ? (
              <Link to={`/it/contracts/${o.contract._id}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                {contractRef(o.contract)}
              </Link>
            ) : (
              '—'
            )}
          </Row>
          <Row label={t('it.outages.fields.called')}>{o.vendorCalledAt ? formatDateTime(o.vendorCalledAt) : '—'}</Row>
          <Row label={t('it.outages.fields.answered')}>{o.vendorAnsweredAt ? formatDateTime(o.vendorAnsweredAt) : '—'}</Row>
          {o.vendorAnswerMinutes !== null && (
            <Row label={t('it.outages.fields.answerTime')}>
              {t('it.outages.answeredIn', { n: o.vendorAnswerMinutes })}{' '}
              {o.withinAgreed !== null && <Badge tone={o.withinAgreed ? 'green' : 'red'}>{o.withinAgreed ? t('it.outages.within') : t('it.outages.beyond')}</Badge>}
            </Row>
          )}
        </Card>
        <Card title={t('it.outages.log')}>
          <ol className="space-y-2 text-sm">
            {o.updates.map((u, i) => (
              <li key={i} className="border-b border-slate-100 pb-1 last:border-0">
                {u.note}
                <div className="text-xs text-slate-500">
                  {u.byName} · {formatDateTime(u.at)}
                </div>
              </li>
            ))}
          </ol>
        </Card>
        <Card title={t('it.outages.linked')}>
          {!o.linked.length ? (
            <p className="text-sm text-slate-500">{t('it.outages.noLinked')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {o.linked.map((l) => (
                <li key={l.sourceId}>
                  <Link to={l.link} className={`text-brand-700 ${TAP}`}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {dialog === 'note' && <OutageNoteDialog o={o} onClose={() => setDialog(null)} />}
      {dialog === 'end' && <OutageEndDialog o={o} onClose={() => setDialog(null)} />}
    </>
  );
}
function useOutageWrite(o: OutageFull, onClose: () => void) {
  const qc = useQueryClient();
  return {
    onSuccess: (next: OutageFull) => {
      qc.setQueryData(['it', 'outage', o._id], next);
      qc.invalidateQueries({ queryKey: ['it', 'outages'] });
      qc.invalidateQueries({ queryKey: ['it', 'systems'] });
      onClose();
    },
  };
}
function OutageNoteDialog({ o, onClose }: { o: OutageFull; onClose: () => void }) {
  const { t } = useTranslation();
  const contracts = useQuery({ queryKey: ['it', 'contracts', '', ''], queryFn: () => get<{ items: ContractCard[] }>('/it/contracts') });
  const [f, setF] = useState({ note: '', contractId: o.contract?._id ?? '', called: '', answered: '' });
  const m = useMutation({
    mutationFn: () =>
      post<OutageFull>(`/it/outages/${o._id}/notes`, {
        note: f.note,
        ...(f.contractId !== (o.contract?._id ?? '') ? { contractId: f.contractId || null } : {}),
        ...(f.called ? { vendorCalledAt: isoOf(f.called) } : {}),
        ...(f.answered ? { vendorAnsweredAt: isoOf(f.answered) } : {}),
      }),
    ...useOutageWrite(o, onClose),
  });
  const e = fieldErrorsFrom(m.error);
  return (
    <SimpleForm title={t('it.outages.addNote')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <Field label={t('it.outages.fields.note')} required error={e.note}>
        <Textarea rows={3} value={f.note} onChange={(ev) => setF({ ...f, note: ev.target.value })} />
      </Field>
      {!o.vendorCalledAt && (
        <Field label={t('it.systems.fields.contract')} error={e.contractId}>
          <Select value={f.contractId} onChange={(ev) => setF({ ...f, contractId: ev.target.value })}>
            <option value="">—</option>
            {(contracts.data?.items ?? []).map((c) => (
              <option key={c._id} value={c._id}>
                {`${contractRef(c)} — ${c.partyName}`}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {!o.vendorCalledAt && (
          <Field label={t('it.outages.fields.called')} error={e.vendorCalledAt}>
            <Input type="datetime-local" value={f.called} onChange={(ev) => setF({ ...f, called: ev.target.value })} />
          </Field>
        )}
        {!o.vendorAnsweredAt && (
          <Field label={t('it.outages.fields.answered')} error={e.vendorAnsweredAt}>
            <Input type="datetime-local" value={f.answered} onChange={(ev) => setF({ ...f, answered: ev.target.value })} />
          </Field>
        )}
      </div>
    </SimpleForm>
  );
}
function OutageEndDialog({ o, onClose }: { o: OutageFull; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ endedAt: nowLocal(), cause: '', actions: '' });
  const m = useMutation({ mutationFn: () => post<OutageFull>(`/it/outages/${o._id}/end`, { endedAt: isoOf(f.endedAt), cause: f.cause, actions: f.actions }), ...useOutageWrite(o, onClose) });
  const e = fieldErrorsFrom(m.error);
  return (
    <SimpleForm title={t('it.outages.end')} error={m.error} loading={m.isPending} onClose={onClose} onSubmit={() => m.mutate()}>
      <Field label={t('it.outages.fields.ended')} required error={e.endedAt}>
        <Input type="datetime-local" value={f.endedAt} onChange={(ev) => setF({ ...f, endedAt: ev.target.value })} />
      </Field>
      <Field label={t('it.outages.fields.cause')} required error={e.cause}>
        <Textarea rows={2} value={f.cause} onChange={(ev) => setF({ ...f, cause: ev.target.value })} />
      </Field>
      <Field label={t('it.outages.fields.actions')} error={e.actions}>
        <Textarea rows={2} value={f.actions} onChange={(ev) => setF({ ...f, actions: ev.target.value })} />
      </Field>
    </SimpleForm>
  );
}

// ================================================================================================================
// «الشبكات والبنية التحتية» per branch and operating site [IT §7.6]
// ================================================================================================================
interface DeviceGroup {
  count: number;
  working: number;
  items: { _id: string; number: string; typeAr: string; status: string; label: string }[];
}
interface SysRef {
  _id: string;
  nameAr: string;
  kindAr: string;
  state: 'up' | 'down';
  stateAr: string;
}
interface InfraCard {
  key: string;
  branchId: string;
  siteId: string | null;
  nameAr: string;
  branchNameAr: string;
  internet: SysRef[];
  network: DeviceGroup;
  wifi: DeviceGroup;
  cameras: DeviceGroup | null;
  servers: DeviceGroup;
  otherDevices: DeviceGroup;
  hosting: SysRef[];
  systems: SysRef[];
  outages: { open: { _id: string; number: string; title: string; startedAt: string }[]; thisMonth: number };
  contracts: { _id: string; number: string; code: string | null; titleAr: string; serviceAr: string; endDate: string; state: string; stateAr: string }[];
}

/** `/it/infrastructure` — one card per branch and per operating site, from what is already recorded there. */
export function ItInfrastructurePage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['it', 'infrastructure'], queryFn: () => get<{ camerasShown: boolean; cards: InfraCard[] }>('/it/infrastructure') });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const devices = (label: string, g: DeviceGroup) => (
    <Row label={label}>
      {g.count ? (
        <span>
          {t('it.infra.devices', { n: g.count, working: g.working })}{' '}
          {g.items.map((a) => (
            <Link key={a._id} to={`/it/assets/${a._id}`} className={`ms-1 font-mono text-xs text-brand-700 ${TAP}`} dir="ltr">
              {a.number}
            </Link>
          ))}
        </span>
      ) : (
        '—'
      )}
    </Row>
  );
  const systems = (label: string, xs: SysRef[]) => (
    <Row label={label}>
      {xs.length
        ? xs.map((s, i) => (
            <span key={s._id}>
              {i > 0 && t('common.listSeparator')}
              <Link to={`/it/systems/${s._id}`} className={`text-brand-700 ${TAP}`}>
                {s.nameAr}
              </Link>{' '}
              <Badge tone={s.state === 'up' ? 'green' : 'red'}>{s.stateAr}</Badge>
            </span>
          ))
        : '—'}
    </Row>
  );
  return (
    <>
      <PageHeader title={t('it.infra.title')} subtitle={t('it.infra.subtitle')} />
      {!q.data.camerasShown && <p className="mb-3 text-xs text-slate-500">{t('it.infra.camerasOff')}</p>}
      {!q.data.cards.length ? (
        <EmptyState title={t('it.infra.empty')} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {q.data.cards.map((c) => (
            <Card key={c.key} title={c.siteId ? `${c.branchNameAr} — ${c.nameAr}` : c.nameAr}>
              {systems(t('it.infra.internet'), c.internet)}
              {devices(t('it.infra.network'), c.network)}
              {devices(t('it.infra.wifi'), c.wifi)}
              {c.cameras && devices(t('it.infra.cameras'), c.cameras)}
              {devices(t('it.infra.servers'), c.servers)}
              {!!c.otherDevices.count && devices(t('it.infra.other'), c.otherDevices)}
              {systems(t('it.infra.hosting'), c.hosting)}
              {systems(t('it.infra.systems'), c.systems)}
              <Row label={t('it.infra.outages')}>
                {c.outages.open.length ? (
                  c.outages.open.map((o) => (
                    <Link key={o._id} to={`/it/outages/${o._id}`} className={`ms-1 font-mono text-xs text-red-700 ${TAP}`} dir="ltr">
                      {o.number}
                    </Link>
                  ))
                ) : (
                  <span className="text-slate-500">{t('it.infra.noOpen')}</span>
                )}{' '}
                <span className="text-xs text-slate-500">{t('it.infra.thisMonth', { n: c.outages.thisMonth })}</span>
              </Row>
              <Row label={t('it.infra.contracts')}>
                {c.contracts.length
                  ? c.contracts.map((x, i) => (
                      <span key={x._id}>
                        {i > 0 && t('common.listSeparator')}
                        <Link to={`/it/contracts/${x._id}`} className={`font-mono text-brand-700 ${TAP}`} dir="ltr">
                          {contractRef(x)}
                        </Link>{' '}
                        {x.serviceAr} <Badge tone={CONTRACT_TONE[x.state]}>{x.stateAr}</Badge>
                      </span>
                    ))
                  : '—'}
              </Row>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
