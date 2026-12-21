import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { del, get, patch, post, ApiError } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { activeFilterCount, Alert, Badge, Button, Card, cx, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { kg, query, useSusMeta, type Contact, type EntityCard, type LogRow } from './_data';
import { LogList, Row, TAP, TAP_GROUP } from './_ui';
import { NewRecordDialog, useNewRecordTypes } from './NewRecord';
import { usePrefs } from '@/lib/preferences';
import { downloadAttachment } from '@/shared/files/FileUploader';

/**
 * الجهات [SUS §2.2, §6.1]: beneficiary entities and partners. Each is one record in the party master (FIN §8) with the
 * department's own profile: sector, region and contact people. A name that already exists is shown before a second
 * record is made.
 */
interface EntityFull extends EntityCard {
  partyRoles: string[];
  counts: { initiatives: number; destruction: number; receipts: number; receivedKg: number };
  history: LogRow[];
}
const emptyContact = (): Contact => ({ name: '', mobile: '' });

/** The sector as stored, with «قيمة سابقة» when the list no longer carries it [DECISIONS §43 Q3]. */
export function SectorText({ sector, legacy }: { sector: string; legacy: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {sector}
      {legacy && <Badge tone="amber">{t('sus.entities.legacy')}</Badge>}
    </span>
  );
}

/**
 * «جهات تحتاج اختيار قطاع» [DECISIONS §43 Q3]: for the department's manager, the count of entities whose sector the list
 * no longer has, a way to list them, and the one audited move of the values whose new name is plain («حكومي» →
 * «قطاع حكومي»). «غير ربحي» is never guessed: the manager opens each entity and picks one of the two association sectors.
 */
function NeedsSectorBanner({ showing, onShow }: { showing: boolean; onShow: (on: boolean) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useSusMeta();
  const move = useMutation({
    mutationFn: () => post<{ moved: number; left: number }>('/sustainability/entities/sector-moves'),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.entities.moved', { n: r.moved }));
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const m = meta.data;
  if (!m?.can.editLists || !m.needsSector) return null;
  return (
    <Alert kind="warning">
      <div className="space-y-2">
        <p>{t('sus.entities.needsSector', { n: m.needsSector, values: m.legacySectors.map((v) => `«${v.value}»`).join(' · ') })}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => onShow(!showing)}>
            {showing ? t('sus.entities.showAll') : t('sus.entities.showNeedsSector')}
          </Button>
          {m.sectorMoves.map((x) => (
            <Button key={x.from} variant="secondary" loading={move.isPending} onClick={() => window.confirm(t('sus.entities.moveConfirm', { from: x.from, to: x.to, n: x.count })) && move.mutate()}>
              {t('sus.entities.move', { from: x.from, to: x.to, n: x.count })}
            </Button>
          ))}
        </div>
      </div>
    </Alert>
  );
}

export function EntitiesPage() {
  const { t } = useTranslation();
  const meta = useSusMeta();
  const [f, setF] = useState({ q: '', sector: '', region: '', needsSector: '' });
  // «تسجيل جديد» (SR2, DECISIONS §43 Q6): `?new=1` opens the form.
  const [sp] = useSearchParams();
  const [creating, setCreating] = useState(() => sp.get('new') === '1');
  const q = useQuery({ queryKey: ['sus', 'entities', f], queryFn: () => get<{ items: EntityCard[]; total: number }>(`/sustainability/entities${query(f)}`) });
  return (
    <>
      <PageHeader
        title={f.needsSector ? t('sus.entities.needsSectorTitle') : t('sus.entities.title')}
        subtitle={t('sus.entities.subtitle')}
        actions={meta.data?.can.createEntity && <Button onClick={() => setCreating(true)}>{t('sus.entities.add')}</Button>}
      />
      <div className="mb-3">
        <NeedsSectorBanner showing={!!f.needsSector} onShow={(on) => setF((s) => ({ ...s, needsSector: on ? '1' : '' }))} />
      </div>
      {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M6]; from `md` up the row as it was. */}
      <FilterBar
        className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-3"
        active={activeFilterCount({ q: f.q, sector: f.sector, region: f.region })}
        onClear={() => setF((s) => ({ ...s, q: '', sector: '', region: '' }))}
      >
        <Input placeholder={t('sus.entities.search')} value={f.q} onChange={(e) => setF((s) => ({ ...s, q: e.target.value }))} />
        <Select value={f.sector} onChange={(e) => setF((s) => ({ ...s, sector: e.target.value }))} aria-label={t('sus.entities.sector')}>
          <option value="">{t('sus.entities.allSectors')}</option>
          {meta.data?.sectors.map((x) => <option key={x}>{x}</option>)}
          {meta.data?.legacySectors.map((x) => (
            <option key={`legacy-${x.value}`} value={x.value}>
              {`${x.value} (${t('sus.entities.legacy')})`}
            </option>
          ))}
        </Select>
        <Select value={f.region} onChange={(e) => setF((s) => ({ ...s, region: e.target.value }))} aria-label={t('sus.common.region')}>
          <option value="">{t('sus.common.allRegions')}</option>
          {meta.data?.regions.map((x) => <option key={x}>{x}</option>)}
        </Select>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('sus.entities.empty')} />
      ) : (
        <Table head={[t('sus.entities.name'), t('sus.entities.sector'), t('sus.common.region'), t('sus.entities.contact')]}>
          {q.data.items.map((e) => (
            <tr key={e._id}>
              <Td>
                <Link to={`/sustainability/partners/${e._id}`} className="font-medium text-brand-700 hover:underline">
                  {e.nameAr}
                </Link>
              </Td>
              <Td>
                <SectorText sector={e.sector} legacy={e.sectorLegacy} />
              </Td>
              <Td>{[e.region, e.city].filter(Boolean).join(' — ')}</Td>
              <Td>{e.contacts[0] ? `${e.contacts[0].name} · ${e.contacts[0].mobile}` : '—'}</Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && <EntityDialog onClose={() => setCreating(false)} />}
    </>
  );
}

export function EntityDialog({ entity, onClose, onCreated, prefill }: { entity?: EntityFull | EntityCard; onClose: () => void; onCreated?: (e: EntityCard) => void; prefill?: { legalNameAr?: string; contactName?: string; mobile?: string } }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useSusMeta();
  // An old sector value is not offered again: the entity is saved with a sector from the list (§43 Q3).
  const legacySector = entity?.sectorLegacy ? entity.sector : null;
  const [f, setF] = useState({ legalNameAr: entity?.nameAr ?? prefill?.legalNameAr ?? '', crNumber: '', unifiedNumber: '', sector: legacySector ? '' : (entity?.sector ?? ''), region: entity?.region ?? '', city: entity?.city ?? '', notes: entity?.notes ?? '' });
  const [contacts, setContacts] = useState<Contact[]>(entity?.contacts.length ? entity.contacts : [{ name: prefill?.contactName ?? '', mobile: prefill?.mobile ?? '' }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [same, setSame] = useState<{ partyId: string; legalNameAr: string }[] | null>(null);
  const body = (extra: Record<string, unknown> = {}) => {
    const cleaned = contacts.filter((c) => c.name.trim() || c.mobile.trim()).map((c) => ({ name: c.name.trim(), mobile: c.mobile.trim(), ...(c.altPhone?.trim() ? { altPhone: c.altPhone.trim() } : {}), ...(c.jobTitle?.trim() ? { jobTitle: c.jobTitle.trim() } : {}) }));
    const profile = { sector: f.sector, region: f.region, ...(f.city.trim() ? { city: f.city.trim() } : {}), contacts: cleaned, ...(f.notes.trim() ? { notes: f.notes.trim() } : {}) };
    if (entity) return profile;
    return { ...profile, ...(extra.partyId ? {} : { legalNameAr: f.legalNameAr.trim(), ...(f.crNumber.trim() ? { crNumber: f.crNumber.trim() } : {}), ...(f.unifiedNumber.trim() ? { unifiedNumber: f.unifiedNumber.trim() } : {}) }), ...extra };
  };
  const save = useMutation({
    mutationFn: (extra: Record<string, unknown> = {}) => (entity ? patch<EntityCard>(`/sustainability/entities/${entity._id}`, body()) : post<EntityCard>('/sustainability/entities', body(extra))),
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onCreated?.(e);
      onClose();
    },
    onError: (err) => {
      const details = err instanceof ApiError ? (err.details as { code?: string; matches?: { partyId: string; legalNameAr: string }[] } | undefined) : undefined;
      if (details?.code === 'same_name' && details.matches) return setSame(details.matches);
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const setContact = (i: number, k: keyof Contact, v: string) => setContacts((s) => s.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  return (
    <Dialog open onClose={onClose} title={entity ? t('sus.entities.edit') : t('sus.entities.add')}>
      <div className="space-y-3">
        {entity ? (
          <Alert kind="info">{t('sus.entities.legalHint')}</Alert>
        ) : (
          <>
            <Field label={t('sus.entities.name')} required error={errors.legalNameAr}>
              <Input value={f.legalNameAr} onChange={set('legalNameAr')} />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t('sus.entities.crNumber')} hint={t('sus.entities.numbersHint')} error={errors.crNumber}>
                <Input dir="ltr" inputMode="numeric" value={f.crNumber} onChange={set('crNumber')} />
              </Field>
              <Field label={t('sus.entities.unifiedNumber')} error={errors.unifiedNumber}>
                <Input dir="ltr" inputMode="numeric" value={f.unifiedNumber} onChange={set('unifiedNumber')} />
              </Field>
            </div>
          </>
        )}
        {same && (
          <Alert kind="warning">
            <div className="space-y-2">
              <p>{t('sus.entities.sameName')}</p>
              {same.map((m) => (
                <Button key={m.partyId} variant="secondary" onClick={() => save.mutate({ partyId: m.partyId })}>
                  {t('sus.entities.linkTo', { name: m.legalNameAr })}
                </Button>
              ))}
              <Button variant="secondary" onClick={() => save.mutate({ confirmSameName: true })}>
                {t('sus.entities.createAnyway')}
              </Button>
            </div>
          </Alert>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('sus.entities.sector')} required error={errors.sector} hint={legacySector ? t('sus.entities.legacyHint', { value: legacySector }) : undefined}>
            <Select value={f.sector} onChange={set('sector')}>
              <option value="">{t('sus.common.choose')}</option>
              {meta.data?.sectors.map((x) => <option key={x}>{x}</option>)}
            </Select>
          </Field>
          <Field label={t('sus.common.region')} required error={errors.region}>
            <Select value={f.region} onChange={set('region')}>
              <option value="">{t('sus.common.choose')}</option>
              {meta.data?.regions.map((x) => <option key={x}>{x}</option>)}
            </Select>
          </Field>
          <Field label={t('sus.entities.city')}>
            <Input value={f.city} onChange={set('city')} />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="text-sm font-medium text-slate-700">{t('sus.entities.contacts')}</div>
          {contacts.map((c, i) => (
            <div key={i} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-100 p-2 sm:grid-cols-3">
              <Input placeholder={t('sus.contact.name')} value={c.name} onChange={(e) => setContact(i, 'name', e.target.value)} />
              <Input dir="ltr" inputMode="tel" placeholder={t('sus.contact.mobile')} value={c.mobile} onChange={(e) => setContact(i, 'mobile', e.target.value)} />
              <Input dir="ltr" inputMode="tel" placeholder={t('sus.contact.altPhone')} value={c.altPhone ?? ''} onChange={(e) => setContact(i, 'altPhone', e.target.value)} />
            </div>
          ))}
          {errors.mobile && <p className="text-xs text-red-600">{errors.mobile}</p>}
          {contacts.length < 5 && (
            <Button variant="secondary" onClick={() => setContacts((s) => [...s, emptyContact()])}>
              {t('sus.entities.addContact')}
            </Button>
          )}
        </div>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.notes} onChange={set('notes')} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate({})} loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

export function EntityPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useSusMeta();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const canAdd = useNewRecordTypes(id).length > 0;
  const q = useQuery({ queryKey: ['sus', 'entity', id], queryFn: () => get<EntityFull>(`/sustainability/entities/${id}`), enabled: !!id });
  const remove = useMutation({
    mutationFn: () => del(`/sustainability/entities/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      nav('/sustainability/partners');
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const e = q.data;
  return (
    <>
      <PageHeader
        title={e.nameAr}
        subtitle={[e.sector, e.region, e.city].filter(Boolean).join(' — ')}
        actions={
          <>
            {e.partyRoles.includes('customer') && <Badge tone="blue">{t('sus.entities.alsoCustomer')}</Badge>}
            {canAdd && <Button onClick={() => setAdding(true)}>{t('sus.newRecord.forEntity')}</Button>}
            {meta.data?.can.createEntity && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {t('actions.edit')}
              </Button>
            )}
            {meta.data?.can.deleteEntity && (
              <Button variant="secondary" loading={remove.isPending} onClick={() => window.confirm(t('sus.entities.confirmDelete')) && remove.mutate()}>
                {t('actions.delete')}
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('sus.entities.data')}>
          <Row label={t('sus.entities.name')}>{e.nameAr}</Row>
          {e.crNumber && <Row label={t('sus.entities.crNumber')}>{<span className="tabular">{e.crNumber}</span>}</Row>}
          {e.unifiedNumber && <Row label={t('sus.entities.unifiedNumber')}>{<span className="tabular">{e.unifiedNumber}</span>}</Row>}
          <Row label={t('sus.entities.sector')}>
            <SectorText sector={e.sector} legacy={e.sectorLegacy} />
          </Row>
          <Row label={t('sus.common.region')}>{[e.region, e.city].filter(Boolean).join(' — ')}</Row>
          {e.notes && <Row label={t('sus.common.notes')}>{e.notes}</Row>}
          <div className="pt-3">
            <div className="mb-1 text-sm text-slate-500">{t('sus.entities.contacts')}</div>
            {!e.contacts.length ? (
              <p className="text-xs text-slate-500">{t('sus.common.none')}</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {e.contacts.map((c, i) => (
                  <li key={i}>
                    {c.name} · <span className="tabular" dir="ltr">{c.mobile}</span>
                    {c.altPhone && <> · <span className="tabular" dir="ltr">{c.altPhone}</span></>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
        <div className="space-y-4">
          <Card title={t('sus.entities.activity')}>
            <Row label={t('nav.susInitiatives')}>
              <Link className={cx('text-brand-700 hover:underline tabular', TAP)} to={`/sustainability/initiatives?entityId=${e._id}`}>{e.counts.initiatives}</Link>
            </Row>
            <Row label={t('nav.susDestruction')}>
              <Link className={cx('text-brand-700 hover:underline tabular', TAP)} to={`/sustainability/destruction?entityId=${e._id}`}>{e.counts.destruction}</Link>
            </Row>
            <Row label={t('sus.entities.received')}>{<span className="tabular">{kg(e.counts.receivedKg)}</span>}</Row>
          </Card>
          <Card title={t('sus.common.log')}>
            <LogList items={e.history} />
          </Card>
        </div>
      </div>
      <EntityRecords entityId={e._id} />
      {editing && <EntityDialog entity={e} onClose={() => setEditing(false)} />}
      {adding && <NewRecordDialog entityId={e._id} onClose={() => setAdding(false)} />}
    </>
  );
}

interface EntityRecordsData {
  initiatives: { _id: string; number: string; nameAr: string; stateAr: string; receivedKg: number }[] | null;
  destruction: { _id: string; number: string; stateAr: string; receivedKg: number }[] | null;
  partnerships:
    | {
        _id: string;
        number: string;
        titleAr: string;
        stateAr: string;
        agreements: { _id: string; number: string; version: number; title: string; stateAr: string }[] | null;
      }[]
    | null;
  grants: { _id: string; number: string; programName: string; stateAr: string; awardedHalalas: number | null }[] | null;
  certificates: { _id: string; number: string; initiativeId: string; initiativeNumber: string; weightKg: number; issuedAt: string; attachmentId: string }[] | null;
  weightsByMaterial: { materialCode: string; materialName: string; kg: number }[];
}

/**
 * Everything linked to the entity [SUS §2.2, §6, §9; DECISIONS §43 Q6 (c)]: each list read under the caller's own right
 * on it, each line opening its own record; nothing is copied into the entity.
 */
function EntityRecords({ entityId }: { entityId: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['sus', 'entity', entityId, 'records'], queryFn: () => get<EntityRecordsData>(`/sustainability/entities/${entityId}/records`) });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const d = q.data;
  const list = <T,>(title: string, rows: T[] | null, render: (r: T) => ReactNode) => (
    <Card title={title}>
      {rows === null ? (
        <p className="text-xs text-slate-500">{t('sus.entities.records.noAccess')}</p>
      ) : !rows.length ? (
        <p className="text-xs text-slate-500">{t('sus.entities.records.none')}</p>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">{rows.map(render)}</ul>
      )}
    </Card>
  );
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      {list(t('sus.entities.records.initiatives'), d.initiatives, (r) => (
        <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <Link to={`/sustainability/initiatives/${r._id}`} className={cx('min-w-0 hover:underline', TAP_GROUP)}>
            <span className="tabular text-xs text-slate-500">{r.number}</span> <span className="font-medium">{r.nameAr}</span>
          </Link>
          <span className="flex items-center gap-2 text-xs">
            {r.receivedKg > 0 && <span className="tabular">{kg(r.receivedKg)}</span>}
            <Badge tone="slate">{r.stateAr}</Badge>
          </span>
        </li>
      ))}
      {list(t('sus.entities.records.destruction'), d.destruction, (r) => (
        <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <Link to={`/sustainability/destruction/${r._id}`} className={cx('tabular hover:underline', TAP)}>
            {r.number}
          </Link>
          <span className="flex items-center gap-2 text-xs">
            {r.receivedKg > 0 && <span className="tabular">{kg(r.receivedKg)}</span>}
            <Badge tone="slate">{r.stateAr}</Badge>
          </span>
        </li>
      ))}
      {list(t('sus.entities.records.partnerships'), d.partnerships, (p) => (
        <li key={p._id} className="space-y-1 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link to={`/sustainability/partnerships/${p._id}`} className={cx('min-w-0 hover:underline', TAP_GROUP)}>
              <span className="tabular text-xs text-slate-500">{p.number}</span> <span className="font-medium">{p.titleAr}</span>
            </Link>
            <Badge tone="slate">{p.stateAr}</Badge>
          </div>
          {!!p.agreements?.length && (
            <ul className="ms-4 space-y-0.5 text-xs text-slate-600">
              {p.agreements.map((a) => (
                <li key={a._id} className="flex flex-wrap items-center justify-between gap-2">
                  <Link to={`/sustainability/partnerships/${p._id}`} className={cx('hover:underline', TAP_GROUP)}>
                    <span className="tabular">{a.number}</span> — {a.title} ({t('sus.entities.records.version', { n: a.version })})
                  </Link>
                  <span>{a.stateAr}</span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
      {list(t('sus.entities.records.grants'), d.grants, (g) => (
        <li key={g._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <Link to={`/sustainability/grants/${g._id}`} className={cx('min-w-0 hover:underline', TAP_GROUP)}>
            <span className="tabular text-xs text-slate-500">{g.number}</span> <span className="font-medium">{g.programName}</span>
          </Link>
          <Badge tone="slate">{g.stateAr}</Badge>
        </li>
      ))}
      {list(t('sus.entities.records.weights'), d.weightsByMaterial, (w) => (
        <li key={w.materialCode} className="flex items-center justify-between gap-2 py-2">
          <span>{w.materialName}</span>
          <span className="tabular">{kg(w.kg)}</span>
        </li>
      ))}
      {list(t('sus.entities.records.certificates'), d.certificates, (c) => (
        <li key={c._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <button type="button" className={cx('tabular text-brand-700 hover:underline', TAP)} onClick={() => downloadAttachment(c.attachmentId)}>
            {c.number}
          </button>
          <span className="flex items-center gap-2 text-xs text-slate-600">
            <Link to={`/sustainability/initiatives/${c.initiativeId}`} className={cx('tabular hover:underline', TAP)}>
              {c.initiativeNumber}
            </Link>
            <span className="tabular">{kg(c.weightKg)}</span>
            <span className="tabular">{formatDate(c.issuedAt)}</span>
          </span>
        </li>
      ))}
    </div>
  );
}
