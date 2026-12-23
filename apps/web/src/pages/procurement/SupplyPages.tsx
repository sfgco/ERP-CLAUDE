import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_RETURN_REASONS, PRC_RETURN_REASON_AR, PRC_SEND_CHANNELS, PRC_SEND_CHANNEL_AR, PRC_SUPPLY_VIEWS, PRC_SUPPLY_VIEW_AR, type PrcReturnReason, type PrcSupplyView } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { openSignedUrl } from '@/lib/download';
import { riyadhToday } from '@/lib/dates';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { MoneyInput } from '../finance/_ui';
import { SUPPLY_TONE, query, sar, type PrcOrderCard, type PrcOrderDraft, type PrcOrderFull, type PrcOrderLineView } from './_data';
import { Attachments, FilesInput, Row, TAP, type Picked } from './_ui';
import { OrderInvoicesCard } from './InvoicesPages';

/**
 * «صفحة متابعة التوريد والاستلام» [PRC §5, §10.4; DECISIONS §31 Q9–Q12, Q18, Q19]: the orders by supply state and
 * expected day («متأخر» computed), the order page (the document, its versions and sends, the lines with what was
 * received, accepted and returned) and the receipt form — phone-first, like every screen used at a door.
 */

export function PrcSupplyPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [view, setView] = useState<PrcSupplyView>('open');
  const [search, setSearch] = useState('');
  const q = useQuery({
    queryKey: ['procurement', 'supply', view, search],
    queryFn: () => get<{ items: PrcOrderCard[]; total: number; counts: Record<PrcSupplyView, number> }>(`/procurement/supply${query({ view, q: search || undefined, limit: 100 })}`),
  });
  return (
    <>
      <PageHeader title={t('prc.supply.title')} subtitle={t('prc.supply.subtitle')} />
      <div className="mb-3 flex flex-wrap gap-2">
        {PRC_SUPPLY_VIEWS.map((v) => (
          <Button key={v} variant={view === v ? 'primary' : 'secondary'} aria-pressed={view === v} onClick={() => setView(v)}>
            {PRC_SUPPLY_VIEW_AR[v]}
            {q.data ? ` (${q.data.counts[v]})` : ''}
          </Button>
        ))}
      </div>
      <div className="mb-3 max-w-sm">
        <Input placeholder={t('prc.supply.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('prc.supply.empty')} />
      ) : (
        <Table primary={[0, 2, 3, 4, 6]} head={[t('prc.orders.number'), t('prc.orders.source'), t('prc.orders.supplier'), t('prc.orders.total'), t('prc.orders.expected'), t('prc.orders.received'), t('common.status')]}>
          {q.data.items.map((o) => (
            <tr key={o._id}>
              <Td>
                <Link to={o.link} className="font-mono text-brand-700 hover:underline" dir="ltr">
                  {o.number}
                </Link>
                {o.version > 1 && <div className="text-xs text-slate-500">{t('prc.orders.versionN', { n: o.version })}</div>}
              </Td>
              <Td>
                <span dir="ltr" className="font-mono">
                  {o.sourceNumber}
                </span>
                <div className="text-xs text-slate-500">{o.title}</div>
              </Td>
              <Td>{o.supplierName}</Td>
              <Td>
                {sar(o.totalHalalas)} {t('common.currency')}
              </Td>
              <Td>{formatDate(o.expectedDeliveryDate)}</Td>
              <Td>{o.receivedPercent}%</Td>
              <Td>
                <Badge tone={o.late ? 'red' : SUPPLY_TONE[o.supplyState]}>{o.displayAr}</Badge>
                {o.late && <div className="mt-1 text-xs text-slate-500">{o.stateAr}</div>}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

/** The order of a file or a request, once issued — on the inbox file and on the department's request page. */
export function OrderSummaryCard({ order }: { order: PrcOrderCard }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  return (
    <Card title={t('prc.orders.title')}>
      <Row label={t('prc.orders.number')}>
        <Link to={order.link} className={`font-mono text-brand-700 hover:underline ${TAP}`} dir="ltr">
          {order.number}
        </Link>
      </Row>
      <Row label={t('prc.orders.supplier')}>{order.supplierName}</Row>
      <Row label={t('prc.orders.total')}>
        {sar(order.totalHalalas)} {t('common.currency')}
      </Row>
      <Row label={t('prc.orders.expected')}>{formatDate(order.expectedDeliveryDate)}</Row>
      <Row label={t('common.status')}>
        <Badge tone={order.late ? 'red' : SUPPLY_TONE[order.supplyState]}>{order.displayAr}</Badge> <span className="text-xs text-slate-500">{order.receivedPercent}%</span>
      </Row>
    </Card>
  );
}

// ---- The order form: issue and amend --------------------------------------------------------------------------
interface LineForm {
  lineId?: string;
  description: string;
  quantity: string;
  unit: string;
  price: number | null;
  registryType: string;
}
interface OrderForm {
  lines: LineForm[];
  vatRatePercent: string;
  expectedDeliveryDate: string;
  deliveryPlace: string;
  paymentTerms: string;
  notes: string;
}
function bodyOf(f: OrderForm) {
  return {
    lines: f.lines.map((l) => ({ ...(l.lineId ? { lineId: l.lineId } : {}), description: l.description, quantity: Number(l.quantity), unit: l.unit, unitPriceHalalas: l.price ?? 0, registryType: l.registryType || null })),
    vatRatePercent: Number(f.vatRatePercent || 0),
    expectedDeliveryDate: f.expectedDeliveryDate,
    deliveryPlace: f.deliveryPlace,
    ...(f.paymentTerms.trim() ? { paymentTerms: f.paymentTerms.trim() } : {}),
    ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
  };
}
function totalOf(f: OrderForm) {
  const net = f.lines.reduce((s, l) => s + Math.round((Number(l.quantity) || 0) * (l.price ?? 0)), 0);
  return net + Math.round((net * (Number(f.vatRatePercent) || 0)) / 100);
}
function OrderFields({ form, setForm, errors, containerTypes }: { form: OrderForm; setForm: (f: OrderForm) => void; errors: Record<string, string>; containerTypes: string[] }) {
  const { t } = useTranslation();
  const setLine = (i: number, patch: Partial<LineForm>) => setForm({ ...form, lines: form.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  return (
    <div className="space-y-3">
      {form.lines.map((l, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-3">
          <Field label={t('prc.orders.line', { n: i + 1 })} required error={errors[`lines.${i}.description`]}>
            <Input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Field label={t('prc.fields.quantity')} required error={errors[`lines.${i}.quantity`]}>
              <Input dir="ltr" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
            </Field>
            <Field label={t('prc.fields.unit')} required error={errors[`lines.${i}.unit`]}>
              <Input value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} />
            </Field>
            <Field label={t('prc.orders.unitPrice')} required error={errors[`lines.${i}.unitPriceHalalas`]}>
              <MoneyInput value={l.price} onChange={(n) => setLine(i, { price: n })} />
            </Field>
          </div>
          {containerTypes.length > 0 && (
            <Field label={t('prc.orders.registry')} hint={t('prc.orders.registryHint')} error={errors[`lines.${i}.registryType`]}>
              <Select value={l.registryType} onChange={(e) => setLine(i, { registryType: e.target.value })}>
                <option value="">{t('prc.orders.notRegistry')}</option>
                {containerTypes.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {form.lines.length > 1 && !l.lineId && (
            <Button type="button" variant="secondary" onClick={() => setForm({ ...form, lines: form.lines.filter((_, j) => j !== i) })}>
              {t('actions.remove')}
            </Button>
          )}
        </div>
      ))}
      <Button type="button" variant="secondary" onClick={() => setForm({ ...form, lines: [...form.lines, { description: '', quantity: '1', unit: '', price: null, registryType: '' }] })}>
        {t('prc.orders.addLine')}
      </Button>
      {errors.lines && <p className="text-sm text-red-700">{errors.lines}</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Field label={t('prc.orders.vatRate')} error={errors.vatRatePercent}>
          <Input dir="ltr" inputMode="decimal" value={form.vatRatePercent} onChange={(e) => setForm({ ...form, vatRatePercent: e.target.value })} />
        </Field>
        <Field label={t('prc.orders.expected')} required error={errors.expectedDeliveryDate}>
          <DateInput value={form.expectedDeliveryDate} onChange={(e) => setForm({ ...form, expectedDeliveryDate: e.target.value })} />
        </Field>
      </div>
      <Field label={t('prc.orders.place')} required error={errors.deliveryPlace}>
        <Input value={form.deliveryPlace} onChange={(e) => setForm({ ...form, deliveryPlace: e.target.value })} />
      </Field>
      <Field label={t('prc.orders.paymentTerms')} error={errors.paymentTerms}>
        <Input value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} />
      </Field>
      <Field label={t('prc.fields.notes')} error={errors.notes}>
        <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </Field>
      <p className="text-sm text-slate-700">
        {t('prc.orders.totalWithVat')}: <strong>{sar(totalOf(form))}</strong> {t('common.currency')}
      </p>
    </div>
  );
}

/** «إصدار أمر الشراء» from the file: what Finance approved, the supplier party, the lines of the request. */
export function IssueOrderDialog({ type, id, onClose }: { type: string; id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const d = useQuery({ queryKey: ['procurement', 'orderDraft', type, id], queryFn: () => get<PrcOrderDraft>(`/procurement/inbox/${type}/${id}/order-draft`) });
  const [form, setForm] = useState<OrderForm | null>(null);
  if (d.data && !form) setForm({ lines: d.data.lines.map((l) => ({ description: l.description, quantity: String(l.quantity), unit: l.unit, price: null, registryType: '' })), vatRatePercent: '15', expectedDeliveryDate: '', deliveryPlace: '', paymentTerms: '', notes: '' });
  const m = useMutation({
    mutationFn: () => post<PrcOrderFull>(`/procurement/inbox/${type}/${id}/order`, bodyOf(form!)),
    onSuccess: (o) => {
      qc.invalidateQueries({ queryKey: ['procurement'] });
      toast(t('prc.orders.issued'));
      onClose();
      navigate(o.link);
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.orders.issue')}>
      {d.isError ? (
        <QueryError error={d.error} onRetry={() => d.refetch()} />
      ) : !d.data || !form ? (
        <Spinner />
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <Row label={t('prc.orders.supplier')}>{d.data.supplierName || '—'}</Row>
            <Row label={t('prc.orders.approved')}>{d.data.amountHalalas != null ? `${sar(d.data.amountHalalas)} ${t('common.currency')}` : '—'}</Row>
          </div>
          {!d.data.approved && <Alert kind="error">{t('prc.orders.notApproved')}</Alert>}
          {d.data.approved && !d.data.partyId && <Alert kind="error">{t('prc.orders.notParty')}</Alert>}
          <OrderFields form={form} setForm={setForm} errors={errors} containerTypes={d.data.containerTypes} />
          {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
          <FormActions>
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={m.isPending} disabled={!d.data.can}>
              {t('prc.orders.issue')}
            </Button>
          </FormActions>
        </form>
      )}
    </Dialog>
  );
}

// ---- The order page ----------------------------------------------------------------------------------------------
type DialogKind = 'send' | 'start' | 'receive' | 'return' | 'amend' | { confirm: string } | null;
export function PrcOrderPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['procurement', 'order', id], queryFn: () => get<PrcOrderFull>(`/procurement/orders/${id}`) });
  const [dialog, setDialog] = useState<DialogKind>(null);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data!;
  return (
    <>
      <PageHeader
        title={`${t('prc.orders.title')} ${o.number}`}
        subtitle={`${o.sourceAr} — ${o.sourceNumber}`}
        actions={
          <Link to={o.sourceLink} className={`text-sm text-brand-700 hover:underline ${TAP}`}>
            {t('prc.orders.openSource')}
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('prc.orders.supply')}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={o.late ? 'red' : SUPPLY_TONE[o.supplyState]}>{o.displayAr}</Badge>
              {o.late && <span className="text-sm text-slate-500">{o.stateAr}</span>}
              <span className="text-sm text-slate-500">{t('prc.orders.receivedPct', { n: o.receivedPercent })}</span>
            </div>
            {o.cancelReason && <p className="mt-2 text-sm text-slate-600">{o.cancelReason}</p>}
            {o.can.receiveBlockedReason && <p className="mt-2 text-sm text-amber-700">{o.can.receiveBlockedReason}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {o.can.receive && <Button onClick={() => setDialog('receive')}>{t('prc.receipts.record')}</Button>}
              {o.can.start && (
                <Button variant="secondary" onClick={() => setDialog('start')}>
                  {t('prc.orders.start')}
                </Button>
              )}
              {o.can.send && (
                <Button variant="secondary" onClick={() => setDialog('send')}>
                  {t('prc.orders.recordSend')}
                </Button>
              )}
              {o.can.returnGoods && (
                <Button variant="secondary" onClick={() => setDialog('return')}>
                  {t('prc.receipts.return')}
                </Button>
              )}
              {o.can.amend && (
                <Button variant="secondary" onClick={() => setDialog('amend')}>
                  {t('prc.orders.amend')}
                </Button>
              )}
              <Button variant="secondary" onClick={() => openSignedUrl(() => Promise.resolve(`/api/v1/procurement/orders/${o._id}/document`))}>
                {t('prc.orders.document')}
              </Button>
            </div>
          </Card>
          <Card title={t('prc.orders.lines')}>
            <LinesTable lines={o.lines} />
            <div className="mt-2 text-sm text-slate-700">
              {t('prc.orders.net')}: {sar(o.netHalalas)} · {t('prc.orders.vat', { rate: o.vatRatePercent })}: {sar(o.vatHalalas)} · {t('prc.orders.total')}: <strong>{sar(o.totalHalalas)}</strong> {t('common.currency')}
            </div>
          </Card>
          {o.supplyState !== 'cancelled' || o.receipts.length ? <OrderInvoicesCard orderId={o._id} /> : null}
          <Card title={t('prc.receipts.title')}>
            {!o.receipts.length ? (
              <p className="text-sm text-slate-500">{t('prc.receipts.empty')}</p>
            ) : (
              <ol className="space-y-3">
                {o.receipts.map((r) => (
                  <li key={r._id} className="rounded-lg border border-slate-200 p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={r.kind === 'return' ? 'amber' : 'green'}>{r.kind === 'return' ? t('prc.receipts.returnN', { n: r.seq }) : t('prc.receipts.receiptN', { n: r.seq })}</Badge>
                      <span>{formatDate(r.day)}</span>
                      <span className="text-slate-500">{r.recordedByName}</span>
                      {r.via === 'operations' && <Badge tone="blue">{t('prc.receipts.viaOps')}</Badge>}
                    </div>
                    {r.reasonAr && (
                      <p className="mt-1">
                        {r.reasonAr}
                        {r.reasonNote ? ` — ${r.reasonNote}` : ''}
                      </p>
                    )}
                    <ul className="mt-1 text-slate-700">
                      {r.lines.map((l) => (
                        <li key={l.lineId}>
                          {l.description}: {r.kind === 'return' ? t('prc.receipts.returnedQty', { n: l.returned, unit: l.unit }) : t('prc.receipts.receivedQty', { received: l.received, accepted: l.accepted, rejected: l.rejected, unit: l.unit })}
                        </li>
                      ))}
                    </ul>
                    {r.notes && <p className="mt-1 whitespace-pre-wrap text-slate-600">{r.notes}</p>}
                    <div className="mt-2">
                      <Attachments ids={[...r.documentAttachmentIds, ...r.photoIds]} />
                    </div>
                    {r.kind === 'receipt' && (
                      <div className="mt-2">
                        {r.confirmation ? (
                          <span className="text-green-700">{t('prc.receipts.confirmedBy', { name: r.confirmation.byName, at: formatDateTime(r.confirmation.at) })}</span>
                        ) : o.confirmsOnSource ? (
                          <span className="text-slate-500">{t('prc.receipts.confirmOnTicket')}</span>
                        ) : r.canConfirm ? (
                          <Button onClick={() => setDialog({ confirm: r._id })}>{t('prc.receipts.confirm')}</Button>
                        ) : (
                          <span className="text-slate-500">{t('prc.receipts.awaitingConfirm')}</span>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('prc.orders.supplier')}>
            <Row label={t('prc.suppliers.name')}>{o.supplier.legalNameAr}</Row>
            {o.supplier.crNumber && <Row label={t('prc.suppliers.cr')}>{o.supplier.crNumber}</Row>}
            {o.supplier.vatNumber && <Row label={t('prc.suppliers.vat')}>{o.supplier.vatNumber}</Row>}
            {o.supplier.nationalAddress && <Row label={t('prc.suppliers.address')}>{o.supplier.nationalAddress}</Row>}
          </Card>
          <Card title={t('prc.orders.terms')}>
            <Row label={t('prc.orders.approved')}>
              {sar(o.approvedHalalas)} {t('common.currency')}
            </Row>
            <Row label={t('prc.orders.expected')}>{formatDate(o.expectedDeliveryDate)}</Row>
            <Row label={t('prc.orders.place')}>{o.deliveryPlace}</Row>
            {o.paymentTerms && <Row label={t('prc.orders.paymentTerms')}>{o.paymentTerms}</Row>}
            <Row label={t('prc.orders.issuedBy')}>{`${o.issuedByName} — ${formatDateTime(o.issuedAt)}`}</Row>
            {o.buyerName && <Row label={t('prc.fields.buyer')}>{o.buyerName}</Row>}
            {o.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{o.notes}</p>}
          </Card>
          <Card title={t('prc.orders.versions')}>
            <ol className="space-y-2 text-sm">
              {o.versions.map((v) => (
                <li key={v.version} className="border-s-2 border-slate-200 ps-3">
                  <div>
                    {t('prc.orders.versionN', { n: v.version })} — {sar(v.totalHalalas)} {t('common.currency')} — {formatDate(v.expectedDeliveryDate)}
                  </div>
                  <div className="text-xs text-slate-500">
                    {v.byName} · {formatDateTime(v.at)}
                  </div>
                  {v.reason && <div className="text-slate-600">{v.reason}</div>}
                </li>
              ))}
            </ol>
          </Card>
          <Card title={t('prc.orders.sends')}>
            {!o.sends.length ? (
              <p className="text-sm text-slate-500">{t('prc.orders.noSends')}</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {o.sends.map((s, i) => (
                  <li key={i} className="border-s-2 border-slate-200 ps-3">
                    <div>
                      {s.channelAr}
                      {s.to ? ` — ${s.to}` : ''} · {t('prc.orders.versionN', { n: s.version })}
                    </div>
                    <div className="text-xs text-slate-500">
                      {s.byName} · {formatDateTime(s.at)} · {t('prc.quotes.sentOutside')}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
      {dialog === 'send' && <SendDialog o={o} onClose={() => setDialog(null)} />}
      {dialog === 'start' && <SimpleDialog o={o} path="start" title={t('prc.orders.start')} onClose={() => setDialog(null)} />}
      {dialog === 'receive' && <ReceiptDialog o={o} onClose={() => setDialog(null)} />}
      {dialog === 'return' && <ReturnDialog o={o} onClose={() => setDialog(null)} />}
      {dialog === 'amend' && <AmendDialog o={o} onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && <SimpleDialog o={o} path={`receipts/${dialog.confirm}/confirm`} title={t('prc.receipts.confirm')} onClose={() => setDialog(null)} />}
    </>
  );
}

function LinesTable({ lines }: { lines: PrcOrderLineView[] }) {
  const { t } = useTranslation();
  return (
    <Table primary={[0, 1, 3, 5]} head={[t('prc.orders.item'), t('prc.fields.quantity'), t('prc.orders.unitPrice'), t('prc.orders.receivedCol'), t('prc.orders.returnedCol'), t('prc.orders.remaining')]}>
      {lines.map((l) => (
        <tr key={l._id}>
          <Td>
            {l.description}
            {l.registryType && (
              <div className="mt-1">
                <Badge tone="blue">{t('prc.orders.registryBadge', { type: l.registryType })}</Badge>
              </div>
            )}
          </Td>
          <Td>
            {l.quantity} {l.unit}
          </Td>
          <Td>{sar(l.unitPriceHalalas)}</Td>
          <Td>
            {l.accepted}
            {l.rejected > 0 && <div className="text-xs text-red-700">{t('prc.receipts.rejectedN', { n: l.rejected })}</div>}
          </Td>
          <Td>{l.returned}</Td>
          <Td>{l.remaining}</Td>
        </tr>
      ))}
    </Table>
  );
}

function useOrderAction(o: PrcOrderFull, path: string, onClose: () => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (body: unknown) => post<PrcOrderFull>(`/procurement/orders/${o._id}/${path}`, body),
    onSuccess: (next) => {
      qc.setQueryData(['procurement', 'order', o._id], next);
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

function SimpleDialog({ o, path, title, onClose }: { o: PrcOrderFull; path: string; title: string; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useOrderAction(o, path, onClose);
  const [note, setNote] = useState('');
  return (
    <Dialog open onClose={onClose} title={title}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate(note.trim() ? { note: note.trim() } : {});
        }}
      >
        <Field label={t('prc.fields.notes')}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}

function SendDialog({ o, onClose }: { o: PrcOrderFull; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useOrderAction(o, 'sends', onClose);
  const [channel, setChannel] = useState<(typeof PRC_SEND_CHANNELS)[number]>('email');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  return (
    <Dialog open onClose={onClose} title={t('prc.orders.recordSend')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({ channel, ...(to.trim() ? { to: to.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
        }}
      >
        <p className="text-sm text-slate-600">{t('prc.quotes.sentOutsideHint')}</p>
        <Field label={t('prc.quotes.channel')}>
          <Select value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
            {PRC_SEND_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {PRC_SEND_CHANNEL_AR[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('prc.quotes.sentTo')}>
          <Input value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('prc.fields.notes')}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** «محضر الاستلام» — phone-first: per line what came and what was refused at the door, the document, photos. */
function ReceiptDialog({ o, onClose }: { o: PrcOrderFull; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useOrderAction(o, 'receipts', onClose);
  const open = o.lines.filter((l) => !l.registryType && l.remaining > 0);
  const [day, setDay] = useState(riyadhToday());
  const [qty, setQty] = useState<Record<string, { received: string; rejected: string }>>(Object.fromEntries(open.map((l) => [l._id, { received: String(l.remaining), rejected: '0' }])));
  const [docs, setDocs] = useState<Picked[]>([]);
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [notes, setNotes] = useState('');
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.receipts.record')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({
            receivedAt: day,
            lines: open.map((l) => ({ lineId: l._id, received: Number(qty[l._id]?.received || 0), rejected: Number(qty[l._id]?.rejected || 0) })),
            documentAttachmentIds: docs.map((d) => d.attachmentId),
            ...(photos.length ? { photoIds: photos.map((p) => p.attachmentId) } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          });
        }}
      >
        <Field label={t('prc.receipts.day')} required error={errors.receivedAt}>
          <DateInput value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        {open.map((l, i) => (
          <div key={l._id} className="rounded-lg border border-slate-200 p-3">
            <p className="mb-2 text-sm font-medium">
              {l.description} — {t('prc.orders.remainingN', { n: l.remaining, unit: l.unit })}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('prc.receipts.received')} error={errors[`lines.${i}.received`]}>
                <Input dir="ltr" inputMode="decimal" value={qty[l._id]?.received ?? ''} onChange={(e) => setQty({ ...qty, [l._id]: { ...qty[l._id]!, received: e.target.value } })} />
              </Field>
              <Field label={t('prc.receipts.rejected')} error={errors[`lines.${i}.rejected`]}>
                <Input dir="ltr" inputMode="decimal" value={qty[l._id]?.rejected ?? ''} onChange={(e) => setQty({ ...qty, [l._id]: { ...qty[l._id]!, rejected: e.target.value } })} />
              </Field>
            </div>
          </div>
        ))}
        {errors.lines && <p className="text-sm text-red-700">{errors.lines}</p>}
        <Field label={t('prc.receipts.document')} required error={errors.documentAttachmentIds}>
          <FilesInput files={docs} onChange={setDocs} />
        </Field>
        <Field label={t('prc.receipts.photos')}>
          <FilesInput files={photos} onChange={setPhotos} />
        </Field>
        <Field label={t('prc.receipts.notes')}>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}

function ReturnDialog({ o, onClose }: { o: PrcOrderFull; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useOrderAction(o, 'returns', onClose);
  const held = o.lines.filter((l) => l.net > 0);
  const [day, setDay] = useState(riyadhToday());
  const [reason, setReason] = useState<PrcReturnReason>('defective');
  const [reasonNote, setReasonNote] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [docs, setDocs] = useState<Picked[]>([]);
  const [photos, setPhotos] = useState<Picked[]>([]);
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.receipts.return')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({
            returnedAt: day,
            reason,
            ...(reasonNote.trim() ? { reasonNote: reasonNote.trim() } : {}),
            lines: held.filter((l) => Number(qty[l._id] || 0) > 0).map((l) => ({ lineId: l._id, quantity: Number(qty[l._id]) })),
            documentAttachmentIds: docs.map((d) => d.attachmentId),
            ...(photos.length ? { photoIds: photos.map((p) => p.attachmentId) } : {}),
          });
        }}
      >
        <Field label={t('prc.receipts.returnDay')} required error={errors.returnedAt}>
          <DateInput value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label={t('prc.receipts.reason')} required>
          <Select value={reason} onChange={(e) => setReason(e.target.value as PrcReturnReason)}>
            {PRC_RETURN_REASONS.map((r) => (
              <option key={r} value={r}>
                {PRC_RETURN_REASON_AR[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('prc.receipts.reasonNote')} required={reason === 'other'} error={errors.reasonNote}>
          <Input value={reasonNote} onChange={(e) => setReasonNote(e.target.value)} />
        </Field>
        {held.map((l, i) => (
          <Field key={l._id} label={`${l.description} — ${t('prc.receipts.heldN', { n: l.net, unit: l.unit })}`} error={errors[`lines.${i}.quantity`]}>
            <Input dir="ltr" inputMode="decimal" value={qty[l._id] ?? ''} onChange={(e) => setQty({ ...qty, [l._id]: e.target.value })} />
          </Field>
        ))}
        {errors.lines && <p className="text-sm text-red-700">{errors.lines}</p>}
        <Field label={t('prc.receipts.returnDocument')} required error={errors.documentAttachmentIds}>
          <FilesInput files={docs} onChange={setDocs} />
        </Field>
        <Field label={t('prc.receipts.photos')}>
          <FilesInput files={photos} onChange={setPhotos} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** «تعديل أمر الشراء»: a new version with its reason; never above what Finance approved. */
function AmendDialog({ o, onClose }: { o: PrcOrderFull; onClose: () => void }) {
  const { t } = useTranslation();
  const m = useOrderAction(o, 'amend', onClose);
  const [form, setForm] = useState<OrderForm>({
    lines: o.lines.map((l) => ({ lineId: l._id, description: l.description, quantity: String(l.quantity), unit: l.unit, price: l.unitPriceHalalas, registryType: l.registryType ?? '' })),
    vatRatePercent: String(o.vatRatePercent),
    expectedDeliveryDate: o.expectedDeliveryDate,
    deliveryPlace: o.deliveryPlace,
    paymentTerms: o.paymentTerms,
    notes: o.notes,
  });
  const [reason, setReason] = useState('');
  const errors = fieldErrorsFrom(m.error);
  const types = [...new Set(o.lines.map((l) => l.registryType).filter(Boolean) as string[])];
  return (
    <Dialog open onClose={onClose} title={t('prc.orders.amend')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({ ...bodyOf(form), reason: reason.trim() });
        }}
      >
        <p className="text-sm text-slate-600">{t('prc.orders.amendHint', { amount: sar(o.approvedHalalas) })}</p>
        <OrderFields form={form} setForm={setForm} errors={errors} containerTypes={types} />
        <Field label={t('prc.orders.amendReason')} required error={errors.reason}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Footer pending={m.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}
