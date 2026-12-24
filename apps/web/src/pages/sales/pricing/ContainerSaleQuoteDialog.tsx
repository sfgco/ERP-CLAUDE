import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_PLACEMENTS } from '@eayni/shared';
import { patch, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import {
  Alert,
  Button,
  Dialog,
  Field,
  FormActions,
  Input,
  QueryError,
  Select,
  Spinner,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { sar } from '../../hr/_data';
import type { PrcPriceRow } from '../../procurement/_prices';
import { usePriceList, type PriceItemRow, type QuoteDetail } from './_data';
import { QuoteLinesTable } from './QuoteLinesTable';
import type { Preview } from './QuotesPage';
import {
  SALE_SOURCES,
  draftsOf,
  issueOf,
  minOf,
  newSaleLine,
  ownItems,
  pickItem,
  rowsOf,
  salePayload,
  useSalePrices,
  type SaleLineDraft,
  type SalePrices,
} from './_containerSale';

interface Props {
  onClose: () => void;
  requestId: string;
  customerId: string;
  opportunityId?: string;
  /** «العدد» of the request: the first container's quantity. */
  count?: number;
  /** A draft whose lines are edited; left out, a new quote. */
  quote?: QuoteDetail;
}

/**
 * The quote of a container sale [SAL §5.1, §7.3; DECISIONS §51]: the containers, the delivery and the crane come from
 * Procurement's list at the lowest price, which the representative may raise. The totals are the server's.
 */
export function ContainerSaleQuoteDialog(props: Props) {
  const { t } = useTranslation();
  const prices = useSalePrices();
  const own = usePriceList();
  const failed = prices.isError ? prices : own.isError ? own : null;
  return (
    <Dialog
      open
      onClose={props.onClose}
      title={t(props.quote ? 'sales.quotes.sale.edit' : 'sales.quotes.sale.new')}
    >
      {failed ? (
        <QueryError error={failed.error} onRetry={() => failed.refetch()} />
      ) : !prices.data || !own.data ? (
        <Spinner />
      ) : (
        <ContainerSaleQuoteForm {...props} prices={prices.data} own={own.data.items} />
      )}
    </Dialog>
  );
}

export function ContainerSaleQuoteForm({
  onClose,
  requestId,
  customerId,
  opportunityId,
  count,
  quote,
  prices,
  own,
}: Props & { prices: SalePrices; own: PriceItemRow[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [lines, setLines] = useState<SaleLineDraft[]>(() =>
    quote ? draftsOf(prices, quote.lines) : [newSaleLine('container', count)],
  );
  const [notes, setNotes] = useState(quote?.notesForCustomer ?? '');
  const [internal, setInternal] = useState(quote?.internalNotes ?? '');
  const [preview, setPreview] = useState<Preview | null>(null);
  // A line's message shows once the form was tried; a price under the lowest shows at once.
  const [tried, setTried] = useState(false);
  const change = (next: SaleLineDraft[]) => {
    setLines(next);
    setPreview(null);
  };
  const compute = useMutation({
    mutationFn: () =>
      post<Preview>('/sales/quotes/preview', { requestId, lines: salePayload(prices, lines) }),
    onSuccess: setPreview,
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        lines: salePayload(prices, lines),
        notesForCustomer: notes || (quote ? '' : undefined),
        internalNotes: internal || (quote ? '' : undefined),
      };
      return quote
        ? patch<{ _id: string }>(`/sales/quotes/${quote._id}`, body)
        : post<{ _id: string }>('/sales/quotes', {
            ...body,
            customerId,
            opportunityId,
            requestId,
            attachmentIds: [],
          });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['sales'] });
      toast(t(quote ? 'sales.quotes.sale.saved' : 'sales.quotes.created'));
      onClose();
      if (!quote) nav(`/sales/quotes/${r._id}`);
    },
  });
  const run = (m: { mutate: () => void }) => {
    setTried(true);
    compute.reset();
    save.reset();
    if (lines.every((l) => !issueOf(prices, l))) m.mutate();
  };
  const error = save.error ?? compute.error;
  return (
    <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), run(save))}>
      {error && <Alert kind="error">{errorMessage(error)}</Alert>}
      <p className="text-sm text-slate-600">{t('sales.quotes.sale.hint')}</p>
      <div className="space-y-3">
        {lines.map((l, i) => (
          <SaleLine
            key={i}
            line={l}
            prices={prices}
            own={own}
            tried={tried}
            onChange={(next) => change(lines.map((x, j) => (j === i ? next : x)))}
            onRemove={lines.length > 1 ? () => change(lines.filter((_, j) => j !== i)) : undefined}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {SALE_SOURCES.map((s) => (
          <Button
            key={s}
            type="button"
            variant="secondary"
            onClick={() => (setTried(false), change([...lines, newSaleLine(s)]))}
          >
            {t(`sales.quotes.sale.add.${s}`)}
          </Button>
        ))}
      </div>
      <Field label={t('sales.quotes.notesForCustomer')}>
        <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <Field label={t('sales.quotes.internalNotes')} hint={t('sales.quotes.internalHint')}>
        <Textarea rows={2} value={internal} onChange={(e) => setInternal(e.target.value)} />
      </Field>
      <Button type="button" variant="secondary" loading={compute.isPending} onClick={() => run(compute)}>
        {t('sales.quotes.preview')}
      </Button>
      {preview && <QuoteLinesTable lines={preview.lines} totals={preview} internal />}
      <FormActions>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('actions.cancel')}
        </Button>
        <Button type="submit" loading={save.isPending}>
          {t('actions.save')}
        </Button>
      </FormActions>
    </form>
  );
}

function SaleLine({
  line: l,
  prices,
  own,
  tried,
  onChange,
  onRemove,
}: {
  line: SaleLineDraft;
  prices: SalePrices;
  own: PriceItemRow[];
  tried: boolean;
  onChange: (l: SaleLineDraft) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const rows = rowsOf(prices, l.source);
  const row = rows.find((x) => x._id === l.itemId);
  const min = minOf(row);
  const issue = issueOf(prices, l);
  const message = (...of: (typeof issue)[]) =>
    issue && of.includes(issue) && (tried || issue === 'belowMin')
      ? t(`sales.quotes.sale.issues.${issue}`, { min: sar(min ?? undefined) })
      : undefined;
  const pick = (id: string) => onChange(pickItem(prices, l, id));
  // An item Procurement has not priced yet is named and cannot be chosen: it is not sold until its price is in.
  const option = (x: PrcPriceRow, name: string) => (
    <option key={x._id} value={x._id} disabled={minOf(x) === null}>
      {name} — {x.figures ? sar(x.figures.netHalalas) : t('prc.prices.noPrice')}
    </option>
  );
  const vehicles = [...new Set(rows.map((x) => x.vehicleType ?? ''))];
  return (
    <fieldset className="rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-sm font-semibold text-slate-700">
        {t(`sales.quotes.sale.source.${l.source}`)}
      </legend>
      {l.gone && (
        <p className="mb-2 text-sm text-amber-800">{t('sales.quotes.sale.gone', { name: l.gone })}</p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {l.source === 'container' && (
          <Field
            label={t('sales.quotes.sale.container')}
            error={message('item')}
            hint={row?.availabilityNote}
            required
          >
            <Select value={l.itemId} onChange={(e) => pick(e.target.value)}>
              <option value="">—</option>
              {PRC_PLACEMENTS.map((p) => (
                <optgroup key={p} label={t(`prc.prices.placement.${p}`)}>
                  {rows.filter((x) => x.placement === p).map((x) => option(x, x.label))}
                </optgroup>
              ))}
            </Select>
          </Field>
        )}
        {l.source === 'delivery' && (
          <>
            <Field
              label={t('prc.prices.fields.vehicleType')}
              error={l.vehicleType ? undefined : message('item')}
              required
            >
              <Select
                value={l.vehicleType}
                onChange={(e) => onChange({ ...l, vehicleType: e.target.value, itemId: '', price: '' })}
              >
                <option value="">—</option>
                {vehicles.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t('sales.quotes.sale.route')}
              error={l.vehicleType ? message('item') : undefined}
              hint={l.vehicleType ? undefined : t('sales.quotes.sale.vehicleFirst')}
              required
            >
              <Select value={l.itemId} disabled={!l.vehicleType} onChange={(e) => pick(e.target.value)}>
                <option value="">—</option>
                {rows
                  .filter((x) => x.vehicleType === l.vehicleType)
                  .map((x) => option(x, t('sales.quotes.sale.fromTo', { from: x.fromPlace, to: x.toPlace })))}
              </Select>
            </Field>
          </>
        )}
        {l.source === 'crane' && (
          <Field label={t('prc.prices.fields.city')} error={message('item')} required>
            <Select value={l.itemId} onChange={(e) => pick(e.target.value)}>
              <option value="">—</option>
              {rows.map((x) => option(x, x.city ?? ''))}
            </Select>
          </Field>
        )}
        {l.source === 'own' && (
          <Field label={t('sales.pricelist.item')} error={message('item')} required>
            <Select value={l.itemId} onChange={(e) => pick(e.target.value)}>
              <option value="">—</option>
              {ownItems(own).map((x) => (
                <option key={x._id} value={x._id}>
                  {x.nameAr} — {sar(x.priceHalalas ?? undefined)}/{t(`sales.pricelist.units.${x.unit}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('sales.quotes.quantity')} error={message('quantity')} required>
          <Input
            type="number"
            min={1}
            step={1}
            dir="ltr"
            value={l.quantity}
            onChange={(e) => onChange({ ...l, quantity: e.target.value })}
          />
        </Field>
        {l.source === 'own' ? (
          <Field label={t('sales.quotes.discountPercent')} error={message('discount')}>
            <Input
              type="number"
              min={0}
              max={100}
              step="0.1"
              dir="ltr"
              value={l.discountPercent}
              onChange={(e) => onChange({ ...l, discountPercent: e.target.value })}
            />
          </Field>
        ) : (
          <Field
            label={t('sales.quotes.sale.price')}
            error={message('price', 'belowMin')}
            hint={min === null ? undefined : t('sales.quotes.sale.priceHint', { min: sar(min) })}
            required
          >
            <Input
              inputMode="decimal"
              dir="ltr"
              disabled={!row}
              value={l.price}
              onChange={(e) => onChange({ ...l, price: e.target.value })}
            />
          </Field>
        )}
      </div>
      {onRemove && (
        <Button type="button" variant="secondary" className="mt-3" onClick={onRemove}>
          {t('sales.quotes.sale.remove')}
        </Button>
      )}
    </fieldset>
  );
}
