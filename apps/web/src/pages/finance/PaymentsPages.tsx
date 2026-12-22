import { useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_CUSTODY_STATES, FIN_PAYMENT_METHODS, FIN_PAYMENT_STATES } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Textarea, cx, FormActions, activeFilterCount } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { PAYMENT_TONE, STATE_TONE, finError, qs, type FinCaseFile, type FinCustodyFull, type FinCustodyRow, type FinMoneyList, type FinMoneyRow, type FinPaymentRow } from './_data';
import { Money, MoneyInput, ReasonDialog, Row, SheetLabel, TAP } from './_ui';
import { FilterBar } from '@/shared/ui/FilterBar';

const LIMIT = 20;
const today = () => riyadhToday();

/** Every filter of a list's address set empty, for «مسح التصفية» on a phone; the tile picked above the list stays. */
function clearFilters(sp: URLSearchParams): Record<string, string> {
  return Object.fromEntries([...sp.keys()].filter((k) => k !== 'view').map((k) => [k, '']));
}
function useListParams() {
  const [sp, setSp] = useSearchParams();
  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('page' in changes)) next.delete('page');
    setSp(next, { replace: true });
  };
  return { sp, set, page: Number(sp.get('page') ?? '1') || 1 };
}
function Pager({ page, total, onPage }: { page: number; total: number; onPage: (p: number) => void }) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / LIMIT));
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-between text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('common.prev')}
      </Button>
      <span>{t('common.page', { page, pages })}</span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t('common.next')}
      </Button>
    </div>
  );
}
function Tile({ label, children, tone, active, onClick }: { label: string; children: ReactNode; tone?: 'red'; active?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <div className={cx('tabular text-lg font-semibold', tone === 'red' ? 'text-red-700' : 'text-slate-900')}>{children}</div>
      <div className="text-xs text-slate-600">{label}</div>
    </>
  );
  const cls = cx('rounded-lg border p-3 text-start', active ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white');
  return onClick ? (
    <button type="button" aria-pressed={!!active} onClick={onClick} className={cx(cls, 'transition hover:bg-slate-50')}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
function SearchBox({ value, placeholder, onSearch }: { value: string; placeholder: string; onSearch: (q: string) => void }) {
  const [term, setTerm] = useState(value);
  return (
    <form
      className="col-span-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(term.trim());
      }}
    >
      <Input placeholder={placeholder} value={term} onChange={(e) => setTerm(e.target.value)} />
    </form>
  );
}

// ------------------------------------------------------------------------------------------------
// The payments of one file — shown on the review page [FIN §6 ب, §12, §15 step 6]
// ------------------------------------------------------------------------------------------------
/**
 * «المدفوعات» of a file: what is approved, paid and left, each payment with its proof, and — for a Finance employee
 * who did not approve it — «تسجيل سداد». A payment recorded by mistake is reversed by a new row, never edited.
 */
export function PaymentsCard({ file, base, onChanged }: { file: FinCaseFile; base: string; onChanged: (message: string) => void }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [paying, setPaying] = useState(false);
  const [reversing, setReversing] = useState<FinPaymentRow | null>(null);
  const [error, setError] = useState<string>();
  const L = file.ledger;
  const reverse = useMutation({
    mutationFn: (reason: string) => post(`/finance/payments/${reversing!._id}/reverse`, { reason }),
    onSuccess: () => {
      setReversing(null);
      onChanged(t('fin.pay.reversed'));
    },
    onError: (e) => setError(finError(e)),
  });
  if (!L.paymentState) return null;
  return (
    <Card
      title={t('fin.pay.title')}
      actions={
        L.canPay ? (
          <Button onClick={() => setPaying(true)}>{t('fin.pay.record')}</Button>
        ) : (
          <Badge tone={PAYMENT_TONE[L.paymentState]}>{t(`fin.pay.states.${L.paymentState}`)}</Badge>
        )
      }
    >
      <div className="grid gap-x-6 sm:grid-cols-2">
        <Row label={t('fin.pay.approved')}>
          <Money halalas={file.approvedHalalas} strong />
        </Row>
        <Row label={t('fin.pay.paid')}>
          <Money halalas={file.paidHalalas} />
        </Row>
        <Row label={t('fin.pay.remaining')}>
          <Money halalas={file.remainingHalalas} strong />
        </Row>
        <Row label={t('fin.pay.state')}>{t(`fin.pay.states.${L.paymentState}`)}</Row>
        {file.dueDate && <Row label={t('fin.fields.dueDate')}>{formatDate(file.dueDate)}</Row>}
        {L.lastPaidAt && <Row label={t('fin.pay.lastPaidAt')}>{formatDate(L.lastPaidAt)}</Row>}
      </div>
      {L.custody && (
        <Alert kind="info">
          {t('fin.pay.fromCustody', { number: L.custody.number })} —{' '}
          <Link className="underline" to={`/finance/custodies/${L.custody.custodyId}`}>
            {t('fin.custody.open')}
          </Link>
        </Alert>
      )}
      {L.payBlockedAr && <Alert kind="warning">{L.payBlockedAr}</Alert>}
      {L.payments.length === 0 ? (
        !L.custody && <p className="mt-2 text-sm text-slate-500">{t('fin.pay.none')}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {L.payments.map((p) => (
            <PaymentLine key={p._id} p={p} onReverse={L.canReverse && p.kind === 'payment' && !p.reversedBy ? () => setReversing(p) : undefined} />
          ))}
        </ul>
      )}
      {paying && (
        <PaymentDialog
          file={file}
          base={base}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            onChanged(t('fin.pay.saved'));
          }}
        />
      )}
      <ReasonDialog
        open={!!reversing}
        title={t('fin.pay.reverseTitle', { number: reversing?.number ?? '' })}
        label={t('fin.pay.reverseReason')}
        hint={t('fin.pay.reverseHint')}
        confirm={t('fin.pay.reverse')}
        loading={reverse.isPending}
        error={error}
        onClose={() => setReversing(null)}
        onSubmit={(reason) => {
          setError(undefined);
          reverse.mutate(reason);
        }}
      />
    </Card>
  );
}

function PaymentLine({ p, onReverse, showSource }: { p: FinPaymentRow; onReverse?: () => void; showSource?: boolean }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const off = p.kind === 'reversal' || !!p.reversedBy;
  return (
    <li className="rounded-lg border border-slate-200 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono" dir="ltr">
            {p.number}
          </span>
          {p.kind === 'reversal' && <Badge tone="red">{t('fin.pay.reversalOf', { number: p.reverses?.number ?? '' })}</Badge>}
          {p.reversedBy && <Badge tone="amber">{t('fin.pay.reversedBy', { number: p.reversedBy })}</Badge>}
          {p.adopted && <Badge>{t('fin.pay.adopted')}</Badge>}
          {p.advanceReason && <Badge tone="blue">{t('fin.pay.advance')}</Badge>}
        </span>
        <span className={cx(off && 'text-slate-400 line-through')}>
          <Money halalas={p.amountHalalas} strong />
        </span>
      </div>
      {showSource && (
        <div className="mt-1">
          <Link className={cx('font-medium text-brand-700 underline', TAP)} to={`/finance/review/${p.sourceType}/${p.sourceId}`}>
            <span dir="ltr">{p.sourceNumber}</span>
          </Link>
          <span className="ms-2 text-xs text-slate-500">{p.sourceTypeAr}</span>
          {p.payeeName && <span className="ms-2 text-slate-700">{p.payeeName}</span>}
        </div>
      )}
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
        <span>
          {t('fin.pay.paidAt')}: {formatDate(p.paidAt)}
        </span>
        {p.methodAr && (
          <span>
            {t('fin.pay.method')}: {p.methodAr}
          </span>
        )}
        {p.reference && (
          <span>
            {t('fin.pay.reference')}: <span dir="ltr">{p.reference}</span>
          </span>
        )}
        {p.payingAccountAr && (
          <span>
            {t('fin.pay.account')}: {p.payingAccountAr}
          </span>
        )}
        {showSource && p.departmentAr && <span>{p.departmentAr}</span>}
        {showSource && p.supplierInvoiceNumber && (
          <span>
            {t('fin.fields.supplierInvoiceNumber')}: <span dir="ltr">{p.supplierInvoiceNumber}</span>
          </span>
        )}
        <span>
          {t('fin.pay.by')}: {p.byName || '—'}
        </span>
      </div>
      {p.advanceReason && (
        <div className="mt-1 text-blue-800">
          {t('fin.pay.advanceReason')}: {p.advanceReason}
        </div>
      )}
      {(p.note || p.reverses?.reason) && <div className="mt-1 text-slate-700">{p.reverses?.reason || p.note}</div>}
      {(p.proofAttachmentId || onReverse) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {p.proofAttachmentId && (
            <Button variant="secondary" onClick={() => downloadAttachment(p.proofAttachmentId!)}>
              {t('fin.pay.proof')}
            </Button>
          )}
          {onReverse && (
            <Button variant="secondary" onClick={onReverse}>
              {t('fin.pay.reverse')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function PaymentDialog({ file, base, onClose, onDone }: { file: FinCaseFile; base: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const L = file.ledger;
  const [amount, setAmount] = useState<number | null>(file.remainingHalalas ?? null);
  const [paidAt, setPaidAt] = useState(today());
  const [method, setMethod] = useState<string>('bank_transfer');
  const [reference, setReference] = useState('');
  const [account, setAccount] = useState('');
  const [proof, setProof] = useState<{ attachmentId: string; fileName: string } | null>(null);
  const [note, setNote] = useState('');
  const [advance, setAdvance] = useState('');
  const [error, setError] = useState<string>();
  const save = useMutation({
    mutationFn: () => post(`${base}/payments`, { amountHalalas: amount, paidAt, method, ...(reference.trim() ? { reference: reference.trim() } : {}), ...(account ? { payingAccountCode: account } : {}), ...(proof ? { proofAttachmentId: proof.attachmentId } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(L.advanceRequired && advance.trim() ? { advanceReason: advance.trim() } : {}) }),
    onSuccess: onDone,
    onError: (e) => setError(finError(e)),
  });
  const left = file.remainingHalalas ?? 0;
  const ready = typeof amount === 'number' && amount > 0 && amount <= left && !!paidAt && (!L.proofRequired || !!proof) && (!L.advanceRequired || !!advance.trim());
  return (
    <Dialog open onClose={onClose} title={t('fin.pay.dialogTitle', { number: file.number })}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(undefined);
          save.mutate();
        }}
      >
        <p className="text-sm text-slate-600">{t('fin.pay.dialogHint')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fin.pay.amount')} required hint={t('fin.pay.amountHint', { amount: (left / 100).toFixed(2) })} error={typeof amount === 'number' && amount > left ? t('fin.pay.overRemaining') : undefined}>
            <MoneyInput value={amount} onChange={setAmount} invalid={typeof amount === 'number' && amount > left} />
          </Field>
          <Field label={t('fin.pay.paidAt')} required>
            <Input type="date" max={today()} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} required />
          </Field>
          <Field label={t('fin.pay.method')} required>
            <Select value={method} onChange={(e) => setMethod(e.target.value)}>
              {FIN_PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`fin.pay.methods.${m}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('fin.pay.reference')}>
            <Input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
          </Field>
          {L.payingAccounts.length > 0 && (
            <Field label={t('fin.pay.account')} hint={t('fin.pay.accountHint')}>
              <Select value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">—</option>
                {L.payingAccounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.labelAr}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        <Field label={t('fin.pay.proof')} required={L.proofRequired} hint={t('fin.pay.proofHint')}>
          <FileUploader onUploaded={(a) => setProof(a)} />
          {proof && <p className="mt-1 text-xs text-slate-600">{proof.fileName}</p>}
        </Field>
        {L.advanceRequired && (
          <Field label={t('fin.pay.advanceReason')} required hint={t('fin.pay.advanceHint')}>
            <Textarea rows={2} value={advance} onChange={(e) => setAdvance(e.target.value)} maxLength={1000} />
          </Field>
        )}
        <Field label={t('fin.fields.notes')}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
        </Field>
        {error && <Alert kind="error">{error}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={!ready} loading={save.isPending}>
            {t('fin.pay.record')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------
// «سجل المصروفات» and «المستحقات» [FIN §6]
// ------------------------------------------------------------------------------------------------
function MoneyLine({ x }: { x: FinMoneyRow }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  return (
    <Link to={`/finance/review/${x.sourceType}/${x.sourceId}`} className="block rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm" dir="ltr">
            {x.number}
          </span>
          <span className="text-xs text-slate-500">{x.sourceTypeAr}</span>
        </span>
        <span className="flex flex-wrap gap-1">
          {x.overdue && <Badge tone="red">{t('fin.dues.overdue')}</Badge>}
          {x.fromCustody && <Badge tone="blue">{t('fin.pay.fromCustody', { number: x.fromCustody })}</Badge>}
          <Badge tone={PAYMENT_TONE[x.paymentState]}>{x.paymentStateAr}</Badge>
          <Badge tone={STATE_TONE[x.finState]}>{x.finStateAr}</Badge>
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
        <span className="min-w-0 font-medium text-slate-900">
          {x.title}
          {x.payeeName && <span className="ms-2 font-normal text-slate-600">{x.payeeName}</span>}
        </span>
        <Money halalas={x.approvedHalalas} strong />
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
        <span>{x.departmentAr}</span>
        {x.expenseTypes.length > 0 && <span>{x.expenseTypes.join(t('common.listSeparator'))}</span>}
        {x.date && (
          <span>
            {t('fin.expenses.date')}: {formatDate(x.date)}
          </span>
        )}
        {x.projectLabel && (
          <span>
            {t('fin.fields.project')}: {x.projectLabel}
          </span>
        )}
        {x.supplierInvoiceNumber && (
          <span>
            {t('fin.fields.supplierInvoiceNumber')}: <span dir="ltr">{x.supplierInvoiceNumber}</span>
          </span>
        )}
        {x.dueDate && (
          <span>
            {t('fin.fields.dueDate')}: {formatDate(x.dueDate)}
          </span>
        )}
        <span>
          {t('fin.pay.paid')}: <Money halalas={x.paidHalalas} />
        </span>
        <span>
          {t('fin.pay.remaining')}: <Money halalas={x.remainingHalalas} />
        </span>
        {x.methods.length > 0 && (
          <span>
            {t('fin.pay.method')}: {x.methods.join(t('common.listSeparator'))}
          </span>
        )}
        {x.lastPaidAt && (
          <span>
            {t('fin.pay.lastPaidAt')}: {formatDate(x.lastPaidAt)}
          </span>
        )}
      </div>
    </Link>
  );
}
function MoneyTotals({ data }: { data: FinMoneyList }) {
  const { t } = useTranslation();
  return (
    <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Tile label={t('fin.expenses.count')}>{data.totals.count}</Tile>
      <Tile label={t('fin.pay.approved')}>
        <Money halalas={data.totals.approvedHalalas} />
      </Tile>
      <Tile label={t('fin.pay.paid')}>
        <Money halalas={data.totals.paidHalalas} />
      </Tile>
      <Tile label={t('fin.pay.remaining')}>
        <Money halalas={data.totals.remainingHalalas} />
      </Tile>
    </div>
  );
}
function SourceDepartmentFilters({ data, sp, set }: { data?: FinMoneyList; sp: URLSearchParams; set: (c: Record<string, string>) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Select value={sp.get('source') ?? ''} onChange={(e) => set({ source: e.target.value })} aria-label={t('fin.inbox.source')}>
        <option value="">{t('fin.inbox.allSources')}</option>
        {(data?.sources ?? []).map((s) => (
          <option key={s.code} value={s.code}>
            {s.labelAr}
          </option>
        ))}
      </Select>
      <Select value={sp.get('department') ?? ''} onChange={(e) => set({ department: e.target.value })} aria-label={t('fin.fields.department')}>
        <option value="">{t('fin.requests.allDepartments')}</option>
        {(data?.departments ?? []).map((d) => (
          <option key={d.code} value={d.code}>
            {d.nameAr}
          </option>
        ))}
      </Select>
    </>
  );
}

/** «سجل المصروفات» [FIN §6 أ]: what was approved for payment, under its request's own number. */
export function FinExpensesPage() {
  const { t } = useTranslation();
  const { sp, set, page } = useListParams();
  const params = { expenseType: sp.get('expenseType'), department: sp.get('department'), source: sp.get('source'), paymentState: sp.get('paymentState'), from: sp.get('from'), to: sp.get('to'), q: sp.get('q'), page, limit: LIMIT };
  const q = useQuery({ queryKey: ['finance', 'expenses', params], queryFn: () => get<FinMoneyList>(`/finance/expenses${qs(params)}`) });
  return (
    <>
      <PageHeader title={t('fin.expenses.title')} subtitle={t('fin.expenses.subtitle')} />
      {q.data && <MoneyTotals data={q.data} />}
      <Card>
        <FilterBar className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4" active={activeFilterCount(sp, { ignore: ['view'] })} onClear={() => set(clearFilters(sp))}>
          <SearchBox key={sp.get('q') ?? ''} value={sp.get('q') ?? ''} placeholder={t('fin.expenses.search')} onSearch={(v) => set({ q: v })} />
          <Select value={sp.get('expenseType') ?? ''} onChange={(e) => set({ expenseType: e.target.value })} aria-label={t('fin.review.expenseType')}>
            <option value="">{t('fin.expenses.allTypes')}</option>
            {(q.data?.expenseTypes ?? []).map((x) => (
              <option key={x.code} value={x.code}>
                {x.nameAr}
              </option>
            ))}
          </Select>
          <Select value={sp.get('paymentState') ?? ''} onChange={(e) => set({ paymentState: e.target.value })} aria-label={t('fin.pay.state')}>
            <option value="">{t('fin.expenses.allPaymentStates')}</option>
            {FIN_PAYMENT_STATES.map((s) => (
              <option key={s} value={s}>
                {t(`fin.pay.states.${s}`)}
              </option>
            ))}
          </Select>
          <SourceDepartmentFilters data={q.data} sp={sp} set={set} />
          <SheetLabel label={t('fin.expenses.from')}>
            <Input type="date" aria-label={t('fin.expenses.from')} value={sp.get('from') ?? ''} onChange={(e) => set({ from: e.target.value })} />
          </SheetLabel>
          <SheetLabel label={t('fin.expenses.to')}>
            <Input type="date" aria-label={t('fin.expenses.to')} value={sp.get('to') ?? ''} onChange={(e) => set({ to: e.target.value })} />
          </SheetLabel>
        </FilterBar>
        <MoneyItems q={q} empty={t('fin.expenses.empty')} />
        <Pager page={page} total={q.data?.total ?? 0} onPage={(p) => set({ page: String(p) })} />
      </Card>
    </>
  );
}
function MoneyItems({ q, empty }: { q: { isError: boolean; isLoading: boolean; error: unknown; data?: FinMoneyList; refetch: () => unknown }; empty: string }) {
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  if (!q.data.items.length) return <EmptyState title={empty} />;
  return (
    <div className="space-y-2">
      {q.data.items.map((x) => (
        <MoneyLine key={x._id} x={x} />
      ))}
    </div>
  );
}

/** «المستحقات» [FIN §6 ب]: approved and not fully paid — the amount, what was paid, what is left, and what is late. */
export function FinPayablesPage() {
  const { t } = useTranslation();
  const { sp, set, page } = useListParams();
  const view = sp.get('view') ?? 'all';
  const params = { view, department: sp.get('department'), source: sp.get('source'), q: sp.get('q'), page, limit: LIMIT };
  const q = useQuery({ queryKey: ['finance', 'payables', params], queryFn: () => get<FinMoneyList>(`/finance/payables${qs(params)}`) });
  const cards = q.data?.cards;
  return (
    <>
      <PageHeader
        title={t('fin.dues.title')}
        subtitle={t('fin.dues.subtitle')}
        actions={
          <Link to="/finance/payments">
            <Button variant="secondary">{t('fin.payments.title')}</Button>
          </Link>
        }
      />
      {cards && (
        <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Tile label={t('fin.dues.all', { count: cards.all.count })} active={view === 'all'} onClick={() => set({ view: '' })}>
            <Money halalas={cards.all.remainingHalalas} />
          </Tile>
          <Tile label={t('fin.dues.overdueCard', { count: cards.overdue.count })} tone={cards.overdue.count ? 'red' : undefined} active={view === 'overdue'} onClick={() => set({ view: 'overdue' })}>
            <Money halalas={cards.overdue.remainingHalalas} />
          </Tile>
          <Tile label={q.data?.dueSoonDays ? t('fin.dues.dueSoonCard', { count: cards.dueSoon.count, days: q.data.dueSoonDays }) : t('fin.dues.dueSoonUnset')} active={view === 'due_soon'} onClick={() => set({ view: 'due_soon' })}>
            <Money halalas={cards.dueSoon.remainingHalalas} />
          </Tile>
        </div>
      )}
      <Card>
        <FilterBar className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4" active={activeFilterCount(sp, { ignore: ['view'] })} onClear={() => set(clearFilters(sp))}>
          <SearchBox key={sp.get('q') ?? ''} value={sp.get('q') ?? ''} placeholder={t('fin.expenses.search')} onSearch={(v) => set({ q: v })} />
          <SourceDepartmentFilters data={q.data} sp={sp} set={set} />
        </FilterBar>
        {q.data && (
          <p className="mb-2 text-xs text-slate-500">
            {t('fin.dues.listTotals', { count: q.data.totals.count })}: <Money halalas={q.data.totals.remainingHalalas} />
          </p>
        )}
        <MoneyItems q={q} empty={view === 'due_soon' && !q.data?.dueSoonDays ? t('fin.dues.dueSoonUnset') : t('fin.dues.empty')} />
        <Pager page={page} total={q.data?.total ?? 0} onPage={(p) => set({ page: String(p) })} />
      </Card>
    </>
  );
}

/** «المدفوعات» [FIN §6 ب]: the ledger — every payment and every reversal, newest first. */
export function FinPaymentsPage() {
  const { t } = useTranslation();
  const { sp, set, page } = useListParams();
  const params = { source: sp.get('source'), department: sp.get('department'), method: sp.get('method'), from: sp.get('from'), to: sp.get('to'), q: sp.get('q'), page, limit: LIMIT };
  type List = { items: FinPaymentRow[]; total: number; totals: { paidHalalas: number; reversedHalalas: number; netHalalas: number }; sources: FinMoneyList['sources']; departments: FinMoneyList['departments'] };
  const q = useQuery({ queryKey: ['finance', 'payments', params], queryFn: () => get<List>(`/finance/payments${qs(params)}`) });
  return (
    <>
      <PageHeader title={t('fin.payments.title')} subtitle={t('fin.payments.subtitle')} />
      {q.data && (
        <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Tile label={t('fin.payments.paid')}>
            <Money halalas={q.data.totals.paidHalalas} />
          </Tile>
          <Tile label={t('fin.payments.reversed')}>
            <Money halalas={q.data.totals.reversedHalalas} />
          </Tile>
          <Tile label={t('fin.payments.net')}>
            <Money halalas={q.data.totals.netHalalas} />
          </Tile>
        </div>
      )}
      <Card>
        <FilterBar className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4" active={activeFilterCount(sp, { ignore: ['view'] })} onClear={() => set(clearFilters(sp))}>
          <SearchBox key={sp.get('q') ?? ''} value={sp.get('q') ?? ''} placeholder={t('fin.payments.search')} onSearch={(v) => set({ q: v })} />
          <SourceDepartmentFilters data={q.data as unknown as FinMoneyList | undefined} sp={sp} set={set} />
          <Select value={sp.get('method') ?? ''} onChange={(e) => set({ method: e.target.value })} aria-label={t('fin.pay.method')}>
            <option value="">{t('fin.payments.allMethods')}</option>
            {FIN_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`fin.pay.methods.${m}`)}
              </option>
            ))}
          </Select>
          <SheetLabel label={t('fin.expenses.from')}>
            <Input type="date" aria-label={t('fin.expenses.from')} value={sp.get('from') ?? ''} onChange={(e) => set({ from: e.target.value })} />
          </SheetLabel>
          <SheetLabel label={t('fin.expenses.to')}>
            <Input type="date" aria-label={t('fin.expenses.to')} value={sp.get('to') ?? ''} onChange={(e) => set({ to: e.target.value })} />
          </SheetLabel>
        </FilterBar>
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('fin.payments.empty')} />
        ) : (
          <ul className="space-y-2">
            {q.data.items.map((p) => (
              <PaymentLine key={p._id} p={p} showSource />
            ))}
          </ul>
        )}
        <Pager page={page} total={q.data?.total ?? 0} onPage={(p) => set({ page: String(p) })} />
      </Card>
    </>
  );
}

// ------------------------------------------------------------------------------------------------
// «العهد» [FIN §3, §11; Q13]
// ------------------------------------------------------------------------------------------------
type CustodyList = { items: FinCustodyRow[]; total: number; totals: { amountHalalas: number; settledHalalas: number; returnedHalalas: number; balanceHalalas: number }; deadlineSet: boolean; ceilingHalalas: number | null; finance: boolean };

/** «العهد»: money in an employee's hand — what was handed over, spent on approved invoices, handed back, and left. */
export function FinCustodiesPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const { sp, set, page } = useListParams();
  const params = { state: sp.get('state'), q: sp.get('q'), page, limit: LIMIT };
  const q = useQuery({ queryKey: ['finance', 'custodies', params], queryFn: () => get<CustodyList>(`/finance/custodies${qs(params)}`) });
  return (
    <>
      <PageHeader title={t('fin.custody.title')} subtitle={t('fin.custody.subtitle')} />
      {q.data && (
        <>
          <div className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile label={t('fin.custody.amount')}>
              <Money halalas={q.data.totals.amountHalalas} />
            </Tile>
            <Tile label={t('fin.custody.settled')}>
              <Money halalas={q.data.totals.settledHalalas} />
            </Tile>
            <Tile label={t('fin.custody.returned')}>
              <Money halalas={q.data.totals.returnedHalalas} />
            </Tile>
            <Tile label={t('fin.custody.balance')}>
              <Money halalas={q.data.totals.balanceHalalas} />
            </Tile>
          </div>
          {(!q.data.deadlineSet || q.data.ceilingHalalas === null) && <p className="mb-3 text-xs text-slate-500">{t('fin.custody.rulesUnset')}</p>}
        </>
      )}
      <Card>
        <FilterBar className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4" active={activeFilterCount(sp, { ignore: ['view'] })} onClear={() => set(clearFilters(sp))}>
          <SearchBox key={sp.get('q') ?? ''} value={sp.get('q') ?? ''} placeholder={t('fin.custody.search')} onSearch={(v) => set({ q: v })} />
          <Select value={sp.get('state') ?? ''} onChange={(e) => set({ state: e.target.value })} aria-label={t('common.status')}>
            <option value="">{t('fin.custody.allStates')}</option>
            {FIN_CUSTODY_STATES.map((s) => (
              <option key={s} value={s}>
                {t(`fin.custody.states.${s}`)}
              </option>
            ))}
          </Select>
        </FilterBar>
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('fin.custody.empty')} />
        ) : (
          <div className="space-y-2">
            {q.data.items.map((c) => (
              <Link key={c._id} to={`/finance/custodies/${c._id}`} className="block rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm" dir="ltr">
                    {c.number}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {c.overdue && <Badge tone="red">{t('fin.custody.overdue')}</Badge>}
                    <Badge tone={c.state === 'open' ? 'amber' : 'green'}>{c.stateAr}</Badge>
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                  <span className="min-w-0 font-medium text-slate-900">
                    {c.holderName}
                    <span className="ms-2 font-normal text-slate-600">{c.purpose}</span>
                  </span>
                  <span>
                    <span className="me-1 text-xs text-slate-500">{t('fin.custody.balance')}</span>
                    <Money halalas={c.balanceHalalas} strong />
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
                  <span>{c.departmentAr}</span>
                  <span>
                    {t('fin.custody.amount')}: <Money halalas={c.amountHalalas} />
                  </span>
                  <span>
                    {t('fin.custody.openedAt')}: {formatDate(c.openedAt)}
                  </span>
                  <span>{t('fin.custody.age', { days: c.ageDays })}</span>
                  {c.dueAt && (
                    <span>
                      {t('fin.custody.dueAt')}: {formatDate(c.dueAt)}
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
        <Pager page={page} total={q.data?.total ?? 0} onPage={(p) => set({ page: String(p) })} />
      </Card>
    </>
  );
}

export function FinCustodyPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['finance', 'custodies', 'one', id], queryFn: () => get<FinCustodyFull>(`/finance/custodies/${id}`) });
  const [returning, setReturning] = useState(false);
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data;
  return (
    <>
      <PageHeader
        title={t('fin.custody.one', { number: c.number })}
        subtitle={`${c.holderName} — ${c.departmentAr}`}
        actions={
          <>
            <Link to={`/financial-requests/${c.requestId}`}>
              <Button variant="secondary">{t('fin.custody.request')}</Button>
            </Link>
            {c.can.return && <Button onClick={() => setReturning(true)}>{t('fin.custody.return')}</Button>}
          </>
        }
      />
      <div className="space-y-4">
        <Card
          title={t('fin.custody.summary')}
          actions={
            <span className="flex gap-1">
              {c.overdue && <Badge tone="red">{t('fin.custody.overdue')}</Badge>}
              <Badge tone={c.state === 'open' ? 'amber' : 'green'}>{c.stateAr}</Badge>
            </span>
          }
        >
          <div className="grid gap-x-6 sm:grid-cols-2">
            <Row label={t('fin.custody.holder')}>{c.holderName}</Row>
            <Row label={t('fin.custody.purpose')}>{c.purpose || '—'}</Row>
            <Row label={t('fin.custody.amount')}>
              <Money halalas={c.amountHalalas} />
            </Row>
            <Row label={t('fin.custody.settled')}>
              <Money halalas={c.settledHalalas} />
            </Row>
            <Row label={t('fin.custody.returned')}>
              <Money halalas={c.returnedHalalas} />
            </Row>
            <Row label={t('fin.custody.balance')}>
              <Money halalas={c.balanceHalalas} strong />
            </Row>
            <Row label={t('fin.custody.openedAt')}>{formatDate(c.openedAt)}</Row>
            <Row label={t('fin.custody.ageLabel')}>{t('fin.custody.age', { days: c.ageDays })}</Row>
            <Row label={t('fin.custody.dueAt')}>{c.dueAt ? formatDate(c.dueAt) : t('fin.custody.noDeadline')}</Row>
          </div>
          <p className="mt-2 text-xs text-slate-500">{t('fin.custody.howTo')}</p>
        </Card>
        <Card title={t('fin.custody.movements')}>
          <ol className="space-y-2 text-sm">
            {c.events.map((e, i) => (
              <li key={i} className="border-s-2 border-slate-200 ps-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-slate-800">
                    {t(`fin.custody.events.${e.type}`)}
                    {e.refNumber &&
                      (e.refId ? (
                        <Link className={cx('ms-2 font-mono text-brand-700 underline', TAP)} dir="ltr" to={`/financial-requests/${e.refId}`}>
                          {e.refNumber}
                        </Link>
                      ) : (
                        <span className="ms-2 font-mono" dir="ltr">
                          {e.refNumber}
                        </span>
                      ))}
                  </span>
                  <Money halalas={e.amountHalalas} />
                </div>
                <div className="text-xs text-slate-500">
                  {e.byName} — {formatDateTime(e.at)}
                </div>
                {e.note && <div className="text-slate-700">{e.note}</div>}
                {e.proofAttachmentId && (
                  <Button variant="secondary" className="mt-1" onClick={() => downloadAttachment(e.proofAttachmentId!)}>
                    {t('fin.custody.returnProof')}
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </Card>
      </div>
      {returning && (
        <ReturnDialog
          custody={c}
          onClose={() => setReturning(false)}
          onDone={() => {
            setReturning(false);
            qc.invalidateQueries({ queryKey: ['finance'] });
            toast(t('fin.custody.returnSaved'));
          }}
        />
      )}
    </>
  );
}

function ReturnDialog({ custody, onClose, onDone }: { custody: FinCustodyFull; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState<number | null>(custody.balanceHalalas);
  const [returnedAt, setReturnedAt] = useState(today());
  const [proof, setProof] = useState<{ attachmentId: string; fileName: string } | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const save = useMutation({
    mutationFn: () => post(`/finance/custodies/${custody._id}/return`, { amountHalalas: amount, returnedAt, ...(proof ? { proofAttachmentId: proof.attachmentId } : {}), ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: onDone,
    onError: (e) => setError(finError(e)),
  });
  const over = typeof amount === 'number' && amount > custody.balanceHalalas;
  const ready = typeof amount === 'number' && amount > 0 && !over && !!returnedAt && (!custody.proofRequired || !!proof);
  return (
    <Dialog open onClose={onClose} title={t('fin.custody.returnTitle', { number: custody.number })}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(undefined);
          save.mutate();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fin.custody.returnAmount')} required error={over ? t('fin.custody.overBalance') : undefined}>
            <MoneyInput value={amount} onChange={setAmount} invalid={over} />
          </Field>
          <Field label={t('fin.custody.returnedAt')} required>
            <Input type="date" max={today()} value={returnedAt} onChange={(e) => setReturnedAt(e.target.value)} required />
          </Field>
        </div>
        <Field label={t('fin.custody.returnProof')} required={custody.proofRequired}>
          <FileUploader onUploaded={(a) => setProof(a)} />
          {proof && <p className="mt-1 text-xs text-slate-600">{proof.fileName}</p>}
        </Field>
        <Field label={t('fin.fields.notes')}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
        {error && <Alert kind="error">{error}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={!ready} loading={save.isPending}>
            {t('fin.custody.return')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
