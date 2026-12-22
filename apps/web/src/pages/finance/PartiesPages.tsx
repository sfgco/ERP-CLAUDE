import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PARTY_DOCUMENT_TYPES, PARTY_ROLE_CODES } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, FormActions, DateInput, cx, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { conflictOf, finError, qs, type BankChangeRow, type PartyRow } from './_data';
import { ReasonDialog, Row, TAP, TAP_ROW } from './_ui';

interface PartyForm {
  legalNameAr: string;
  legalNameEn: string;
  roles: string[];
  crNumber: string;
  unifiedNumber: string;
  vatNumber: string;
  nationalAddress: string;
  email: string;
  phone: string;
  notes: string;
}
const blank: PartyForm = { legalNameAr: '', legalNameEn: '', roles: ['supplier'], crNumber: '', unifiedNumber: '', vatNumber: '', nationalAddress: '', email: '', phone: '', notes: '' };
const fromParty = (p: PartyRow): PartyForm => ({ legalNameAr: p.legalNameAr, legalNameEn: p.legalNameEn ?? '', roles: p.roles, crNumber: p.crNumber ?? '', unifiedNumber: p.unifiedNumber ?? '', vatNumber: p.vatNumber ?? '', nationalAddress: p.nationalAddress ?? '', email: p.email ?? '', phone: p.phone ?? '', notes: p.notes ?? '' });
/** Empty boxes are sent as `null` on an edit (the number is removed) and left out on a create. */
const bodyOf = (f: PartyForm, editing: boolean) => {
  const opt = (v: string) => (v.trim() ? v.trim() : editing ? null : undefined);
  const txt = (v: string) => (v.trim() ? v.trim() : editing ? '' : undefined);
  return { legalNameAr: f.legalNameAr.trim(), legalNameEn: txt(f.legalNameEn), roles: f.roles, crNumber: opt(f.crNumber), unifiedNumber: opt(f.unifiedNumber), vatNumber: opt(f.vatNumber), nationalAddress: txt(f.nationalAddress), email: opt(f.email), phone: opt(f.phone), notes: txt(f.notes) };
};

function PartyFields({ f, set, errors }: { f: PartyForm; set: (next: Partial<PartyForm>) => void; errors: Record<string, string> }) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('fin.parties.legalNameAr')} required error={errors.legalNameAr}>
        <Input value={f.legalNameAr} onChange={(e) => set({ legalNameAr: e.target.value })} required />
      </Field>
      <Field label={t('fin.parties.legalNameEn')} error={errors.legalNameEn}>
        <Input dir="ltr" value={f.legalNameEn} onChange={(e) => set({ legalNameEn: e.target.value })} />
      </Field>
      <Field label={t('fin.parties.roles')} required error={errors.roles}>
        <div className="flex flex-wrap gap-4 text-sm">
          {PARTY_ROLE_CODES.map((r) => (
            <label key={r} className={`flex items-center gap-2 ${TAP_ROW}`}>
              <input type="checkbox" checked={f.roles.includes(r)} onChange={(e) => set({ roles: e.target.checked ? [...f.roles, r] : f.roles.filter((x) => x !== r) })} /> {t(`fin.parties.roleNames.${r}`)}
            </label>
          ))}
        </div>
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('fin.fields.crNumber')} error={errors.crNumber}>
          <Input dir="ltr" inputMode="numeric" value={f.crNumber} onChange={(e) => set({ crNumber: e.target.value })} />
        </Field>
        <Field label={t('fin.parties.unifiedNumber')} error={errors.unifiedNumber}>
          <Input dir="ltr" inputMode="numeric" value={f.unifiedNumber} onChange={(e) => set({ unifiedNumber: e.target.value })} />
        </Field>
        <Field label={t('fin.fields.vatNumber')} error={errors.vatNumber}>
          <Input dir="ltr" inputMode="numeric" value={f.vatNumber} onChange={(e) => set({ vatNumber: e.target.value })} />
        </Field>
      </div>
      <Field label={t('fin.parties.nationalAddress')} error={errors.nationalAddress}>
        <Input value={f.nationalAddress} onChange={(e) => set({ nationalAddress: e.target.value })} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('fin.parties.email')} error={errors.email}>
          <Input dir="ltr" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} />
        </Field>
        <Field label={t('fin.parties.phone')} error={errors.phone}>
          <Input dir="ltr" inputMode="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
        </Field>
      </div>
      <Field label={t('fin.fields.notes')} error={errors.notes}>
        <Textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Field>
    </>
  );
}

/** «إدارة الموردين والعملاء» [FIN §8]: one register of outside parties; Finance adds and edits, duplicates are refused. */
export function FinPartiesPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const [term, setTerm] = useState(sp.get('q') ?? '');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<PartyForm>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [sameName, setSameName] = useState<{ _id: string; legalNameAr: string; crNumber: string | null }[] | null>(null);
  const params = { q: sp.get('q'), role: sp.get('role'), status: sp.get('status'), limit: 100 };
  const list = useQuery({ queryKey: ['parties', 'list', params], queryFn: () => get<{ items: PartyRow[]; total: number; canEdit: boolean }>(`/parties${qs(params)}`) });
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(sp);
    if (value) next.set(key, value);
    else next.delete(key);
    setSp(next, { replace: true });
  };
  const create = useMutation({
    mutationFn: (confirmSameName: boolean) => post<PartyRow>('/parties', { ...bodyOf(f, false), ...(confirmSameName ? { confirmSameName: true } : {}) }),
    onSuccess: (p) => {
      toast(t('fin.parties.created'));
      qc.invalidateQueries({ queryKey: ['parties'] });
      nav(`/finance/parties/${p._id}`);
    },
    onError: (e) => {
      const c = conflictOf<{ kind: string; matches?: { _id: string; legalNameAr: string; crNumber: string | null }[] }>(e);
      if (c?.kind === 'same_name' && c.matches) setSameName(c.matches);
      setErrors(fieldErrorsFrom(e));
      setError(finError(e));
    },
  });
  return (
    <>
      <PageHeader
        title={t('fin.parties.title')}
        subtitle={t('fin.parties.subtitle')}
        actions={
          list.data?.canEdit && (
            <Button
              onClick={() => {
                setF(blank);
                setError(undefined);
                setErrors({});
                setSameName(null);
                setOpen(true);
              }}
            >
              {t('fin.parties.new')}
            </Button>
          )
        }
      />
      <Card>
        <FilterBar
          as="form"
          className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5"
          active={activeFilterCount(sp)}
          onClear={() => {
            setTerm('');
            setSp(new URLSearchParams(), { replace: true });
          }}
          onSubmit={(e) => {
            e.preventDefault();
            set('q', term.trim());
          }}
        >
          <Input className="col-span-2" placeholder={t('fin.parties.search')} value={term} onChange={(e) => setTerm(e.target.value)} />
          <Select value={sp.get('role') ?? ''} onChange={(e) => set('role', e.target.value)} aria-label={t('fin.parties.roles')}>
            <option value="">{t('fin.parties.allRoles')}</option>
            {PARTY_ROLE_CODES.map((r) => (
              <option key={r} value={r}>
                {t(`fin.parties.roleNames.${r}`)}
              </option>
            ))}
          </Select>
          <Select value={sp.get('status') ?? ''} onChange={(e) => set('status', e.target.value)} aria-label={t('common.status')}>
            <option value="">{t('fin.parties.allStatuses')}</option>
            <option value="active">{t('fin.parties.statuses.active')}</option>
            <option value="inactive">{t('fin.parties.statuses.inactive')}</option>
          </Select>
          <Button type="submit" variant="secondary">
            {t('actions.search')}
          </Button>
        </FilterBar>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('fin.parties.empty')} />
        ) : (
          <Table head={[t('fin.parties.legalNameAr'), t('fin.parties.roles'), t('fin.fields.crNumber'), t('fin.fields.vatNumber'), t('common.status')]}>
            {list.data.items.map((p) => (
              <tr key={p._id}>
                <Td>
                  <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/parties/${p._id}`}>
                    {p.legalNameAr}
                  </Link>
                </Td>
                <Td className="text-xs">{p.roles.map((r) => t(`fin.parties.roleNames.${r}`)).join(t('common.listSeparator'))}</Td>
                <Td className="tabular text-xs">
                  <span dir="ltr">{p.crNumber ?? '—'}</span>
                </Td>
                <Td className="tabular text-xs">
                  <span dir="ltr">{p.vatNumber ?? '—'}</span>
                </Td>
                <Td>
                  <Badge tone={p.status === 'active' ? 'green' : 'slate'}>{t(`fin.parties.statuses.${p.status}`)}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('fin.parties.new')}>
        <form
          className="space-y-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setError(undefined);
            setErrors({});
            create.mutate(!!sameName);
          }}
        >
          {error && <Alert kind={sameName ? 'warning' : 'error'}>{error}</Alert>}
          {sameName && (
            <ul className="space-y-1 text-sm">
              {sameName.map((x) => (
                <li key={x._id}>
                  <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/parties/${x._id}`}>
                    {x.legalNameAr}
                  </Link>
                  {x.crNumber && (
                    <span className="ms-2 text-xs text-slate-500" dir="ltr">
                      {x.crNumber}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <PartyFields f={f} set={(next) => setF((s) => ({ ...s, ...next }))} errors={errors} />
          <FormActions>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={create.isPending}>
              {sameName ? t('fin.parties.confirmOther') : t('actions.create')}
            </Button>
          </FormActions>
        </form>
      </Dialog>
    </>
  );
}

interface DocRow {
  _id: string;
  type: string;
  titleAr: string;
  attachmentId?: string;
  expiryDate?: string | null;
  restricted?: boolean;
  sensitive?: boolean;
}

/** One party [FIN §8]: its official data, its documents, and — for Finance only — its bank data and the change log. */
export function FinPartyPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['parties', 'one', id], queryFn: () => get<PartyRow>(`/parties/${id}`) });
  const finance = !!q.data?.canEdit;
  const changes = useQuery({ queryKey: ['parties', 'bank-changes', id], queryFn: () => get<{ items: BankChangeRow[] }>(`/parties/${id}/bank-changes`), enabled: finance });
  const docs = useQuery({ queryKey: ['parties', 'documents', id], queryFn: () => get<{ items: DocRow[] }>(`/documents?ownerType=party&ownerId=${id}`), enabled: !!q.data });
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState<PartyForm>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [statusOpen, setStatusOpen] = useState(false);
  const [iban, setIban] = useState<string>();
  const [bankOpen, setBankOpen] = useState(false);
  const [bank, setBank] = useState({ bankName: '', accountName: '', iban: '', proofAttachmentId: '', note: '' });
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [docOpen, setDocOpen] = useState(false);
  const [doc, setDoc] = useState({ type: 'cr', titleAr: '', attachmentId: '', expiryDate: '' });
  const refresh = () => qc.invalidateQueries({ queryKey: ['parties'] });
  const fail = (e: unknown) => {
    setErrors(fieldErrorsFrom(e));
    setError(finError(e));
  };
  const save = useMutation({
    mutationFn: () => patch(`/parties/${id}`, bodyOf(f, true)),
    onSuccess: () => {
      toast(t('actions.save'));
      setEditing(false);
      refresh();
    },
    onError: fail,
  });
  const setStatus = useMutation({
    mutationFn: (body: { status: 'active' | 'inactive'; reason?: string }) => post(`/parties/${id}/status`, body),
    onSuccess: () => {
      toast(t('actions.save'));
      setStatusOpen(false);
      refresh();
    },
    onError: fail,
  });
  const reveal = useMutation({ mutationFn: () => get<{ iban: string }>(`/parties/${id}/bank`), onSuccess: (r) => setIban(r.iban), onError: fail });
  const propose = useMutation({
    mutationFn: () => post(`/parties/${id}/bank-changes`, { bankName: bank.bankName.trim(), accountName: bank.accountName.trim(), iban: bank.iban, proofAttachmentId: bank.proofAttachmentId || undefined, note: bank.note.trim() || undefined }),
    onSuccess: () => {
      toast(t('fin.parties.bank.proposed'));
      setBankOpen(false);
      setBank({ bankName: '', accountName: '', iban: '', proofAttachmentId: '', note: '' });
      refresh();
    },
    onError: fail,
  });
  const decide = useMutation({
    mutationFn: (v: { changeId: string; decision: 'approve' | 'reject'; reason?: string }) => post(`/parties/${id}/bank-changes/${v.changeId}/decision`, { decision: v.decision, reason: v.reason }),
    onSuccess: () => {
      toast(t('actions.save'));
      setRejecting(null);
      setIban(undefined);
      refresh();
    },
    onError: fail,
  });
  const addDoc = useMutation({
    mutationFn: () => post('/documents', { ownerType: 'party', ownerId: id, type: doc.type, titleAr: doc.titleAr.trim() || t(`fin.parties.docTypes.${doc.type}`), attachmentId: doc.attachmentId, expiryDate: doc.expiryDate || undefined }),
    onSuccess: () => {
      toast(t('actions.save'));
      setDocOpen(false);
      setDoc({ type: 'cr', titleAr: '', attachmentId: '', expiryDate: '' });
      refresh();
    },
    onError: fail,
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data!;
  const pending = changes.data?.items.some((c) => c.state === 'pending');
  return (
    <>
      <PageHeader
        title={p.legalNameAr}
        subtitle={p.roles.map((r) => t(`fin.parties.roleNames.${r}`)).join(t('common.listSeparator'))}
        actions={
          <div className="flex flex-wrap gap-2">
            {finance && (
              <Link to={`/financial-requests?partyId=${p._id}`}>
                <Button variant="secondary">{t('fin.parties.requests')}</Button>
              </Link>
            )}
            {p.canEdit && (
              <Button
                variant="secondary"
                onClick={() => {
                  setF(fromParty(p));
                  setError(undefined);
                  setErrors({});
                  setEditing(true);
                }}
              >
                {t('actions.edit')}
              </Button>
            )}
            {p.canApprove &&
              (p.status === 'active' ? (
                <Button variant="secondary" onClick={() => setStatusOpen(true)}>
                  {t('fin.parties.deactivate')}
                </Button>
              ) : (
                <Button variant="secondary" loading={setStatus.isPending} onClick={() => setStatus.mutate({ status: 'active' })}>
                  {t('fin.parties.activate')}
                </Button>
              ))}
          </div>
        }
      />
      <div className="space-y-4">
        {error && !editing && !bankOpen && !docOpen && <Alert kind="error">{error}</Alert>}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={t('fin.parties.official')} actions={<Badge tone={p.status === 'active' ? 'green' : 'slate'}>{t(`fin.parties.statuses.${p.status}`)}</Badge>}>
            <Row label={t('fin.parties.legalNameAr')}>{p.legalNameAr}</Row>
            {p.legalNameEn && (
              <Row label={t('fin.parties.legalNameEn')}>
                <span dir="ltr">{p.legalNameEn}</span>
              </Row>
            )}
            <Row label={t('fin.fields.crNumber')}>
              <span dir="ltr">{p.crNumber ?? '—'}</span>
            </Row>
            <Row label={t('fin.parties.unifiedNumber')}>
              <span dir="ltr">{p.unifiedNumber ?? '—'}</span>
            </Row>
            <Row label={t('fin.fields.vatNumber')}>
              <span dir="ltr">{p.vatNumber ?? '—'}</span>
            </Row>
            <Row label={t('fin.parties.nationalAddress')}>{p.nationalAddress || '—'}</Row>
            <Row label={t('fin.parties.email')}>
              <span dir="ltr">{p.email ?? '—'}</span>
            </Row>
            <Row label={t('fin.parties.phone')}>
              <span dir="ltr">{p.phone ?? '—'}</span>
            </Row>
            {p.notes && <Row label={t('fin.fields.notes')}>{p.notes}</Row>}
          </Card>
          {finance && (
            <Card
              title={t('fin.parties.bank.title')}
              actions={
                !pending && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setError(undefined);
                      setErrors({});
                      setBankOpen(true);
                    }}
                  >
                    {p.bank ? t('fin.parties.bank.change') : t('fin.parties.bank.add')}
                  </Button>
                )
              }
            >
              {p.bank ? (
                <>
                  <Row label={t('fin.parties.bank.bankName')}>{p.bank.bankName}</Row>
                  <Row label={t('fin.parties.bank.accountName')}>{p.bank.accountName}</Row>
                  <Row label={t('fin.parties.bank.iban')}>
                    <span dir="ltr" className="font-mono text-xs">
                      {iban ?? p.bank.ibanMasked}
                    </span>
                  </Row>
                  {!iban && (
                    <div className="mt-2">
                      <Button variant="secondary" loading={reveal.isPending} onClick={() => reveal.mutate()}>
                        {t('fin.parties.bank.reveal')}
                      </Button>
                      <p className="mt-1 text-xs text-slate-500">{t('fin.parties.bank.revealHint')}</p>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-slate-500">{t('fin.parties.bank.none')}</p>
              )}
              <p className="mt-3 text-xs text-slate-500">{t('fin.parties.bank.rule')}</p>
            </Card>
          )}
        </div>
        {finance && (
          <Card title={t('fin.parties.bank.log')}>
            {changes.isError ? (
              <QueryError error={changes.error} onRetry={() => changes.refetch()} />
            ) : !changes.data?.items.length ? (
              <p className="text-sm text-slate-500">{t('fin.parties.bank.noChanges')}</p>
            ) : (
              <ul className="space-y-2">
                {changes.data.items.map((c) => (
                  <li key={c._id} className="rounded-lg border border-slate-200 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {c.bankName} — {c.accountName}
                        <span dir="ltr" className="ms-2 font-mono text-xs">
                          {c.ibanMasked}
                        </span>
                      </span>
                      <Badge tone={c.state === 'approved' ? 'green' : c.state === 'rejected' ? 'red' : 'amber'}>{c.stateAr}</Badge>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {t('fin.parties.bank.proposedBy', { name: c.proposedByName, date: formatDateTime(c.proposedAt) })}
                      {c.decidedAt && <> · {t('fin.parties.bank.decidedBy', { name: c.decidedByName, date: formatDateTime(c.decidedAt) })}</>}
                    </div>
                    {c.note && <div className="mt-1 text-slate-700">{c.note}</div>}
                    {c.decisionReason && <div className="mt-1 text-red-800">{c.decisionReason}</div>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {c.proofAttachmentId && (
                        <Button variant="secondary" onClick={() => downloadAttachment(c.proofAttachmentId!)}>
                          {t('fin.parties.bank.proof')}
                        </Button>
                      )}
                      {c.canDecide && (
                        <>
                          <Button loading={decide.isPending} onClick={() => decide.mutate({ changeId: c._id, decision: 'approve' })}>
                            {t('fin.parties.bank.approve')}
                          </Button>
                          <Button variant="secondary" onClick={() => setRejecting(c._id)}>
                            {t('fin.parties.bank.reject')}
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        <Card
          title={t('fin.parties.documents')}
          actions={
            finance && (
              <Button
                variant="secondary"
                onClick={() => {
                  setError(undefined);
                  setDocOpen(true);
                }}
              >
                {t('fin.parties.addDocument')}
              </Button>
            )
          }
        >
          {docs.isError ? (
            <QueryError error={docs.error} onRetry={() => docs.refetch()} />
          ) : !docs.data?.items.length ? (
            <p className="text-sm text-slate-500">{t('fin.parties.noDocuments')}</p>
          ) : (
            <ul className="space-y-1">
              {docs.data.items.map((d) => (
                <li key={d._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <span>
                    <span className="me-2 text-xs text-slate-500">{(PARTY_DOCUMENT_TYPES as readonly string[]).includes(d.type) ? t(`fin.parties.docTypes.${d.type}`) : d.type}</span>
                    {d.titleAr}
                    {d.expiryDate && <span className="ms-2 text-xs text-slate-500">{t('fin.parties.expires', { date: formatDate(d.expiryDate) })}</span>}
                  </span>
                  {d.attachmentId ? (
                    <Button variant="secondary" onClick={() => downloadAttachment(d.attachmentId!)}>
                      {t('fin.request.open')}
                    </Button>
                  ) : (
                    <span className="text-xs text-slate-500">{t('fin.parties.restricted')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Dialog open={editing} onClose={() => setEditing(false)} title={t('fin.parties.edit')}>
        <form
          className="space-y-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setError(undefined);
            setErrors({});
            save.mutate();
          }}
        >
          {error && <Alert kind="error">{error}</Alert>}
          <PartyFields f={f} set={(next) => setF((s) => ({ ...s, ...next }))} errors={errors} />
          <FormActions>
            <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t('actions.save')}
            </Button>
          </FormActions>
        </form>
      </Dialog>
      <ReasonDialog key={statusOpen ? 's' : 'ns'} open={statusOpen} title={t('fin.parties.deactivate')} label={t('fin.parties.deactivateReason')} confirm={t('fin.parties.deactivate')} loading={setStatus.isPending} error={statusOpen ? error : undefined} onClose={() => setStatusOpen(false)} onSubmit={(reason) => setStatus.mutate({ status: 'inactive', reason })} />
      <ReasonDialog key={rejecting ?? 'nr'} open={!!rejecting} title={t('fin.parties.bank.reject')} label={t('fin.parties.bank.rejectReason')} confirm={t('fin.parties.bank.reject')} loading={decide.isPending} error={rejecting ? error : undefined} onClose={() => setRejecting(null)} onSubmit={(reason) => decide.mutate({ changeId: rejecting!, decision: 'reject', reason })} />
      <Dialog open={bankOpen} onClose={() => setBankOpen(false)} title={p.bank ? t('fin.parties.bank.change') : t('fin.parties.bank.add')}>
        <form
          className="space-y-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setError(undefined);
            setErrors({});
            propose.mutate();
          }}
        >
          {error && <Alert kind="error">{error}</Alert>}
          <Alert kind="info">{t('fin.parties.bank.rule')}</Alert>
          <Field label={t('fin.parties.bank.bankName')} required error={errors.bankName}>
            <Input value={bank.bankName} onChange={(e) => setBank((s) => ({ ...s, bankName: e.target.value }))} />
          </Field>
          <Field label={t('fin.parties.bank.accountName')} required error={errors.accountName}>
            <Input value={bank.accountName} onChange={(e) => setBank((s) => ({ ...s, accountName: e.target.value }))} />
          </Field>
          <Field label={t('fin.parties.bank.iban')} required error={errors.iban}>
            <Input dir="ltr" autoComplete="off" value={bank.iban} onChange={(e) => setBank((s) => ({ ...s, iban: e.target.value }))} />
          </Field>
          <Field label={t('fin.parties.bank.proof')} required hint={t('fin.parties.bank.proofHint')} error={errors.proofAttachmentId}>
            <FileUploader onUploaded={(a) => setBank((s) => ({ ...s, proofAttachmentId: a.attachmentId }))} />
          </Field>
          <Field label={t('fin.fields.notes')} error={errors.note}>
            <Textarea rows={2} value={bank.note} onChange={(e) => setBank((s) => ({ ...s, note: e.target.value }))} />
          </Field>
          <FormActions>
            <Button type="button" variant="secondary" onClick={() => setBankOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={propose.isPending}>
              {t('fin.parties.bank.propose')}
            </Button>
          </FormActions>
        </form>
      </Dialog>
      <Dialog open={docOpen} onClose={() => setDocOpen(false)} title={t('fin.parties.addDocument')}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError(undefined);
            addDoc.mutate();
          }}
        >
          {error && <Alert kind="error">{error}</Alert>}
          <Field label={t('fin.parties.docType')} required>
            <Select value={doc.type} onChange={(e) => setDoc((s) => ({ ...s, type: e.target.value }))}>
              {PARTY_DOCUMENT_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`fin.parties.docTypes.${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('fin.parties.docTitle')}>
            <Input value={doc.titleAr} onChange={(e) => setDoc((s) => ({ ...s, titleAr: e.target.value }))} />
          </Field>
          <Field label={t('fin.parties.docExpiry')}>
            <DateInput value={doc.expiryDate} onChange={(e) => setDoc((s) => ({ ...s, expiryDate: e.target.value }))} />
          </Field>
          <Field label={t('fin.parties.docFile')} required>
            <FileUploader onUploaded={(a) => setDoc((s) => ({ ...s, attachmentId: a.attachmentId }))} />
          </Field>
          <FormActions>
            <Button type="button" variant="secondary" onClick={() => setDocOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={addDoc.isPending} disabled={!doc.attachmentId}>
              {t('actions.save')}
            </Button>
          </FormActions>
        </form>
      </Dialog>
    </>
  );
}
