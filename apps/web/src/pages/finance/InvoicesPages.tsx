import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { COLLECTION_STATES, INVOICE_NOTE_STATES, INVOICE_READY_KINDS, INVOICE_SOURCES, PRICE_UNITS, PRICE_UNIT_AR, type PriceUnit } from '@eayni/shared';
import { get, patch, post, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { localInputToIso } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { openSignedUrl } from '@/lib/download';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, cx, FormActions, DateInput, activeFilterCount } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { DrillBanner, useDrill, type DrillKey } from '../sales/DrillFilters';
import { collectionTone } from '../sales/pricing/_data';
import { finError, qs, sar, type PartyRow } from './_data';
import { Money, MoneyInput, Row, TAP, TAP_ROW } from './_ui';
import { FilterBar } from '@/shared/ui/FilterBar';

/**
 * «الفواتير الصادرة» in Finance [FIN §7 ب, §10; DECISIONS §30 Q1–Q3, Q10, Q11 — F5]. The current accounting program
 * issues the tax invoice; here Finance prepares the draft from its source, records the program's number and PDF on the
 * same record, and sends the program's PDF. Sales reads its own issued invoices; drafts are Finance's working papers.
 */

// ---- Data ---------------------------------------------------------------------------------------------------------
interface Line {
  itemId?: string;
  productCode?: string;
  descriptionAr: string;
  unit?: string;
  unitAr?: string;
  quantity: number;
  unitPriceHalalas: number;
  lineTotalHalalas: number;
  vatRateBp: number;
  vatHalalas: number;
  opsJobId?: string;
}
interface Totals {
  subtotalHalalas: number;
  vatTotalHalalas: number;
  totalHalalas: number;
}
interface InvoiceListRow extends Totals {
  _id: string;
  customerId?: string;
  number?: string;
  externalNumber?: string;
  status: 'draft' | 'issued' | 'discarded';
  statusAr: string;
  source: string;
  sourceAr: string;
  sourceNumber?: string;
  customer?: { nameAr?: string; legalNameAr?: string; vatNumber?: string };
  issueDateTime?: string;
  dueDate?: string;
  createdAt: string;
  collectedHalalas: number;
  remainingHalalas: number;
  collectionState: string;
  collectionStateAr: string;
  zatcaStateAr?: string;
  difference?: { halalas: number; reason: string };
  periodFrom?: string;
  periodTo?: string;
  otherApproval?: { decision: 'approved' | 'rejected'; byName?: string; note?: string; at: string };
  docType?: 'invoice' | 'credit_note' | 'debit_note';
  docTypeAr?: string;
  /** «بلا ملف البرنامج»: issued without the program's PDF (walk point 3). */
  missingPdf?: boolean;
  /** Walk point 2: credit notes and customer credit settled on the invoice — total = collected + this + remaining. */
  creditSettledHalalas?: number;
  /** Walk point 1: a note's state and its original invoice. */
  noteState?: (typeof INVOICE_NOTE_STATES)[number];
  noteStateAr?: string;
  originalInvoiceId?: string;
  originalNumber?: string;
  originalExternalNumber?: string;
  noteReason?: string;
}
interface InvoiceFile extends InvoiceListRow {
  kind: string;
  issuerAr: string;
  lines: Line[];
  prefilled?: Totals;
  sourceRemainingHalalas?: number;
  supplyDate?: string;
  otherReason?: string;
  seller?: { legalNameAr?: string; vatNumber?: string };
  pdfAttachmentId?: string;
  salesOrderId?: string;
  contractId?: string;
  notes?: string;
  zatca?: { uuid?: string; sequence?: number };
  preparedByName: string;
  issuedByName: string;
  ownerName: string;
  discarded?: { reason: string; at: string; byName?: string };
  /** R6 (DECISIONS §42 Q18, Q20): each send's e-mail state; its sender confirms «أُرسلت خارج النظام». */
  sendLog: { at: string; to: string[]; byName?: string; note?: string; emailMessageId?: string; emailState?: EmailState | null; canConfirm?: boolean }[];
  history: { at: string; type: string; byName?: string; note?: string }[];
  payments: { amountHalalas: number; paidAt: string; methodAr?: string; reference?: string; receiptId?: string; receiptNumber?: string }[];
  canRecordPayment: boolean;
  can: { edit: boolean; discard: boolean; issue: boolean; decideOther: boolean; send: boolean; note?: boolean; applyCredit?: boolean; refund?: boolean; attachPdf: boolean };
  // F7 [FIN §7 ب; DECISIONS §30 Q7]: notes, the customer's credit and its refund.
  originalInvoiceId?: string;
  originalNumber?: string;
  originalExternalNumber?: string;
  noteReason?: string;
  creditAvailableHalalas?: number;
  creditApplications?: { invoiceId: string; number?: string; externalNumber?: string; amountHalalas: number; at: string; byName?: string }[];
  adjustments?: { type: 'credit_note' | 'credit_applied'; noteId: string; noteNumber?: string; amountHalalas: number; at: string }[];
  refund?: { requestedHalalas?: number; note?: string; decision?: 'approved' | 'rejected'; reason?: string; paidHalalas?: number; paidAt?: string };
  notesOnInvoice?: { _id: string; number: string | null; externalNumber: string | null; docType: string; docTypeAr: string; status: string; totalHalalas: number; reason: string }[];
  noteReasons?: string[];
}
type EmailState = 'draft_unsent' | 'sent_externally' | 'sent' | 'failed';
const EMAIL_TONE: Record<EmailState, 'amber' | 'green' | 'red'> = { draft_unsent: 'amber', sent_externally: 'green', sent: 'green', failed: 'red' };
interface ReadyRow {
  key: string;
  kind: (typeof INVOICE_READY_KINDS)[number];
  kindAr: string;
  id: string;
  number: string;
  customerName: string;
  amountHalalas: number | null;
  at: string | null;
  detailAr: string;
  billingRequest: { at: string; byName: string; note?: string } | null;
  draftIds: string[];
  opsJob: { id: string; number: string; totalKg: number; materials: { materialCode: string; nameAr: string; kg: number; salesPriceItemId: string | null }[] } | null;
  entryIds: string[];
  ownerName: string;
}
type Unmatched = { materialCode: string; nameAr: string; kg: number }[];
type DraftCreated = InvoiceFile & { unmatchedMaterials?: Unmatched };

const STATUS_TONE = { draft: 'amber', issued: 'green', discarded: 'slate' } as const;
const useInvoiceFile = (id: string) => useQuery({ queryKey: ['finance', 'invoice', id], queryFn: () => get<InvoiceFile>(`/finance/invoices/${id}`), enabled: !!id });
const customerOf = (r: { customer?: { nameAr?: string; legalNameAr?: string } }) => r.customer?.legalNameAr || r.customer?.nameAr || '—';
/** «تسجيل تحصيل» opens a receipt of «سندات القبض» on this invoice [F6 — DECISIONS §30 Q5]. */
const newReceiptLink = (inv: { _id: string; customerId?: string }) => `/finance/receipts/new?customerId=${inv.customerId ?? ''}&invoiceId=${inv._id}`;

/** The old Sales address keeps working [DECISIONS §29 Q21, §30 F5]: same query, same invoice. */
export function SalesInvoicesRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/finance/invoices${id ? `/${id}` : ''}${search}`} replace />;
}

// ---- «الفواتير الصادرة» ------------------------------------------------------------------------------------------
const DRILL: DrillKey[] = ['issuedFrom', 'issuedTo', 'unpaid', 'ownerUserId', 'serviceType'];
const TABS = ['issued', 'draft', 'discarded', 'notes'] as const;
const NOTE_TONE = { awaiting: 'amber', approved: 'blue', rejected: 'red', issued: 'green', discarded: 'slate' } as const;

export function FinInvoicesPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const { can } = useAuth();
  const finance = can('finance.invoices', 'create');
  const [sp, setSp] = useSearchParams();
  const val = (k: string) => sp.get(k) ?? '';
  const set = (k: string, v: string | boolean) => {
    const next = new URLSearchParams(sp);
    if (v === '' || v === false) next.delete(k);
    else next.set(k, String(v));
    setSp(next, { replace: true });
  };
  const tab = (finance && (TABS as readonly string[]).includes(val('tab')) ? val('tab') : 'issued') as (typeof TABS)[number];
  const drill = useDrill(DRILL);
  const params = {
    ...drill,
    status: tab === 'issued' || tab === 'notes' ? undefined : tab,
    // «الإشعارات الدائنة والمدينة» (walk point 1): both kinds unless one is picked, in every state unless one is picked.
    docType: tab === 'notes' ? val('docType') || 'note' : undefined,
    noteState: tab === 'notes' ? val('noteState') || undefined : undefined,
    collectionState: tab === 'issued' ? val('collectionState') || undefined : undefined,
    overdue: tab === 'issued' && val('overdue') === 'true' ? 'true' : undefined,
    missingPdf: tab === 'issued' && val('missingPdf') === 'true' ? 'true' : undefined,
    source: tab === 'notes' ? undefined : val('source') || undefined,
    customerId: val('customerId') || undefined,
    salesOrderId: val('salesOrderId') || undefined,
    contractId: val('contractId') || undefined,
    q: val('q') || undefined,
    limit: 200,
  } as Record<string, string | number | undefined>;
  const list = useQuery({ queryKey: ['finance', 'invoices', params], queryFn: () => get<Paged<InvoiceListRow>>(`/finance/invoices${qs(params)}`) });
  const [otherOpen, setOtherOpen] = useState(false);
  return (
    <>
      <PageHeader
        title={t('fin.inv.title')}
        subtitle={finance ? t('fin.inv.subtitle') : t('fin.inv.readOnly')}
        actions={
          finance ? (
            <div className="flex flex-wrap gap-2">
              <Link to="/finance/invoices/ready">
                <Button variant="secondary">{t('fin.inv.readyTitle')}</Button>
              </Link>
              <Link to="/finance/reports?report=fin.invoices.register">
                <Button variant="secondary">{t('fin.inv.excel')}</Button>
              </Link>
              <Button onClick={() => setOtherOpen(true)}>{t('fin.inv.newOther')}</Button>
            </div>
          ) : undefined
        }
      />
      {finance && (
        <div className="mb-3 flex flex-wrap gap-2" role="tablist">
          {TABS.map((k) => (
            <Button key={k} role="tab" aria-selected={tab === k} variant={tab === k ? 'primary' : 'secondary'} onClick={() => set('tab', k === 'issued' ? '' : k)}>
              {t(`fin.inv.tabs.${k}`)}
            </Button>
          ))}
        </div>
      )}
      <DrillBanner keys={DRILL} />
      <FilterBar
        className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
        active={activeFilterCount(sp, { ignore: ['tab', ...DRILL] })}
        onClear={() => {
          // The tab and a dashboard's drill-down (its own banner and «إلغاء») stay; only the list's filters clear (M5).
          const next = new URLSearchParams();
          for (const k of ['tab', ...DRILL]) for (const v of sp.getAll(k)) next.append(k, v);
          setSp(next, { replace: true });
        }}
      >
        <Input value={val('q')} onChange={(e) => set('q', e.target.value)} placeholder={t('fin.inv.searchPlaceholder')} aria-label={t('actions.search')} />
        {tab === 'notes' ? (
          <>
            <Select value={val('docType')} onChange={(e) => set('docType', e.target.value)} aria-label={t('fin.note.type')}>
              <option value="">{t('fin.inv.notes.allTypes')}</option>
              <option value="credit_note">{t('fin.note.newCredit')}</option>
              <option value="debit_note">{t('fin.note.newDebit')}</option>
            </Select>
            <Select value={val('noteState')} onChange={(e) => set('noteState', e.target.value)} aria-label={t('common.status')}>
              <option value="">{t('fin.inv.notes.allStates')}</option>
              {(['draft', ...INVOICE_NOTE_STATES] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`fin.inv.notes.states.${s}`)}
                </option>
              ))}
            </Select>
          </>
        ) : (
          <Select value={val('source')} onChange={(e) => set('source', e.target.value)} aria-label={t('fin.inv.source')}>
            <option value="">{t('fin.inv.allSources')}</option>
            {INVOICE_SOURCES.map((s) => (
              <option key={s} value={s}>
                {t(`fin.inv.sources.${s}`)}
              </option>
            ))}
          </Select>
        )}
        {tab === 'issued' && (
          <>
            <Select value={val('collectionState')} onChange={(e) => set('collectionState', e.target.value)} aria-label={t('common.status')}>
              <option value="">{t('fin.inv.allCollection')}</option>
              {COLLECTION_STATES.map((s) => (
                <option key={s} value={s}>
                  {t(`sales.collectionStates.${s}`)}
                </option>
              ))}
            </Select>
            <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
              <input type="checkbox" checked={val('overdue') === 'true'} onChange={(e) => set('overdue', e.target.checked)} /> {t('fin.inv.overdueOnly')}
            </label>
            {finance && (
              <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
                <input type="checkbox" checked={val('missingPdf') === 'true'} onChange={(e) => set('missingPdf', e.target.checked)} /> {t('fin.inv.missingPdfOnly')}
              </label>
            )}
          </>
        )}
      </FilterBar>
      <Card>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t(`fin.inv.empty.${tab}`)} hint={finance ? undefined : t('fin.inv.emptyHint')} />
        ) : tab === 'notes' ? (
          <NotesTable rows={list.data.items} />
        ) : (
          <Table
            primary={tab === 'issued' ? [0, 2, 6, 9, 10] : [0, 2, 6, 7]}
            head={[
              t('fin.inv.number'),
              t('fin.inv.externalNumber'),
              t('fin.inv.customer'),
              t('fin.inv.source'),
              tab === 'issued' ? t('fin.inv.issueDate') : t('fin.inv.preparedAt'),
              t('fin.inv.dueDate'),
              t('fin.inv.total'),
              ...(tab === 'issued' ? [t('fin.inv.collected'), t('fin.inv.creditSettled'), t('fin.inv.remaining')] : []),
              t('common.status'),
              t('common.actions'),
            ]}
          >
            {list.data.items.map((inv) => (
              <tr key={inv._id} className="hover:bg-slate-50">
                <Td className="tabular text-xs">
                  <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/invoices/${inv._id}`}>
                    {inv.number ?? t('fin.inv.noNumberYet')}
                  </Link>
                </Td>
                <Td className="tabular">{inv.externalNumber ?? '—'}</Td>
                <Td className="font-medium">{customerOf(inv)}</Td>
                <Td className="text-xs">
                  {(inv.docType ?? 'invoice') !== 'invoice' && (
                    <span className="block font-medium text-slate-800">
                      {inv.docTypeAr} — {t('fin.inbox.onInvoice', { number: inv.originalExternalNumber ?? inv.originalNumber ?? '' })}
                    </span>
                  )}
                  {inv.sourceAr}
                  {inv.sourceNumber ? ` ${inv.sourceNumber}` : ''}
                  {inv.periodFrom && inv.periodTo && (
                    <span className="block text-slate-500">
                      {formatDate(inv.periodFrom)} – {formatDate(inv.periodTo)}
                    </span>
                  )}
                  {inv.difference && <span className="block text-amber-700">{t('fin.inv.differsFromSource', { reason: inv.difference.reason })}</span>}
                </Td>
                <Td className="tabular">{formatDate(inv.issueDateTime ?? inv.createdAt)}</Td>
                <Td className={cx('tabular', inv.collectionState === 'overdue' && 'text-red-700')}>{inv.dueDate ? formatDate(inv.dueDate) : '—'}</Td>
                <Td>
                  <Money halalas={inv.totalHalalas} />
                </Td>
                {tab === 'issued' && (
                  <>
                    <Td>
                      <Money halalas={inv.collectedHalalas} />
                    </Td>
                    <Td>{inv.creditSettledHalalas ? <Money halalas={inv.creditSettledHalalas} /> : '—'}</Td>
                    <Td>
                      <Money halalas={inv.remainingHalalas} />
                    </Td>
                  </>
                )}
                <Td>
                  {inv.status === 'issued' ? (
                    <Badge tone={collectionTone[inv.collectionState as keyof typeof collectionTone]}>{inv.collectionStateAr}</Badge>
                  ) : (
                    <Badge tone={STATUS_TONE[inv.status]}>{inv.statusAr}</Badge>
                  )}
                  {finance && inv.missingPdf && (
                    <span className="mt-1 block">
                      <Badge tone="amber">{t('fin.inv.missingPdf')}</Badge>
                    </span>
                  )}
                  {inv.status === 'draft' && (inv.source === 'other' || (inv.docType ?? 'invoice') !== 'invoice') && (
                    <span className="block text-xs text-slate-500">{inv.otherApproval ? t(`fin.inv.other.${inv.otherApproval.decision}`) : t('fin.inv.other.awaiting')}</span>
                  )}
                </Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <Link to={`/finance/invoices/${inv._id}`}>
                      <Button variant="secondary">{t('fin.inv.open')}</Button>
                    </Link>
                    {finance && inv.status === 'issued' && inv.remainingHalalas > 0 && (
                      <Link to={newReceiptLink(inv)}>
                        <Button variant="secondary">{t('fin.inv.recordPayment')}</Button>
                      </Link>
                    )}
                  </span>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {otherOpen && <OtherDraftDialog onClose={() => setOtherOpen(false)} />}
    </>
  );
}

/** «الإشعارات الدائنة والمدينة» (walk point 1): every note with its state, its original invoice and its reason. */
function NotesTable({ rows }: { rows: InvoiceListRow[] }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  return (
    <Table primary={[0, 2, 4, 7, 8]} head={[t('fin.inv.number'), t('fin.inv.externalNumber'), t('fin.note.type'), t('fin.note.original'), t('fin.inv.customer'), t('fin.note.reason'), t('fin.inv.notes.date'), t('fin.inv.total'), t('common.status')]}>
      {rows.map((n) => (
        <tr key={n._id} className="hover:bg-slate-50">
          <Td className="tabular text-xs">
            <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/invoices/${n._id}`}>
              {n.number ?? t('fin.inv.noNumberYet')}
            </Link>
          </Td>
          <Td className="tabular">{n.externalNumber ?? '—'}</Td>
          <Td>{n.docTypeAr}</Td>
          <Td className="tabular text-xs">
            {n.originalInvoiceId ? (
              <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/invoices/${n.originalInvoiceId}`}>
                {n.originalExternalNumber ?? n.originalNumber}
                {n.originalNumber && n.originalExternalNumber ? <span className="block text-slate-500">{n.originalNumber}</span> : null}
              </Link>
            ) : (
              '—'
            )}
          </Td>
          <Td className="font-medium">{customerOf(n)}</Td>
          <Td className="text-xs">{n.noteReason ?? ''}</Td>
          <Td className="tabular">{formatDate(n.issueDateTime ?? n.createdAt)}</Td>
          <Td>
            <Money halalas={n.totalHalalas} />
          </Td>
          <Td>{n.noteState && <Badge tone={NOTE_TONE[n.noteState]}>{n.noteStateAr}</Badge>}</Td>
        </tr>
      ))}
    </Table>
  );
}

// ---- The invoice file --------------------------------------------------------------------------------------------
export function FinInvoicePage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const { state } = useLocation() as { state?: { unmatched?: Unmatched } };
  const { can } = useAuth();
  const finance = can('finance.invoices', 'create');
  const q = useInvoiceFile(id);
  const [dialog, setDialog] = useState<'issue' | 'discard' | 'decide' | 'send' | 'credit_note' | 'debit_note' | 'apply' | 'refund' | 'pdf' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const inv = q.data;
  const title = inv.number ? `${inv.number}${inv.externalNumber ? ` — ${inv.externalNumber}` : ''}` : t('fin.inv.draftTitle');
  return (
    <>
      <PageHeader
        title={title}
        subtitle={`${inv.docTypeAr} · ${inv.sourceAr}${inv.sourceNumber ? ` ${inv.sourceNumber}` : ''} · ${customerOf(inv)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {/* R6 (DECISIONS §42 Q18): for Sales the same three actions read «print», «download PDF», «send». */}
            <Button variant="secondary" onClick={() => openSignedUrl(() => Promise.resolve(`/api/v1/finance/invoices/${inv._id}/document`))}>
              {inv.status === 'draft' ? t('fin.inv.draftPrint') : finance ? t('fin.inv.internalCopy') : t('fin.inv.print')}
            </Button>
            {inv.pdfAttachmentId && (
              <Button variant="secondary" onClick={() => downloadAttachment(inv.pdfAttachmentId!)}>
                {finance ? t('fin.inv.programPdf') : t('fin.inv.downloadPdf')}
              </Button>
            )}
            {inv.can.issue && <Button onClick={() => setDialog('issue')}>{t('fin.inv.issue')}</Button>}
            {inv.can.decideOther && <Button onClick={() => setDialog('decide')}>{t('fin.inv.decideOther')}</Button>}
            {inv.can.send && <Button onClick={() => setDialog('send')}>{t('fin.inv.send')}</Button>}
            {inv.can.note && (
              <>
                <Button variant="secondary" onClick={() => setDialog('credit_note')}>
                  {t('fin.note.newCredit')}
                </Button>
                <Button variant="secondary" onClick={() => setDialog('debit_note')}>
                  {t('fin.note.newDebit')}
                </Button>
              </>
            )}
            {inv.can.applyCredit && <Button onClick={() => setDialog('apply')}>{t('fin.note.applyCredit')}</Button>}
            {inv.can.refund && (
              <Button variant="secondary" onClick={() => setDialog('refund')}>
                {t('fin.note.refund')}
              </Button>
            )}
            {inv.can.attachPdf && <Button onClick={() => setDialog('pdf')}>{t('fin.inv.attachPdf')}</Button>}
            {inv.canRecordPayment && (
              <Link to={newReceiptLink(inv)}>
                <Button variant="secondary">{t('fin.inv.recordPayment')}</Button>
              </Link>
            )}
            {inv.status === 'issued' && inv.customerId && (
              <Link to={`/finance/statement?customerId=${inv.customerId}`}>
                <Button variant="secondary">{t('fin.rct.statement.title')}</Button>
              </Link>
            )}
            {inv.can.discard && (
              <Button variant="danger" onClick={() => setDialog('discard')}>
                {t('fin.inv.discard')}
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        {inv.status === 'draft' && <Alert kind="info">{t('fin.inv.draftHint')}</Alert>}
        {inv.status === 'issued' && <Alert kind="info">{t('fin.inv.issuedByProgramHint')}</Alert>}
        {inv.status === 'issued' && !finance && (inv.docType ?? 'invoice') === 'invoice' && <Alert kind={inv.pdfAttachmentId ? 'info' : 'warning'}>{inv.pdfAttachmentId ? t('fin.inv.salesSendHint') : t('fin.inv.noPdfForSales')}</Alert>}
        {!!state?.unmatched?.length && (
          <Alert kind="warning">
            {t('fin.inv.unmatched')}: {state.unmatched.map((m) => `${m.nameAr} (${m.kg.toLocaleString('en-US')} ${t('fin.inv.kg')})`).join(t('common.listSeparator'))}
          </Alert>
        )}
        {inv.status === 'draft' && (inv.source === 'other' || (inv.docType ?? 'invoice') !== 'invoice') && (
          <Alert kind={inv.otherApproval?.decision === 'rejected' ? 'error' : inv.otherApproval ? 'success' : 'warning'}>
            {inv.otherApproval
              ? `${t(`fin.inv.other.${inv.otherApproval.decision}`)} — ${inv.otherApproval.byName ?? ''}${inv.otherApproval.note ? `: ${inv.otherApproval.note}` : ''}`
              : (inv.docType ?? 'invoice') !== 'invoice'
                ? t('fin.note.awaitingHint')
                : t('fin.inv.other.awaitingHint')}
          </Alert>
        )}
        {inv.discarded && (
          <Alert kind="warning">
            {t('fin.inv.discardedOn', { date: formatDateTime(inv.discarded.at) })}: {inv.discarded.reason}
          </Alert>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={t('fin.inv.summary')}>
            <Row label={t('common.status')}>
              <Badge tone={STATUS_TONE[inv.status]}>{inv.statusAr}</Badge>
            </Row>
            <Row label={t('fin.inv.number')}>{inv.number ?? t('fin.inv.noNumberYet')}</Row>
            <Row label={t('fin.inv.externalNumber')}>{inv.externalNumber ?? '—'}</Row>
            <Row label={t('fin.inv.issuer')}>{inv.issuerAr}</Row>
            <Row label={t('fin.inv.kind')}>{t(`sales.invoices.kinds.${inv.kind}`)}</Row>
            <Row label={t('fin.inv.issueDate')}>{inv.issueDateTime ? formatDateTime(inv.issueDateTime) : '—'}</Row>
            <Row label={t('fin.inv.supplyDate')}>{inv.supplyDate ? formatDate(inv.supplyDate) : '—'}</Row>
            <Row label={t('fin.inv.dueDate')}>{inv.dueDate ? formatDate(inv.dueDate) : '—'}</Row>
            {inv.otherReason && <Row label={t('fin.inv.otherReason')}>{inv.otherReason}</Row>}
            {inv.notes && <Row label={t('fin.fields.notes')}>{inv.notes}</Row>}
            <Row label={t('fin.inv.preparedBy')}>{inv.preparedByName || '—'}</Row>
            {inv.issuedByName && <Row label={t('fin.inv.issuedBy')}>{inv.issuedByName}</Row>}
            {inv.ownerName && <Row label={t('fin.inv.owner')}>{inv.ownerName}</Row>}
          </Card>
          <Card title={t('fin.inv.amounts')}>
            <Row label={t('fin.inv.subtotal')}>
              <Money halalas={inv.subtotalHalalas} />
            </Row>
            <Row label={t('fin.inv.vat')}>
              <Money halalas={inv.vatTotalHalalas} />
            </Row>
            <Row label={t('fin.inv.total')}>
              <Money halalas={inv.totalHalalas} strong />
            </Row>
            {inv.prefilled && (
              <Row label={t('fin.inv.prefilledTotal')}>
                <Money halalas={inv.prefilled.totalHalalas} />
              </Row>
            )}
            {typeof inv.sourceRemainingHalalas === 'number' && (
              <Row label={t('fin.inv.sourceRemaining')}>
                <Money halalas={inv.sourceRemainingHalalas} />
              </Row>
            )}
            {inv.difference && <Row label={t('fin.inv.differenceReason')}>{inv.difference.reason}</Row>}
            {inv.status === 'issued' && (
              <>
                <Row label={t('fin.inv.collected')}>
                  <Money halalas={inv.collectedHalalas} />
                </Row>
                {!!inv.creditSettledHalalas && (
                  <Row label={t('fin.inv.creditSettled')}>
                    <Money halalas={inv.creditSettledHalalas} />
                    <span className="block text-xs text-slate-500">{t('fin.inv.creditSettledBy', { notes: [...new Set((inv.adjustments ?? []).map((a) => a.noteNumber).filter(Boolean))].join(' · ') })}</span>
                  </Row>
                )}
                <Row label={t('fin.inv.remaining')}>
                  <Money halalas={inv.remainingHalalas} />
                </Row>
                <Row label={t('fin.inv.collectionState')}>
                  <Badge tone={collectionTone[inv.collectionState as keyof typeof collectionTone]}>{inv.collectionStateAr}</Badge>
                </Row>
              </>
            )}
            {inv.seller?.legalNameAr && <Row label={t('fin.inv.seller')}>{`${inv.seller.legalNameAr}${inv.seller.vatNumber ? ` · ${inv.seller.vatNumber}` : ''}`}</Row>}
          </Card>
        </div>
        {inv.originalInvoiceId && (
          <Card title={t('fin.note.title')}>
            <Row label={t('fin.note.original')}>
              <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/invoices/${inv.originalInvoiceId}`}>
                {inv.originalNumber} — {inv.originalExternalNumber}
              </Link>
            </Row>
            <Row label={t('fin.note.reason')}>{inv.noteReason}</Row>
            {inv.docType === 'credit_note' && inv.status === 'issued' && (
              <>
                <Row label={t('fin.note.creditAvailable')}>
                  <Money halalas={inv.creditAvailableHalalas ?? 0} strong />
                </Row>
                {inv.creditApplications?.map((a, i) => (
                  <Row key={i} label={t('fin.note.appliedTo', { number: a.externalNumber ?? a.number ?? '' })}>
                    <Money halalas={a.amountHalalas} /> <span className="text-xs text-slate-500">{formatDate(a.at)}</span>
                  </Row>
                ))}
                {inv.refund?.requestedHalalas ? (
                  <Row label={t('fin.note.refundState')}>
                    <Money halalas={inv.refund.requestedHalalas} />{' '}
                    <Badge tone={inv.refund.decision === 'rejected' ? 'red' : (inv.refund.paidHalalas ?? 0) >= inv.refund.requestedHalalas ? 'green' : 'amber'}>
                      {inv.refund.decision === 'rejected'
                        ? t('fin.note.refundRejected')
                        : (inv.refund.paidHalalas ?? 0) >= inv.refund.requestedHalalas
                          ? t('fin.note.refundPaid')
                          : inv.refund.decision === 'approved'
                            ? t('fin.note.refundApproved')
                            : t('fin.note.refundAwaiting')}
                    </Badge>
                    {inv.refund.reason && <span className="ms-2 text-xs text-slate-600">{inv.refund.reason}</span>}
                  </Row>
                ) : null}
              </>
            )}
          </Card>
        )}
        {(!!inv.notesOnInvoice?.length || !!inv.adjustments?.length) && (
          <Card title={t('fin.note.onInvoice')}>
            <Table head={[t('fin.inv.number'), t('fin.inv.externalNumber'), t('fin.note.type'), t('fin.note.reason'), t('fin.inv.total'), t('common.status')]}>
              {(inv.notesOnInvoice ?? []).map((n) => (
                <tr key={n._id}>
                  <Td className="tabular">
                    <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/invoices/${n._id}`}>
                      {n.number ?? t('fin.inv.noNumberYet')}
                    </Link>
                  </Td>
                  <Td className="tabular">{n.externalNumber ?? '—'}</Td>
                  <Td>{n.docTypeAr}</Td>
                  <Td className="text-xs">{n.reason}</Td>
                  <Td>
                    <Money halalas={n.totalHalalas} />
                  </Td>
                  <Td>{t(`fin.note.statuses.${n.status}`, { defaultValue: n.status })}</Td>
                </tr>
              ))}
            </Table>
            {!!inv.adjustments?.length && (
              <ul className="mt-3 space-y-1 text-sm">
                {inv.adjustments.map((a, i) => (
                  <li key={i}>
                    {t(`fin.note.adjust.${a.type}`, { number: a.noteNumber ?? '' })}: <Money halalas={a.amountHalalas} /> <span className="text-xs text-slate-500">{formatDate(a.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {inv.can.edit ? <LinesEditor inv={inv} /> : <LinesTable lines={inv.lines} />}
        {inv.payments.length > 0 && (
          <Card title={t('fin.inv.payments')}>
            <Table head={[t('fin.rct.number'), t('fin.inv.paidAt'), t('fin.inv.amount'), t('fin.inv.method'), t('fin.inv.reference')]}>
              {inv.payments.map((p, i) => (
                <tr key={i}>
                  <Td className="tabular text-xs">
                    {p.receiptId && finance ? (
                      <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/receipts/${p.receiptId}`}>
                        {p.receiptNumber}
                      </Link>
                    ) : (
                      (p.receiptNumber ?? '—')
                    )}
                  </Td>
                  <Td className="tabular">{formatDate(p.paidAt)}</Td>
                  <Td>
                    <Money halalas={p.amountHalalas} />
                  </Td>
                  <Td>{p.methodAr}</Td>
                  <Td className="tabular">{p.reference ?? ''}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
        <Card title={t('fin.inv.sendLog')}>
          {!inv.sendLog.length ? (
            <p className="text-sm text-slate-500">{t('fin.inv.notSent')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {inv.sendLog.map((s, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    <span className="tabular">{formatDateTime(s.at)}</span> — <span dir="ltr">{s.to.join(', ')}</span>
                    {s.byName ? ` · ${s.byName}` : ''}
                    {s.note ? ` · ${s.note}` : ''}
                  </span>
                  {s.emailState && <Badge tone={EMAIL_TONE[s.emailState]}>{t(`fin.inv.emailStates.${s.emailState}`)}</Badge>}
                  {s.canConfirm && s.emailMessageId && <ConfirmSentButton invoiceId={inv._id} messageId={s.emailMessageId} />}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {inv.history.length > 0 && (
          <Card title={t('fin.inv.history')}>
            <ol className="space-y-2 text-sm">
              {inv.history.map((h, i) => (
                <li key={i} className="border-s-2 border-slate-200 ps-3">
                  <span className="font-medium">{t(`fin.inv.events.${h.type}`, { defaultValue: h.type })}</span>
                  <span className="ms-2 text-xs text-slate-500">
                    {formatDateTime(h.at)}
                    {h.byName ? ` · ${h.byName}` : ''}
                  </span>
                  {h.note && <p className="text-slate-600">{h.note}</p>}
                </li>
              ))}
            </ol>
          </Card>
        )}
      </div>
      {dialog === 'issue' && <IssueDialog inv={inv} onClose={() => setDialog(null)} />}
      {dialog === 'discard' && <DiscardDialog inv={inv} onClose={() => setDialog(null)} />}
      {dialog === 'decide' && <DecideOtherDialog inv={inv} onClose={() => setDialog(null)} />}
      {dialog === 'send' && <SendDialog inv={inv} onClose={() => setDialog(null)} />}
      {(dialog === 'credit_note' || dialog === 'debit_note') && <NoteDialog inv={inv} docType={dialog} onClose={() => setDialog(null)} />}
      {dialog === 'apply' && <ApplyCreditDialog inv={inv} onClose={() => setDialog(null)} />}
      {dialog === 'refund' && <RefundDialog inv={inv} onClose={() => setDialog(null)} />}
      {dialog === 'pdf' && <AttachPdfDialog inv={inv} onClose={() => setDialog(null)} />}
    </>
  );
}

function LinesTable({ lines }: { lines: Line[] }) {
  const { t } = useTranslation();
  return (
    <Card title={t('fin.inv.lines')}>
      <Table head={[t('fin.inv.description'), t('fin.inv.unit'), t('fin.inv.quantity'), t('fin.inv.unitPrice'), t('fin.inv.lineTotal'), t('fin.inv.vatRate'), t('fin.inv.vat')]}>
        {lines.map((l, i) => (
          <tr key={i}>
            <Td>{l.descriptionAr}</Td>
            <Td>{l.unitAr || <span className="text-red-700">{t('fin.inv.unitMissing')}</span>}</Td>
            <Td className="tabular">{l.quantity.toLocaleString('en-US', { maximumFractionDigits: 3 })}</Td>
            <Td>
              <Money halalas={l.unitPriceHalalas} />
            </Td>
            <Td>
              <Money halalas={l.lineTotalHalalas} />
            </Td>
            <Td className="tabular">{l.vatRateBp / 100}%</Td>
            <Td>
              <Money halalas={l.vatHalalas} />
            </Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

type EditLine = { itemId?: string; productCode?: string; descriptionAr: string; unit: string; quantity: string; unitPriceHalalas: number | null; vatRateBp?: number; opsJobId?: string };
const toEdit = (l: Line): EditLine => ({ itemId: l.itemId, productCode: l.productCode, descriptionAr: l.descriptionAr, unit: l.unit ?? '', quantity: String(l.quantity), unitPriceHalalas: l.unitPriceHalalas, vatRateBp: l.vatRateBp, opsJobId: l.opsJobId });
const fromEdit = (l: EditLine) => ({
  itemId: l.itemId || undefined,
  productCode: l.productCode || undefined,
  descriptionAr: l.descriptionAr,
  unit: l.unit || undefined,
  quantity: Number(l.quantity || 0),
  unitPriceHalalas: l.unitPriceHalalas ?? 0,
  vatRateBp: l.vatRateBp,
  opsJobId: l.opsJobId || undefined,
});

/** The lines of a draft, unit required on each [Q10]; quantities in tons keep three decimals. */
function LinesFields({ lines, onChange }: { lines: EditLine[]; onChange: (next: EditLine[]) => void }) {
  const { t } = useTranslation();
  const setAt = (i: number, patchLine: Partial<EditLine>) => onChange(lines.map((x, j) => (j === i ? { ...x, ...patchLine } : x)));
  return (
    <div className="space-y-2">
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-6">
          <div className="col-span-2">
            <Field label={t('fin.inv.description')}>
              <Input value={l.descriptionAr} onChange={(e) => setAt(i, { descriptionAr: e.target.value })} required />
            </Field>
          </div>
          <Field label={t('fin.inv.unit')} required>
            <Select value={l.unit} onChange={(e) => setAt(i, { unit: e.target.value })} className={l.unit ? undefined : 'border-red-400'}>
              <option value="">—</option>
              {PRICE_UNITS.map((u) => (
                <option key={u} value={u}>
                  {PRICE_UNIT_AR[u as PriceUnit]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('fin.inv.quantity')}>
            <Input dir="ltr" inputMode="decimal" value={l.quantity} onChange={(e) => setAt(i, { quantity: e.target.value })} />
          </Field>
          <Field label={t('fin.inv.unitPrice')}>
            <MoneyInput value={l.unitPriceHalalas} onChange={(v) => setAt(i, { unitPriceHalalas: v })} />
          </Field>
          <div className="flex items-end justify-between gap-2">
            <Money halalas={Math.round(Number(l.quantity || 0) * (l.unitPriceHalalas ?? 0))} />
            {lines.length > 1 && (
              <Button type="button" variant="secondary" onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label={t('fin.inv.removeLine')}>
                ×
              </Button>
            )}
          </div>
        </div>
      ))}
      <Button type="button" variant="secondary" onClick={() => onChange([...lines, { descriptionAr: '', unit: '', quantity: '1', unitPriceHalalas: null }])}>
        {t('fin.inv.addLine')}
      </Button>
    </div>
  );
}

function LinesEditor({ inv }: { inv: InvoiceFile }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [lines, setLines] = useState<EditLine[]>(inv.lines.map(toEdit));
  const [v, setV] = useState({ dueDate: inv.dueDate?.slice(0, 10) ?? '', supplyDate: inv.supplyDate?.slice(0, 10) ?? '', notes: inv.notes ?? '' });
  const [error, setError] = useState<string>();
  const m = useMutation({
    mutationFn: () => patch(`/finance/invoices/${inv._id}`, { lines: lines.map(fromEdit), dueDate: v.dueDate || null, supplyDate: v.supplyDate || null, notes: v.notes }),
    onSuccess: () => {
      setError(undefined);
      toast(t('fin.inv.draftSaved'));
      qc.invalidateQueries({ queryKey: ['finance'] });
    },
    onError: (e) => setError(finError(e)),
  });
  return (
    <Card title={t('fin.inv.lines')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <LinesFields lines={lines} onChange={setLines} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('fin.inv.supplyDate')}>
            <DateInput value={v.supplyDate} onChange={(e) => setV({ ...v, supplyDate: e.target.value })} />
          </Field>
          <Field label={t('fin.inv.dueDate')} hint={t('fin.inv.dueDateHint')}>
            <DateInput value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} />
          </Field>
          <Field label={t('fin.fields.notes')}>
            <Input value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
          </Field>
        </div>
        <FormActions>
          <Button type="submit" loading={m.isPending}>
            {t('fin.inv.saveDraft')}
          </Button>
        </FormActions>
      </form>
    </Card>
  );
}

function useDone(onClose: () => void, message: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return () => {
    qc.invalidateQueries({ queryKey: ['finance'] });
    qc.invalidateQueries({ queryKey: ['sales'] });
    toast(message);
    onClose();
  };
}

/** «إرفاق ملف البرنامج»: an invoice recorded without its PDF takes it later, once (walk point 3). */
function AttachPdfDialog({ inv, onClose }: { inv: InvoiceFile; onClose: () => void }) {
  const { t } = useTranslation();
  const done = useDone(onClose, t('fin.inv.pdfAttached'));
  const [pdf, setPdf] = useState('');
  const [error, setError] = useState<string>();
  const m = useMutation({ mutationFn: () => post(`/finance/invoices/${inv._id}/pdf`, { pdfAttachmentId: pdf }), onSuccess: done, onError: (e) => setError(finError(e)) });
  return (
    <Dialog open onClose={onClose} title={t('fin.inv.attachPdf')}>
      <div className="space-y-3">
        {error && <Alert kind="error">{error}</Alert>}
        <Alert kind="info">{t('fin.inv.attachPdfHint')}</Alert>
        <Field label={t('fin.inv.programPdf')} required>
          <FileUploader onUploaded={(r) => setPdf(r.attachmentId)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button disabled={!pdf} loading={m.isPending} onClick={() => m.mutate()}>
            {t('fin.inv.attachPdf')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/** Recording the invoice the program issued: its number, date-time, due date and PDF [Q1]. */
function IssueDialog({ inv, onClose }: { inv: InvoiceFile; onClose: () => void }) {
  const { t } = useTranslation();
  const done = useDone(onClose, t('fin.inv.issued'));
  const [v, setV] = useState({ externalNumber: '', issueDateTime: '', dueDate: inv.dueDate?.slice(0, 10) ?? '', differenceReason: '' });
  const [pdf, setPdf] = useState('');
  const [error, setError] = useState<string>();
  const differs = !!inv.prefilled && inv.prefilled.totalHalalas !== inv.totalHalalas;
  const m = useMutation({
    mutationFn: () => post(`/finance/invoices/${inv._id}/issue`, { externalNumber: v.externalNumber, issueDateTime: localInputToIso(v.issueDateTime), dueDate: v.dueDate, pdfAttachmentId: pdf || undefined, differenceReason: v.differenceReason || undefined }),
    onSuccess: done,
    onError: (e) => setError(finError(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t('fin.inv.issue')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <Alert kind="info">{t('fin.inv.issueHint')}</Alert>
        <p className="text-sm">
          {t('fin.inv.total')}: <Money halalas={inv.totalHalalas} strong />
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('fin.inv.externalNumber')} required>
            <Input dir="ltr" value={v.externalNumber} onChange={(e) => setV({ ...v, externalNumber: e.target.value })} required />
          </Field>
          <Field label={t('fin.inv.issueDate')} required>
            <Input type="datetime-local" dir="ltr" value={v.issueDateTime} onChange={(e) => setV({ ...v, issueDateTime: e.target.value })} required />
          </Field>
          <Field label={t('fin.inv.dueDate')} required>
            <DateInput value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} required />
          </Field>
          <Field label={t('fin.inv.programPdf')} required hint={t('fin.inv.pdfRequiredHint')}>
            <FileUploader onUploaded={(r) => setPdf(r.attachmentId)} />
          </Field>
        </div>
        {differs && (
          <Field label={t('fin.inv.differenceReason')} required hint={t('fin.inv.differenceHint', { amount: sar(inv.prefilled!.totalHalalas) })}>
            <Input value={v.differenceReason} onChange={(e) => setV({ ...v, differenceReason: e.target.value })} required />
          </Field>
        )}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('fin.inv.issue')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function DiscardDialog({ inv, onClose }: { inv: InvoiceFile; onClose: () => void }) {
  const { t } = useTranslation();
  const done = useDone(onClose, t('fin.inv.discardedToast'));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const m = useMutation({ mutationFn: () => post(`/finance/invoices/${inv._id}/discard`, { reason }), onSuccess: done, onError: (e) => setError(finError(e)) });
  return (
    <Dialog open onClose={onClose} title={t('fin.inv.discard')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <Alert kind="info">{t('fin.inv.discardHint')}</Alert>
        <Field label={t('fin.inv.discardReason')} required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" variant="danger" loading={m.isPending}>
            {t('fin.inv.discard')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

/** «أخرى» — approved by the Finance manager who did not prepare it [Q3; FIN §12]. */
function DecideOtherDialog({ inv, onClose }: { inv: InvoiceFile; onClose: () => void }) {
  const { t } = useTranslation();
  const done = useDone(onClose, t('fin.inv.decided'));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const m = useMutation({ mutationFn: (decision: 'approve' | 'reject') => post(`/finance/invoices/${inv._id}/other-decision`, { decision, note: note || undefined }), onSuccess: done, onError: (e) => setError(finError(e)) });
  return (
    <Dialog open onClose={onClose} title={t('fin.inv.decideOther')}>
      <div className="space-y-3">
        {error && <Alert kind="error">{error}</Alert>}
        {inv.noteReason ? <Row label={t('fin.note.reason')}>{inv.noteReason}</Row> : <Row label={t('fin.inv.otherReason')}>{inv.otherReason}</Row>}
        <Row label={t('fin.inv.total')}>
          <Money halalas={inv.totalHalalas} strong />
        </Row>
        <Field label={t('fin.inv.decisionNote')} hint={t('fin.inv.rejectNeedsNote')}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="danger" loading={m.isPending} disabled={!note.trim()} onClick={() => m.mutate('reject')}>
            {t('fin.inv.reject')}
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate('approve')}>
            {t('fin.inv.approve')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/** «أُرسلت خارج النظام» on one send of the log — its sender only (DECISIONS §20 Q5, §42 Q20). */
function ConfirmSentButton({ invoiceId, messageId, onDone }: { invoiceId: string; messageId: string; onDone?: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => post(`/finance/invoices/${invoiceId}/sends/${messageId}/sent-externally`),
    onSuccess: () => {
      toast(t('fin.inv.markSentDone'));
      qc.invalidateQueries({ queryKey: ['finance'] });
      onDone?.();
    },
    onError: (e) => toast(finError(e), 'error'),
  });
  return (
    <Button variant="secondary" loading={m.isPending} onClick={() => m.mutate()}>
      {t('fin.inv.markSent')}
    </Button>
  );
}

/**
 * «إرسال للعميل» — the program's PDF, composed here as «مسوّدة لم تُرسل» with mailto: until a provider exists [Q11];
 * Finance, the customer's Sales owner and the Sales manager send it (DECISIONS §42 Q18), then confirm it went out (Q20).
 */
function SendDialog({ inv, onClose }: { inv: InvoiceFile; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [sent, setSent] = useState<{ mailto: string; emailState: EmailState; emailMessageId: string }>();
  const [error, setError] = useState<string>();
  const m = useMutation({
    mutationFn: () => post<{ mailto: string; emailState: EmailState; emailMessageId: string }>(`/finance/invoices/${inv._id}/send`, { to: to.split(/[,\s]+/).filter(Boolean), note: note || undefined }),
    onSuccess: (r) => {
      setSent(r);
      qc.invalidateQueries({ queryKey: ['finance'] });
    },
    onError: (e) => setError(finError(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t('fin.inv.send')}>
      {sent ? (
        <div className="space-y-3">
          <Alert kind="success">{t('fin.inv.sendDraftReady')}</Alert>
          {sent.emailState === 'draft_unsent' && <p className="text-sm text-slate-600">{t('fin.inv.sendConfirmHint')}</p>}
          <FormActions>
            <a href={sent.mailto}>
              <Button className="max-md:w-full">{t('fin.inv.openMail')}</Button>
            </a>
            {sent.emailState === 'draft_unsent' && <ConfirmSentButton invoiceId={inv._id} messageId={sent.emailMessageId} onDone={onClose} />}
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
              {t('fin.inv.send')}
            </Button>
          </FormActions>
        </form>
      )}
    </Dialog>
  );
}

/** «أخرى» — an invoice with no source in the system: a customer from the party master, a reason, the lines [Q3]. */
function OtherDraftDialog({ onClose, opsJob }: { onClose: () => void; opsJob?: { id: string; number: string } }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [term, setTerm] = useState('');
  const [q, setQ] = useState('');
  const [party, setParty] = useState<PartyRow | null>(null);
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<EditLine[]>([{ descriptionAr: '', unit: '', quantity: '1', unitPriceHalalas: null }]);
  const [error, setError] = useState<string>();
  const found = useQuery({ queryKey: ['parties', 'search', q], queryFn: () => get<Paged<PartyRow>>(`/parties${qs({ q, role: 'customer', status: 'active', limit: 10 })}`), enabled: !opsJob && q.length >= 2 });
  const m = useMutation({
    mutationFn: () =>
      post<DraftCreated>('/finance/invoices/drafts', opsJob ? { source: 'other', otherReason: reason, opsJobId: opsJob.id } : { source: 'other', otherReason: reason, partyId: party?._id, lines: lines.map(fromEdit) }),
    onSuccess: (d) => nav(`/finance/invoices/${d._id}`, { state: { unmatched: d.unmatchedMaterials } }),
    onError: (e) => setError(finError(e)),
  });
  return (
    <Dialog open onClose={onClose} title={opsJob ? t('fin.inv.otherFromJob', { number: opsJob.number }) : t('fin.inv.newOther')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <Alert kind="info">{opsJob ? t('fin.inv.otherFromJobHint') : t('fin.inv.otherHint')}</Alert>
        {!opsJob &&
          (party ? (
            <Row label={t('fin.inv.customer')}>
              {party.legalNameAr}{' '}
              <Button type="button" variant="secondary" onClick={() => setParty(null)}>
                {t('fin.inv.change')}
              </Button>
            </Row>
          ) : (
            <Field label={t('fin.inv.customer')} required hint={t('fin.inv.partyHint')}>
              <div className="flex gap-2">
                <Input value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), setQ(term.trim()))} />
                <Button type="button" variant="secondary" onClick={() => setQ(term.trim())}>
                  {t('actions.search')}
                </Button>
              </div>
              {found.data && (
                <ul className="mt-2 space-y-1">
                  {found.data.items.map((p) => (
                    <li key={p._id}>
                      <button type="button" className={cx('w-full rounded border border-slate-200 px-3 py-1.5 text-start text-sm hover:border-brand-300', TAP_ROW)} onClick={() => setParty(p)}>
                        {p.legalNameAr}
                      </button>
                    </li>
                  ))}
                  {!found.data.items.length && <li className="text-xs text-slate-500">{t('fin.inv.noParty')}</li>}
                </ul>
              )}
            </Field>
          ))}
        <Field label={t('fin.inv.otherReason')} required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
        </Field>
        {!opsJob && <LinesFields lines={lines} onChange={setLines} />}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending} disabled={!opsJob && !party}>
            {t('fin.inv.prepareDraft')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

// ---- Notes and the customer's credit [FIN §7 ب; DECISIONS §30 Q6, Q7 — F7] ---------------------------------------
/** A credit note starts from the original's lines (lower them, or keep them all to cancel it); a debit note adds lines. */
function NoteDialog({ inv, docType, onClose }: { inv: InvoiceFile; docType: 'credit_note' | 'debit_note'; onClose: () => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const reasons = inv.noteReasons ?? [];
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [lines, setLines] = useState<EditLine[]>(
    docType === 'credit_note'
      ? inv.lines.map((l) => ({ ...toEdit(l), opsJobId: undefined }))
      : [{ descriptionAr: '', unit: '', quantity: '1', unitPriceHalalas: null }],
  );
  const [error, setError] = useState<string>();
  const m = useMutation({
    mutationFn: () => post<InvoiceFile>(`/finance/invoices/${inv._id}/notes`, { docType, reason, details: details || undefined, lines: lines.map(fromEdit) }),
    onSuccess: (d) => nav(`/finance/invoices/${d._id}`),
    onError: (e) => setError(finError(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t(docType === 'credit_note' ? 'fin.note.newCredit' : 'fin.note.newDebit')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <Alert kind="info">{t(docType === 'credit_note' ? 'fin.note.creditHint' : 'fin.note.debitHint')}</Alert>
        <Field label={t('fin.note.reason')} required hint={reasons.length ? undefined : t('fin.note.reasonsEmpty')}>
          {reasons.length ? (
            <Select value={reason} onChange={(e) => setReason(e.target.value)} required>
              <option value="">{t('fin.note.choose')}</option>
              {reasons.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          ) : (
            <Input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
          )}
        </Field>
        <Field label={t('fin.note.details')}>
          <Textarea value={details} onChange={(e) => setDetails(e.target.value)} />
        </Field>
        <LinesFields lines={lines} onChange={setLines} />
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('fin.inv.prepareDraft')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

interface OpenInvoice {
  _id: string;
  number: string;
  externalNumber: string;
  remainingHalalas: number;
}
/** The customer's credit set against another of the customer's issued invoices — never above either side. */
function ApplyCreditDialog({ inv, onClose }: { inv: InvoiceFile; onClose: () => void }) {
  const { t } = useTranslation();
  const done = useDone(onClose, t('fin.note.applied'));
  const open = useQuery({ queryKey: ['finance', 'receipts', 'open', inv.customerId], queryFn: () => get<{ items: OpenInvoice[] }>(`/finance/receipts/open-invoices${qs({ customerId: inv.customerId })}`), enabled: !!inv.customerId });
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const m = useMutation({ mutationFn: () => post(`/finance/invoices/${inv._id}/apply-credit`, { invoiceId, amountHalalas: amount }), onSuccess: done, onError: (e) => setError(finError(e)) });
  const target = open.data?.items.find((o) => o._id === invoiceId);
  return (
    <Dialog open onClose={onClose} title={t('fin.note.applyCredit')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <Row label={t('fin.note.creditAvailable')}>
          <Money halalas={inv.creditAvailableHalalas ?? 0} strong />
        </Row>
        <Field label={t('fin.note.targetInvoice')} required>
          <Select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} required>
            <option value="">{t('fin.note.choose')}</option>
            {(open.data?.items ?? []).map((o) => (
              <option key={o._id} value={o._id}>
                {o.externalNumber} — {o.number} ({sar(o.remainingHalalas)})
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fin.inv.amount')} required hint={target ? t('fin.note.maxHint', { amount: sar(Math.min(target.remainingHalalas, inv.creditAvailableHalalas ?? 0)) }) : undefined}>
          <MoneyInput value={amount} onChange={setAmount} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending} disabled={!invoiceId || !amount}>
            {t('fin.note.applyCredit')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

/** «رد المبلغ» — opens a Finance file approved and paid from the payments ledger like any outgoing payment. */
function RefundDialog({ inv, onClose }: { inv: InvoiceFile; onClose: () => void }) {
  const { t } = useTranslation();
  const done = useDone(onClose, t('fin.note.refundRequested'));
  const [amount, setAmount] = useState<number | null>(inv.creditAvailableHalalas ?? null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const m = useMutation({ mutationFn: () => post(`/finance/invoices/${inv._id}/refund`, { amountHalalas: amount, note: note || undefined }), onSuccess: done, onError: (e) => setError(finError(e)) });
  return (
    <Dialog open onClose={onClose} title={t('fin.note.refund')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <Alert kind="info">{t('fin.note.refundHint')}</Alert>
        <Field label={t('fin.inv.amount')} required hint={t('fin.note.maxHint', { amount: sar(inv.creditAvailableHalalas ?? 0) })}>
          <MoneyInput value={amount} onChange={setAmount} />
        </Field>
        <Field label={t('fin.fields.notes')}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending} disabled={!amount}>
            {t('fin.note.refund')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

// ---- «جاهز للفوترة» ----------------------------------------------------------------------------------------------
export function FinInvoicesReadyPage() {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const kind = sp.get('kind') ?? '';
  const [term, setTerm] = useState('');
  const [error, setError] = useState<string>();
  const [otherFor, setOtherFor] = useState<{ id: string; number: string } | null>(null);
  const list = useQuery({ queryKey: ['finance', 'invoices', 'ready', kind, term], queryFn: () => get<{ items: ReadyRow[]; total: number; counts: Record<string, number> }>(`/finance/invoices/ready${qs({ kind: kind || undefined, q: term || undefined })}`) });
  const draft = useMutation({
    mutationFn: (r: ReadyRow) =>
      post<DraftCreated>(
        '/finance/invoices/drafts',
        r.kind === 'order'
          ? { source: 'order', salesOrderId: r.id, opsJobId: r.opsJob?.id }
          : r.kind === 'contract'
            ? { source: 'contract', contractId: r.id, scheduleEntryIds: r.entryIds }
            : r.kind === 'scrap'
              ? { source: 'scrap', salesRequestId: r.id }
              : { source: 'initiative', initiativeRevenueId: r.id },
      ),
    onSuccess: (d) => nav(`/finance/invoices/${d._id}`, { state: { unmatched: d.unmatchedMaterials } }),
    onError: (e) => setError(finError(e)),
  });
  return (
    <>
      <PageHeader title={t('fin.inv.readyTitle')} subtitle={t('fin.inv.readySubtitle')} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant={!kind ? 'primary' : 'secondary'} aria-pressed={!kind} onClick={() => setSp({}, { replace: true })}>
          {t('fin.inv.allKinds')}
        </Button>
        {INVOICE_READY_KINDS.map((k) => (
          <Button key={k} variant={kind === k ? 'primary' : 'secondary'} aria-pressed={kind === k} onClick={() => setSp({ kind: k }, { replace: true })}>
            {t(`fin.inv.readyKinds.${k}`)} {list.data ? `(${list.data.counts[k] ?? 0})` : ''}
          </Button>
        ))}
        <Input className="max-w-xs" value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t('fin.inv.searchPlaceholder')} aria-label={t('actions.search')} />
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      <Card>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('fin.inv.readyEmpty')} />
        ) : (
          <Table primary={[0, 1, 2, 4]} head={[t('fin.inv.readyKind'), t('fin.inv.sourceNumber'), t('fin.inv.customer'), t('fin.inv.readyDetail'), t('fin.inv.readyAmount'), t('fin.inv.readySince'), t('common.actions')]}>
            {list.data.items.map((r) => (
              <tr key={r.key} className={cx('hover:bg-slate-50', r.billingRequest && 'bg-amber-50')}>
                <Td className="text-xs">{r.kindAr}</Td>
                <Td className="tabular">{r.number}</Td>
                <Td className="font-medium">
                  {r.customerName}
                  {r.ownerName && <span className="block text-xs text-slate-500">{r.ownerName}</span>}
                </Td>
                <Td className="text-xs">
                  {r.detailAr}
                  {r.opsJob && <span className="block text-slate-600">{t('fin.inv.weightsOf', { number: r.opsJob.number, kg: r.opsJob.totalKg.toLocaleString('en-US') })}</span>}
                  {r.billingRequest && (
                    <span className="block text-amber-800">
                      {t('fin.inv.billingRequested', { name: r.billingRequest.byName, at: formatDateTime(r.billingRequest.at) })}
                      {r.billingRequest.note ? ` — ${r.billingRequest.note}` : ''}
                    </span>
                  )}
                </Td>
                <Td>{r.amountHalalas === null ? <span className="text-xs text-slate-500">{t('fin.inv.byLines')}</span> : <Money halalas={r.amountHalalas} />}</Td>
                <Td className="tabular">{r.at ? formatDate(r.at) : '—'}</Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    {r.draftIds.map((d) => (
                      <Link key={d} to={`/finance/invoices/${d}`}>
                        <Button variant="secondary">{t('fin.inv.openDraft')}</Button>
                      </Link>
                    ))}
                    <Button loading={draft.isPending && draft.variables?.key === r.key} onClick={() => (r.kind === 'ops' ? setOtherFor({ id: r.id, number: r.number }) : draft.mutate(r))}>
                      {t('fin.inv.prepareDraft')}
                    </Button>
                  </span>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {otherFor && <OtherDraftDialog opsJob={otherFor} onClose={() => setOtherFor(null)} />}
    </>
  );
}
