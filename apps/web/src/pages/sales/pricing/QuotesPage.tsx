import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { QUOTE_STATES } from '@eayni/shared';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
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
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Table,
  Td,
  Textarea,
  FormActions,
  activeFilterCount,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { sar } from '../../hr/_data';
import { useCustomers } from '../_data';
import { quoteTone, usePriceList, useQuotes } from './_data';
import { QuoteLinesTable } from './QuoteLinesTable';
import { ContainerSaleQuoteDialog } from './ContainerSaleQuoteDialog';
import { useRequest } from '../requests/_data';
import { DrillBanner, useDrill, type DrillKey } from '../DrillFilters';
import { FilterBar } from '@/shared/ui/FilterBar';
import { TAP } from '../_mobile';
import { DocNumber } from './_code';

const DRILL: DrillKey[] = ['sentFrom', 'sentTo', 'latest', 'ownerUserId'];

/** عروض الأسعار [SAL §3 م2–م3, §18]: list with the approval queue, and the builder from the approved price list [§7.1]. */
export function QuotesPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const { user, can } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const setParam = (key: string, value: string | boolean) => {
    const next = new URLSearchParams(params);
    if (value === '' || value === false) next.delete(key);
    else next.set(key, String(value));
    setParams(next, { replace: true });
  };
  const approver = user?.roles.some((r) => r.role === 'sales_manager' || r.role === 'executive');
  const drill = useDrill(DRILL);
  const list = useQuotes({
    ...drill,
    state: get('state') || undefined,
    customerId: get('customerId') || undefined,
    awaitingMyApproval: get('approvals') === 'true',
    q: get('q') || undefined,
    limit: 200,
  });
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader
        title={t('sales.quotes.title')}
        actions={
          <>
            {approver && (
              <Button variant="secondary" onClick={() => setParam('approvals', get('approvals') !== 'true')}>
                {t('sales.quotes.awaitingMyApproval')}
              </Button>
            )}
            {can('sales.quotes', 'create') && (
              <Button onClick={() => setOpen(true)}>{t('sales.quotes.new')}</Button>
            )}
          </>
        }
      />
      <DrillBanner keys={DRILL} />
      <FilterBar
        className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
        active={activeFilterCount(params, { ignore: ['approvals', ...DRILL] })}
        onClear={() => {
          const next = new URLSearchParams();
          for (const k of ['approvals', ...DRILL]) if (params.has(k)) next.set(k, params.get(k) ?? '');
          setParams(next, { replace: true });
        }}
      >
        <Input
          value={get('q')}
          onChange={(e) => setParam('q', e.target.value)}
          placeholder={t('common.number')}
          aria-label={t('actions.search')}
        />
        <Select
          value={get('state')}
          onChange={(e) => setParam('state', e.target.value)}
          aria-label={t('common.status')}
        >
          <option value="">{t('sales.quotes.allStates')}</option>
          {QUOTE_STATES.map((s) => (
            <option key={s} value={s}>
              {t(`sales.quoteStates.${s}`)}
            </option>
          ))}
        </Select>
      </FilterBar>
      <Card>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('sales.quotes.empty')} />
        ) : (
          <Table
            // A phone card: the number, the customer, the total and the state [DECISIONS §46 M4].
            primary={[0, 1, 3, 5]}
            head={[
              t('common.number'),
              t('sales.customers.nameAr'),
              t('sales.customers.owner'),
              t('sales.quotes.total'),
              t('sales.quotes.validUntil'),
              t('common.status'),
            ]}
          >
            {list.data.items.map((q) => (
              <tr
                key={q._id}
                className="cursor-pointer hover:bg-slate-50"
                onClick={() => nav(`/sales/quotes/${q._id}`)}
              >
                <Td>
                  <span className="inline-flex items-start gap-1">
                    <DocNumber
                      code={q.code}
                      number={q.number}
                      pending={['draft', 'pending_approval'].includes(q.state) ? 'quote' : 'none'}
                    />
                    {q.version > 1 && <Badge tone="slate">v{q.version}</Badge>}
                  </span>
                </Td>
                <Td className="font-medium">{q.customerName}</Td>
                <Td>{q.ownerName}</Td>
                <Td className="tabular">{sar(q.totalHalalas)}</Td>
                <Td className="tabular">{q.validUntil ? formatDate(q.validUntil) : '—'}</Td>
                <Td>
                  <Badge tone={quoteTone[q.state]}>{q.stateAr}</Badge>
                  {q.approval?.limitsUnset && q.state === 'pending_approval' && (
                    <span className="ms-1 text-xs text-amber-700">{t('sales.quotes.limitsUnsetShort')}</span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {/* Mounted only while open: its customer and price lists are for those who create quotes; Finance reads the
          register and may not list customers (ERP-009). */}
      {open && (
        <QuoteBuilderDialog
          open
          onClose={() => setOpen(false)}
          customerId={get('customerId') || undefined}
          opportunityId={get('opportunityId') || undefined}
          requestId={get('requestId') || undefined}
        />
      )}
    </>
  );
}

export interface LineDraft {
  itemId: string;
  quantity: string;
  discountPercent: string;
}
export const emptyLine = (): LineDraft => ({ itemId: '', quantity: '1', discountPercent: '' });
/** The lines the server computes from a draft (`POST /sales/quotes/preview`) — nothing is priced in the browser. */
export const linesPayload = (lines: LineDraft[]) =>
  lines
    .filter((l) => l.itemId)
    .map((l) => ({
      itemId: l.itemId,
      quantity: Number(l.quantity) || 1,
      discountPercentBp: l.discountPercent ? Math.round(Number(l.discountPercent) * 100) : undefined,
    }));
export interface Preview {
  lines: {
    prcItemId?: string;
    itemNameAr?: string;
    descriptionAr: string;
    unit: string;
    quantity: number;
    listPriceHalalas: number;
    marketPriceHalalas?: number;
    discountPercentBp: number;
    discountHalalas: number;
    netUnitPriceHalalas: number;
    lineTotalHalalas: number;
    vatRateBp: number;
    vatHalalas: number;
  }[];
  subtotalHalalas: number;
  discountTotalHalalas: number;
  vatTotalHalalas: number;
  totalHalalas: number;
  maxDiscountBp: number;
  approval: { level: 'none' | 'manager' | 'executive'; limitsUnset: boolean };
}

interface BuilderProps {
  open: boolean;
  onClose: () => void;
  customerId?: string;
  opportunityId?: string;
  requestId?: string;
}
/** A new quote: a container sale's is made from Procurement's list (DECISIONS §51), any other from Sales' own. */
export function QuoteBuilderDialog(props: BuilderProps) {
  const { t } = useTranslation();
  const request = useRequest(props.requestId ?? '');
  if (props.requestId && request.isLoading)
    return (
      <Dialog open={props.open} onClose={props.onClose} title={t('sales.quotes.new')}>
        <Spinner />
      </Dialog>
    );
  const r = request.data;
  if (r?.type === 'containerSale')
    return (
      <ContainerSaleQuoteDialog
        onClose={props.onClose}
        requestId={r._id}
        customerId={r.customerId}
        opportunityId={props.opportunityId}
        count={typeof r.details.count === 'number' ? r.details.count : undefined}
      />
    );
  return <PriceListQuoteDialog {...props} />;
}

/** Quote builder: lines from the approved price list, market price shown as a hint, server-computed totals and approval level [SAL §3 م2, §7.1, §7.2]. */
function PriceListQuoteDialog({
  open,
  onClose,
  customerId: presetCustomer,
  opportunityId,
  requestId,
}: BuilderProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const prices = usePriceList();
  const [customerQ, setCustomerQ] = useState('');
  const customers = useCustomers({ q: customerQ || undefined, limit: 20 });
  const [customerId, setCustomerId] = useState(presetCustomer ?? '');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [notes, setNotes] = useState('');
  const [internal, setInternal] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (presetCustomer) setCustomerId(presetCustomer);
  }, [presetCustomer]);
  const payloadLines = () => linesPayload(lines);
  const doPreview = useMutation({
    mutationFn: () => post<Preview>('/sales/quotes/preview', { requestId, lines: payloadLines() }),
    onSuccess: (p) => {
      setPreview(p);
      setError(undefined);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: () =>
      post<{ _id: string }>('/sales/quotes', {
        customerId,
        opportunityId: opportunityId || undefined,
        requestId: requestId || undefined,
        lines: payloadLines(),
        notesForCustomer: notes || undefined,
        internalNotes: internal || undefined,
        attachmentIds: [],
      }),
    onSuccess: (r) => {
      toast(t('sales.quotes.created'));
      onClose();
      nav(`/sales/quotes/${r._id}`);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Dialog open={open} onClose={onClose} title={t('sales.quotes.new')}>
      <div className="space-y-3">
        {error && <Alert kind="error">{error}</Alert>}
        {prices.data?.matrix.limitsUnset && <Alert kind="warning">{t('sales.pricelist.limitsUnset')}</Alert>}
        <p className="text-sm text-slate-600">{t('sales.quotes.sale.fromRequest')}</p>
        {!presetCustomer && (
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={customerQ}
              onChange={(e) => setCustomerQ(e.target.value)}
              placeholder={t('sales.customers.searchPlaceholder')}
              aria-label={t('actions.search')}
            />
            <Select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              aria-label={t('sales.customers.nameAr')}
            >
              <option value="">—</option>
              {customers.data?.items.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.number} — {c.nameAr}
                </option>
              ))}
            </Select>
          </div>
        )}
        <QuoteLinesPicker
          lines={lines}
          onChange={(next) => {
            setLines(next);
            setPreview(null);
          }}
        />
        <Field label={t('sales.quotes.notesForCustomer')}>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label={t('sales.quotes.internalNotes')} hint={t('sales.quotes.internalHint')}>
          <Textarea rows={2} value={internal} onChange={(e) => setInternal(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => doPreview.mutate()}
            disabled={!payloadLines().length}
            loading={doPreview.isPending}
          >
            {t('sales.quotes.preview')}
          </Button>
          {preview && (
            <div className="text-sm">
              <span>
                {t('sales.quotes.requiredApproval')}:{' '}
                <Badge tone={preview.approval.level === 'none' ? 'green' : 'amber'}>
                  {t(`sales.quotes.levels.${preview.approval.level}`)}
                </Badge>
                {preview.approval.limitsUnset && (
                  <span className="ms-1 text-xs text-amber-700">{t('sales.quotes.limitsUnsetShort')}</span>
                )}
              </span>
            </div>
          )}
        </div>
        {preview && <QuoteLinesTable lines={preview.lines} totals={preview} internal />}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => save.mutate()}
            loading={save.isPending}
            disabled={!customerId || !payloadLines().length}
          >
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/**
 * The lines of a quote, picked from the approved price list [SAL §7.1; DECISIONS §42 Q16]: an item, a quantity and a
 * discount — no line or price is typed. Used by the quote builder and by the direct sale of «طلب فوترة».
 */
export function QuoteLinesPicker({
  lines,
  onChange,
}: {
  lines: LineDraft[];
  onChange: (lines: LineDraft[]) => void;
}) {
  const { t } = useTranslation();
  const prices = usePriceList();
  const items = prices.data?.items.filter((i) => i.active && i.priceHalalas != null) ?? [];
  const setLines = onChange;
  return (
    <>
      {!items.length && <Alert kind="info">{t('sales.quotes.noPricedItems')}</Alert>}
      <div className="space-y-2">
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_80px_90px_auto] items-end gap-2">
            <Field label={t('sales.pricelist.item')}>
              <Select
                value={l.itemId}
                onChange={(e) =>
                  setLines(lines.map((x, j) => (j === i ? { ...x, itemId: e.target.value } : x)))
                }
              >
                <option value="">—</option>
                {items.map((it) => (
                  <option key={it._id} value={it._id}>
                    {it.nameAr} — {sar(it.priceHalalas!)}/{t(`sales.pricelist.units.${it.unit}`)}
                    {it.marketPriceHalalas != null
                      ? ` (${t('sales.pricelist.market')} ${sar(it.marketPriceHalalas)})`
                      : ''}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('sales.quotes.quantity')}>
              <Input
                type="number"
                min={1}
                dir="ltr"
                value={l.quantity}
                onChange={(e) =>
                  setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))
                }
              />
            </Field>
            <Field label={t('sales.quotes.discountPercent')}>
              <Input
                type="number"
                min={0}
                max={100}
                step="0.1"
                dir="ltr"
                value={l.discountPercent}
                onChange={(e) =>
                  setLines(lines.map((x, j) => (j === i ? { ...x, discountPercent: e.target.value } : x)))
                }
              />
            </Field>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setLines(lines.filter((_, j) => j !== i))}
              disabled={lines.length === 1}
            >
              {t('actions.delete')}
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="secondary"
          onClick={() => setLines([...lines, { itemId: '', quantity: '1', discountPercent: '' }])}
        >
          {t('sales.quotes.addLine')}
        </Button>
      </div>
    </>
  );
}

/** Small link list used on the customer file. */
export function QuoteLinks({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  return (
    <Link to={`/sales/quotes?customerId=${customerId}`} className={`text-brand-700 hover:underline ${TAP}`}>
      {t('sales.quotes.title')}
    </Link>
  );
}
