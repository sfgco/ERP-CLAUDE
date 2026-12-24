import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { RequestHolder, RequestRoute } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  FormActions,
  Spinner,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { sar } from '../hr/_data';
import { RouteStrip } from './requests/RouteStrip';
import {
  QuoteLinesPicker,
  emptyLine,
  linesPayload,
  type LineDraft,
  type Preview,
} from './pricing/QuotesPage';
import { QuoteLinesTable } from './pricing/QuoteLinesTable';
import { DiscountReasonField } from './pricing/DiscountApprovalBlock';
import { needsDiscountReason } from './pricing/_discount';
import { TAP_BLOCK } from './_mobile';

type Billing = { at: string; byName: string; note: string } | null;
export type CustomerCodeKind = 'quote' | 'contract' | 'certificate' | 'sus_certificate';
/** One official code of the customer's documents, as «سجل الترميز» holds it [DECISIONS §52 ح]. */
export interface CustomerCode {
  code: string;
  kind: CustomerCodeKind;
  typeAr: string;
  classification: string;
  classificationAr: string;
  documentId: string;
  recordNumber: string;
  link: string;
  issuedAt: string;
  state: 'approved' | 'superseded' | 'cancelled';
  stateAr: string;
  amendsCode: string | null;
  amendedBy: string | null;
  cancelledAt: string | null;
  cancelReason: string;
}
/** A document of the customer still before its final approval: its own state, no code yet. */
export interface CustomerCodePending {
  kind: 'quote' | 'contract';
  documentId: string;
  recordNumber: string;
  version: number;
  link: string;
  state: string;
  stateAr: string;
}
export interface CustomerDocs {
  codes: CustomerCode[] | null;
  codesPending: CustomerCodePending[] | null;
  contractState: string | null;
  contracts:
    | {
        _id: string;
        number: string;
        code: string | null;
        contractType: string | null;
        state: string;
        stateAr: string;
        startDate: string;
        endDate: string;
        daysLeft: number;
      }[]
    | null;
  quotes:
    | {
        _id: string;
        number: string;
        code: string | null;
        version: number;
        state: string;
        stateAr: string;
        totalHalalas: number;
        validUntil: string | null;
        directSale: boolean;
      }[]
    | null;
  requests:
    | {
        _id: string;
        number: string;
        typeAr: string;
        state: string;
        stateAr: string;
        holder: RequestHolder;
        route: RequestRoute | null;
      }[]
    | null;
  orders:
    | {
        _id: string;
        number: string;
        quoteId: string;
        state: string;
        totalHalalas: number;
        invoicedHalalas: number;
        remainingHalalas: number;
        billingRequest: Billing;
        canRequestBilling: boolean;
      }[]
    | null;
  contractsToBill: { _id: string; number: string; entries: number; billingRequest: Billing }[] | null;
  invoices:
    | {
        _id: string;
        number: string | null;
        externalNumber: string | null;
        issueDateTime: string | null;
        dueDate: string | null;
        totalHalalas: number;
        collectedHalalas: number;
        remainingHalalas: number;
        collectionState: string;
        collectionStateAr: string;
      }[]
    | null;
  canDirectSale: boolean;
}
export const useCustomerDocuments = (id: string) =>
  useQuery({
    queryKey: ['sales', 'customer-documents', id],
    queryFn: () => get<CustomerDocs>(`/sales/customers/${id}/documents`),
    enabled: !!id,
  });

const collectionTone: Record<string, 'green' | 'amber' | 'red' | 'slate'> = {
  collected: 'green',
  partially_collected: 'amber',
  overdue: 'red',
  due: 'slate',
};
const contractTone: Record<string, 'green' | 'amber' | 'red' | 'slate'> = {
  active: 'green',
  expiring: 'amber',
  expired: 'red',
  terminated: 'red',
  draft: 'slate',
  renewed: 'slate',
};

/**
 * «العقود والمستندات» on the customer file [SAL §4, §6.3; DECISIONS §42 Q13, Q16]: contracts with their state, period
 * and days left; quotes; requests with «مسار الطلب»; orders; invoices with their collection state, read-only from
 * Finance. Every row opens its own page — one record, nothing copied into the file.
 */
export function CustomerDocumentsTab({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useCustomerDocuments(customerId);
  if (q.isLoading) return <Spinner />;
  if (!q.data) return null;
  const d = q.data;
  const section = <T,>(title: string, rows: T[] | null, render: (rows: T[]) => ReactNode) => (
    <Card title={title}>
      {rows === null ? (
        <p className="text-sm text-slate-500">{t('sales.customers.docs.noAccess')}</p>
      ) : !rows.length ? (
        <EmptyState title={t('sales.customers.docs.empty')} />
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">{render(rows)}</ul>
      )}
    </Card>
  );
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <div className="lg:col-span-2">
        <CustomerCodesSection codes={d.codes} pending={d.codesPending} />
      </div>
      {section(t('sales.customers.docs.contracts'), d.contracts, (rows) =>
        rows.map((c) => (
          <li key={c._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <Link to={`/sales/contracts/${c._id}`} className={`hover:underline ${TAP_BLOCK}`}>
              <span dir="ltr" className="tabular text-xs text-slate-500">
                {c.code ?? c.number}
              </span>{' '}
              <span className="font-medium">{c.contractType ?? t('sales.customers.docs.contracts')}</span>
              <span className="block text-xs text-slate-500">
                {t('sales.customers.docs.period')}: {formatDate(c.startDate)} – {formatDate(c.endDate)}
              </span>
            </Link>
            <span className="flex items-center gap-2 text-xs">
              {['active', 'expiring'].includes(c.state) && (
                <span className="tabular text-slate-600">
                  {c.daysLeft > 0
                    ? t('sales.customers.docs.daysLeft', { count: c.daysLeft })
                    : t('sales.customers.docs.ended')}
                </span>
              )}
              <Badge tone={contractTone[c.state] ?? 'slate'}>{c.stateAr}</Badge>
            </span>
          </li>
        )),
      )}
      {section(t('sales.customers.docs.quotes'), d.quotes, (rows) =>
        rows.map((x) => (
          <li key={x._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <Link to={`/sales/quotes/${x._id}`} className={`hover:underline ${TAP_BLOCK}`}>
              <span dir="ltr" className="tabular text-xs text-slate-500">
                {x.code ?? x.number}
              </span>
              {x.version > 1 && <span className="text-xs text-slate-500"> v{x.version}</span>}{' '}
              {x.directSale && <Badge tone="brand">{t('sales.customers.docs.directSale')}</Badge>}
            </Link>
            <span className="flex items-center gap-2">
              <span className="tabular text-xs">{sar(x.totalHalalas)}</span>
              <Badge tone="slate">{x.stateAr}</Badge>
            </span>
          </li>
        )),
      )}
      {section(t('sales.customers.docs.requests'), d.requests, (rows) =>
        rows.map((r) => (
          <li key={r._id} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link to={`/sales/requests/${r._id}`} className={`hover:underline ${TAP_BLOCK}`}>
                <span className="tabular text-xs text-slate-500">{r.number}</span>{' '}
                <span className="font-medium">{r.typeAr}</span>
              </Link>
              <Badge tone="slate">{r.stateAr}</Badge>
            </div>
            {r.route && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">{t('sales.customers.docs.route')}:</span>
                <RouteStrip route={r.route} compact />
              </div>
            )}
          </li>
        )),
      )}
      {section(t('sales.customers.docs.orders'), d.orders, (rows) =>
        rows.map((o) => (
          <li key={o._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <Link to={`/sales/quotes/${o.quoteId}`} className={`hover:underline ${TAP_BLOCK}`}>
              <span className="tabular text-xs text-slate-500">{o.number}</span>{' '}
              <span className="text-xs">{t(`sales.orderStates.${o.state}`, { defaultValue: o.state })}</span>
              {o.billingRequest && (
                <span className="block text-xs text-amber-800">
                  {t('sales.billing.requested', { name: o.billingRequest.byName })}
                </span>
              )}
            </Link>
            <span className="tabular text-xs">
              {sar(o.totalHalalas)}
              {o.invoicedHalalas > 0 && (
                <span className="block text-slate-500">
                  {t('sales.customers.docs.invoiced')}: {sar(o.invoicedHalalas)}
                </span>
              )}
            </span>
          </li>
        )),
      )}
      <div className="lg:col-span-2">
        {section(t('sales.customers.docs.invoices'), d.invoices, (rows) =>
          rows.map((i) => (
            <li key={i._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link to={`/finance/invoices/${i._id}`} className={`hover:underline ${TAP_BLOCK}`}>
                <span className="tabular text-xs text-slate-500">
                  {t('sales.customers.docs.invoiceNumber')}: {i.externalNumber ?? i.number ?? '—'}
                </span>
                <span className="block text-xs text-slate-500">
                  {i.issueDateTime ? formatDate(i.issueDateTime) : '—'}
                  {i.dueDate && ` · ${t('sales.customers.docs.dueDate')}: ${formatDate(i.dueDate)}`}
                </span>
              </Link>
              <span className="flex flex-wrap items-center gap-3 text-xs">
                <span className="tabular">{sar(i.totalHalalas)}</span>
                <span className="tabular text-slate-600">
                  {t('sales.customers.docs.collected')}: {sar(i.collectedHalalas)}
                </span>
                <span className="tabular text-slate-600">
                  {t('sales.customers.docs.remaining')}: {sar(i.remainingHalalas)}
                </span>
                <Badge tone={collectionTone[i.collectionState] ?? 'slate'}>{i.collectionStateAr}</Badge>
              </span>
            </li>
          )),
        )}
        {d.invoices && (
          <p className="mt-1 text-xs text-slate-500">{t('sales.customers.docs.invoicesReadOnly')}</p>
        )}
      </div>
    </div>
  );
}

const codeTone: Record<CustomerCode['state'], 'green' | 'slate' | 'red'> = {
  approved: 'green',
  superseded: 'slate',
  cancelled: 'red',
};

/**
 * The customer's documents and their codes [DECISIONS §52 ح; POL-ADM-001]: every official code of the customer's
 * documents with its state, as the coding register holds it, and the documents still before their final approval with
 * their own state and no code. The server lists only the documents the reader may open on their own lists, so every
 * row opens its page; no amount, discount or note is in a row.
 */
export function CustomerCodesSection({
  codes,
  pending,
}: {
  codes: CustomerCode[] | null;
  pending: CustomerCodePending[] | null;
}) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const waiting = pending ?? [];
  const k = 'sales.customers.docs.customerCodes';
  return (
    <Card title={t(`${k}.title`)}>
      {codes === null ? (
        <p className="text-sm text-slate-500">{t('sales.customers.docs.noAccess')}</p>
      ) : !codes.length && !waiting.length ? (
        <EmptyState title={t(`${k}.empty`)} />
      ) : (
        <>
          <p className="mb-2 text-xs text-slate-500">{t(`${k}.hint`)}</p>
          <ul className="divide-y divide-slate-100 text-sm" data-testid="customer-codes">
            {waiting.map((p) => (
              <li
                key={`${p.kind}-${p.documentId}`}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <Link to={p.link} className={`hover:underline ${TAP_BLOCK}`}>
                  <span className="text-xs text-amber-700">{t(`${k}.awaiting`)}</span>
                  <span className="block font-medium">{t(`${k}.kinds.${p.kind}`)}</span>
                  <span className="tabular block text-xs text-slate-500">
                    {t('sales.coding.internalRef', { number: p.recordNumber })}
                    {p.version > 1 && ` · v${p.version}`}
                  </span>
                </Link>
                <Badge tone="amber">{p.stateAr}</Badge>
              </li>
            ))}
            {codes.map((c) => (
              <li key={c.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link to={c.link} className={`hover:underline ${TAP_BLOCK}`}>
                  <span dir="ltr" className="tabular break-all font-medium text-slate-800">
                    {c.code}
                  </span>
                  <span className="block text-xs">
                    {t(`${k}.kinds.${c.kind}`)}
                    {c.classificationAr && ` · ${c.classificationAr}`}
                  </span>
                  <span className="tabular block text-xs text-slate-500">
                    {t('sales.coding.internalRef', { number: c.recordNumber })} · {t(`${k}.issuedAt`)}:{' '}
                    {formatDate(c.issuedAt)}
                  </span>
                  {c.amendsCode && (
                    <span className="block text-xs text-slate-500">
                      {t(`${k}.amends`, { code: c.amendsCode })}
                    </span>
                  )}
                  {c.amendedBy && (
                    <span className="block text-xs text-slate-500">
                      {t(`${k}.amendedBy`, { code: c.amendedBy })}
                    </span>
                  )}
                  {c.state === 'cancelled' && c.cancelReason && (
                    <span className="block text-xs text-red-700">
                      {t(`${k}.cancelReason`, { reason: c.cancelReason })}
                    </span>
                  )}
                </Link>
                <Badge tone={codeTone[c.state] ?? 'slate'}>{c.stateAr}</Badge>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/**
 * «طلب فوترة» on the customer file, one press [DECISIONS §42 Q15, Q17; FIN §7]: the customer's orders and contracts
 * that are ready, each sent as the order or contract page sends it; when nothing is ready, the direct sale from the
 * price list. Finance issues the invoice — Sales issues nothing and types no amount.
 */
export function BillingDialog({
  customerId,
  customerName,
  onClose,
}: {
  customerId: string;
  customerName: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useCustomerDocuments(customerId);
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  // DECISIONS §52 أ: a discount carries its reason and waits for the executive.
  const [discountReason, setDiscountReason] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string>();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['sales'] });
    qc.invalidateQueries({ queryKey: ['crm'] });
  };
  const ask = useMutation({
    mutationFn: (x: { kind: 'order' | 'contract'; id: string }) =>
      post(
        x.kind === 'order'
          ? `/sales/quotes/orders/${x.id}/billing-request`
          : `/sales/contracts/${x.id}/billing-request`,
        note.trim() ? { note: note.trim() } : {},
      ),
    onSuccess: () => {
      refresh();
      toast(t('sales.billing.sent'));
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const doPreview = useMutation({
    mutationFn: () => post<Preview>('/sales/quotes/preview', { lines: linesPayload(lines) }),
    onSuccess: (p) => {
      setPreview(p);
      setError(undefined);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const sell = useMutation({
    mutationFn: () =>
      post<{ completed: boolean; quote: { _id: string; number: string } }>(
        `/sales/customers/${customerId}/direct-sale`,
        {
          lines: linesPayload(lines),
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(discountReason.trim() ? { discountReason: discountReason.trim() } : {}),
        },
      ),
    onSuccess: (r) => {
      refresh();
      if (r.completed) {
        toast(t('sales.customers.billing.directDone'));
        onClose();
      } else {
        toast(t('sales.customers.billing.directPending', { number: r.quote.number }));
        nav(`/sales/quotes/${r.quote._id}`);
      }
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const d = q.data;
  const orders = d?.orders?.filter((o) => o.canRequestBilling) ?? [];
  const contracts = d?.contractsToBill ?? [];
  const nothingReady = !!d && !orders.length && !contracts.length;
  return (
    <Dialog open onClose={onClose} title={t('sales.customers.billing.title', { name: customerName })}>
      {!d ? (
        <Spinner />
      ) : (
        <div className="space-y-3 text-sm">
          {error && <Alert kind="error">{error}</Alert>}
          <Field label={t('sales.customers.billing.noteToFinance')}>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
          {!nothingReady && (
            <>
              <p className="text-slate-600">{t('sales.customers.billing.readyHint')}</p>
              <ul className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <li key={o._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {t('sales.customers.billing.order', {
                        number: o.number,
                        amount: sar(o.remainingHalalas),
                      })}
                      {o.billingRequest && (
                        <span className="block text-xs text-amber-800">
                          {t('sales.customers.billing.askedBefore', { name: o.billingRequest.byName })}
                        </span>
                      )}
                    </span>
                    <Button
                      variant="secondary"
                      loading={ask.isPending}
                      onClick={() => ask.mutate({ kind: 'order', id: o._id })}
                    >
                      {t('sales.customers.billing.send')}
                    </Button>
                  </li>
                ))}
                {contracts.map((c) => (
                  <li key={c._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {t('sales.customers.billing.contract', { number: c.number, count: c.entries })}
                      {c.billingRequest && (
                        <span className="block text-xs text-amber-800">
                          {t('sales.customers.billing.askedBefore', { name: c.billingRequest.byName })}
                        </span>
                      )}
                    </span>
                    <Button
                      variant="secondary"
                      loading={ask.isPending}
                      onClick={() => ask.mutate({ kind: 'contract', id: c._id })}
                    >
                      {t('sales.customers.billing.send')}
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {nothingReady && <Alert kind="info">{t('sales.customers.billing.nothingReady')}</Alert>}
          {nothingReady && d.canDirectSale && (
            <div className="space-y-3 rounded-lg border border-slate-200 p-3">
              <div className="font-medium">{t('sales.customers.billing.directTitle')}</div>
              <p className="text-xs text-slate-500">{t('sales.customers.billing.directHint')}</p>
              <QuoteLinesPicker
                lines={lines}
                onChange={(next) => {
                  setLines(next);
                  setPreview(null);
                }}
              />
              <DiscountReasonField lines={lines} value={discountReason} onChange={setDiscountReason} />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => doPreview.mutate()}
                  disabled={!linesPayload(lines).length}
                  loading={doPreview.isPending}
                >
                  {t('sales.quotes.preview')}
                </Button>
                {preview && (
                  <span>
                    {t('sales.quotes.requiredApproval')}:{' '}
                    <Badge tone={preview.approval.level === 'none' ? 'green' : 'amber'}>
                      {t(`sales.quotes.levels.${preview.approval.level}`)}
                    </Badge>
                  </span>
                )}
              </div>
              {preview && <QuoteLinesTable lines={preview.lines} totals={preview} internal />}
              <Button
                type="button"
                className="w-full"
                onClick={() => sell.mutate()}
                loading={sell.isPending}
                disabled={
                  !preview || !linesPayload(lines).length || needsDiscountReason(lines, discountReason)
                }
              >
                {t('sales.customers.billing.directSubmit')}
              </Button>
            </div>
          )}
          <p className="text-xs text-slate-500">{t('sales.customers.billing.noIssue')}</p>
          <FormActions>
            <Button variant="secondary" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
          </FormActions>
        </div>
      )}
    </Dialog>
  );
}
