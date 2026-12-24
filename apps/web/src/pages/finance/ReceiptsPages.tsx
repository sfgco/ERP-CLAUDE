import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_AGEING_GROUPS, PAYMENT_METHODS } from '@eayni/shared';
import { get, post, type Paged } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { riyadhToday } from '@/lib/dates';
import { openSignedUrl } from '@/lib/download';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, FormActions, DateInput, cx, activeFilterCount } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { useToast } from '@/shared/ui/Toast';
import { finError, qs, sar } from './_data';
import { Money, MoneyInput, ReasonDialog, Row, TAP, TAP_ROW } from './_ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { Segmented } from '@/shared/ui/Segmented';

/**
 * «سندات القبض»، «كشف حساب عميل»، «أعمار الذمم» [FIN §7 أ, §13; DECISIONS §30 Q5, Q6, Q12, Q13, Q18 — F6]. One receipt
 * settles one customer's issued invoices; a mistake is reversed by a Finance manager who did not record it. The
 * statement and ageing are read over invoices and receipts; Sales reads them for its own customers.
 */

// ---- Data ---------------------------------------------------------------------------------------------------------
interface Allocation {
  targetType: string;
  targetId: string;
  number: string;
  externalNumber: string;
  amountHalalas: number;
}
interface ReceiptRow {
  _id: string;
  number: string;
  kind: 'receipt' | 'reversal';
  kindAr: string;
  customerId: string;
  payerName: string;
  amountHalalas: number;
  receivedAt: string;
  method: string;
  methodAr: string;
  reference: string;
  accountAr: string;
  proofAttachmentId?: string;
  allocations: Allocation[];
  notes: string;
  reverses?: { receiptId: string; number: string; reason: string };
  donation?: { donorPartyId?: string; donorName?: string; purpose?: string; initiativeLabel?: string };
  reversedBy: string | null;
  adoptedAr: string;
  byName: string;
  at: string;
}
interface ReceiptFile extends ReceiptRow {
  can: { reverse: boolean };
}
interface OpenInvoice {
  _id: string;
  number: string;
  externalNumber: string;
  issueDateTime: string;
  dueDate: string;
  totalHalalas: number;
  collectedHalalas: number;
  remainingHalalas: number;
  collectionStateAr: string;
}
interface CustomerPick {
  _id: string;
  nameAr: string;
  vatNumber: string;
  remainingHalalas: number;
  invoiceCount: number;
}
interface StatementRow {
  date: string;
  type: 'invoice' | 'credit_note' | 'debit_note' | 'receipt' | 'reversal' | 'refund';
  typeAr: string;
  number: string;
  reference: string;
  id: string;
  debitHalalas: number;
  creditHalalas: number;
  balanceHalalas: number;
  /** Walk point 2: credit settled on an invoice row, and the notes. */
  creditSettledHalalas?: number;
  creditNotes?: string[];
}
interface Statement {
  customer: { _id: string; nameAr: string; vatNumber: string };
  from: string | null;
  to: string;
  openingHalalas: number;
  rows: StatementRow[];
  totalDebitHalalas: number;
  totalCreditHalalas: number;
  closingHalalas: number;
  remainingHalalas: number;
  customerCreditHalalas: number;
  creditSettledHalalas: number;
}
interface Ageing {
  asOf: string;
  bucketsAr: string[];
  bucketsProvisional: boolean;
  rows: { key: string; labelAr: string; notDueHalalas: number; buckets: number[]; totalHalalas: number; count: number }[];
  totals: { notDueHalalas: number; buckets: number[]; totalHalalas: number; count: number };
}
const today = () => riyadhToday();

function useSearch() {
  const [sp, setSp] = useSearchParams();
  const val = (k: string) => sp.get(k) ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (!v) next.delete(k);
    else next.set(k, v);
    setSp(next, { replace: true });
  };
  return { val, set, sp, setSp };
}

/** A customer picker over the customers that have issued invoices in the caller's reach. */
function CustomerPicker({ value, onChange }: { value: string; onChange: (id: string, name: string) => void }) {
  const { t } = useTranslation();
  const [term, setTerm] = useState('');
  const list = useQuery({ queryKey: ['finance', 'receipt-customers', term], queryFn: () => get<{ items: CustomerPick[] }>(`/finance/receipts/customers${qs({ q: term || undefined })}`) });
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t('fin.rct.customerSearch')} aria-label={t('actions.search')} />
      <Select
        value={value}
        onChange={(e) => onChange(e.target.value, list.data?.items.find((c) => c._id === e.target.value)?.nameAr ?? '')}
        aria-label={t('fin.rct.customer')}
      >
        <option value="">{t('fin.rct.chooseCustomer')}</option>
        {list.data?.items.map((c) => (
          <option key={c._id} value={c._id}>
            {c.nameAr}
          </option>
        ))}
      </Select>
    </div>
  );
}

// ---- «سندات القبض» -----------------------------------------------------------------------------------------------
export function FinReceiptsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const { val, set, sp, setSp } = useSearch();
  const params = { q: val('q') || undefined, from: val('from') || undefined, to: val('to') || undefined, customerId: val('customerId') || undefined, invoiceId: val('invoiceId') || undefined, limit: 200 };
  const list = useQuery({ queryKey: ['finance', 'receipts', params], queryFn: () => get<Paged<ReceiptRow> & { totals: { receivedHalalas: number; reversedHalalas: number; netHalalas: number } }>(`/finance/receipts${qs(params)}`) });
  const finance = list.data !== undefined;
  return (
    <>
      <PageHeader
        title={t('fin.rct.title')}
        subtitle={t('fin.rct.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/finance/statement">
              <Button variant="secondary">{t('fin.rct.statement.title')}</Button>
            </Link>
            <Link to="/finance/ageing">
              <Button variant="secondary">{t('fin.rct.ageing.title')}</Button>
            </Link>
            <Link to="/finance/revenue">
              <Button variant="secondary">{t('fin.rev.title')}</Button>
            </Link>
            <Link to="/finance/receipts/other/new">
              <Button variant="secondary">{t('fin.rct.other.new')}</Button>
            </Link>
            <Link to="/finance/receipts/new">
              <Button>{t('fin.rct.new')}</Button>
            </Link>
          </div>
        }
      />
      <FilterBar className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4" active={activeFilterCount(sp)} onClear={() => setSp({}, { replace: true })}>
        <Input value={val('q')} onChange={(e) => set('q', e.target.value)} placeholder={t('fin.rct.searchPlaceholder')} aria-label={t('actions.search')} />
        <Field label={t('fin.rct.from')}>
          <DateInput value={val('from')} onChange={(e) => set('from', e.target.value)} />
        </Field>
        <Field label={t('fin.rct.to')}>
          <DateInput value={val('to')} onChange={(e) => set('to', e.target.value)} />
        </Field>
      </FilterBar>
      {finance && list.data && (
        <div className="mb-3 grid grid-cols-3 gap-2 text-sm">
          <Card>
            <Row label={t('fin.rct.totals.received')}>
              <Money halalas={list.data.totals.receivedHalalas} />
            </Row>
          </Card>
          <Card>
            <Row label={t('fin.rct.totals.reversed')}>
              <Money halalas={list.data.totals.reversedHalalas} />
            </Row>
          </Card>
          <Card>
            <Row label={t('fin.rct.totals.net')}>
              <Money halalas={list.data.totals.netHalalas} strong />
            </Row>
          </Card>
        </div>
      )}
      <Card>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('fin.rct.empty')} />
        ) : (
          <Table primary={[0, 1, 2, 3, 6]} head={[t('fin.rct.number'), t('fin.rct.receivedAt'), t('fin.rct.customer'), t('fin.rct.amount'), t('fin.rct.method'), t('fin.rct.invoices'), t('common.status')]}>
            {list.data.items.map((r) => (
              <tr key={r._id} className="hover:bg-slate-50">
                <Td className="tabular text-xs">
                  <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/receipts/${r._id}`}>
                    {r.number}
                  </Link>
                </Td>
                <Td className="tabular">{formatDate(r.receivedAt)}</Td>
                <Td className="font-medium">{r.payerName}</Td>
                <Td className={r.kind === 'reversal' ? 'text-red-700' : undefined}>
                  {r.kind === 'reversal' ? '−' : ''}
                  <Money halalas={r.amountHalalas} />
                </Td>
                <Td>{r.methodAr || '—'}</Td>
                <Td className="tabular text-xs">{r.allocations.map((a) => a.externalNumber || a.number).join(t('common.listSeparator'))}</Td>
                <Td>
                  <Badge tone={r.kind === 'reversal' ? 'red' : r.reversedBy ? 'slate' : 'green'}>{r.kind === 'reversal' ? r.kindAr : r.reversedBy ? t('fin.rct.reversedBy', { number: r.reversedBy }) : r.kindAr}</Badge>
                  {r.adoptedAr && <span className="block text-xs text-amber-700">{r.adoptedAr}</span>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

// ---- New receipt -------------------------------------------------------------------------------------------------
export function FinReceiptNewPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const [customerId, setCustomerId] = useState(sp.get('customerId') ?? '');
  const preInvoice = sp.get('invoiceId') ?? '';
  const open = useQuery({
    queryKey: ['finance', 'open-invoices', customerId],
    queryFn: () => get<{ items: OpenInvoice[]; accounts: { code: string; labelAr: string }[]; proofRequired: boolean }>(`/finance/receipts/open-invoices${qs({ customerId })}`),
    enabled: !!customerId,
  });
  const [alloc, setAlloc] = useState<Record<string, number | null>>({});
  useEffect(() => {
    // Opened from an invoice: its remainder is allocated in full; the user changes it if the transfer was smaller.
    const inv = open.data?.items.find((i) => i._id === preInvoice);
    if (inv) setAlloc((a) => (Object.keys(a).length ? a : { [inv._id]: inv.remainingHalalas }));
  }, [open.data, preInvoice]);
  const [v, setV] = useState({ receivedAt: today(), method: 'bank_transfer', reference: '', accountCode: '', notes: '' });
  const [proof, setProof] = useState('');
  const [error, setError] = useState<string>();
  const allocations = useMemo(() => Object.entries(alloc).filter(([, a]) => !!a && a > 0).map(([invoiceId, a]) => ({ invoiceId, amountHalalas: a as number })), [alloc]);
  const total = allocations.reduce((s, a) => s + a.amountHalalas, 0);
  const m = useMutation({
    mutationFn: () =>
      post<{ _id: string }>('/finance/receipts', {
        customerId,
        amountHalalas: total,
        receivedAt: v.receivedAt,
        method: v.method,
        reference: v.reference || undefined,
        accountCode: v.accountCode || undefined,
        proofAttachmentId: proof || undefined,
        allocations,
        notes: v.notes || undefined,
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['finance'] });
      qc.invalidateQueries({ queryKey: ['sales'] });
      nav(`/finance/receipts/${r._id}`);
    },
    onError: (e) => setError(finError(e)),
  });
  return (
    <>
      <PageHeader title={t('fin.rct.new')} subtitle={t('fin.rct.newHint')} />
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <Card title={t('fin.rct.customer')}>
          <CustomerPicker
            value={customerId}
            onChange={(id) => {
              setCustomerId(id);
              setAlloc({});
            }}
          />
        </Card>
        {customerId && (
          <Card title={t('fin.rct.allocate')}>
            {open.isLoading ? (
              <Spinner />
            ) : !open.data?.items.length ? (
              <EmptyState title={t('fin.rct.noOpenInvoices')} />
            ) : (
              <Table primary={[0, 1, 4, 5, 6]} head={[t('fin.inv.externalNumber'), t('fin.inv.number'), t('fin.inv.dueDate'), t('fin.inv.total'), t('fin.inv.remaining'), t('common.status'), t('fin.rct.allocated')]}>
                {open.data.items.map((i) => (
                  <tr key={i._id}>
                    <Td className="tabular">{i.externalNumber}</Td>
                    <Td className="tabular text-xs">{i.number}</Td>
                    <Td className="tabular">{formatDate(i.dueDate)}</Td>
                    <Td>
                      <Money halalas={i.totalHalalas} />
                    </Td>
                    <Td>
                      <Money halalas={i.remainingHalalas} />
                    </Td>
                    <Td>{i.collectionStateAr}</Td>
                    <Td>
                      <div className="flex items-center gap-1">
                        <MoneyInput value={alloc[i._id] ?? null} invalid={(alloc[i._id] ?? 0) > i.remainingHalalas} onChange={(a) => setAlloc({ ...alloc, [i._id]: a })} />
                        <Button type="button" variant="secondary" onClick={() => setAlloc({ ...alloc, [i._id]: i.remainingHalalas })}>
                          {t('fin.rct.all')}
                        </Button>
                      </div>
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="mt-2 text-sm">
              {t('fin.rct.amount')}: <Money halalas={total} strong />
            </p>
            <p className="text-xs text-slate-500">{t('fin.rct.noAdvanceHint')}</p>
          </Card>
        )}
        <Card title={t('fin.rct.details')}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('fin.rct.receivedAt')} required>
              <DateInput max={today()} value={v.receivedAt} onChange={(e) => setV({ ...v, receivedAt: e.target.value })} required />
            </Field>
            <Field label={t('fin.rct.method')} required>
              <Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}>
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm} value={pm}>
                    {t(`sales.paymentMethods.${pm}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('fin.rct.reference')}>
              <Input dir="ltr" value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} />
            </Field>
            {!!open.data?.accounts.length && (
              <Field label={t('fin.rct.account')} hint={t('fin.rct.accountHint')}>
                <Select value={v.accountCode} onChange={(e) => setV({ ...v, accountCode: e.target.value })}>
                  <option value="">—</option>
                  {open.data.accounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.labelAr}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          <div className="mt-3 space-y-3">
            <Field label={t('fin.rct.proof')} required={open.data?.proofRequired ?? true} hint={t('fin.rct.proofHint')}>
              <FileUploader onUploaded={(r) => setProof(r.attachmentId)} />
            </Field>
            <Field label={t('fin.fields.notes')}>
              <Textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
            </Field>
          </div>
        </Card>
        <FormActions>
          <Link to="/finance/receipts">
            <Button type="button" variant="secondary" className="max-md:w-full">
              {t('actions.cancel')}
            </Button>
          </Link>
          <Button type="submit" loading={m.isPending} disabled={!customerId || !total}>
            {t('fin.rct.record')}
          </Button>
        </FormActions>
      </form>
    </>
  );
}

// ---- «سند قبض — منحة أو تبرع أو إيراد مبادرة» [DECISIONS §30 Q9 — F7] ---------------------------------------------
interface OtherTargets {
  grants: { _id: string; number: string; programName: string; funderName: string; awardedHalalas: number; receivedHalalas: number; remainingHalalas: number }[];
  revenue: { _id: string; initiativeNumber: string; initiativeName: string; entityName: string; amountHalalas: number; receivedHalalas: number; remainingHalalas: number }[];
  accounts: { code: string; labelAr: string }[];
  proofRequired: boolean;
  unnamedDonorAr: string;
}
interface PartyHit {
  _id: string;
  legalNameAr: string;
}
export function FinOtherReceiptNewPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const targets = useQuery({ queryKey: ['finance', 'receipts', 'other-targets'], queryFn: () => get<OtherTargets>('/finance/receipts/other-targets') });
  const [target, setTarget] = useState<'grant' | 'donation' | 'initiative'>('grant');
  const [pick, setPick] = useState('');
  const [donor, setDonor] = useState<PartyHit | null>(null);
  const [donorTerm, setDonorTerm] = useState('');
  const [donorName, setDonorName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [v, setV] = useState({ receivedAt: today(), method: 'bank_transfer', reference: '', accountCode: '', notes: '' });
  const [proof, setProof] = useState('');
  const [error, setError] = useState<string>();
  const parties = useQuery({ queryKey: ['parties', 'donor', donorTerm], queryFn: () => get<Paged<PartyHit>>(`/parties${qs({ q: donorTerm, status: 'active', limit: 10 })}`), enabled: target === 'donation' && donorTerm.trim().length >= 2 && !donor });
  const remaining = target === 'grant' ? targets.data?.grants.find((g) => g._id === pick)?.remainingHalalas : target === 'initiative' ? targets.data?.revenue.find((r) => r._id === pick)?.remainingHalalas : undefined;
  const m = useMutation({
    mutationFn: () =>
      post<{ _id: string }>('/finance/receipts/other', {
        target,
        grantId: target === 'grant' ? pick : undefined,
        initiativeRevenueId: target === 'initiative' ? pick : undefined,
        donorPartyId: target === 'donation' ? donor?._id : undefined,
        donorName: target === 'donation' && !donor ? donorName || undefined : undefined,
        purpose: target === 'donation' ? purpose : undefined,
        amountHalalas: amount,
        receivedAt: v.receivedAt,
        method: v.method,
        reference: v.reference || undefined,
        accountCode: v.accountCode || undefined,
        proofAttachmentId: proof || undefined,
        notes: v.notes || undefined,
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['finance'] });
      qc.invalidateQueries({ queryKey: ['sustainability'] });
      nav(`/finance/receipts/${r._id}`);
    },
    onError: (e) => setError(finError(e)),
  });
  return (
    <>
      <PageHeader title={t('fin.rct.other.new')} subtitle={t('fin.rct.other.hint')} />
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        {targets.isError && <QueryError error={targets.error} onRetry={() => targets.refetch()} />}
        <Card title={t('fin.rct.other.target')}>
          <div className="mb-3 flex flex-wrap gap-2">
            <Segmented
              label={t('fin.rct.other.target')}
              items={(['grant', 'donation', 'initiative'] as const).map((k) => ({ key: k, label: t(`fin.rct.targets.${k}`) }))}
              value={target}
              onChange={(k) => {
                setTarget(k);
                setPick('');
              }}
            />
          </div>
          {target === 'grant' && (
            <Field label={t('fin.rct.targets.grant')} required hint={t('fin.rct.other.grantHint')}>
              <Select value={pick} onChange={(e) => setPick(e.target.value)} required>
                <option value="">{t('fin.note.choose')}</option>
                {targets.data?.grants.map((g) => (
                  <option key={g._id} value={g._id}>
                    {g.number} — {g.programName} — {g.funderName}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {target === 'initiative' && (
            <Field label={t('fin.rct.targets.initiative')} required hint={t('fin.rct.other.initiativeHint')}>
              <Select value={pick} onChange={(e) => setPick(e.target.value)} required>
                <option value="">{t('fin.note.choose')}</option>
                {targets.data?.revenue.map((r) => (
                  <option key={r._id} value={r._id}>
                    {r.initiativeNumber} — {r.initiativeName} — {r.entityName}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {target === 'donation' && (
            <div className="space-y-3">
              {donor ? (
                <Row label={t('fin.rct.other.donor')}>
                  {donor.legalNameAr}{' '}
                  <Button type="button" variant="secondary" onClick={() => setDonor(null)}>
                    {t('fin.inv.change')}
                  </Button>
                </Row>
              ) : (
                <>
                  <Field label={t('fin.rct.other.donorParty')} hint={t('fin.rct.other.donorHint', { unnamed: targets.data?.unnamedDonorAr ?? '' })}>
                    <Input value={donorTerm} onChange={(e) => setDonorTerm(e.target.value)} />
                  </Field>
                  {!!parties.data?.items.length && (
                    <ul className="space-y-1">
                      {parties.data.items.map((p) => (
                        <li key={p._id}>
                          <button type="button" className={cx('w-full rounded border border-slate-200 px-3 py-1.5 text-start text-sm hover:border-brand-300', TAP_ROW)} onClick={() => setDonor(p)}>
                            {p.legalNameAr}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Field label={t('fin.rct.other.donorName')}>
                    <Input value={donorName} onChange={(e) => setDonorName(e.target.value)} placeholder={targets.data?.unnamedDonorAr} />
                  </Field>
                </>
              )}
              <Field label={t('fin.rct.other.purpose')} required>
                <Input value={purpose} onChange={(e) => setPurpose(e.target.value)} required minLength={3} />
              </Field>
            </div>
          )}
        </Card>
        <Card title={t('fin.rct.details')}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('fin.rct.amount')} required hint={typeof remaining === 'number' ? t('fin.note.maxHint', { amount: (remaining / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) }) : undefined}>
              <MoneyInput value={amount} onChange={setAmount} invalid={typeof remaining === 'number' && (amount ?? 0) > remaining} />
            </Field>
            <Field label={t('fin.rct.receivedAt')} required>
              <DateInput max={today()} value={v.receivedAt} onChange={(e) => setV({ ...v, receivedAt: e.target.value })} required />
            </Field>
            <Field label={t('fin.rct.method')} required>
              <Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}>
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm} value={pm}>
                    {t(`sales.paymentMethods.${pm}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('fin.rct.reference')}>
              <Input dir="ltr" value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} />
            </Field>
            {!!targets.data?.accounts.length && (
              <Field label={t('fin.rct.account')} hint={t('fin.rct.accountHint')}>
                <Select value={v.accountCode} onChange={(e) => setV({ ...v, accountCode: e.target.value })}>
                  <option value="">—</option>
                  {targets.data.accounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.labelAr}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          <div className="mt-3 space-y-3">
            <Field label={t('fin.rct.proof')} required={targets.data?.proofRequired ?? true} hint={t('fin.rct.proofHint')}>
              <FileUploader onUploaded={(r) => setProof(r.attachmentId)} />
            </Field>
            <Field label={t('fin.fields.notes')}>
              <Textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
            </Field>
          </div>
          <p className="mt-2 text-xs text-slate-500">{t('fin.rct.other.taxHint')}</p>
        </Card>
        <FormActions>
          <Link to="/finance/receipts">
            <Button type="button" variant="secondary" className="max-md:w-full">
              {t('actions.cancel')}
            </Button>
          </Link>
          <Button type="submit" loading={m.isPending} disabled={!amount || (target !== 'donation' && !pick)}>
            {t('fin.rct.record')}
          </Button>
        </FormActions>
      </form>
    </>
  );
}

// ---- The receipt file --------------------------------------------------------------------------------------------
export function FinReceiptPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['finance', 'receipt', id], queryFn: () => get<ReceiptFile>(`/finance/receipts/${id}`) });
  const [reversing, setReversing] = useState(false);
  const [error, setError] = useState<string>();
  const nav = useNavigate();
  const m = useMutation({
    mutationFn: (reason: string) => post<{ _id: string }>(`/finance/receipts/${id}/reverse`, { reason }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['finance'] });
      qc.invalidateQueries({ queryKey: ['sales'] });
      toast(t('fin.rct.reversedToast'));
      setReversing(false);
      nav(`/finance/receipts/${r._id}`);
    },
    onError: (e) => setError(finError(e)),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const r = q.data;
  return (
    <>
      <PageHeader
        title={r.number}
        subtitle={`${r.kindAr} · ${r.payerName}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <PdfButton kind="finance.receipt" id={r._id} />
            {r.customerId && (
              <Link to={`/finance/statement?customerId=${r.customerId}`}>
                <Button variant="secondary">{t('fin.rct.statement.title')}</Button>
              </Link>
            )}
            {r.proofAttachmentId && (
              <Button variant="secondary" onClick={() => downloadAttachment(r.proofAttachmentId!)}>
                {t('fin.rct.proof')}
              </Button>
            )}
            {r.can.reverse && (
              <Button variant="danger" onClick={() => setReversing(true)}>
                {t('fin.rct.reverse')}
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        {r.reversedBy && <Alert kind="warning">{t('fin.rct.reversedBy', { number: r.reversedBy })}</Alert>}
        {r.reverses && (
          <Alert kind="warning">
            {t('fin.rct.reverses')}{' '}
            <Link className="underline" to={`/finance/receipts/${r.reverses.receiptId}`}>
              {r.reverses.number}
            </Link>
            : {r.reverses.reason}
          </Alert>
        )}
        {r.adoptedAr && <Alert kind="info">{r.adoptedAr}</Alert>}
        <Card title={t('fin.rct.details')}>
          <Row label={t('fin.rct.customer')}>{r.payerName}</Row>
          <Row label={t('fin.rct.amount')}>
            <Money halalas={r.amountHalalas} strong />
          </Row>
          <Row label={t('fin.rct.receivedAt')}>{formatDate(r.receivedAt)}</Row>
          <Row label={t('fin.rct.method')}>{r.methodAr || '—'}</Row>
          <Row label={t('fin.rct.reference')}>{r.reference || '—'}</Row>
          {r.accountAr && <Row label={t('fin.rct.account')}>{r.accountAr}</Row>}
          {r.donation?.purpose && <Row label={t('fin.rct.other.purpose')}>{r.donation.purpose}</Row>}
          {r.donation?.initiativeLabel && <Row label={t('fin.rct.other.initiative')}>{r.donation.initiativeLabel}</Row>}
          {r.notes && !r.adoptedAr && <Row label={t('fin.fields.notes')}>{r.notes}</Row>}
          <Row label={t('fin.rct.recordedBy')}>{`${r.byName || '—'} · ${formatDateTime(r.at)}`}</Row>
        </Card>
        <Card title={t('fin.rct.invoices')}>
          <Table head={[t('fin.rct.other.target'), t('fin.inv.externalNumber'), t('fin.inv.number'), t('fin.rct.allocated')]}>
            {r.allocations.map((a) => (
              <tr key={a.targetId}>
                <Td className="text-xs">{t(`fin.rct.targets.${a.targetType}`)}</Td>
                <Td className="tabular">
                  {a.targetType === 'invoice' ? (
                    <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/invoices/${a.targetId}`}>
                      {a.externalNumber || '—'}
                    </Link>
                  ) : a.targetType === 'grant' ? (
                    <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/sustainability/grants/${a.targetId}`}>
                      {a.externalNumber || '—'}
                    </Link>
                  ) : (
                    a.externalNumber || '—'
                  )}
                </Td>
                <Td className="tabular text-xs">{a.number}</Td>
                <Td>
                  <Money halalas={a.amountHalalas} />
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
      <ReasonDialog open={reversing} title={t('fin.rct.reverse')} label={t('fin.rct.reverseReason')} hint={t('fin.rct.reverseHint')} confirm={t('fin.rct.reverse')} loading={m.isPending} error={error} onClose={() => setReversing(false)} onSubmit={(reason) => m.mutate(reason)} />
    </>
  );
}

// ---- «كشف حساب عميل» --------------------------------------------------------------------------------------------
export function FinCustomerStatementPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const { val, set } = useSearch();
  const customerId = val('customerId');
  const params = { customerId, from: val('from') || undefined, to: val('to') || undefined };
  const st = useQuery({ queryKey: ['finance', 'statement', params], queryFn: () => get<Statement>(`/finance/statement${qs(params)}`), enabled: !!customerId });
  const [sending, setSending] = useState(false);
  return (
    <>
      <PageHeader
        title={t('fin.rct.statement.title')}
        subtitle={t('fin.rct.statement.subtitle')}
        actions={
          st.data ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => openSignedUrl(() => Promise.resolve(`/api/v1/finance/statement/document${qs(params)}`))}>
                {t('fin.rct.statement.print')}
              </Button>
              <Button onClick={() => setSending(true)}>{t('fin.rct.statement.send')}</Button>
            </div>
          ) : undefined
        }
      />
      <Card>
        <CustomerPicker value={customerId} onChange={(id) => set('customerId', id)} />
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Field label={t('fin.rct.from')}>
            <DateInput value={val('from')} onChange={(e) => set('from', e.target.value)} />
          </Field>
          <Field label={t('fin.rct.to')}>
            <DateInput value={val('to')} onChange={(e) => set('to', e.target.value)} />
          </Field>
        </div>
      </Card>
      <div className="mt-4">
        {!customerId ? (
          <EmptyState title={t('fin.rct.statement.pick')} />
        ) : st.isError ? (
          <QueryError error={st.error} onRetry={() => st.refetch()} />
        ) : st.isLoading || !st.data ? (
          <Spinner />
        ) : (
          <Card title={`${st.data.customer.nameAr}${st.data.customer.vatNumber ? ` · ${st.data.customer.vatNumber}` : ''}`}>
            <Row label={t('fin.rct.statement.opening')}>
              <Money halalas={st.data.openingHalalas} />
            </Row>
            <Table primary={[0, 1, 4, 5, 6]} head={[t('fin.rct.statement.date'), t('fin.rct.statement.type'), t('fin.rct.number'), t('fin.rct.statement.reference'), t('fin.rct.statement.debit'), t('fin.rct.statement.credit'), t('fin.rct.statement.balance')]}>
              {st.data.rows.map((r) => (
                <tr key={`${r.type}-${r.id}`}>
                  <Td className="tabular">{formatDate(r.date)}</Td>
                  <Td>{r.typeAr}</Td>
                  <Td className="tabular text-xs">
                    <Link className={cx('text-brand-700 hover:underline', TAP)} to={r.type === 'receipt' || r.type === 'reversal' ? `/finance/receipts/${r.id}` : `/finance/invoices/${r.id}`}>
                      {r.number}
                    </Link>
                  </Td>
                  <Td className="tabular text-xs">
                    {r.reference}
                    {!!r.creditSettledHalalas && (
                      <span className="block text-slate-500">
                        {t('fin.rct.statement.settledByCredit', { amount: sar(r.creditSettledHalalas), notes: (r.creditNotes ?? []).join(' · ') })}
                      </span>
                    )}
                  </Td>
                  <Td>{r.debitHalalas ? <Money halalas={r.debitHalalas} /> : ''}</Td>
                  <Td>{r.creditHalalas ? <Money halalas={r.creditHalalas} /> : ''}</Td>
                  <Td>
                    <Money halalas={r.balanceHalalas} />
                  </Td>
                </tr>
              ))}
            </Table>
            <div className="mt-3 grid grid-cols-1 gap-1 sm:grid-cols-3">
              <Row label={t('fin.rct.statement.totalDebit')}>
                <Money halalas={st.data.totalDebitHalalas} />
              </Row>
              <Row label={t('fin.rct.statement.totalCredit')}>
                <Money halalas={st.data.totalCreditHalalas} />
              </Row>
              <Row label={t('fin.rct.statement.closing')}>
                <Money halalas={st.data.closingHalalas} strong />
              </Row>
            </div>
            {st.data.customerCreditHalalas > 0 && (
              <Alert kind="info">
                {t('fin.rct.statement.customerCredit')}: <Money halalas={st.data.customerCreditHalalas} strong />
              </Alert>
            )}
          </Card>
        )}
      </div>
      {sending && st.data && <SendStatementDialog params={params} onClose={() => setSending(false)} />}
    </>
  );
}

function SendStatementDialog({ params, onClose }: { params: { customerId: string; from?: string; to?: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [mailto, setMailto] = useState<string>();
  const [error, setError] = useState<string>();
  const m = useMutation({
    mutationFn: () => post<{ mailto: string }>('/finance/statement/send', { ...params, recipients: to.split(/[,\s]+/).filter(Boolean), note: note || undefined }),
    onSuccess: (r) => setMailto(r.mailto),
    onError: (e) => setError(finError(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t('fin.rct.statement.send')}>
      {mailto ? (
        <div className="space-y-3">
          <Alert kind="success">{t('fin.inv.sendDraftReady')}</Alert>
          <FormActions>
            <a href={mailto}>
              <Button className="max-md:w-full">{t('fin.inv.openMail')}</Button>
            </a>
            <Button variant="secondary" onClick={onClose}>
              {t('actions.close')}
            </Button>
          </FormActions>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          {error && <Alert kind="error">{error}</Alert>}
          <Field label={t('fin.inv.sendTo')} required hint={t('fin.inv.sendToHint')}>
            <Input dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} required />
          </Field>
          <Field label={t('fin.fields.notes')}>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <FormActions>
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={m.isPending}>
              {t('fin.rct.statement.send')}
            </Button>
          </FormActions>
        </form>
      )}
    </Dialog>
  );
}

// ---- «أعمار الذمم» -----------------------------------------------------------------------------------------------
export function FinAgeingPage() {
  const { t } = useTranslation();
  const { val, set } = useSearch();
  const params = { asOf: val('asOf') || undefined, groupBy: val('groupBy') || 'customer' };
  const q = useQuery({ queryKey: ['finance', 'ageing', params], queryFn: () => get<Ageing>(`/finance/ageing${qs(params)}`) });
  return (
    <>
      <PageHeader title={t('fin.rct.ageing.title')} subtitle={t('fin.rct.ageing.subtitle')} />
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Field label={t('fin.rct.ageing.asOf')}>
          <DateInput value={val('asOf')} onChange={(e) => set('asOf', e.target.value)} />
        </Field>
        <Field label={t('fin.rct.ageing.groupBy')}>
          <Select value={params.groupBy} onChange={(e) => set('groupBy', e.target.value === 'customer' ? '' : e.target.value)}>
            {FIN_AGEING_GROUPS.map((g) => (
              <option key={g} value={g}>
                {t(`fin.rct.ageing.groups.${g}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {q.data?.bucketsProvisional && <Alert kind="info">{t('fin.rct.ageing.provisional')}</Alert>}
      <Card>
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.rows.length ? (
          <EmptyState title={t('fin.rct.ageing.empty')} />
        ) : (
          <Table cards={false} head={[t(`fin.rct.ageing.groups.${params.groupBy}`), t('fin.rct.ageing.notDue'), ...q.data.bucketsAr, t('fin.rct.ageing.total'), t('fin.rct.ageing.count')]}>
            {q.data.rows.map((r) => (
              <tr key={r.key}>
                <Td className="font-medium">
                  {params.groupBy === 'customer' ? (
                    <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/statement?customerId=${r.key}`}>
                      {r.labelAr}
                    </Link>
                  ) : (
                    r.labelAr
                  )}
                </Td>
                <Td>
                  <Money halalas={r.notDueHalalas} />
                </Td>
                {r.buckets.map((b, i) => (
                  <Td key={i} className={b ? 'text-red-700' : undefined}>
                    <Money halalas={b} />
                  </Td>
                ))}
                <Td>
                  <Money halalas={r.totalHalalas} strong />
                </Td>
                <Td className="tabular">{r.count}</Td>
              </tr>
            ))}
            <tr className="bg-slate-50 font-semibold">
              <Td>{t('fin.rct.ageing.total')}</Td>
              <Td>
                <Money halalas={q.data.totals.notDueHalalas} />
              </Td>
              {q.data.totals.buckets.map((b, i) => (
                <Td key={i}>
                  <Money halalas={b} />
                </Td>
              ))}
              <Td>
                <Money halalas={q.data.totals.totalHalalas} strong />
              </Td>
              <Td className="tabular">{q.data.totals.count}</Td>
            </tr>
          </Table>
        )}
      </Card>
    </>
  );
}
