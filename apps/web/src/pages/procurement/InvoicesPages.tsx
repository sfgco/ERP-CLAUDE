import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_INVOICE_VIEWS, type PrcInvoiceView, type PrcMatchState } from '@eayni/shared';
import { del, get, post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { MoneyInput } from '../finance/_ui';
import { conflictOf } from '../finance/_data';
import { INVOICE_TONE, SUPPLY_TONE, query, sar, type PrcInvoiceCard, type PrcInvoiceList, type PrcInvoicing } from './_data';
import { Attachments, FilesInput, Row, Sar, type Picked } from './_ui';

/** The owner's walk point 1: a partial delivery invoiced exactly is «مطابق للمستلم — أمر الشراء مفتوح», not a warning. */
const MATCH_TONE: Record<PrcMatchState, 'green' | 'blue' | 'amber' | 'slate'> = { matched: 'green', matched_open: 'blue', unmatched: 'amber', none: 'slate' };

/**
 * «صفحة رفع الفواتير والمستندات للمالية» [PRC §6, §10.5; DECISIONS §31 Q13–Q16]: orders holding accepted goods not yet
 * invoiced, then the invoices by PRC §6's words over Finance's states; on the order page, the match, the invoices, the
 * hand-over form with PRC §6's eight fields, «دفعة مقدمة للمورد» and the supplier's rating.
 */
export function PrcInvoicesPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [view, setView] = useState<PrcInvoiceView>('to_invoice');
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['procurement', 'invoices', view, search], queryFn: () => get<PrcInvoiceList>(`/procurement/invoices${query({ view, q: search || undefined, limit: 100 })}`) });
  return (
    <>
      <PageHeader title={t('prc.invoices.title')} subtitle={t('prc.invoices.subtitle')} />
      <div className="mb-3 flex flex-wrap gap-2">
        {PRC_INVOICE_VIEWS.map((v) => {
          const tab = q.data?.tabs.find((x) => x.view === v);
          return (
            <Button key={v} variant={view === v ? 'primary' : 'secondary'} aria-pressed={view === v} onClick={() => setView(v)}>
              {tab ? `${tab.labelAr} (${tab.count})` : t(`prc.invoices.views.${v}`)}
            </Button>
          );
        })}
      </div>
      <div className="mb-3 max-w-sm">
        <Input placeholder={t('prc.invoices.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : view === 'to_invoice' ? (
        !q.data.orders.length ? (
          <EmptyState title={t('prc.invoices.noPending')} />
        ) : (
          <Table primary={[0, 2, 3, 4, 5]} head={[t('prc.orders.number'), t('prc.orders.source'), t('prc.orders.supplier'), t('prc.invoices.accepted'), t('prc.invoices.invoiced'), t('common.status')]}>
            {q.data.orders.map((o) => (
              <tr key={o._id}>
                <Td>
                  <Link to={o.link} className="font-mono text-brand-700 hover:underline" dir="ltr">
                    {o.number}
                  </Link>
                </Td>
                <Td>
                  <span dir="ltr" className="font-mono">
                    {o.sourceNumber}
                  </span>
                  <div className="text-xs text-slate-500">{o.title}</div>
                </Td>
                <Td>{o.supplierName}</Td>
                <Td>{sar(o.acceptedHalalas)}</Td>
                <Td>{sar(o.invoicedHalalas)}</Td>
                <Td>
                  <Badge tone={o.late ? 'red' : SUPPLY_TONE[o.supplyState]}>{o.displayAr}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        )
      ) : !q.data.invoices.length ? (
        <EmptyState title={t('prc.invoices.empty')} />
      ) : (
        <Table primary={[0, 2, 4, 5]} head={[t('prc.invoices.request'), t('prc.orders.number'), t('prc.orders.supplier'), t('prc.invoices.invoiceNumber'), t('prc.invoices.amount'), t('common.status')]}>
          {q.data.invoices.map((i) => (
            <tr key={i._id}>
              <Td>
                <span dir="ltr" className="font-mono">
                  {i.number}
                </span>
                {i.sentAt && <div className="text-xs text-slate-500">{formatDate(i.sentAt)}</div>}
              </Td>
              <Td>
                <Link to={i.link} className="font-mono text-brand-700 hover:underline" dir="ltr">
                  {i.orderNumber}
                </Link>
                <div className="text-xs text-slate-500" dir="ltr">
                  {i.sourceNumber}
                </div>
              </Td>
              <Td>{i.supplierName}</Td>
              <Td>
                <span dir="ltr">{i.supplierInvoiceNumber}</span>
              </Td>
              <Td>{sar(i.totalHalalas)}</Td>
              <Td>
                <InvoiceBadges i={i} />
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function InvoiceBadges({ i }: { i: PrcInvoiceCard }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap gap-1">
      <Badge tone={INVOICE_TONE[i.prcState]}>{i.prcStateAr}</Badge>
      {i.matchedAtSend === false && <Badge tone="amber">{t('prc.invoices.unmatched')}</Badge>}
      {i.matchStateAtSend === 'matched_open' && <Badge tone="blue">{i.matchAtSendAr}</Badge>}
      {i.payments.some((p) => p.advanceAr && !p.reversed) && <Badge tone="blue">{i.payments.find((p) => p.advanceAr)!.advanceAr}</Badge>}
      {!i.raised && <Badge>{t('prc.invoices.linked')}</Badge>}
    </span>
  );
}

// ---- On the order page ----------------------------------------------------------------------------------------
type Dlg = null | 'raise' | 'link' | 'evaluate' | { send: PrcInvoiceCard } | { answer: PrcInvoiceCard };

export function OrderInvoicesCard({ orderId }: { orderId: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['procurement', 'invoicing', orderId], queryFn: () => get<PrcInvoicing>(`/procurement/orders/${orderId}/invoicing`) });
  const [dlg, setDlg] = useState<Dlg>(null);
  const remove = useInvoicingAction(orderId, () => undefined);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const x = q.data!;
  return (
    <>
      <Card title={t('prc.invoices.cardTitle')}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-600">{t('prc.invoices.match')}</span>
          <Badge tone={MATCH_TONE[x.match.state]}>{x.match.labelAr}</Badge>
        </div>
        <div className="mt-2 grid gap-x-6 sm:grid-cols-3">
          <Row label={t('prc.invoices.ordered')}>
            <Sar halalas={x.match.orderedHalalas} />
          </Row>
          <Row label={t('prc.invoices.accepted')}>
            <Sar halalas={x.match.acceptedHalalas} />
          </Row>
          <Row label={t('prc.invoices.invoiced')}>
            <Sar halalas={x.match.invoicedHalalas} />
          </Row>
        </div>
        {!x.match.matched && (
          <ul className="mt-2 list-disc ps-5 text-sm text-amber-800">
            {x.match.differences.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
        {x.advance && (
          <Alert kind={x.advance.covered ? 'info' : 'warning'}>
            {x.advance.labelAr}: {sar(x.advance.paidHalalas)} {t('common.currency')} — {x.advance.covered ? t('prc.invoices.advanceCovered') : t('prc.invoices.advanceOpen', { amount: sar(x.advance.uncoveredHalalas) })}
          </Alert>
        )}
        {!x.invoices.length ? (
          <p className="mt-3 text-sm text-slate-500">{t('prc.invoices.none')}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {x.invoices.map((i) => (
              <li key={i._id} className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono" dir="ltr">
                      {i.number}
                    </span>
                    <InvoiceBadges i={i} />
                  </span>
                  <strong>
                    {sar(i.totalHalalas)} {t('common.currency')}
                  </strong>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-500">
                  <span>
                    {t('prc.invoices.invoiceNumber')}: <span dir="ltr">{i.supplierInvoiceNumber}</span>
                  </span>
                  {i.invoiceDate && (
                    <span>
                      {t('prc.invoices.invoiceDate')}: {formatDate(i.invoiceDate)}
                    </span>
                  )}
                  {i.receiptSeqs.length > 0 && <span>{t('prc.invoices.coversReceipts', { list: i.receiptSeqs.map((n) => `#${n}`).join(t('common.listSeparator')) })}</span>}
                  {i.paidHalalas > 0 && <span>{t('prc.invoices.paid', { amount: sar(i.paidHalalas) })}</span>}
                </div>
                {i.unmatchedReason && <p className="mt-1 text-slate-700">{t('prc.invoices.reasonShown', { reason: i.unmatchedReason })}</p>}
                {i.notes && <p className="mt-1 text-slate-600">{i.notes}</p>}
                {i.payments
                  .filter((p) => p.advanceAr)
                  .map((p) => (
                    <p key={p.number} className={p.reversed ? 'mt-1 text-slate-400 line-through' : 'mt-1 text-blue-800'}>
                      {p.advanceAr} {p.number}: {sar(p.amountHalalas)} {t('common.currency')} — {p.advanceReason}
                    </p>
                  ))}
                {i.completionAsk && <Alert kind="warning">{t('prc.invoices.financeAsks', { text: i.completionAsk })}</Alert>}
                <div className="mt-2 flex flex-wrap gap-2">
                  {i.invoiceAttachmentId && <Attachments ids={[i.invoiceAttachmentId]} />}
                  {i.state === 'draft' && x.can.send && <Button onClick={() => setDlg({ send: i })}>{t('prc.invoices.send')}</Button>}
                  {i.state === 'draft' && x.can.remove && (
                    <Button variant="secondary" loading={remove.isPending} onClick={() => remove.mutate({ method: 'delete', path: `/procurement/invoices/${i._id}` })}>
                      {t('prc.invoices.removeDraft')}
                    </Button>
                  )}
                  {i.state === 'needs_completion' && x.can.answer && i.raised && <Button onClick={() => setDlg({ answer: i })}>{t('prc.invoices.answer')}</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {remove.isError && <Alert kind="error">{errorMessage(remove.error)}</Alert>}
        {(x.can.raise || x.can.link) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {x.can.raise && <Button onClick={() => setDlg('raise')}>{t('prc.invoices.raise')}</Button>}
            {x.can.link && (
              <Button variant="secondary" onClick={() => setDlg('link')}>
                {t('prc.invoices.link')}
              </Button>
            )}
          </div>
        )}
      </Card>
      <EvaluationCard x={x} onEvaluate={() => setDlg('evaluate')} />
      {dlg === 'raise' && <RaiseDialog x={x} onClose={() => setDlg(null)} />}
      {dlg === 'link' && <LinkDialog x={x} onClose={() => setDlg(null)} />}
      {dlg === 'evaluate' && <EvaluateDialog x={x} onClose={() => setDlg(null)} />}
      {dlg && typeof dlg === 'object' && 'send' in dlg && <SendDialog x={x} i={dlg.send} onClose={() => setDlg(null)} />}
      {dlg && typeof dlg === 'object' && 'answer' in dlg && <AnswerDialog x={x} i={dlg.answer} onClose={() => setDlg(null)} />}
    </>
  );
}

function useInvoicingAction(orderId: string, onClose: () => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ method, path, body }: { method: 'post' | 'delete'; path: string; body?: unknown }) => (method === 'delete' ? del<PrcInvoicing>(path) : post<PrcInvoicing>(path, body)),
    onSuccess: (next) => {
      if (next) qc.setQueryData(['procurement', 'invoicing', orderId], next);
      qc.invalidateQueries({ queryKey: ['procurement'] });
      toast(t('prc.case.done'));
      onClose();
    },
  });
}
function Footer({ pending, onClose, label }: { pending: boolean; onClose: () => void; label?: string }) {
  const { t } = useTranslation();
  return (
    <FormActions>
      <Button type="button" variant="secondary" onClick={onClose}>
        {t('actions.cancel')}
      </Button>
      <Button type="submit" loading={pending}>
        {label ?? t('actions.confirm')}
      </Button>
    </FormActions>
  );
}
function ReceiptsPicker({ x, value, onChange, error }: { x: PrcInvoicing; value: string[]; onChange: (v: string[]) => void; error?: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  if (!x.receipts.length) return <p className="text-sm text-slate-500">{t('prc.invoices.noReceipts')}</p>;
  return (
    <Field label={t('prc.invoices.receipts')} required error={error}>
      <div className="space-y-1">
        {x.receipts.map((r) => (
          <label key={r._id} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={value.includes(r._id)} onChange={(e) => onChange(e.target.checked ? [...value, r._id] : value.filter((v) => v !== r._id))} />
            {t('prc.receipts.receiptN', { n: r.seq })} — {formatDate(r.day)}
            {r.invoiced && <Badge>{t('prc.invoices.alreadyInvoiced')}</Badge>}
          </label>
        ))}
      </div>
    </Field>
  );
}

/** «رفع الفاتورة للمالية» — PRC §6's eight fields: the order and supplier are shown, the rest typed or attached. */
function RaiseDialog({ x, onClose }: { x: PrcInvoicing; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useInvoicingAction(x.order._id, onClose);
  const [number, setNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(riyadhToday());
  const [dueDate, setDueDate] = useState(riyadhToday());
  const [net, setNet] = useState<number | null>(null);
  const [rate, setRate] = useState('15');
  const [file, setFile] = useState<Picked[]>([]);
  const [receipts, setReceipts] = useState<string[]>(x.receipts.filter((r) => !r.invoiced).map((r) => r._id));
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const errors = fieldErrorsFrom(m.error);
  const vat = net == null ? 0 : Math.round((net * Number(rate || 0)) / 100);
  const total = (net ?? 0) + vat;
  return (
    <Dialog open onClose={onClose} title={t('prc.invoices.raise')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({
            method: 'post',
            path: `/procurement/orders/${x.order._id}/invoices`,
            body: {
              supplierInvoiceNumber: number.trim(),
              invoiceDate,
              dueDate,
              netHalalas: net ?? 0,
              vatRateBp: Math.round(Number(rate || 0) * 100),
              vatHalalas: vat,
              totalHalalas: total,
              invoiceAttachmentId: file[0]?.attachmentId,
              receiptIds: receipts,
              ...(notes.trim() ? { notes: notes.trim() } : {}),
              ...(reason.trim() ? { unmatchedReason: reason.trim() } : {}),
            },
          });
        }}
      >
        <Row label={t('prc.invoices.orderNumber')}>
          <span dir="ltr">{x.order.number}</span>
        </Row>
        <Row label={t('prc.orders.supplier')}>{x.order.supplierName}</Row>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('prc.invoices.invoiceNumber')} required error={errors.supplierInvoiceNumber}>
            <Input dir="ltr" value={number} onChange={(e) => setNumber(e.target.value)} />
          </Field>
          <Field label={t('prc.invoices.invoiceDate')} required error={errors.invoiceDate}>
            <DateInput value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </Field>
          <Field label={t('prc.invoices.dueDate')} required error={errors.dueDate}>
            <DateInput value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <Field label={t('prc.invoices.net')} required error={errors.netHalalas}>
            <MoneyInput value={net} onChange={setNet} />
          </Field>
          <Field label={t('prc.invoices.vatRate')} error={errors.vatRateBp}>
            <Input dir="ltr" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
          </Field>
          <Field label={t('prc.invoices.amount')} error={errors.totalHalalas}>
            <span className="text-sm">
              {sar(total)} {t('common.currency')}
            </span>
          </Field>
        </div>
        <Field label={t('prc.invoices.file')} required error={errors.invoiceAttachmentId}>
          <FilesInput files={file} onChange={(f) => setFile(f.slice(-1))} />
        </Field>
        <ReceiptsPicker x={x} value={receipts} onChange={setReceipts} error={errors.receiptIds} />
        <Field label={t('prc.invoices.notes')}>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label={t('prc.invoices.unmatchedReason')} hint={t('prc.invoices.unmatchedHint')} error={errors.unmatchedReason}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} label={t('prc.invoices.prepare')} />
      </form>
    </Dialog>
  );
}

function SendDialog({ x, i, onClose }: { x: PrcInvoicing; i: PrcInvoiceCard; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useInvoicingAction(x.order._id, onClose);
  const [reason, setReason] = useState(i.unmatchedReason);
  const [confirm, setConfirm] = useState('');
  const errors = fieldErrorsFrom(m.error);
  const duplicate = conflictOf<{ kind: string }>(m.error)?.kind === 'duplicate_amount';
  return (
    <Dialog open onClose={onClose} title={t('prc.invoices.sendTitle', { number: i.number })}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({ method: 'post', path: `/procurement/invoices/${i._id}/send`, body: { ...(reason.trim() ? { unmatchedReason: reason.trim() } : {}), ...(confirm.trim() ? { duplicateConfirmReason: confirm.trim() } : {}) } });
        }}
      >
        <p className="text-sm text-slate-600">{t('prc.invoices.sendHint')}</p>
        <Row label={t('prc.invoices.match')}>
          <Badge tone={MATCH_TONE[x.match.state]}>{x.match.labelAr}</Badge>
        </Row>
        {!x.match.matched && (
          <Field label={t('prc.invoices.unmatchedReason')} required error={errors.unmatchedReason}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {duplicate && (
          <Field label={t('prc.invoices.duplicateConfirm')} required>
            <Textarea rows={2} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} label={t('prc.invoices.send')} />
      </form>
    </Dialog>
  );
}

function AnswerDialog({ x, i, onClose }: { x: PrcInvoicing; i: PrcInvoiceCard; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useInvoicingAction(x.order._id, onClose);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Picked[]>([]);
  return (
    <Dialog open onClose={onClose} title={t('prc.invoices.answer')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({ method: 'post', path: `/procurement/invoices/${i._id}/answer`, body: { text: text.trim(), attachments: files.map((f) => ({ attachmentId: f.attachmentId, kind: 'other' })) } });
        }}
      >
        {i.completionAsk && <Alert kind="warning">{i.completionAsk}</Alert>}
        <Field label={t('prc.invoices.answerText')} required>
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Field label={t('prc.invoices.answerFiles')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}

function LinkDialog({ x, onClose }: { x: PrcInvoicing; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useInvoicingAction(x.order._id, onClose);
  const [number, setNumber] = useState('');
  const [receipts, setReceipts] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.invoices.link')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({ method: 'post', path: `/procurement/orders/${x.order._id}/invoices/link`, body: { requestNumber: number.trim(), receiptIds: receipts, ...(reason.trim() ? { unmatchedReason: reason.trim() } : {}) } });
        }}
      >
        <p className="text-sm text-slate-600">{t('prc.invoices.linkHint')}</p>
        <Field label={t('prc.invoices.requestNumber')} required error={errors.requestNumber}>
          <Input dir="ltr" value={number} onChange={(e) => setNumber(e.target.value)} />
        </Field>
        <ReceiptsPicker x={x} value={receipts} onChange={setReceipts} error={errors.receiptIds} />
        <Field label={t('prc.invoices.unmatchedReason')} hint={t('prc.invoices.unmatchedHint')} error={errors.unmatchedReason}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} label={t('prc.invoices.link')} />
      </form>
    </Dialog>
  );
}

// ---- Supplier evaluation (Q16) -------------------------------------------------------------------------------
function EvaluationCard({ x, onEvaluate }: { x: PrcInvoicing; onEvaluate: () => void }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const e = x.evaluation;
  if (!e.done && !e.can) return null;
  return (
    <Card title={t('prc.evaluation.title')}>
      {e.done ? (
        <>
          {e.done.ratings.map((r) => (
            <Row key={r.criterion} label={r.criterion}>
              {t('prc.evaluation.score', { n: r.score })}
            </Row>
          ))}
          {e.done.note && <p className="mt-1 text-sm text-slate-700">{e.done.note}</p>}
          {e.done.recommendStop && <Alert kind="warning">{t('prc.evaluation.stopShown', { reason: e.done.stopReason })}</Alert>}
          <p className="mt-1 text-xs text-slate-500">
            {e.done.byName} · {formatDateTime(e.done.at)}
          </p>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-600">{t('prc.evaluation.hint')}</p>
          <div className="mt-2">
            <Button onClick={onEvaluate}>{t('prc.evaluation.rate')}</Button>
          </div>
        </>
      )}
    </Card>
  );
}

function EvaluateDialog({ x, onClose }: { x: PrcInvoicing; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [scores, setScores] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [stop, setStop] = useState(false);
  const [stopReason, setStopReason] = useState('');
  const m = useMutation({
    mutationFn: (body: unknown) => post(`/procurement/orders/${x.order._id}/evaluation`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procurement'] });
      toast(t('prc.case.done'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.evaluation.rate')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({
            ratings: Object.entries(scores)
              .filter(([, v]) => v)
              .map(([criterion, v]) => ({ criterion, score: Number(v) })),
            ...(note.trim() ? { note: note.trim() } : {}),
            recommendStop: stop,
            ...(stop ? { stopReason: stopReason.trim() } : {}),
          });
        }}
      >
        <p className="text-sm text-slate-600">{t('prc.evaluation.noScore')}</p>
        {x.evaluation.criteria.map((c) => (
          <Field key={c} label={c}>
            <Select value={scores[c] ?? ''} onChange={(e) => setScores({ ...scores, [c]: e.target.value })}>
              <option value="">—</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {t('prc.evaluation.score', { n })}
                </option>
              ))}
            </Select>
          </Field>
        ))}
        {errors.ratings && <p className="text-sm text-red-700">{errors.ratings}</p>}
        <Field label={t('prc.fields.notes')}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={stop} onChange={(e) => setStop(e.target.checked)} />
          {t('prc.evaluation.recommendStop')}
        </label>
        {stop && (
          <Field label={t('prc.evaluation.stopReason')} required hint={t('prc.evaluation.stopHint')} error={errors.stopReason}>
            <Textarea rows={2} value={stopReason} onChange={(e) => setStopReason(e.target.value)} />
          </Field>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}
