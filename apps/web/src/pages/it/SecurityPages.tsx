import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { IT_BACKUP_KIND_AR, IT_BACKUP_KINDS, IT_BACKUP_RESULT_AR, IT_BACKUP_RESULTS, IT_REVIEW_SCOPE_AR, IT_REVIEW_SCOPES, IT_SEC_KIND_AR, IT_SEC_KINDS, IT_SEC_SEVERITIES, IT_SEC_SEVERITY_AR, IT_SEC_STATE_AR, IT_SEC_STATES } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { SimpleForm, Tiles } from './InfraPages';
import { query } from './_data';
import { TAP, TAP_ROW } from './_ui';

/**
 * it5 «الأمن والصلاحيات / الوصول والنسخ الاحتياطي والحوادث» [IT §7.5; plan §3.9; DECISIONS §32 Q25–Q27]: the register
 * of vulnerabilities and incidents, the backup runs per system, the access reviews, and the platform's own account
 * facts (read where they live). The server decides who sees rows, counts or nothing.
 */
type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue';
const SEVERITY_TONE: Record<string, Tone> = { critical: 'red', high: 'amber', medium: 'blue', low: 'slate' };
const STATE_TONE: Record<string, Tone> = { open: 'red', in_progress: 'amber', closed: 'green' };
interface SecMeta {
  canWrite: boolean;
  accountFacts: boolean;
  accountRows: boolean;
  canReview: boolean;
  people: { userId: string; fullNameAr: string }[];
  systems: { _id: string; nameAr: string }[];
  assets: { _id: string; number: string }[];
}
interface ItemCard {
  _id: string;
  number: string;
  kind: string;
  kindAr: string;
  title: string;
  severity: string;
  severityAr: string;
  state: string;
  stateAr: string;
  foundOn: string;
  ownerName: string;
  systems: { _id: string; nameAr: string }[];
  closedAt: string | null;
}
interface ItemFull extends ItemCard {
  foundHow: string;
  details: string;
  assets: { _id: string; number: string }[];
  updates: { action: string; from: string; to: string; note: string; byName: string; at: string }[];
  can: { start: boolean; note: boolean; close: boolean; reopen: boolean };
}
const useSecMeta = () => useQuery({ queryKey: ['it', 'security', 'meta'], queryFn: () => get<SecMeta>('/it/security/meta'), staleTime: 60_000 });
const TABS = ['items', 'backups', 'reviews', 'facts'] as const;
type Tab = (typeof TABS)[number];

export function ItSecurityPage() {
  const { t } = useTranslation();
  const meta = useSecMeta();
  const [params, setParams] = useSearchParams();
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (meta.isLoading || !meta.data) return <Spinner />;
  const m = meta.data;
  const tabs = TABS.filter((x) => (x === 'reviews' || x === 'facts' ? m.accountFacts : true));
  const tab = (tabs.includes(params.get('tab') as Tab) ? params.get('tab') : 'items') as Tab;
  return (
    <>
      <PageHeader title={t('it.security.title')} subtitle={t('it.security.subtitle')} />
      <div className="mb-3 flex flex-wrap gap-2">
        {tabs.map((x) => (
          <Button key={x} variant={x === tab ? 'primary' : 'secondary'} aria-pressed={x === tab} onClick={() => setParams(x === 'items' ? {} : { tab: x })}>
            {t(`it.security.tabs.${x}`)}
          </Button>
        ))}
      </div>
      {tab === 'items' && <Items m={m} />}
      {tab === 'backups' && <Backups m={m} />}
      {tab === 'reviews' && <Reviews />}
      {tab === 'facts' && <Facts />}
    </>
  );
}

// ---- The register ---------------------------------------------------------------------------------------------------
function Items({ m }: { m: SecMeta }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const f = { kind: params.get('kind') ?? '', severity: params.get('severity') ?? '', state: params.get('state') ?? '', open: params.get('open') ?? '' };
  const q = useQuery({
    queryKey: ['it', 'security', 'items', f],
    queryFn: () => get<{ canWrite: boolean; counts: { open: number; vulnerabilities: number; incidents: number; bySeverity: Record<string, number> }; items: ItemCard[] }>(`/it/security/items${query(f)}`),
  });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };
  const only = (patch: Record<string, string>) => setParams(new URLSearchParams(patch), { replace: true });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const c = q.data.counts;
  return (
    <>
      <Tiles
        items={[
          { key: 'open', label: t('it.security.open'), n: c.open, active: f.open === 'true' && !f.kind, on: () => only({ open: 'true' }) },
          { key: 'vuln', label: t('it.security.openVulnerabilities'), n: c.vulnerabilities, active: f.kind === 'vulnerability', on: () => only({ kind: 'vulnerability', open: 'true' }) },
          { key: 'inc', label: t('it.security.openIncidents'), n: c.incidents, active: f.kind === 'incident', on: () => only({ kind: 'incident', open: 'true' }) },
          { key: 'crit', label: t('it.security.openCritical'), n: c.bySeverity.critical ?? 0, active: f.severity === 'critical', on: () => only({ severity: 'critical', open: 'true' }) },
        ]}
      />
      <Card
        actions={
          q.data.canWrite ? (
            <Button onClick={() => setCreating(true)} disabled={!m.people.length}>
              {t('it.security.new')}
            </Button>
          ) : undefined
        }
      >
        {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M7]; from `md` up the row as it was. */}
        <FilterBar className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4" active={activeFilterCount(f)} onClear={() => setParams(new URLSearchParams(), { replace: true })}>
          <Select value={f.kind} onChange={(e) => set('kind', e.target.value)} aria-label={t('it.security.fields.kind')}>
            <option value="">{t('it.security.allKinds')}</option>
            {IT_SEC_KINDS.map((k) => (
              <option key={k} value={k}>
                {IT_SEC_KIND_AR[k]}
              </option>
            ))}
          </Select>
          <Select value={f.severity} onChange={(e) => set('severity', e.target.value)} aria-label={t('it.security.fields.severity')}>
            <option value="">{t('it.security.allSeverities')}</option>
            {IT_SEC_SEVERITIES.map((k) => (
              <option key={k} value={k}>
                {IT_SEC_SEVERITY_AR[k]}
              </option>
            ))}
          </Select>
          <Select value={f.state} onChange={(e) => set('state', e.target.value)} aria-label={t('it.security.fields.state')}>
            <option value="">{t('it.security.allStates')}</option>
            {IT_SEC_STATES.map((k) => (
              <option key={k} value={k}>
                {IT_SEC_STATE_AR[k]}
              </option>
            ))}
          </Select>
          <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
            <input type="checkbox" checked={f.open === 'true'} onChange={(e) => set('open', e.target.checked ? 'true' : '')} />
            {t('it.security.onlyOpen')}
          </label>
        </FilterBar>
        {!q.data.items.length ? (
          <EmptyState title={t('it.security.empty')} />
        ) : (
          <Table head={[t('it.security.fields.number'), t('it.security.fields.title'), t('it.security.fields.severity'), t('it.security.fields.state'), t('it.security.fields.foundOn'), t('it.security.fields.owner')]}>
            {q.data.items.map((x) => (
              <tr key={x._id}>
                <Td className="tabular">
                  <Link to={`/it/security/items/${x._id}`} className="text-brand-700 hover:underline">
                    {x.number}
                  </Link>
                </Td>
                <Td>
                  {x.title}
                  <div className="text-xs text-slate-500">
                    {x.kindAr}
                    {x.systems.length ? ` · ${x.systems.map((s) => s.nameAr).join(' · ')}` : ''}
                  </div>
                </Td>
                <Td>
                  <Badge tone={SEVERITY_TONE[x.severity]}>{x.severityAr}</Badge>
                </Td>
                <Td>
                  <Badge tone={STATE_TONE[x.state]}>{x.stateAr}</Badge>
                </Td>
                <Td className="tabular">{formatDate(x.foundOn)}</Td>
                <Td>{x.ownerName}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {creating && <NewItem m={m} onClose={() => setCreating(false)} />}
    </>
  );
}

function NewItem({ m, onClose }: { m: SecMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ kind: 'vulnerability', title: '', severity: 'high', foundOn: riyadhToday(), foundHow: '', details: '', ownerUserId: m.people[0]?.userId ?? '', systemIds: [] as string[], assetIds: [] as string[] });
  const mut = useMutation({
    mutationFn: () => post<ItemFull>('/it/security/items', { ...f, details: f.details.trim() || undefined }),
    onSuccess: () => {
      toast(t('it.security.saved'));
      void qc.invalidateQueries({ queryKey: ['it', 'security'] });
      onClose();
    },
  });
  const e = fieldErrorsFrom(mut.error);
  const pick = (key: 'systemIds' | 'assetIds', id: string, on: boolean) => setF((p) => ({ ...p, [key]: on ? [...p[key], id] : p[key].filter((x) => x !== id) }));
  return (
    <SimpleForm title={t('it.security.new')} error={mut.error} loading={mut.isPending} onClose={onClose} onSubmit={() => mut.mutate()}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('it.security.fields.kind')} required error={e.kind}>
          <Select value={f.kind} onChange={(ev) => setF({ ...f, kind: ev.target.value })}>
            {IT_SEC_KINDS.map((k) => (
              <option key={k} value={k}>
                {IT_SEC_KIND_AR[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.security.fields.severity')} required error={e.severity}>
          <Select value={f.severity} onChange={(ev) => setF({ ...f, severity: ev.target.value })}>
            {IT_SEC_SEVERITIES.map((k) => (
              <option key={k} value={k}>
                {IT_SEC_SEVERITY_AR[k]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={t('it.security.fields.title')} required error={e.title}>
        <Input value={f.title} onChange={(ev) => setF({ ...f, title: ev.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('it.security.fields.foundOn')} required error={e.foundOn}>
          <DateInput max={riyadhToday()} value={f.foundOn} onChange={(ev) => setF({ ...f, foundOn: ev.target.value })} />
        </Field>
        <Field label={t('it.security.fields.owner')} required error={e.ownerUserId}>
          <Select value={f.ownerUserId} onChange={(ev) => setF({ ...f, ownerUserId: ev.target.value })}>
            {m.people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={t('it.security.fields.foundHow')} required error={e.foundHow} hint={t('it.security.foundHowHint')}>
        <Input value={f.foundHow} onChange={(ev) => setF({ ...f, foundHow: ev.target.value })} />
      </Field>
      <Field label={t('it.security.fields.details')} error={e.details}>
        <Textarea rows={3} value={f.details} onChange={(ev) => setF({ ...f, details: ev.target.value })} />
      </Field>
      {!!m.systems.length && (
        <Field label={t('it.security.fields.systems')} error={e.systemIds}>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {m.systems.map((s) => (
              <label key={s._id} className={`flex items-center gap-1 text-sm ${TAP_ROW}`}>
                <input type="checkbox" checked={f.systemIds.includes(s._id)} onChange={(ev) => pick('systemIds', s._id, ev.target.checked)} />
                {s.nameAr}
              </label>
            ))}
          </div>
        </Field>
      )}
      {!!m.assets.length && (
        <Field label={t('it.security.fields.assets')} error={e.assetIds}>
          <Select value="" onChange={(ev) => ev.target.value && pick('assetIds', ev.target.value, true)}>
            <option value="">{t('it.security.addAsset')}</option>
            {m.assets
              .filter((a) => !f.assetIds.includes(a._id))
              .map((a) => (
                <option key={a._id} value={a._id}>
                  {a.number}
                </option>
              ))}
          </Select>
          <div className="mt-1 flex flex-wrap gap-1">
            {f.assetIds.map((id) => (
              <button key={id} type="button" onClick={() => pick('assetIds', id, false)} className={TAP}>
                <Badge tone="slate">{m.assets.find((a) => a._id === id)?.number} ×</Badge>
              </button>
            ))}
          </div>
        </Field>
      )}
    </SimpleForm>
  );
}

export function ItSecurityItemPage() {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['it', 'security', 'item', id], queryFn: () => get<ItemFull>(`/it/security/items/${id}`) });
  const [acting, setActing] = useState<'start' | 'note' | 'close' | 'reopen' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const x = q.data;
  const actions = (['start', 'note', 'close', 'reopen'] as const).filter((a) => x.can[a]);
  return (
    <>
      <PageHeader title={`${x.number} — ${x.title}`} subtitle={x.kindAr} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Badge tone={SEVERITY_TONE[x.severity]}>{x.severityAr}</Badge>
        <Badge tone={STATE_TONE[x.state]}>{x.stateAr}</Badge>
        <div className="ms-auto flex flex-wrap gap-2">
          {actions.map((a) => (
            <Button key={a} variant={a === 'close' ? 'primary' : 'secondary'} onClick={() => setActing(a)}>
              {t(`it.security.actions.${a}`)}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title={t('it.security.data')}>
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-slate-500">{t('it.security.fields.foundOn')}</dt>
              <dd className="tabular">{formatDate(x.foundOn)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">{t('it.security.fields.foundHow')}</dt>
              <dd>{x.foundHow}</dd>
            </div>
            <div>
              <dt className="text-slate-500">{t('it.security.fields.owner')}</dt>
              <dd>{x.ownerName}</dd>
            </div>
            {!!x.details && (
              <div>
                <dt className="text-slate-500">{t('it.security.fields.details')}</dt>
                <dd className="whitespace-pre-line">{x.details}</dd>
              </div>
            )}
            {!!x.systems.length && (
              <div>
                <dt className="text-slate-500">{t('it.security.fields.systems')}</dt>
                <dd>
                  {x.systems.map((s) => (
                    <Link key={s._id} to={`/it/systems/${s._id}`} className={`me-2 text-brand-700 hover:underline ${TAP}`}>
                      {s.nameAr}
                    </Link>
                  ))}
                </dd>
              </div>
            )}
            {!!x.assets.length && (
              <div>
                <dt className="text-slate-500">{t('it.security.fields.assets')}</dt>
                <dd>
                  {x.assets.map((a) => (
                    <Link key={a._id} to={`/it/assets/${a._id}`} className={`me-2 tabular text-brand-700 hover:underline ${TAP}`}>
                      {a.number}
                    </Link>
                  ))}
                </dd>
              </div>
            )}
            {x.closedAt && (
              <div>
                <dt className="text-slate-500">{t('it.security.fields.closedAt')}</dt>
                <dd className="tabular">{formatDateTime(x.closedAt)}</dd>
              </div>
            )}
          </dl>
        </Card>
        <div className="lg:col-span-2">
          <Card title={t('it.security.trail')}>
            <ol className="space-y-2">
              {x.updates.map((u, i) => (
                <li key={i} className="rounded-md border border-slate-100 p-2 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">{t(`it.security.events.${u.action}`, { defaultValue: u.action })}</span>
                    <span className="text-xs text-slate-500 tabular">
                      {u.byName} · {formatDateTime(u.at)}
                    </span>
                  </div>
                  {u.from && u.to && u.from !== u.to && (
                    <div className="text-xs text-slate-500">
                      {IT_SEC_STATE_AR[u.from as keyof typeof IT_SEC_STATE_AR] ?? u.from} ← {IT_SEC_STATE_AR[u.to as keyof typeof IT_SEC_STATE_AR] ?? u.to}
                    </div>
                  )}
                  {u.note && <div className="mt-1 whitespace-pre-line">{u.note}</div>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
      {acting && <ActDialog item={x} action={acting} onClose={() => setActing(null)} />}
    </>
  );
}

function ActDialog({ item, action, onClose }: { item: ItemFull; action: 'start' | 'note' | 'close' | 'reopen'; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const mut = useMutation({
    mutationFn: () => post<ItemFull>(`/it/security/items/${item._id}/actions`, { action, note: note.trim() || undefined }),
    onSuccess: (x) => {
      qc.setQueryData(['it', 'security', 'item', item._id], x);
      void qc.invalidateQueries({ queryKey: ['it', 'security', 'items'] });
      onClose();
    },
  });
  const e = fieldErrorsFrom(mut.error);
  return (
    <SimpleForm title={t(`it.security.actions.${action}`)} error={mut.error} loading={mut.isPending} onClose={onClose} onSubmit={() => mut.mutate()}>
      <Field label={t(`it.security.notes.${action}`)} required={action !== 'start'} error={e.note}>
        <Textarea rows={3} value={note} onChange={(ev) => setNote(ev.target.value)} />
      </Field>
    </SimpleForm>
  );
}

// ---- Backups --------------------------------------------------------------------------------------------------------
interface BackupList {
  canWrite: boolean;
  systems: { systemId: string; nameAr: string; critical: boolean; lastDay: string | null; lastSuccess: string | null; runs: number; expectedEveryDays: number | null; missed: boolean }[];
  items: { _id: string; systemAr: string; day: string; kindAr: string; result: string; resultAr: string; restoreResultAr: string; note: string; byName: string; at: string }[];
}
function Backups({ m }: { m: SecMeta }) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['it', 'security', 'backups'], queryFn: () => get<BackupList>('/it/security/backups') });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  return (
    <div className="space-y-4">
      <Card
        title={t('it.security.backups.bySystem')}
        actions={
          q.data.canWrite && m.systems.length ? (
            <Button onClick={() => setAdding(true)}>{t('it.security.backups.add')}</Button>
          ) : undefined
        }
      >
        {!q.data.systems.length ? (
          <EmptyState title={t('it.security.backups.noSystems')} />
        ) : (
          <Table head={[t('it.security.backups.system'), t('it.security.backups.lastSuccess'), t('it.security.backups.lastRun'), t('it.security.backups.every'), t('it.security.backups.state')]}>
            {q.data.systems.map((s) => (
              <tr key={s.systemId}>
                <Td>
                  {s.nameAr}
                  {s.critical && <span className="ms-1 text-xs text-red-700">{t('it.security.backups.critical')}</span>}
                </Td>
                <Td className="tabular">{s.lastSuccess ? formatDate(s.lastSuccess) : '—'}</Td>
                <Td className="tabular">{s.lastDay ? formatDate(s.lastDay) : '—'}</Td>
                <Td className="tabular">{s.expectedEveryDays ?? t('it.settings.empty')}</Td>
                <Td>{s.missed ? <Badge tone="red">{t('it.security.backups.missed')}</Badge> : s.expectedEveryDays ? <Badge tone="green">{t('it.security.backups.onTime')}</Badge> : <span className="text-xs text-slate-500">{t('it.security.backups.noRule')}</span>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card title={t('it.security.backups.runs')}>
        {!q.data.items.length ? (
          <EmptyState title={t('it.security.backups.empty')} />
        ) : (
          <Table primary={[0, 1, 3, 4]} head={[t('it.security.backups.day'), t('it.security.backups.system'), t('it.security.backups.kind'), t('it.security.backups.result'), t('it.security.backups.restore'), t('it.security.backups.note'), t('it.security.backups.by')]}>
            {q.data.items.map((b) => (
              <tr key={b._id}>
                <Td className="tabular">{formatDate(b.day)}</Td>
                <Td>{b.systemAr}</Td>
                <Td>{b.kindAr}</Td>
                <Td>
                  <Badge tone={b.result === 'success' ? 'green' : 'red'}>{b.resultAr}</Badge>
                </Td>
                <Td>{b.restoreResultAr || '—'}</Td>
                <Td>{b.note || '—'}</Td>
                <Td>
                  {b.byName}
                  <div className="text-xs text-slate-500 tabular">{formatDateTime(b.at)}</div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
        <p className="mt-2 text-xs text-slate-500">{t('it.security.backups.hint')}</p>
      </Card>
      {adding && <AddBackup m={m} onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddBackup({ m, onClose }: { m: SecMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({ systemId: m.systems[0]?._id ?? '', day: riyadhToday(), kind: 'full', result: 'success', restoreResult: '', note: '' });
  const mut = useMutation({
    mutationFn: () => post('/it/security/backups', { ...f, restoreResult: f.restoreResult || null, note: f.note.trim() || undefined }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['it', 'security', 'backups'] });
      void qc.invalidateQueries({ queryKey: ['it', 'dashboard'] });
      onClose();
    },
  });
  const e = fieldErrorsFrom(mut.error);
  return (
    <SimpleForm title={t('it.security.backups.add')} error={mut.error} loading={mut.isPending} onClose={onClose} onSubmit={() => mut.mutate()}>
      <Field label={t('it.security.backups.system')} required error={e.systemId}>
        <Select value={f.systemId} onChange={(ev) => setF({ ...f, systemId: ev.target.value })}>
          {m.systems.map((s) => (
            <option key={s._id} value={s._id}>
              {s.nameAr}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('it.security.backups.day')} required error={e.day}>
          <DateInput max={riyadhToday()} value={f.day} onChange={(ev) => setF({ ...f, day: ev.target.value })} />
        </Field>
        <Field label={t('it.security.backups.kind')} required error={e.kind}>
          <Select value={f.kind} onChange={(ev) => setF({ ...f, kind: ev.target.value })}>
            {IT_BACKUP_KINDS.map((k) => (
              <option key={k} value={k}>
                {IT_BACKUP_KIND_AR[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.security.backups.result')} required error={e.result}>
          <Select value={f.result} onChange={(ev) => setF({ ...f, result: ev.target.value })}>
            {IT_BACKUP_RESULTS.map((k) => (
              <option key={k} value={k}>
                {IT_BACKUP_RESULT_AR[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('it.security.backups.restore')} error={e.restoreResult}>
          <Select value={f.restoreResult} onChange={(ev) => setF({ ...f, restoreResult: ev.target.value })}>
            <option value="">{t('it.security.backups.notTested')}</option>
            {IT_BACKUP_RESULTS.map((k) => (
              <option key={k} value={k}>
                {IT_BACKUP_RESULT_AR[k]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={t('it.security.backups.note')} required={f.result === 'failed'} error={e.note}>
        <Input value={f.note} onChange={(ev) => setF({ ...f, note: ev.target.value })} />
      </Field>
    </SimpleForm>
  );
}

// ---- Access reviews -------------------------------------------------------------------------------------------------
interface ReviewList {
  canWrite: boolean;
  everyDays: number | null;
  lastDay: string | null;
  due: boolean;
  scopes: { roles: { code: string; labelAr: string }[]; departments: { _id: string; nameAr: string }[]; systems: { _id: string; nameAr: string }[] };
  items: { _id: string; day: string; scope: string; scopeLabelAr: string; accountsReviewed: number; excludesReviewer: boolean; findings: string; actions: string; nextReviewOn: string | null; reviewerName: string; at: string }[];
}
function Reviews() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['it', 'security', 'reviews'], queryFn: () => get<ReviewList>('/it/security/reviews') });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const r = q.data;
  return (
    <div className="space-y-4">
      {r.due && <Alert kind="warning">{t('it.security.reviews.due', { days: r.everyDays })}</Alert>}
      <Card title={t('it.security.reviews.title')} actions={r.canWrite ? <Button onClick={() => setAdding(true)}>{t('it.security.reviews.add')}</Button> : undefined}>
        <p className="mb-3 text-xs text-slate-500">{r.everyDays ? t('it.security.reviews.every', { days: r.everyDays }) : t('it.security.reviews.noRule')}</p>
        {!r.items.length ? (
          <EmptyState title={t('it.security.reviews.empty')} />
        ) : (
          <Table head={[t('it.security.reviews.day'), t('it.security.reviews.scope'), t('it.security.reviews.accounts'), t('it.security.reviews.findings'), t('it.security.reviews.next'), t('it.security.reviews.reviewer')]}>
            {r.items.map((x) => (
              <tr key={x._id}>
                <Td className="tabular">{formatDate(x.day)}</Td>
                <Td>{x.scopeLabelAr}</Td>
                <Td className="tabular">
                  {x.scope === 'system' ? '—' : x.accountsReviewed}
                  {x.excludesReviewer && <div className="text-xs text-slate-500">{t('it.security.reviews.excludesReviewer')}</div>}
                </Td>
                <Td>
                  <div className="whitespace-pre-line">{x.findings}</div>
                  {x.actions && <div className="mt-1 text-xs text-slate-600">{t('it.security.reviews.actionsLine', { text: x.actions })}</div>}
                </Td>
                <Td className="tabular">{x.nextReviewOn ? formatDate(x.nextReviewOn) : '—'}</Td>
                <Td>{x.reviewerName}</Td>
              </tr>
            ))}
          </Table>
        )}
        <p className="mt-2 text-xs text-slate-500">{t('it.security.reviews.hint')}</p>
      </Card>
      {adding && <AddReview r={r} onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddReview({ r, onClose }: { r: ReviewList; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({ day: riyadhToday(), scope: 'all', scopeRef: '', findings: '', actions: '', nextReviewOn: '' });
  const mut = useMutation({
    mutationFn: () => post('/it/security/reviews', { day: f.day, scope: f.scope, scopeRef: f.scope === 'all' ? undefined : f.scopeRef || undefined, findings: f.findings, actions: f.actions.trim() || undefined, nextReviewOn: f.nextReviewOn || undefined }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['it', 'security', 'reviews'] });
      onClose();
    },
  });
  const e = fieldErrorsFrom(mut.error);
  const refs: { value: string; label: string }[] =
    f.scope === 'role' ? r.scopes.roles.map((x) => ({ value: x.code, label: x.labelAr })) : f.scope === 'department' ? r.scopes.departments.map((x) => ({ value: x._id, label: x.nameAr })) : f.scope === 'system' ? r.scopes.systems.map((x) => ({ value: x._id, label: x.nameAr })) : [];
  return (
    <SimpleForm title={t('it.security.reviews.add')} error={mut.error} loading={mut.isPending} onClose={onClose} onSubmit={() => mut.mutate()}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('it.security.reviews.day')} required error={e.day}>
          <DateInput max={riyadhToday()} value={f.day} onChange={(ev) => setF({ ...f, day: ev.target.value })} />
        </Field>
        <Field label={t('it.security.reviews.scope')} required error={e.scope}>
          <Select value={f.scope} onChange={(ev) => setF({ ...f, scope: ev.target.value, scopeRef: '' })}>
            {IT_REVIEW_SCOPES.map((k) => (
              <option key={k} value={k}>
                {IT_REVIEW_SCOPE_AR[k]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {f.scope !== 'all' && (
        <Field label={IT_REVIEW_SCOPE_AR[f.scope as keyof typeof IT_REVIEW_SCOPE_AR]} required error={e.scopeRef}>
          <Select value={f.scopeRef} onChange={(ev) => setF({ ...f, scopeRef: ev.target.value })}>
            <option value="">{t('it.security.reviews.pick')}</option>
            {refs.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={t('it.security.reviews.findings')} required error={e.findings}>
        <Textarea rows={3} value={f.findings} onChange={(ev) => setF({ ...f, findings: ev.target.value })} />
      </Field>
      <Field label={t('it.security.reviews.actions')} error={e.actions} hint={t('it.security.reviews.actionsHint')}>
        <Textarea rows={2} value={f.actions} onChange={(ev) => setF({ ...f, actions: ev.target.value })} />
      </Field>
      <Field label={t('it.security.reviews.next')} error={e.nextReviewOn}>
        <DateInput value={f.nextReviewOn} onChange={(ev) => setF({ ...f, nextReviewOn: ev.target.value })} />
      </Field>
      <p className="text-xs text-slate-500">{t('it.security.reviews.selfHint')}</p>
    </SimpleForm>
  );
}

// ---- The platform's account facts ------------------------------------------------------------------------------------
type FactKey = 'failedSignIns' | 'lockedAccounts' | 'activeSessions' | 'withoutSecondFactor' | 'roleChanges' | 'securityAlerts' | 'failedEvents' | 'endedServiceActive';
interface Facts {
  days: number;
  rows: boolean;
  counts: Record<FactKey, number>;
  failedSignIns?: { at: string; email: string; event: string; ip: string }[];
  lockedAccounts?: { userId: string; name: string; email: string; until: string | null }[];
  activeSessions?: { userId: string; name: string; lastSeenAt: string | null; createdAt: string; ip: string; userAgent: string }[];
  withoutSecondFactor?: { userId: string; name: string; email: string }[];
  roleChanges?: { at: string; by: string; userId: string; name: string }[];
  failedEvents?: { type: string; status: string; gaveUp: boolean; nextTryAt: string | null; attempts: number; lastError: string; at: string }[];
  endedServiceActive?: { userId: string; fullNameAr: string; status: string }[];
}
function Facts() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['it', 'security', 'facts'], queryFn: () => get<Facts>('/it/security/facts') });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const f = q.data;
  const keys: FactKey[] = ['failedSignIns', 'lockedAccounts', 'activeSessions', 'withoutSecondFactor', 'roleChanges', 'securityAlerts', 'failedEvents', 'endedServiceActive'];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {keys.map((k) => (
          <div key={k} className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-xs text-slate-500">{t(`it.security.facts.${k}`)}</div>
            <div className="mt-1 text-2xl font-bold tabular">{f.counts[k]}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500">{f.rows ? t('it.security.facts.hint', { days: f.days }) : t('it.security.facts.countsOnly', { days: f.days })}</p>
      {f.rows && (
        <>
          {!!f.endedServiceActive?.length && (
            <Card title={t('it.security.facts.endedServiceActive')}>
              <Alert kind="warning">{t('it.security.facts.endedHint')}</Alert>
              <ul className="mt-2 list-inside list-disc text-sm">
                {f.endedServiceActive.map((e) => (
                  <li key={e.userId}>{e.fullNameAr}</li>
                ))}
              </ul>
            </Card>
          )}
          {!!f.withoutSecondFactor?.length && (
            <Card title={t('it.security.facts.withoutSecondFactor')}>
              <Table head={[t('it.security.facts.name'), t('it.security.facts.email')]}>
                {f.withoutSecondFactor.map((u) => (
                  <tr key={u.userId}>
                    <Td>{u.name}</Td>
                    <Td dir="ltr">{u.email}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          )}
          {!!f.lockedAccounts?.length && (
            <Card title={t('it.security.facts.lockedAccounts')}>
              <Table head={[t('it.security.facts.name'), t('it.security.facts.email'), t('it.security.facts.until')]}>
                {f.lockedAccounts.map((u) => (
                  <tr key={u.userId}>
                    <Td>{u.name}</Td>
                    <Td dir="ltr">{u.email}</Td>
                    <Td className="tabular">{u.until ? formatDateTime(u.until) : '—'}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          )}
          <Card title={t('it.security.facts.failedSignIns')}>
            {!f.failedSignIns?.length ? (
              <EmptyState title={t('it.security.facts.none')} />
            ) : (
              <Table head={[t('it.security.facts.at'), t('it.security.facts.email'), t('it.security.facts.event'), t('it.security.facts.ip')]}>
                {f.failedSignIns.map((x, i) => (
                  <tr key={i}>
                    <Td className="tabular">{formatDateTime(x.at)}</Td>
                    <Td dir="ltr">{x.email || '—'}</Td>
                    <Td>{t(`it.security.loginEvents.${x.event}`, { defaultValue: x.event })}</Td>
                    <Td dir="ltr" className="tabular">
                      {x.ip || '—'}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          <Card title={t('it.security.facts.activeSessions')}>
            <Table head={[t('it.security.facts.name'), t('it.security.facts.lastSeen'), t('it.security.facts.ip')]}>
              {(f.activeSessions ?? []).map((s, i) => (
                <tr key={i}>
                  <Td>{s.name}</Td>
                  <Td className="tabular">{formatDateTime(s.lastSeenAt ?? s.createdAt)}</Td>
                  <Td dir="ltr" className="tabular">
                    {s.ip || '—'}
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
          {!!f.roleChanges?.length && (
            <Card title={t('it.security.facts.roleChanges')}>
              <Table head={[t('it.security.facts.at'), t('it.security.facts.name'), t('it.security.facts.by')]}>
                {f.roleChanges.map((x, i) => (
                  <tr key={i}>
                    <Td className="tabular">{formatDateTime(x.at)}</Td>
                    <Td>{x.name}</Td>
                    <Td dir="ltr">{x.by}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          )}
          {!!f.failedEvents?.length && (
            <Card title={t('it.security.facts.failedEvents')}>
              {/* Only events whose delivery failed (the owner's walk 2026-12-07, point 3); the count above is the true one. */}
              <p className="mb-2 text-xs text-slate-500">{f.counts.failedEvents > f.failedEvents.length ? t('it.security.facts.failedEventsLatest', { n: f.failedEvents.length, total: f.counts.failedEvents }) : t('it.security.facts.failedEventsHint')}</p>
              <Table head={[t('it.security.facts.at'), t('it.security.facts.eventType'), t('it.security.facts.eventState'), t('it.security.facts.attempts'), t('it.security.facts.error')]}>
                {f.failedEvents.map((x, i) => (
                  <tr key={i}>
                    <Td className="tabular">{formatDateTime(x.at)}</Td>
                    <Td dir="ltr">{x.type}</Td>
                    <Td>{x.gaveUp ? t('it.security.facts.gaveUp') : x.nextTryAt ? t('it.security.facts.retrying', { at: formatDateTime(x.nextTryAt) }) : t('it.security.facts.retryingSoon')}</Td>
                    <Td className="tabular">{x.attempts}</Td>
                    <Td dir="ltr" className="text-xs">
                      {x.lastError || '—'}
                    </Td>
                  </tr>
                ))}
              </Table>
            </Card>
          )}
          <p className="text-xs text-slate-500">
            <Link to="/admin/users" className={`text-brand-700 hover:underline ${TAP}`}>
              {t('it.security.facts.toUsers')}
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
