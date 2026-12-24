import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '../lib/preferences';
import { ToastProvider } from '../shared/ui/Toast';
import type { PrcPriceRow } from '../pages/procurement/_prices';
import type { PriceItemRow, QuoteDetail, QuoteLine } from '../pages/sales/pricing/_data';
import { ContainerSaleQuoteForm } from '../pages/sales/pricing/ContainerSaleQuoteDialog';
import { QuoteLinesTable } from '../pages/sales/pricing/QuoteLinesTable';
import {
  draftsOf,
  issueOf,
  newSaleLine,
  ownItems,
  pickItem,
  salePayload,
  type SalePrices,
} from '../pages/sales/pricing/_containerSale';

/** The quote of a container sale on the web [SAL §5.1, §7.3; DECISIONS §51]. Every name and price is invented. */
const words = ar.sales.quotes.sale;
const row = (
  o: Partial<PrcPriceRow> & Pick<PrcPriceRow, '_id' | 'kind'>,
  net: number | null,
): PrcPriceRow => ({
  internalNumber: 'X',
  label: o._id,
  active: true,
  validFrom: null,
  byName: '',
  figures: net === null ? null : { netHalalas: net, vatHalalas: net * 0.15, totalHalalas: net * 1.15 },
  ...o,
});
const prices: SalePrices = {
  containers: [
    row({ _id: 'box', kind: 'container', placement: 'outdoor', label: 'حاوية تجريبية' }, 1_350_00),
    row({ _id: 'waiting', kind: 'container', placement: 'indoor', label: 'سلة بلا سعر' }, null),
    row({ _id: 'stopped', kind: 'container', placement: 'indoor', active: false }, 10_00),
  ],
  delivery: [
    row(
      {
        _id: 'small',
        kind: 'delivery',
        vehicleType: 'سيارة تجريبية صغيرة',
        fromPlace: 'الرياض',
        toPlace: 'القصيم',
      },
      300_00,
    ),
    row(
      {
        _id: 'big',
        kind: 'delivery',
        vehicleType: 'سيارة تجريبية كبيرة',
        fromPlace: 'الرياض',
        toPlace: 'جدة',
      },
      900_00,
    ),
  ],
  cranes: [row({ _id: 'crane', kind: 'crane', city: 'الرياض' }, 120_00)],
};
const line = (o: Partial<QuoteLine>): QuoteLine => ({
  descriptionAr: 'بند',
  unit: 'piece',
  quantity: 2,
  netUnitPriceHalalas: 1_350_00,
  lineTotalHalalas: 2_700_00,
  vatHalalas: 405_00,
  ...o,
});
const render = (el: ReturnType<typeof h>) =>
  renderToStaticMarkup(
    h(
      QueryClientProvider,
      { client: new QueryClient() },
      h(PreferencesProvider, null, h(ToastProvider, null, h(MemoryRouter, null, el))),
    ),
  );

describe('a line of a container sale', () => {
  const box = pickItem(prices, newSaleLine('container', 3), 'box');

  it('takes the lowest price when the item is chosen, and sends a price only once raised', () => {
    expect(box.price).toBe('1350.00');
    expect(salePayload(prices, [box, { ...box, price: '1,400.50' }, { ...box, price: '١٤٠٠' }])).toEqual([
      { prcItemId: 'box', quantity: 3 },
      { prcItemId: 'box', quantity: 3, unitPriceHalalas: 1_400_50 },
      { prcItemId: 'box', quantity: 3, unitPriceHalalas: 1_400_00 },
    ]);
  });

  it('names what is wrong: under the lowest, not a price, no item, an item without a price or stopped, the quantity', () => {
    expect(issueOf(prices, box)).toBeNull();
    expect(issueOf(prices, { ...box, price: '1349.99' })).toBe('belowMin');
    for (const price of ['', 'abc', '1.234']) expect(issueOf(prices, { ...box, price }), price).toBe('price');
    for (const itemId of ['', 'waiting', 'stopped'])
      expect(issueOf(prices, { ...box, itemId }), itemId).toBe('item');
    for (const quantity of ['', '0', '1.5', '-1'])
      expect(issueOf(prices, { ...box, quantity }), quantity).toBe('quantity');
  });

  it('Sales’ own list: a discount and no typed price; its pieces are not offered', () => {
    const own = { ...newSaleLine('own', 4), itemId: 'visit', discountPercent: '2.5' };
    expect(salePayload(prices, [own])).toEqual([{ itemId: 'visit', quantity: 4, discountPercentBp: 250 }]);
    expect(issueOf(prices, { ...own, discountPercent: '101' })).toBe('discount');
    const item = (unit: PriceItemRow['unit'], priceHalalas: number | null = 1, active = true) => ({
      unit,
      priceHalalas,
      active,
    });
    expect(
      ownItems([item('visit'), item('piece'), item('trip'), item('ton', null), item('hour', 1, false)]),
    ).toEqual([item('visit')]);
  });

  it('a saved draft opens at today’s lowest, keeps a raised price above it, and shows an item no longer sold', () => {
    const drafts = draftsOf(prices, [
      line({ prcItemId: 'box', listPriceHalalas: 1_000_00, netUnitPriceHalalas: 1_000_00 }),
      line({ prcItemId: 'box', listPriceHalalas: 1_000_00, netUnitPriceHalalas: 1_500_00 }),
      line({
        prcItemId: 'big',
        prcKind: 'delivery',
        unit: 'trip',
        listPriceHalalas: 100_00,
        netUnitPriceHalalas: 200_00,
      }),
      line({ prcItemId: 'stopped', listPriceHalalas: 10_00, netUnitPriceHalalas: 10_00 }),
      line({ prcItemId: 'gone', prcKind: 'crane', unit: 'trip', itemNameAr: 'رافعة — مدينة تجريبية' }),
      line({ itemId: 'visit', unit: 'visit', discountPercentBp: 250 }),
      line({ itemId: 'old-container', unit: 'piece' }),
    ]);
    expect(drafts.map((d) => [d.source, d.itemId, d.vehicleType, d.price, d.discountPercent])).toEqual([
      ['container', 'box', '', '1350.00', ''],
      ['container', 'box', '', '1500.00', ''],
      ['delivery', 'big', 'سيارة تجريبية كبيرة', '900.00', ''],
      ['container', '', '', '', ''],
      ['crane', '', '', '', ''],
      ['own', 'visit', '', '', '2.5'],
      ['container', '', '', '', ''],
    ]);
    expect(issueOf(prices, drafts[3]!)).toBe('item');
    expect(drafts.map((d) => d.gone)).toEqual([
      undefined,
      undefined,
      undefined,
      'بند',
      'رافعة — مدينة تجريبية',
      undefined,
      'بند',
    ]);
    expect(pickItem(prices, drafts[4]!, 'crane').gone).toBeUndefined();
  });

  it('a description written for the line goes back with it, and not with another item', () => {
    const [own, box2] = draftsOf(prices, [
      line({ itemId: 'visit', unit: 'visit', itemNameAr: 'زيارة', descriptionAr: 'زيارة مسائية' }),
      line({ prcItemId: 'box', prcKind: 'container', itemNameAr: 'حاوية', descriptionAr: 'للفرع الثاني' }),
    ]);
    expect(salePayload(prices, [own!, box2!])).toEqual([
      { itemId: 'visit', quantity: 2, descriptionAr: 'زيارة مسائية' },
      { prcItemId: 'box', quantity: 2, descriptionAr: 'للفرع الثاني' },
    ]);
    expect(salePayload(prices, [pickItem(prices, box2!, 'box')])).toEqual([
      { prcItemId: 'box', quantity: 2 },
    ]);
  });
});

describe('the form', () => {
  const form = (quote?: Partial<QuoteDetail>) =>
    render(
      h(ContainerSaleQuoteForm, {
        onClose: () => undefined,
        requestId: 'r',
        customerId: 'c',
        count: 6,
        prices,
        own: [],
        quote: quote as QuoteDetail | undefined,
      }),
    );

  it('starts with one container and the request’s count; an unpriced item is named and cannot be chosen', () => {
    const html = form();
    expect(html).toContain('value="6"');
    expect(html).toContain('حاوية تجريبية — 1,350.00');
    expect(html).toMatch(
      new RegExp(`<option[^>]*value="waiting"[^>]*disabled=""[^>]*>سلة بلا سعر — ${ar.prc.prices.noPrice}`),
    );
    expect(html).not.toContain('value="stopped"');
    for (const label of Object.values(words.add)) expect(html).toContain(label);
  });

  it('offers only the routes of the chosen vehicle, and the lowest price beside the field', () => {
    const html = form({
      lines: [
        line({
          prcItemId: 'big',
          prcKind: 'delivery',
          unit: 'trip',
          listPriceHalalas: 900_00,
          netUnitPriceHalalas: 955_00,
        }),
      ],
    });
    expect(html).toContain('من الرياض إلى جدة');
    expect(html).not.toContain('من الرياض إلى القصيم');
    expect(html).toContain('value="955.00"');
    expect(html).toContain(words.priceHint.replace('{{min}}', '900.00'));
  });

  it('names an item no longer sold above its line', () => {
    const html = form({
      lines: [line({ prcItemId: 'stopped', prcKind: 'container', itemNameAr: 'حاوية قديمة' })],
    });
    expect(html).toContain(words.gone.replace('{{name}}', 'حاوية قديمة'));
  });
});

describe('the lines of the quote', () => {
  const raised = [
    line({
      prcItemId: 'box',
      listPriceHalalas: 1_350_00,
      netUnitPriceHalalas: 1_400_00,
      lineTotalHalalas: 2_800_00,
    }),
  ];
  const totals = { subtotalHalalas: 2_800_00, vatTotalHalalas: 420_00, totalHalalas: 3_220_00 };
  const table = (internal: boolean) => render(h(QuoteLinesTable, { lines: raised, totals, internal }));

  it('shows the price the customer pays, and the lowest under it for Sales only', () => {
    expect(table(true)).toContain('1,400.00');
    expect(table(true)).toContain(words.lowest.replace('{{min}}', '1,350.00'));
    expect(table(false)).toContain('1,400.00');
    expect(table(false)).not.toContain('1,350.00');
  });
});
