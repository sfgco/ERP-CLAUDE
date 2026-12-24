import { useTranslation } from 'react-i18next';
import { VAT_RATE_BP } from '@eayni/shared';
import { Table, Td } from '@/shared/ui';
import { sar } from '../../hr/_data';

export interface QuoteLineView {
  /** From Procurement's list (DECISIONS §51): the list price is the lowest, and the price may be above it. */
  prcItemId?: string;
  itemNameAr?: string;
  descriptionAr: string;
  unit: string;
  quantity: number;
  listPriceHalalas?: number;
  discountPercentBp?: number;
  discountHalalas?: number;
  netUnitPriceHalalas: number;
  lineTotalHalalas: number;
  vatRateBp?: number;
  vatHalalas: number;
}

/**
 * A quote's lines and totals in the previous program's order [DECISIONS §42 Q14]: # · المنتج · الكمية · سعر الوحدة ·
 * الخصم · الإجمالي قبل الضريبة · الضريبة % · الضريبة · الإجمالي, each heading with its English under it, then the three
 * totals. One order on the builder, the quote's page and the billing request of a direct sale. «الخصم» is internal:
 * shown only when the caller reads the internal fields; the customer's copy never has it (Q48; SAL §7.3).
 */
export function QuoteLinesTable({
  lines,
  totals,
  internal,
}: {
  lines: QuoteLineView[];
  totals: { subtotalHalalas: number; vatTotalHalalas: number; totalHalalas: number };
  internal: boolean;
}) {
  const { t } = useTranslation();
  const h = (k: string) => (
    <span className="leading-tight">
      {/* The space keeps the two names apart in a phone card's label; before the block line it shows nowhere. */}
      {t(`sales.quotes.cols.${k}`)}{' '}
      <span className="block text-[10px] font-normal normal-case tracking-normal text-slate-400" dir="ltr">
        {t(`sales.quotes.cols.${k}En`)}
      </span>
    </span>
  );
  const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
  return (
    <div className="space-y-3">
      <Table
        // A phone card: the product, the quantity, the unit price and the line's amount [DECISIONS §46 M4].
        primary={[1, 2, 3, internal ? 8 : 7]}
        head={[
          t('sales.quotes.cols.n'),
          h('product'),
          h('qty'),
          h('unitPrice'),
          ...(internal ? [h('discount')] : []),
          h('beforeVat'),
          h('vatPct'),
          h('vat'),
          h('amount'),
        ]}
      >
        {lines.map((l, i) => {
          const name = l.itemNameAr ?? l.descriptionAr;
          return (
            <tr key={i}>
              <Td className="tabular text-xs text-slate-500">{i + 1}</Td>
              <Td>
                <div className="font-medium">{name}</div>
                {l.itemNameAr && l.descriptionAr !== l.itemNameAr && (
                  <div className="text-xs text-slate-500">{l.descriptionAr}</div>
                )}
              </Td>
              <Td className="tabular whitespace-nowrap">
                {l.quantity} {t(`sales.pricelist.units.${l.unit}`, { defaultValue: l.unit })}
              </Td>
              <Td className="tabular">
                {sar(
                  internal && !l.prcItemId && l.listPriceHalalas != null
                    ? l.listPriceHalalas
                    : l.netUnitPriceHalalas,
                )}
                {internal &&
                  l.prcItemId &&
                  l.listPriceHalalas != null &&
                  l.netUnitPriceHalalas > l.listPriceHalalas && (
                    <span className="block text-xs text-slate-500">
                      {t('sales.quotes.sale.lowest', { min: sar(l.listPriceHalalas) })}
                    </span>
                  )}
              </Td>
              {internal && (
                <Td className="tabular whitespace-nowrap">
                  {l.discountPercentBp ? (
                    <>
                      {pct(l.discountPercentBp)}
                      <span className="block text-xs text-slate-500">{sar(l.discountHalalas ?? 0)}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </Td>
              )}
              <Td className="tabular">{sar(l.lineTotalHalalas)}</Td>
              <Td className="tabular">{pct(l.vatRateBp ?? VAT_RATE_BP)}</Td>
              <Td className="tabular">{sar(l.vatHalalas)}</Td>
              <Td className="tabular font-medium">{sar(l.lineTotalHalalas + l.vatHalalas)}</Td>
            </tr>
          );
        })}
      </Table>
      <dl className="ms-auto grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-slate-500">{t('sales.quotes.totals.beforeVat')}</dt>
        <dd className="tabular text-end">{sar(totals.subtotalHalalas)}</dd>
        <dt className="text-slate-500">{t('sales.quotes.totals.vat')}</dt>
        <dd className="tabular text-end">{sar(totals.vatTotalHalalas)}</dd>
        <dt className="font-semibold">{t('sales.quotes.totals.total')}</dt>
        <dd className="tabular text-end font-semibold">{sar(totals.totalHalalas)}</dd>
      </dl>
    </div>
  );
}
