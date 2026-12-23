import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, post, put, type Paged } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { casePath, query, sar, usePrcMeta, type PrcSupplierCard, type PrcSupplierFull, type PrcSupplierRequestRow } from './_data';
import { Attachments, FILTER_CARD, FilesInput, Row, TAP, type Picked } from './_ui';
import { FilterBar } from '@/shared/ui/FilterBar';

/**
 * «الموردون» [PRC §3, §10.2; DECISIONS §31 Q8, §29 Q9]: the supplier parties seen from Procurement — identity only, never
 * bank data — with Procurement's own profile (what it supplies, contacts, delivery and payment notes) and its quotes.
 */
export function PrcSuppliersPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = usePrcMeta();
  const [q, setQ] = useState('');
  const [supplies, setSupplies] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['procurement', 'suppliers', q, supplies, page], queryFn: () => get<Paged<PrcSupplierCard>>(`/procurement/suppliers${query({ q, supplies, page, limit: 25 })}`) });
  return (
    <>
      <PageHeader
        title={t('prc.suppliers.title')}
        subtitle={t('prc.suppliers.subtitle')}
        actions={
          <Link to="/procurement/supplier-requests" className={`text-sm text-brand-700 hover:underline ${TAP}`}>
            {t('prc.suppliers.requests')}
          </Link>
        }
      />
      {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M7]; from `md` up the card as it was. */}
      <Card className={FILTER_CARD}>
        <FilterBar
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          active={activeFilterCount({ q, supplies })}
          onClear={() => {
            setQ('');
            setSupplies('');
            setPage(1);
          }}
        >
          <Input placeholder={t('prc.suppliers.search')} value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
          <Select value={supplies} onChange={(e) => (setSupplies(e.target.value), setPage(1))} aria-label={t('prc.suppliers.supplies')}>
            <option value="">{t('prc.suppliers.anySupplies')}</option>
            {meta.data?.types.map((x) => (
              <option key={x.code} value={x.code}>
                {x.nameAr}
              </option>
            ))}
          </Select>
        </FilterBar>
      </Card>
      <div className="mt-4">
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data ? (
          <Spinner />
        ) : !list.data.items.length ? (
          <EmptyState title={t('prc.suppliers.empty')} />
        ) : (
          <>
            <Table head={[t('prc.suppliers.name'), t('prc.suppliers.supplies'), t('prc.suppliers.quotes'), t('prc.suppliers.lastQuote'), t('common.status')]}>
              {list.data.items.map((s) => (
                <tr key={s._id}>
                  <Td>
                    <Link to={`/procurement/suppliers/${s._id}`} className="text-brand-700 hover:underline">
                      {s.legalNameAr}
                    </Link>
                    {s.vatRegistered && <div className="text-xs text-slate-500">{t('prc.suppliers.vatRegistered')}</div>}
                  </Td>
                  <Td>{s.supplies.map((x) => x.nameAr).join('\u060C ') || '—'}</Td>
                  <Td>{s.quotesCount}</Td>
                  <Td>{s.lastQuoteAt ? formatDate(s.lastQuoteAt) : '—'}</Td>
                  <Td>
                    <Badge tone={s.status === 'active' ? 'green' : 'slate'}>{t(`prc.suppliers.status.${s.status}`)}</Badge>
                  </Td>
                </tr>
              ))}
            </Table>
            {list.data.total > list.data.limit && (
              <div className="mt-3 flex items-center justify-between text-sm">
                <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  {t('common.prev')}
                </Button>
                <span>{t('common.page', { page, pages: Math.ceil(list.data.total / list.data.limit) })}</span>
                <Button variant="secondary" disabled={page * list.data.limit >= list.data.total} onClick={() => setPage(page + 1)}>
                  {t('common.next')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

export function PrcSupplierPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['procurement', 'supplier', id], queryFn: () => get<PrcSupplierFull>(`/procurement/suppliers/${id}`) });
  const [editing, setEditing] = useState(false);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const s = q.data;
  return (
    <>
      <PageHeader title={s.party.legalNameAr} subtitle={t('prc.suppliers.pageSubtitle')} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('prc.suppliers.quotes')}>
            {!s.quotes.length ? (
              <p className="text-sm text-slate-500">{t('prc.quotes.empty')}</p>
            ) : (
              <Table head={[t('prc.inbox.number'), t('prc.inbox.need'), t('prc.quotes.total'), t('prc.quotes.delivery'), t('prc.quotes.validity')]}>
                {s.quotes.map((x) => (
                  <tr key={x._id}>
                    <Td>
                      <Link to={casePath(x)} className="font-mono text-brand-700 hover:underline" dir="ltr">
                        {x.number}
                      </Link>
                      {x.recommended && (
                        <span className="ms-2">
                          <Badge tone="green">{t('prc.quotes.recommended')}</Badge>
                        </span>
                      )}
                    </Td>
                    <Td>{x.title}</Td>
                    <Td>{x.totalHalalas != null ? sar(x.totalHalalas) : t('prc.quotes.noAmount')}</Td>
                    <Td>{x.deliveryDays != null ? t('prc.quotes.deliveryDays', { n: x.deliveryDays }) : '—'}</Td>
                    <Td>{x.validUntil ? formatDate(x.validUntil) : '—'}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('prc.suppliers.identity')}>
            <Row label={t('prc.suppliers.name')}>{s.party.legalNameAr}</Row>
            {s.party.crNumber && (
              <Row label={t('prc.suppliers.cr')}>
                <span dir="ltr">{s.party.crNumber}</span>
              </Row>
            )}
            <Row label={t('prc.suppliers.vat')}>{s.party.vatNumber ? <span dir="ltr">{s.party.vatNumber}</span> : t('prc.suppliers.notVatRegistered')}</Row>
            <Row label={t('common.status')}>{t(`prc.suppliers.status.${s.party.status}`)}</Row>
            <p className="mt-2 text-xs text-slate-500">{t('prc.suppliers.financeOwns')}</p>
          </Card>
          <Card title={t('prc.suppliers.profile')} actions={s.can.editProfile ? <Button variant="secondary" onClick={() => setEditing(true)}>{t('actions.edit')}</Button> : undefined}>
            <Row label={t('prc.suppliers.supplies')}>{s.profile.supplies.map((x) => x.nameAr).join('\u060C ') || '—'}</Row>
            {s.profile.contacts.map((c, i) => (
              <Row key={i} label={c.role || t('prc.suppliers.contact')}>
                {[c.name, c.phone, c.email].filter(Boolean).join(' — ')}
              </Row>
            ))}
            {s.profile.deliveryNotes && <Row label={t('prc.suppliers.deliveryNotes')}>{s.profile.deliveryNotes}</Row>}
            {s.profile.paymentNotes && <Row label={t('prc.suppliers.paymentNotes')}>{s.profile.paymentNotes}</Row>}
          </Card>
          <Card title={t('prc.suppliers.facts')}>
            <Row label={t('prc.suppliers.quotes')}>{s.facts.quotes}</Row>
            <Row label={t('prc.suppliers.recommendedCount')}>{s.facts.recommended}</Row>
            <Row label={t('prc.suppliers.orders')}>{s.facts.orders}</Row>
            <Row label={t('prc.suppliers.receivedOrders')}>{s.facts.received}</Row>
            <Row label={t('prc.suppliers.onTime')}>{s.facts.onTime}</Row>
            <Row label={t('prc.suppliers.late')}>{s.facts.lateReceived + s.facts.lateOpen}</Row>
            <Row label={t('prc.suppliers.withReturns')}>{s.facts.withReturns}</Row>
            <Row label={t('prc.suppliers.withRejections')}>{s.facts.withRejections}</Row>
            <Row label={t('prc.suppliers.deliveryDays')}>
              {s.facts.avgQuotedDays ?? '—'} / {s.facts.avgActualDays ?? '—'}
            </Row>
            <p className="mt-2 text-xs text-slate-500">{t('prc.suppliers.factsHint')}</p>
          </Card>
          <Card title={t('prc.suppliers.evaluations')}>
            {!s.evaluations.length ? (
              <p className="text-sm text-slate-500">{t('prc.suppliers.noEvaluations')}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {s.evaluations.map((e) => (
                  <li key={e.orderId} className="border-s-2 border-slate-200 ps-3">
                    <Link to={`/procurement/orders/${e.orderId}`} className={`font-mono text-brand-700 hover:underline ${TAP}`} dir="ltr">
                      {e.orderNumber}
                    </Link>
                    <div className="text-slate-700">{e.ratings.map((r) => `${r.criterion}: ${r.score}/5`).join(' · ')}</div>
                    {e.note && <div className="text-slate-600">{e.note}</div>}
                    {e.recommendStop && <Badge tone="red">{t('prc.suppliers.stopRecommended')}</Badge>}
                    {e.recommendStop && <div className="text-xs text-slate-600">{e.stopReason}</div>}
                    <div className="text-xs text-slate-500">{e.byName}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      {editing && <ProfileDialog s={s} onClose={() => setEditing(false)} />}
    </>
  );
}

function ProfileDialog({ s, onClose }: { s: PrcSupplierFull; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = usePrcMeta();
  const [supplies, setSupplies] = useState<string[]>(s.profile.supplies.map((x) => x.code));
  const [contacts, setContacts] = useState(s.profile.contacts.map((c) => ({ name: c.name ?? '', role: c.role ?? '', phone: c.phone ?? '', email: c.email ?? '' })));
  const [deliveryNotes, setDelivery] = useState(s.profile.deliveryNotes);
  const [paymentNotes, setPayment] = useState(s.profile.paymentNotes);
  const m = useMutation({
    mutationFn: () => put<PrcSupplierFull>(`/procurement/suppliers/${s.party._id}/profile`, { supplies, contacts: contacts.map((c) => Object.fromEntries(Object.entries(c).filter(([, v]) => v.trim()))), deliveryNotes, paymentNotes }),
    onSuccess: (next) => {
      qc.setQueryData(['procurement', 'supplier', s.party._id], next);
      qc.invalidateQueries({ queryKey: ['procurement', 'suppliers'] });
      toast(t('prc.settings.saved'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.suppliers.profile')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t('prc.suppliers.supplies')} error={errors.supplies}>
          <div className="flex flex-wrap gap-2">
            {meta.data?.types.map((x) => (
              <label key={x.code} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
                <input type="checkbox" checked={supplies.includes(x.code)} onChange={(e) => setSupplies(e.target.checked ? [...supplies, x.code] : supplies.filter((c) => c !== x.code))} />
                {x.nameAr}
              </label>
            ))}
          </div>
        </Field>
        {contacts.map((c, i) => (
          <div key={i} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-2">
            <Field label={t('prc.quotes.contactName')}>
              <Input value={c.name} onChange={(e) => setContacts(contacts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            </Field>
            <Field label={t('prc.suppliers.contactRole')}>
              <Input value={c.role} onChange={(e) => setContacts(contacts.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))} />
            </Field>
            <Field label={t('prc.quotes.contactPhone')} error={errors[`contacts.${i}.phone`]}>
              <Input dir="ltr" value={c.phone} onChange={(e) => setContacts(contacts.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))} />
            </Field>
            <Field label={t('prc.quotes.contactEmail')} error={errors[`contacts.${i}.email`]}>
              <Input dir="ltr" value={c.email} onChange={(e) => setContacts(contacts.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} />
            </Field>
            <button type="button" className="min-h-11 text-start text-xs text-red-700 hover:underline" onClick={() => setContacts(contacts.filter((_, j) => j !== i))}>
              {t('actions.remove')}
            </button>
          </div>
        ))}
        <Button type="button" variant="secondary" onClick={() => setContacts([...contacts, { name: '', role: '', phone: '', email: '' }])}>
          {t('prc.suppliers.addContact')}
        </Button>
        <Field label={t('prc.suppliers.deliveryNotes')}>
          <Textarea rows={2} value={deliveryNotes} onChange={(e) => setDelivery(e.target.value)} />
        </Field>
        <Field label={t('prc.suppliers.paymentNotes')}>
          <Textarea rows={2} value={paymentNotes} onChange={(e) => setPayment(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

/** «طلب إضافة مورد» (Q8): Procurement asks; Finance adds the party in its register and names it here. */
export function PrcSupplierRequestsPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [state, setState] = useState('pending');
  const q = useQuery({ queryKey: ['procurement', 'supplierRequests', state], queryFn: () => get<{ items: PrcSupplierRequestRow[]; can: { create: boolean; decide: boolean } }>(`/procurement/supplier-requests${query({ state })}`) });
  const [creating, setCreating] = useState(false);
  const [deciding, setDeciding] = useState<PrcSupplierRequestRow | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  return (
    <>
      <PageHeader title={t('prc.suppliers.requests')} subtitle={t('prc.suppliers.requestsSubtitle')} actions={q.data.can.create ? <Button onClick={() => setCreating(true)}>{t('prc.suppliers.newRequest')}</Button> : undefined} />
      <div className="mb-3 flex flex-wrap gap-2">
        {(['pending', 'added', 'rejected', ''] as const).map((s) => (
          <Button key={s || 'all'} variant={state === s ? 'primary' : 'secondary'} aria-pressed={state === s} onClick={() => setState(s)}>
            {s ? t(`prc.suppliers.requestStates.${s}`) : t('common.all')}
          </Button>
        ))}
      </div>
      {!q.data.items.length ? (
        <EmptyState title={t('prc.suppliers.noRequests')} />
      ) : (
        <ul className="space-y-2">
          {q.data.items.map((x) => (
            <li key={x._id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{x.name}</span>
                <Badge tone={x.state === 'pending' ? 'amber' : x.state === 'added' ? 'green' : 'red'}>{x.stateAr}</Badge>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-500">
                {x.crNumber && <span dir="ltr">{x.crNumber}</span>}
                {x.vatNumber && <span dir="ltr">{x.vatNumber}</span>}
                <span>{x.requestedByName}</span>
                <span>{formatDateTime(x.createdAt)}</span>
              </div>
              {x.notes && <p className="mt-1 text-slate-700">{x.notes}</p>}
              {x.attachmentIds.length > 0 && (
                <div className="mt-2">
                  <Attachments ids={x.attachmentIds} />
                </div>
              )}
              {x.decision && (
                <p className="mt-2 text-xs text-slate-600">
                  {x.decision.byName} — {x.decision.partyName || x.decision.reason}
                </p>
              )}
              {q.data.can.decide && x.state === 'pending' && (
                <div className="mt-2">
                  <Button variant="secondary" onClick={() => setDeciding(x)}>
                    {t('prc.suppliers.decide')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {creating && <NewSupplierRequest onClose={() => setCreating(false)} />}
      {deciding && <DecideDialog x={deciding} onClose={() => setDeciding(null)} />}
    </>
  );
}

function NewSupplierRequest({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState({ name: '', crNumber: '', vatNumber: '', nationalAddress: '', contactName: '', contactPhone: '', contactEmail: '', notes: '' });
  const [files, setFiles] = useState<Picked[]>([]);
  const m = useMutation({
    mutationFn: () => {
      const contact = Object.fromEntries(Object.entries({ name: v.contactName, phone: v.contactPhone, email: v.contactEmail }).filter(([, x]) => x.trim()));
      return post('/procurement/supplier-requests', {
        name: v.name,
        ...(v.crNumber.trim() ? { crNumber: v.crNumber.trim() } : {}),
        ...(v.vatNumber.trim() ? { vatNumber: v.vatNumber.trim() } : {}),
        ...(v.nationalAddress.trim() ? { nationalAddress: v.nationalAddress.trim() } : {}),
        ...(Object.keys(contact).length ? { contact } : {}),
        attachmentIds: files.map((x) => x.attachmentId),
        ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procurement', 'supplierRequests'] });
      toast(t('prc.case.done'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  const field = (k: keyof typeof v, label: string, ltr = false) => (
    <Field label={label} error={errors[k] ?? errors[`contact.${k.replace('contact', '').toLowerCase()}`]}>
      <Input dir={ltr ? 'ltr' : undefined} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </Field>
  );
  return (
    <Dialog open onClose={onClose} title={t('prc.suppliers.newRequest')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {field('name', t('prc.suppliers.name'))}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field('crNumber', t('prc.suppliers.cr'), true)}
          {field('vatNumber', t('prc.suppliers.vat'), true)}
        </div>
        {field('nationalAddress', t('prc.suppliers.address'))}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {field('contactName', t('prc.quotes.contactName'))}
          {field('contactPhone', t('prc.quotes.contactPhone'), true)}
          {field('contactEmail', t('prc.quotes.contactEmail'), true)}
        </div>
        <Field label={t('prc.suppliers.documents')} hint={t('prc.suppliers.documentsHint')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <Field label={t('prc.fields.notes')}>
          <Textarea rows={2} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('prc.suppliers.sendToFinance')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function DecideDialog({ x, onClose }: { x: PrcSupplierRequestRow; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [decision, setDecision] = useState<'added' | 'rejected'>('added');
  const [term, setTerm] = useState(x.name);
  const [partyId, setPartyId] = useState('');
  const [reason, setReason] = useState('');
  const found = useQuery({ queryKey: ['procurement', 'supplierSearch', term], queryFn: () => get<{ items: { _id: string; legalNameAr: string; crNumber: string | null }[] }>(`/procurement/suppliers/search${query({ q: term })}`), enabled: decision === 'added' });
  const m = useMutation({
    mutationFn: () => post(`/procurement/supplier-requests/${x._id}/decision`, decision === 'added' ? { decision, partyId } : { decision, reason }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procurement'] });
      toast(t('prc.case.done'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={`${t('prc.suppliers.decide')} — ${x.name}`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t('prc.suppliers.decision')}>
          <Select value={decision} onChange={(e) => setDecision(e.target.value as 'added' | 'rejected')}>
            <option value="added">{t('prc.suppliers.requestStates.added')}</option>
            <option value="rejected">{t('prc.suppliers.requestStates.rejected')}</option>
          </Select>
        </Field>
        {decision === 'added' ? (
          <>
            <p className="text-xs text-slate-500">
              {t('prc.suppliers.addFirst')}{' '}
              <Link to="/finance/parties" className="text-brand-700 hover:underline">
                {t('prc.suppliers.partiesRegister')}
              </Link>
            </p>
            <Field label={t('prc.suppliers.search')}>
              <Input value={term} onChange={(e) => setTerm(e.target.value)} />
            </Field>
            <Field label={t('prc.suppliers.party')} required error={errors.partyId}>
              <Select value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                <option value="">—</option>
                {found.data?.items.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.legalNameAr}
                    {p.crNumber ? ` — ${p.crNumber}` : ''}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        ) : (
          <Field label={t('prc.case.reason')} required error={errors.reason}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
