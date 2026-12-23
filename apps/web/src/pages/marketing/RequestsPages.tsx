import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MKT_EXPENSE_STATES, MKT_TICKET_STATES } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { activeFilterCount, Alert, Badge, Button, Card, cx, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { Tabs } from '@/shared/ui/Tabs';
import { useToast } from '@/shared/ui/Toast';
import { PageLink } from '@/shared/layout/guards';
import { pct, query, sar, useCampaigns, useProjects } from './_data';
import { TAP, TAP_LINE, TAP_ROW } from './_ui';

/**
 * Marketing M2 screens [MKT §17.3–4]: «المصروفات» with the box «طلب مصروف جديد» and the monthly report against the
 * budget [MKT §8]; «طلبات المشتريات والتجهيزات» with «رفع تذكرة إلى قسم المشتريات» [MKT §10]. The same pages serve the
 * queues of Finance and Procurement («الوارد من التسويق»): the API decides what each caller sees and may do.
 */
type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';
const EXPENSE_TONE: Record<string, Tone> = { new: 'slate', at_finance: 'amber', finance_needs_info: 'amber', approved: 'blue', rejected: 'red', paying: 'blue', paid: 'green', cancelled: 'slate' };
const TICKET_TONE: Record<string, Tone> = { new: 'slate', under_review: 'amber', at_finance: 'amber', approved: 'blue', executing: 'blue', processing: 'blue', delivered: 'green', rejected: 'red', cancelled: 'slate' };

interface RequestsMeta {
  incomingHolders: string[];
  marketing: { expenses: boolean; procurement: boolean };
  can: { createExpense: boolean; createTicket: boolean; send: boolean };
  expenseTypes: string[];
  procurementTypes: string[];
}
export const useRequestsMeta = () => useQuery({ queryKey: ['mkt', 'requests', 'meta'], queryFn: () => get<RequestsMeta>('/marketing/requests/meta'), staleTime: 5 * 60_000 });

interface ActionView {
  code: string;
  labelAr: string;
  requireReason: boolean;
}
interface LogRow {
  _id: string;
  type: string;
  from: string | null;
  to: string | null;
  note: string;
  byName: string;
  at: string;
}
interface FinanceView {
  decision: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  notes: string | null;
  rejectionReason: string | null;
  completionRequest: string | null;
  approvedAmountHalalas: number | null;
}
interface ExpenseCard {
  _id: string;
  number: string;
  projectId: string;
  projectName: string;
  campaignId: string | null;
  campaignName: string | null;
  requestType: string;
  purpose: string;
  amountHalalas: number;
  approvedAmountHalalas: number | null;
  paidAmountHalalas: number | null;
  paidAt: string | null;
  requesterName: string;
  requestedAt: string;
  state: string;
  stateAr: string;
  marketingStateAr: string;
  holder: string;
  holderAr: string;
}
interface ExpenseFull extends ExpenseCard {
  attachmentIds: string[];
  cancelReason: string | null;
  finance: FinanceView & { paidAmountHalalas: number | null; paidAt: string | null; paidByName: string | null; paymentProofAttachmentId: string | null };
  actions: ActionView[];
  can: { edit: boolean; financeAmounts: boolean };
  log: LogRow[];
}
interface TicketCard {
  _id: string;
  number: string;
  projectId: string | null;
  eventId: string | null;
  subjectLabel: string;
  requestType: string;
  description: string;
  quantity: number;
  unit: string;
  neededBy: string;
  requesterName: string;
  requestedAt: string;
  state: string;
  stateAr: string;
  holder: string;
  holderAr: string;
  quotesCount: number;
  approvedAmountHalalas: number | null;
  awaitingReceipt: boolean;
}
interface Quote {
  _id: string;
  supplierName: string;
  amountHalalas: number;
  attachmentId: string;
  deliveryDays: number | null;
  notes: string;
  addedByName: string;
  at: string;
  recommended: boolean;
  approved: boolean;
}
interface TicketFull extends TicketCard {
  specifications: string;
  notes: string;
  attachmentIds: string[];
  cancelReason: string | null;
  quotes: Quote[];
  procurement: { notes: string | null; rejectionReason: string | null };
  finance: FinanceView;
  delivery: { deliveredAt: string | null; deliveredByName: string | null; note: string | null };
  receipt: { confirmedAt: string | null; confirmedByName: string | null; note: string | null };
  actions: ActionView[];
  can: { edit: boolean; addQuote: boolean; confirmReceipt: boolean };
  log: LogRow[];
}
interface BudgetLine {
  projectId: string;
  projectName: string;
  plannedBudgetHalalas: number | null;
  requestedHalalas: number;
  paidInFilterHalalas: number;
  paidToDateHalalas: number;
  committedHalalas: number;
  remainingHalalas: number | null;
  usedBp: number | null;
  requests: number;
}
interface ExpenseReport {
  items: ExpenseCard[];
  byProject: BudgetLine[];
  totals: { requests: number; requestedHalalas: number; paidInFilterHalalas: number; paidToDateHalalas: number; committedHalalas: number; plannedBudgetHalalas: number };
}

const toHalalas = (v: string) => Math.round(Number(v) * 100);
const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-start justify-between gap-3 border-b border-slate-100 py-1.5 text-sm last:border-0">
    <span className="text-slate-500">{label}</span>
    <span className="text-end text-slate-900">{children}</span>
  </div>
);

function useFilters(keys: string[]) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(keys.map((k) => [k, params.get(k) ?? '']));
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  /** Clears every filter at once (the phone's «مسح التصفية»), keeping the keys named in `keep` (the open tab). */
  const clear = (keep: string[] = []) => {
    const next = new URLSearchParams(params);
    for (const k of keys) if (!keep.includes(k)) next.delete(k);
    setParams(next, { replace: true });
  };
  return { values, set, clear };
}

function Filters({ incoming, states, stateKey, types, values, set, clear, children }: { incoming: boolean; states: readonly string[]; stateKey: string; types: string[]; values: Record<string, string>; set: (k: string, v: string) => void; clear: () => void; children?: ReactNode }) {
  const { t } = useTranslation();
  // The project filter is Marketing's own; Finance and Procurement read the incoming rows, which carry the project's
  // name, and may not list Marketing's projects (ERP-021).
  const projects = useProjects({}, !incoming);
  // On a phone the filters fold behind «تصفية» [DECISIONS §46 M1, M6]; from `md` up the row as it was. The open tab
  // is not a filter.
  return (
    <FilterBar className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-4" active={activeFilterCount(values, { ignore: ['tab'] })} onClear={clear}>
      {!incoming && (
        <Select value={values.projectId} onChange={(e) => set('projectId', e.target.value)} aria-label={t('mkt.common.project')}>
          <option value="">{t('mkt.dashboard.allProjects')}</option>
          {(projects.data?.items ?? []).filter((p) => p.canOpen).map((p) => (
            <option key={p._id} value={p._id}>
              {p.nameAr}
            </option>
          ))}
        </Select>
      )}
      <Select value={values.requestType} onChange={(e) => set('requestType', e.target.value)} aria-label={t('mkt.requests.type')}>
        <option value="">{t('mkt.requests.allTypes')}</option>
        {types.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </Select>
      <Select value={values.state} onChange={(e) => set('state', e.target.value)} aria-label={t('mkt.common.status')}>
        <option value="">{t('mkt.projects.allStates')}</option>
        {states.map((s) => (
          <option key={s} value={s}>
            {t(`${stateKey}.${s}`)}
          </option>
        ))}
      </Select>
      <DateInput type="month" value={values.period} onChange={(e) => set('period', e.target.value)} aria-label={t('mkt.common.period')} />
      {children}
    </FilterBar>
  );
}

// ---- Expenses [MKT §8] ---------------------------------------------------------------------------
export function ExpensesPage({ incoming = false }: { incoming?: boolean }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = useRequestsMeta();
  const { values, set, clear } = useFilters(['projectId', 'campaignId', 'requestType', 'state', 'period', 'paidPeriod', 'tab', 'history']);
  const report = !incoming && values.tab === 'report';
  const filters = { projectId: values.projectId, campaignId: values.campaignId, requestType: values.requestType, state: values.state, period: values.period, paidPeriod: values.paidPeriod };
  const list = useQuery({
    queryKey: ['mkt', 'expenses', incoming, filters, values.history],
    queryFn: () => get<{ items: ExpenseCard[]; total: number; totalRequestedHalalas: number; totalPaidHalalas: number }>(`/marketing/expenses${query({ ...filters, view: incoming ? 'incoming' : 'marketing', includeHistory: incoming && values.history === 'true' })}`),
    enabled: !report,
  });
  const rep = useQuery({ queryKey: ['mkt', 'expenses', 'report', filters], queryFn: () => get<ExpenseReport>(`/marketing/expenses/report${query(filters)}`), enabled: report });
  const [creating, setCreating] = useState(false);
  const base = '/marketing/expenses';
  return (
    <>
      <PageHeader
        title={t(incoming ? 'mkt.expenses.incomingTitle' : 'mkt.expenses.title')}
        subtitle={t(incoming ? 'mkt.expenses.incomingSubtitle' : 'mkt.expenses.subtitle')}
        actions={!incoming && meta.data?.can.createExpense && <Button onClick={() => setCreating(true)}>{t('mkt.expenses.new')}</Button>}
      />
      {!incoming && (
        // The shared tab row [DECISIONS §46 M1, M6]: the same bar from `md` up; 44px tabs on a phone.
        <Tabs items={(['list', 'report'] as const).map((x) => ({ key: x, label: t(`mkt.expenses.tabs.${x}`) }))} value={report ? 'report' : 'list'} onChange={(x) => set('tab', x === 'report' ? 'report' : '')} />
      )}
      <Filters incoming={incoming} states={MKT_EXPENSE_STATES} stateKey="mkt.expenseStates" types={meta.data?.expenseTypes ?? []} values={values} set={set} clear={() => clear(['tab'])}>
        {incoming && (
          <label className={cx('flex items-center gap-2 text-sm text-slate-700', TAP_ROW)}>
            <input type="checkbox" className="size-4" checked={values.history === 'true'} onChange={(e) => set('history', e.target.checked ? 'true' : '')} />
            {t('mkt.requests.includeHistory')}
          </label>
        )}
        {!incoming && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <span className="whitespace-nowrap">{t('mkt.expenses.paidPeriod')}</span>
            <DateInput type="month" value={values.paidPeriod} onChange={(e) => set('paidPeriod', e.target.value)} aria-label={t('mkt.expenses.paidPeriod')} />
          </label>
        )}
      </Filters>
      {report ? (
        rep.isError ? <QueryError error={rep.error} onRetry={() => rep.refetch()} /> : rep.isLoading || !rep.data ? <Spinner /> : <BudgetReport data={rep.data} />
      ) : list.isError ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : list.isLoading || !list.data ? (
        <Spinner />
      ) : !list.data.items.length ? (
        <EmptyState title={t('mkt.expenses.empty')} />
      ) : (
        <>
          {/* A phone card: the number, the project, the amount and the state (DECISIONS §46 M6). */}
          <Table primary={[0, 1, 3, 6]} head={[t('mkt.requests.number'), t('mkt.expenses.projectOrCampaign'), t('mkt.requests.type'), t('mkt.expenses.amount'), t('mkt.requests.requester'), t('mkt.requests.date'), t('mkt.common.status'), t('mkt.requests.holder')]}>
            {list.data.items.map((e) => (
              <tr key={e._id} className="border-t border-slate-100">
                <Td>
                  <Link to={`${base}/${e._id}`} className="font-medium text-brand-700 hover:underline tabular">
                    {e.number}
                  </Link>
                  <div className="max-w-56 truncate text-xs text-slate-500">{e.purpose}</div>
                </Td>
                <Td>
                  {e.projectName}
                  {e.campaignName && <div className="text-xs text-slate-500">{e.campaignName}</div>}
                </Td>
                <Td>{e.requestType}</Td>
                <Td className="tabular">{sar(e.amountHalalas)}</Td>
                <Td>{e.requesterName}</Td>
                <Td className="tabular">{formatDate(e.requestedAt)}</Td>
                <Td>
                  <Badge tone={EXPENSE_TONE[e.state]}>{e.stateAr}</Badge>
                </Td>
                <Td>{e.holderAr}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-sm text-slate-600">
            {t('mkt.expenses.listTotal', { count: list.data.total })} <span className="tabular font-medium">{sar(list.data.totalRequestedHalalas)}</span>
            {' · '}
            {t('mkt.expenses.paidAmount')}: <span className="tabular font-medium">{sar(list.data.totalPaidHalalas)}</span>
          </p>
        </>
      )}
      {creating && meta.data && <ExpenseDialog types={meta.data.expenseTypes} projectId={values.projectId || undefined} onClose={() => setCreating(false)} />}
    </>
  );
}

/** «مقارنة المصروف الفعلي بالميزانية المعتمدة» [MKT §8.2 التقارير]: spent is what Finance paid; the budget is the planned one. */
function BudgetReport({ data }: { data: ExpenseReport }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  return (
    <div className="space-y-4">
      <Alert kind="info">{t('mkt.expenses.report.note')}</Alert>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            ['requested', data.totals.requestedHalalas],
            ['paid', data.totals.paidInFilterHalalas],
            ['committed', data.totals.committedHalalas],
            ['planned', data.totals.plannedBudgetHalalas],
          ] as const
        ).map(([k, v]) => (
          <Card key={k}>
            <div className="text-xs text-slate-500">{t(`mkt.expenses.report.${k}`)}</div>
            <div className="mt-1 text-xl font-bold tabular">{sar(v)}</div>
          </Card>
        ))}
      </div>
      <Card title={t('mkt.expenses.report.byProject')}>
        {!data.byProject.length ? (
          <EmptyState title={t('mkt.expenses.empty')} />
        ) : (
          <Table primary={[0, 1, 2, 4, 5]} head={[t('mkt.common.project'), t('mkt.expenses.report.planned'), t('mkt.expenses.report.paidToDate'), t('mkt.expenses.report.committed'), t('mkt.expenses.report.remaining'), t('mkt.expenses.report.used'), t('mkt.expenses.report.requests')]}>
            {data.byProject.map((r) => (
              <tr key={r.projectId} className="border-t border-slate-100">
                <Td>
                  <Link to={`/marketing/projects/${r.projectId}?tab=expenses`} className="text-brand-700 hover:underline">
                    {r.projectName}
                  </Link>
                </Td>
                <Td className="tabular">{r.plannedBudgetHalalas === null ? t('mkt.expenses.report.noBudget') : sar(r.plannedBudgetHalalas)}</Td>
                <Td className="tabular">{sar(r.paidToDateHalalas)}</Td>
                <Td className="tabular">{sar(r.committedHalalas)}</Td>
                <Td className={`tabular ${typeof r.remainingHalalas === 'number' && r.remainingHalalas < 0 ? 'font-semibold text-red-700' : ''}`}>{sar(r.remainingHalalas)}</Td>
                <Td className="tabular">{pct(r.usedBp)}</Td>
                <Td className="tabular">{r.requests}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card title={t('mkt.expenses.report.rows', { count: data.totals.requests })}>
        {!data.items.length ? (
          <EmptyState title={t('mkt.expenses.empty')} />
        ) : (
          <Table primary={[0, 1, 3, 4, 6]} head={[t('mkt.requests.number'), t('mkt.expenses.projectOrCampaign'), t('mkt.requests.type'), t('mkt.common.status'), t('mkt.expenses.amount'), t('mkt.expenses.approvedAmount'), t('mkt.expenses.paidAmount'), t('mkt.expenses.paidAt')]}>
            {data.items.map((e) => (
              <tr key={e._id} className="border-t border-slate-100">
                <Td>
                  <Link to={`/marketing/expenses/${e._id}`} className="text-brand-700 hover:underline tabular">
                    {e.number}
                  </Link>
                </Td>
                <Td>
                  {e.projectName}
                  {e.campaignName && <div className="text-xs text-slate-500">{e.campaignName}</div>}
                </Td>
                <Td>{e.requestType}</Td>
                <Td>
                  <Badge tone={EXPENSE_TONE[e.state]}>{e.stateAr}</Badge>
                </Td>
                <Td className="tabular">{sar(e.amountHalalas)}</Td>
                <Td className="tabular">{sar(e.approvedAmountHalalas)}</Td>
                <Td className="tabular">{sar(e.paidAmountHalalas)}</Td>
                <Td className="tabular">{e.paidAt ? formatDate(e.paidAt) : '—'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

/** «بوكس لإضافة طلب مصروف جديد، وربطه بالمشروع أو الحملة التسويقية» [MKT §8, §8.1]. */
function ExpenseDialog({ types, projectId, onClose }: { types: string[]; projectId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const projects = useProjects();
  const open = (projects.data?.items ?? []).filter((p) => p.canOpen && ['planned', 'in_progress', 'paused'].includes(p.state));
  const [f, setF] = useState({ projectId: projectId ?? '', campaignId: '', requestType: types[0] ?? '', purpose: '', amount: '' });
  const campaigns = useCampaigns({ projectId: f.projectId || undefined });
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post<{ _id: string }>('/marketing/expenses', { projectId: f.projectId || undefined, campaignId: f.campaignId || undefined, requestType: f.requestType, purpose: f.purpose, amountHalalas: toHalalas(f.amount), attachmentIds: files.map((x) => x.attachmentId) }),
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
      nav(`/marketing/expenses/${e._id}`);
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      toast(errorMessage(e), 'error');
    },
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value, ...(k === 'projectId' ? { campaignId: '' } : {}) }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.expenses.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('mkt.common.project')} error={errors.projectId}>
            <Select value={f.projectId} onChange={up('projectId')} required>
              <option value="">{t('mkt.requests.pickProject')}</option>
              {open.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.common.campaign')} error={errors.campaignId}>
            <Select value={f.campaignId} onChange={up('campaignId')} disabled={!f.projectId}>
              <option value="">{t('mkt.expenses.noCampaign')}</option>
              {(campaigns.data?.items ?? []).map((c) => (
                <option key={c._id} value={c._id}>
                  {c.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.requests.type')} error={errors.requestType}>
            <Select value={f.requestType} onChange={up('requestType')} required>
              {types.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.expenses.amountSar')} error={errors.amountHalalas}>
            <Input type="number" dir="ltr" min="0.01" step="0.01" value={f.amount} onChange={up('amount')} required />
          </Field>
        </div>
        <Field label={t('mkt.expenses.purpose')} error={errors.purpose}>
          <Textarea rows={3} value={f.purpose} onChange={up('purpose')} required />
        </Field>
        <Field label={t('mkt.expenses.attachments')}>
          <div className="space-y-1">
            <FileUploader onUploaded={(a) => setFiles((s) => [...s, a])} />
            {files.map((x) => (
              <div key={x.attachmentId} className="text-xs text-slate-600">
                {x.fileName}
              </div>
            ))}
          </div>
        </Field>
        <p className="text-xs text-slate-500">{t('mkt.requests.sendNote')}</p>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function LogList({ items }: { items: LogRow[] }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e) => (
        <li key={e._id} className="rounded-lg border border-slate-100 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-800">
              {t(`mkt.requests.log.${e.type}`, { defaultValue: e.type })}
              {e.to && e.from && e.from !== e.to && <span className="font-normal text-slate-600">{` — ${e.from} ← ${e.to}`}</span>}
            </span>
            <span className="text-xs text-slate-500 tabular">{formatDateTime(e.at)}</span>
          </div>
          <div className="text-xs text-slate-500">
            {e.byName}
            {e.note && ` — ${e.note}`}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Attachments({ ids }: { ids: string[] }) {
  const { t } = useTranslation();
  if (!ids.length) return <p className="text-xs text-slate-500">{t('mkt.requests.noAttachments')}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((a, i) => (
        <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
          {t('mkt.shared.attachment', { n: i + 1 })}
        </Button>
      ))}
    </div>
  );
}

function FinanceCard({ f, children }: { f: FinanceView; children?: ReactNode }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <Card title={t('mkt.requests.financeCard')}>
      {!f.decision && !f.completionRequest && !children ? (
        <p className="text-sm text-slate-500">{t('mkt.requests.noDecision')}</p>
      ) : (
        <>
          {f.completionRequest && <Row label={t('mkt.requests.completionRequest')}>{f.completionRequest}</Row>}
          {f.decision && <Row label={t('mkt.requests.decision')}>{t(`mkt.requests.decisions.${f.decision}`)}</Row>}
          {f.decidedByName && <Row label={t('mkt.requests.decidedBy')}>{`${f.decidedByName}${f.decidedAt ? ` — ${formatDateTime(f.decidedAt)}` : ''}`}</Row>}
          {typeof f.approvedAmountHalalas === 'number' && <Row label={t('mkt.expenses.approvedAmount')}>{<span className="tabular">{sar(f.approvedAmountHalalas)}</span>}</Row>}
          {f.rejectionReason && <Row label={t('mkt.requests.rejectionReason')}>{f.rejectionReason}</Row>}
          {f.notes && <Row label={t('mkt.requests.notes')}>{f.notes}</Row>}
          {children}
        </>
      )}
    </Card>
  );
}

/** One dialog for every step: the reason when the step needs one, and the Finance / Procurement fields of that step. */
function ActionDialog({ kind, id, action, quotes, defaultAmount, onClose }: { kind: 'expenses' | 'procurement'; id: string; action: ActionView; quotes?: Quote[]; defaultAmount?: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [amount, setAmount] = useState(typeof defaultAmount === 'number' ? String(defaultAmount / 100) : '');
  const [proof, setProof] = useState<{ attachmentId: string; fileName: string } | null>(null);
  const [quoteId, setQuoteId] = useState(quotes?.find((q) => q.recommended)?._id ?? quotes?.[0]?._id ?? '');
  const code = action.code;
  const expense = kind === 'expenses';
  const withAmount = expense && (code === 'finance_approve' || code === 'mark_paid');
  const withQuote = !expense && (code === 'send_to_finance' || code === 'finance_approve');
  const withNotes = ['finance_approve', 'send_to_finance', 'deliver', 'start_execution', 'mark_processing'].includes(code);
  const run = useMutation({
    mutationFn: () =>
      post(`/marketing/${kind}/${id}/actions`, {
        action: code,
        reason: reason.trim() || undefined,
        notes: withNotes ? notes.trim() || undefined : undefined,
        ...(withAmount && amount ? { [code === 'mark_paid' ? 'paidAmountHalalas' : 'approvedAmountHalalas']: toHalalas(amount) } : {}),
        ...(code === 'mark_paid' && proof ? { paymentProofAttachmentId: proof.attachmentId } : {}),
        ...(withQuote && quoteId ? { quoteId } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={action.labelAr}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate();
        }}
      >
        {withQuote && (
          <Field label={t(code === 'finance_approve' ? 'mkt.procurement.approvedQuote' : 'mkt.procurement.recommendedQuote')}>
            <Select value={quoteId} onChange={(e) => setQuoteId(e.target.value)} required>
              {(quotes ?? []).map((q) => (
                <option key={q._id} value={q._id}>
                  {`${q.supplierName} — ${sar(q.amountHalalas)}`}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {withAmount && (
          <Field label={t(code === 'mark_paid' ? 'mkt.expenses.paidAmountSar' : 'mkt.expenses.approvedAmountSar')} hint={t('mkt.expenses.amountHint')}>
            <Input type="number" dir="ltr" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        )}
        {code === 'mark_paid' && (
          <Field label={t('mkt.expenses.paymentProof')}>
            <FileUploader onUploaded={(a) => setProof(a)} />
            {proof && <div className="text-xs text-slate-600">{proof.fileName}</div>}
          </Field>
        )}
        {action.requireReason && (
          <Field label={t('mkt.requests.reason')}>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} required />
          </Field>
        )}
        {withNotes && (
          <Field label={t('mkt.requests.notes')}>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        )}
        {!action.requireReason && !withNotes && !withAmount && !withQuote && <p className="text-sm text-slate-700">{t('mkt.requests.confirmAction', { action: action.labelAr })}</p>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={run.isPending} disabled={code === 'mark_paid' && !proof}>
            {action.labelAr}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function ActionBar({ actions, onPick }: { actions: ActionView[]; onPick: (a: ActionView) => void }) {
  if (!actions.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((a) => (
        <Button key={a.code} variant={a.code.includes('reject') || a.code === 'cancel' ? 'secondary' : 'primary'} onClick={() => onPick(a)}>
          {a.labelAr}
        </Button>
      ))}
    </div>
  );
}

export function ExpensePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['mkt', 'expense', id], queryFn: () => get<ExpenseFull>(`/marketing/expenses/${id}`), enabled: !!id });
  const [action, setAction] = useState<ActionView | null>(null);
  const [editing, setEditing] = useState(false);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const e = q.data;
  return (
    <>
      <PageHeader title={`${t('mkt.expenses.one')} ${e.number}`} subtitle={`${e.projectName}${e.campaignName ? ` — ${e.campaignName}` : ''}`} actions={<Badge tone={EXPENSE_TONE[e.state]}>{e.stateAr}</Badge>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ActionBar actions={e.actions} onPick={setAction} />
        {e.can.edit && (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            {t('actions.edit')}
          </Button>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('mkt.expenses.data')}>
          <Row label={t('mkt.requests.number')}>{<span className="tabular">{e.number}</span>}</Row>
          <Row label={t('mkt.common.project')}>{e.projectName}</Row>
          {e.campaignName && <Row label={t('mkt.common.campaign')}>{e.campaignName}</Row>}
          <Row label={t('mkt.requests.type')}>{e.requestType}</Row>
          <Row label={t('mkt.expenses.purpose')}>{e.purpose}</Row>
          <Row label={t('mkt.expenses.amount')}>{<span className="tabular font-semibold">{sar(e.amountHalalas)}</span>}</Row>
          <Row label={t('mkt.requests.requester')}>{e.requesterName}</Row>
          <Row label={t('mkt.requests.date')}>{<span className="tabular">{formatDate(e.requestedAt)}</span>}</Row>
          <Row label={t('mkt.requests.holder')}>{e.holderAr}</Row>
          {e.cancelReason && <Row label={t('mkt.requests.cancelReason')}>{e.cancelReason}</Row>}
          <div className="pt-2">
            <div className="mb-1 text-sm text-slate-500">{t('mkt.expenses.attachments')}</div>
            <Attachments ids={e.attachmentIds} />
          </div>
        </Card>
        <div className="space-y-4">
          <FinanceCard f={e.finance}>
            {typeof e.finance.paidAmountHalalas === 'number' && <Row label={t('mkt.expenses.paidAmount')}>{<span className="tabular">{sar(e.finance.paidAmountHalalas)}</span>}</Row>}
            {e.finance.paidAt && <Row label={t('mkt.expenses.paidAt')}>{`${formatDateTime(e.finance.paidAt)}${e.finance.paidByName ? ` — ${e.finance.paidByName}` : ''}`}</Row>}
            {e.finance.paymentProofAttachmentId && (
              <div className="pt-2">
                <Button variant="secondary" onClick={() => downloadAttachment(e.finance.paymentProofAttachmentId!)}>
                  {t('mkt.expenses.paymentProof')}
                </Button>
              </div>
            )}
          </FinanceCard>
          <Card title={t('mkt.requests.logTitle')}>
            <LogList items={e.log} />
          </Card>
        </div>
      </div>
      {action && <ActionDialog kind="expenses" id={e._id} action={action} defaultAmount={action.code === 'mark_paid' ? (e.finance.approvedAmountHalalas ?? e.amountHalalas) : e.amountHalalas} onClose={() => setAction(null)} />}
      {editing && <EditExpenseDialog e={e} onClose={() => setEditing(false)} />}
    </>
  );
}

function EditExpenseDialog({ e, onClose }: { e: ExpenseFull; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useRequestsMeta();
  const [f, setF] = useState({ requestType: e.requestType, purpose: e.purpose, amount: String(e.amountHalalas / 100) });
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const save = useMutation({
    mutationFn: () => patch(`/marketing/expenses/${e._id}`, { requestType: f.requestType, purpose: f.purpose, amountHalalas: toHalalas(f.amount), ...(files.length ? { addAttachmentIds: files.map((x) => x.attachmentId) } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('actions.edit')}>
      <div className="space-y-3">
        <Field label={t('mkt.requests.type')}>
          <Select value={f.requestType} onChange={(x) => setF((s) => ({ ...s, requestType: x.target.value }))}>
            {(meta.data?.expenseTypes ?? [e.requestType]).map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('mkt.expenses.amountSar')}>
          <Input type="number" dir="ltr" min="0.01" step="0.01" value={f.amount} onChange={(x) => setF((s) => ({ ...s, amount: x.target.value }))} />
        </Field>
        <Field label={t('mkt.expenses.purpose')}>
          <Textarea rows={3} value={f.purpose} onChange={(x) => setF((s) => ({ ...s, purpose: x.target.value }))} />
        </Field>
        <Field label={t('mkt.expenses.attachments')}>
          <FileUploader onUploaded={(a) => setFiles((s) => [...s, a])} />
          {files.map((x) => (
            <div key={x.attachmentId} className="text-xs text-slate-600">
              {x.fileName}
            </div>
          ))}
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

// ---- Procurement tickets [MKT §10] ---------------------------------------------------------------
export function ProcurementPage({ incoming = false }: { incoming?: boolean }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = useRequestsMeta();
  const { values, set, clear } = useFilters(['projectId', 'requestType', 'state', 'period', 'history']);
  const filters = { projectId: values.projectId, requestType: values.requestType, state: values.state, period: values.period };
  const list = useQuery({
    queryKey: ['mkt', 'tickets', incoming, filters, values.history],
    queryFn: () => get<{ items: TicketCard[]; total: number }>(`/marketing/procurement${query({ ...filters, view: incoming ? 'incoming' : 'marketing', includeHistory: incoming && values.history === 'true' })}`),
  });
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title={t(incoming ? 'mkt.procurement.incomingTitle' : 'mkt.procurement.title')}
        subtitle={t(incoming ? 'mkt.procurement.incomingSubtitle' : 'mkt.procurement.subtitle')}
        actions={!incoming && meta.data?.can.createTicket && <Button onClick={() => setCreating(true)}>{t('mkt.procurement.new')}</Button>}
      />
      <Filters incoming={incoming} states={MKT_TICKET_STATES} stateKey="mkt.ticketStates" types={meta.data?.procurementTypes ?? []} values={values} set={set} clear={() => clear()}>
        {incoming && (
          <label className={cx('flex items-center gap-2 text-sm text-slate-700', TAP_ROW)}>
            <input type="checkbox" className="size-4" checked={values.history === 'true'} onChange={(e) => set('history', e.target.checked ? 'true' : '')} />
            {t('mkt.requests.includeHistory')}
          </label>
        )}
      </Filters>
      {list.isError ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : list.isLoading || !list.data ? (
        <Spinner />
      ) : !list.data.items.length ? (
        <EmptyState title={t('mkt.procurement.empty')} />
      ) : (
        <Table primary={[0, 1, 4, 6]} head={[t('mkt.procurement.number'), t('mkt.procurement.subject'), t('mkt.requests.type'), t('mkt.procurement.quantity'), t('mkt.procurement.neededBy'), t('mkt.requests.requester'), t('mkt.common.status'), t('mkt.requests.holder')]}>
          {list.data.items.map((x) => (
            <tr key={x._id} className="border-t border-slate-100">
              <Td>
                <Link to={`/marketing/procurement/${x._id}`} className="font-medium text-brand-700 hover:underline tabular">
                  {x.number}
                </Link>
                <div className="max-w-56 truncate text-xs text-slate-500">{x.description}</div>
              </Td>
              <Td>{x.subjectLabel}</Td>
              <Td>{x.requestType}</Td>
              <Td className="tabular">{`${x.quantity} ${x.unit}`}</Td>
              <Td className="tabular">{formatDate(x.neededBy)}</Td>
              <Td>{x.requesterName}</Td>
              <Td>
                <Badge tone={TICKET_TONE[x.state]}>{x.stateAr}</Badge>
                {x.awaitingReceipt && <div className="mt-1 text-xs text-amber-700">{t('mkt.procurement.awaitingReceipt')}</div>}
              </Td>
              <Td>{x.holderAr}</Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && meta.data && <TicketDialog types={meta.data.procurementTypes} projectId={values.projectId || undefined} onClose={() => setCreating(false)} />}
    </>
  );
}

/** «رفع تذكرة إلى قسم المشتريات» [MKT §10, §10.1]. */
function TicketDialog({ types, projectId, onClose }: { types: string[]; projectId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const projects = useProjects();
  const open = (projects.data?.items ?? []).filter((p) => p.canOpen && ['planned', 'in_progress', 'paused'].includes(p.state));
  const [from] = useState(() => new Date());
  const events = useQuery({
    queryKey: ['calendar', 'shared', 'upcoming'],
    queryFn: () => get<{ items: { _id: string; title: string; status: string }[] }>(`/calendar/events?shared=true&from=${from.toISOString()}&to=${new Date(from.getTime() + 365 * 86_400_000).toISOString()}`),
  });
  const [f, setF] = useState({ projectId: projectId ?? '', eventId: '', requestType: types[0] ?? '', description: '', quantity: '1', unit: '', specifications: '', neededBy: riyadhToday(), notes: '' });
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      post<{ _id: string }>('/marketing/procurement', {
        projectId: f.projectId || undefined,
        eventId: f.eventId || undefined,
        requestType: f.requestType,
        description: f.description,
        quantity: Number(f.quantity),
        unit: f.unit || undefined,
        specifications: f.specifications || undefined,
        neededBy: f.neededBy,
        notes: f.notes || undefined,
        attachmentIds: files.map((x) => x.attachmentId),
      }),
    onSuccess: (x) => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
      nav(`/marketing/procurement/${x._id}`);
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      toast(errorMessage(e), 'error');
    },
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.procurement.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('mkt.common.project')} error={errors.projectId} hint={t('mkt.procurement.subjectHint')}>
            <Select value={f.projectId} onChange={up('projectId')}>
              <option value="">{t('mkt.requests.pickProject')}</option>
              {open.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.procurement.event')} error={errors.eventId}>
            <Select value={f.eventId} onChange={up('eventId')}>
              <option value="">{t('mkt.procurement.noEvent')}</option>
              {(events.data?.items ?? []).filter((x) => x.status !== 'cancelled').map((x) => (
                <option key={x._id} value={x._id}>
                  {x.title}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.requests.type')} error={errors.requestType}>
            <Select value={f.requestType} onChange={up('requestType')} required>
              {types.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.procurement.neededBy')} error={errors.neededBy}>
            <DateInput value={f.neededBy} onChange={up('neededBy')} required />
          </Field>
          <Field label={t('mkt.procurement.quantity')} error={errors.quantity}>
            <Input type="number" dir="ltr" min="0.01" step="any" value={f.quantity} onChange={up('quantity')} required />
          </Field>
          <Field label={t('mkt.procurement.unit')}>
            <Input value={f.unit} onChange={up('unit')} />
          </Field>
        </div>
        <Field label={t('mkt.procurement.description')} error={errors.description}>
          <Textarea rows={3} value={f.description} onChange={up('description')} required />
        </Field>
        <Field label={t('mkt.procurement.specifications')}>
          <Textarea rows={2} value={f.specifications} onChange={up('specifications')} />
        </Field>
        <Field label={t('mkt.procurement.extraNotes')}>
          <Textarea rows={2} value={f.notes} onChange={up('notes')} />
        </Field>
        <Field label={t('mkt.procurement.attachments')}>
          <div className="space-y-1">
            <FileUploader onUploaded={(a) => setFiles((s) => [...s, a])} />
            {files.map((x) => (
              <div key={x.attachmentId} className="text-xs text-slate-600">
                {x.fileName}
              </div>
            ))}
          </div>
        </Field>
        <p className="text-xs text-slate-500">{t('mkt.requests.sendNote')}</p>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

export function TicketPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['mkt', 'ticket', id], queryFn: () => get<TicketFull>(`/marketing/procurement/${id}`), enabled: !!id });
  const [action, setAction] = useState<ActionView | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [receiptNote, setReceiptNote] = useState('');
  const receipt = useMutation({
    mutationFn: () => post(`/marketing/procurement/${id}/receipt`, { note: receiptNote.trim() || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const x = q.data;
  return (
    <>
      <PageHeader title={`${t('mkt.procurement.one')} ${x.number}`} subtitle={x.subjectLabel} actions={<Badge tone={TICKET_TONE[x.state]}>{x.stateAr}</Badge>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ActionBar actions={x.actions} onPick={setAction} />
        {x.can.addQuote && (
          <Button variant="secondary" onClick={() => setQuoting(true)}>
            {t('mkt.procurement.addQuote')}
          </Button>
        )}
      </div>
      {x.can.confirmReceipt && (
        <Card title={t('mkt.procurement.confirmReceipt')}>
          <p className="mb-2 text-sm text-slate-600">{t('mkt.procurement.confirmReceiptHint')}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input value={receiptNote} onChange={(e) => setReceiptNote(e.target.value)} placeholder={t('mkt.procurement.receiptNote')} aria-label={t('mkt.procurement.receiptNote')} />
            <Button onClick={() => receipt.mutate()} loading={receipt.isPending}>
              {t('mkt.procurement.confirmReceipt')}
            </Button>
          </div>
        </Card>
      )}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={t('mkt.procurement.data')}>
          <Row label={t('mkt.procurement.number')}>{<span className="tabular">{x.number}</span>}</Row>
          {/* QA-c MKT-2 [MKT §10, §14]: the project opens for Marketing; Finance and Procurement read its name. */}
          <Row label={t('mkt.procurement.subject')}>{x.projectId ? <PageLink to={`/marketing/projects/${x.projectId}`} className={cx('text-brand-700 hover:underline', TAP)}>{x.subjectLabel}</PageLink> : x.subjectLabel}</Row>
          <Row label={t('mkt.requests.type')}>{x.requestType}</Row>
          <Row label={t('mkt.procurement.description')}>{x.description}</Row>
          <Row label={t('mkt.procurement.quantity')}>{<span className="tabular">{`${x.quantity} ${x.unit}`}</span>}</Row>
          {x.specifications && <Row label={t('mkt.procurement.specifications')}>{x.specifications}</Row>}
          <Row label={t('mkt.procurement.neededBy')}>{<span className="tabular">{formatDate(x.neededBy)}</span>}</Row>
          <Row label={t('mkt.requests.requester')}>{x.requesterName}</Row>
          <Row label={t('mkt.requests.date')}>{<span className="tabular">{formatDate(x.requestedAt)}</span>}</Row>
          <Row label={t('mkt.requests.holder')}>{x.holderAr}</Row>
          {x.notes && <Row label={t('mkt.procurement.extraNotes')}>{x.notes}</Row>}
          {x.cancelReason && <Row label={t('mkt.requests.cancelReason')}>{x.cancelReason}</Row>}
          {x.procurement.rejectionReason && <Row label={t('mkt.requests.rejectionReason')}>{x.procurement.rejectionReason}</Row>}
          {x.procurement.notes && <Row label={t('mkt.procurement.procurementNotes')}>{x.procurement.notes}</Row>}
          {x.delivery.deliveredAt && <Row label={t('mkt.procurement.deliveredAt')}>{`${formatDateTime(x.delivery.deliveredAt)}${x.delivery.note ? ` — ${x.delivery.note}` : ''}`}</Row>}
          {x.receipt.confirmedAt && <Row label={t('mkt.procurement.receivedAt')}>{`${formatDateTime(x.receipt.confirmedAt)} — ${x.receipt.confirmedByName ?? ''}${x.receipt.note ? ` — ${x.receipt.note}` : ''}`}</Row>}
          <div className="pt-2">
            <div className="mb-1 text-sm text-slate-500">{t('mkt.procurement.attachments')}</div>
            <Attachments ids={x.attachmentIds} />
          </div>
        </Card>
        <div className="space-y-4">
          <Card title={t('mkt.procurement.quotes')}>
            {!x.quotes.length ? (
              <p className="text-sm text-slate-500">{t('mkt.procurement.noQuotes')}</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {x.quotes.map((qt) => (
                  <li key={qt._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <div className="font-medium">{qt.supplierName}</div>
                      <div className="text-xs text-slate-500">
                        {qt.addedByName}
                        {typeof qt.deliveryDays === 'number' && ` — ${t('mkt.procurement.deliveryDays', { count: qt.deliveryDays })}`}
                        {qt.notes && ` — ${qt.notes}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {qt.approved && <Badge tone="green">{t('mkt.procurement.approvedQuote')}</Badge>}
                      {qt.recommended && !qt.approved && <Badge tone="blue">{t('mkt.procurement.recommendedQuote')}</Badge>}
                      <span className="tabular font-semibold">{sar(qt.amountHalalas)}</span>
                      <Button variant="secondary" onClick={() => downloadAttachment(qt.attachmentId)}>
                        {t('mkt.procurement.quoteFile')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-slate-500">{t('mkt.procurement.quotesNote')}</p>
          </Card>
          <FinanceCard f={x.finance} />
          <Card title={t('mkt.requests.logTitle')}>
            <LogList items={x.log} />
          </Card>
        </div>
      </div>
      {action && <ActionDialog kind="procurement" id={x._id} action={action} quotes={x.quotes} onClose={() => setAction(null)} />}
      {quoting && <QuoteDialog id={x._id} onClose={() => setQuoting(false)} />}
    </>
  );
}

function QuoteDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ supplierName: '', amount: '', deliveryDays: '', notes: '' });
  const [file, setFile] = useState<{ attachmentId: string; fileName: string } | null>(null);
  const save = useMutation({
    mutationFn: () => post(`/marketing/procurement/${id}/quotes`, { supplierName: f.supplierName, amountHalalas: toHalalas(f.amount), attachmentId: file!.attachmentId, deliveryDays: f.deliveryDays ? Number(f.deliveryDays) : undefined, notes: f.notes || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.procurement.addQuote')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t('mkt.procurement.supplier')}>
          <Input value={f.supplierName} onChange={up('supplierName')} required />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('mkt.procurement.quoteAmount')}>
            <Input type="number" dir="ltr" min="0.01" step="0.01" value={f.amount} onChange={up('amount')} required />
          </Field>
          <Field label={t('mkt.procurement.deliveryDaysLabel')}>
            <Input type="number" dir="ltr" min="0" value={f.deliveryDays} onChange={up('deliveryDays')} />
          </Field>
        </div>
        <Field label={t('mkt.procurement.quoteFile')}>
          <FileUploader onUploaded={(a) => setFile(a)} />
          {file && <div className="text-xs text-slate-600">{file.fileName}</div>}
        </Field>
        <Field label={t('mkt.requests.notes')}>
          <Textarea rows={2} value={f.notes} onChange={up('notes')} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!file}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

// ---- Tabs of the project file --------------------------------------------------------------------
export function ProjectExpensesTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['mkt', 'expenses', 'project', projectId], queryFn: () => get<ExpenseReport>(`/marketing/expenses/report${query({ projectId })}`) });
  const line = q.data?.byProject[0];
  return (
    <Card title={t('mkt.projects.tabs.expenses')} actions={<Link to={`/marketing/expenses?projectId=${projectId}`} className={cx('text-sm text-brand-700 hover:underline', TAP)}>{t('mkt.expenses.title')}</Link>}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <>
          {line && (
            <div className="mb-3 grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
              <div>
                <div className="text-xs text-slate-500">{t('mkt.expenses.report.planned')}</div>
                <div className="tabular font-semibold">{line.plannedBudgetHalalas === null ? t('mkt.expenses.report.noBudget') : sar(line.plannedBudgetHalalas)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">{t('mkt.expenses.report.paidToDate')}</div>
                <div className="tabular font-semibold">{sar(line.paidToDateHalalas)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">{t('mkt.expenses.report.committed')}</div>
                <div className="tabular font-semibold">{sar(line.committedHalalas)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">{t('mkt.expenses.report.remaining')}</div>
                <div className="tabular font-semibold">{sar(line.remainingHalalas)}</div>
              </div>
            </div>
          )}
          {!q.data.items.length ? (
            <EmptyState title={t('mkt.expenses.empty')} />
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {q.data.items.map((e) => (
                <li key={e._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link to={`/marketing/expenses/${e._id}`} className={cx('min-w-0 truncate text-brand-700 hover:underline', TAP_LINE)}>
                    <span className="tabular">{e.number}</span> — {e.purpose}
                  </Link>
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-slate-500 tabular">{formatDate(e.requestedAt)}</span>
                    <span className="tabular">{sar(e.amountHalalas)}</span>
                    <Badge tone={EXPENSE_TONE[e.state]}>{e.stateAr}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

export function ProjectTicketsTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['mkt', 'tickets', 'project', projectId], queryFn: () => get<{ items: TicketCard[] }>(`/marketing/procurement${query({ projectId })}`) });
  return (
    <Card title={t('mkt.projects.tabs.procurement')} actions={<Link to={`/marketing/procurement?projectId=${projectId}`} className={cx('text-sm text-brand-700 hover:underline', TAP)}>{t('mkt.procurement.title')}</Link>}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.procurement.empty')} />
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {q.data.items.map((x) => (
            <li key={x._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link to={`/marketing/procurement/${x._id}`} className={cx('min-w-0 truncate text-brand-700 hover:underline', TAP_LINE)}>
                <span className="tabular">{x.number}</span> — {x.description}
              </Link>
              <span className="flex items-center gap-2">
                <span className="text-xs text-slate-500 tabular">{formatDate(x.neededBy)}</span>
                <Badge tone={TICKET_TONE[x.state]}>{x.stateAr}</Badge>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
