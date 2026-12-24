import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { containerFigures, serviceFigures } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { ACCESS_GATES } from '@/lib/accessGates';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { visibleGroups, type NavContext } from '@/shared/layout/portalNav';
import { PrcPricesPage } from '@/pages/procurement/PricesPage';
import { PRICES_KEY, dayAccepted, type PrcPriceList, type PrcPriceRow } from '@/pages/procurement/_prices';

/**
 * «قائمة أسعار الحاويات والتوصيل» on the screen [DECISIONS §51]: what each side sees is what the API answered — the
 * page adds no right of its own. Prices are invented.
 */
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: null, can: () => false }) }));

const words = ar.prc.prices;
const row = (x: Partial<PrcPriceRow> & Pick<PrcPriceRow, 'kind' | 'label'>): PrcPriceRow => ({
  _id: x.label,
  internalNumber: 'C-0001',
  active: true,
  figures: null,
  validFrom: null,
  byName: '',
  ...x,
});
const box = row({
  kind: 'container',
  label: 'حاوية تجريبية',
  nameAr: 'حاوية تجريبية',
  productCode: 'T-1',
  placement: 'outdoor',
  figures: containerFigures(1_000_00, 35),
  costHalalas: 1_000_00,
});
const waiting = row({
  kind: 'container',
  label: 'حاوية تنتظر سعرها',
  nameAr: 'حاوية تنتظر سعرها',
  placement: 'indoor',
  costHalalas: null,
});
const trip = row({
  kind: 'delivery',
  label: 'دينا: الرياض ← القصيم',
  vehicleType: 'دينا',
  fromPlace: 'الرياض',
  toPlace: 'القصيم',
  figures: serviceFigures(300_00, false),
  priceHalalas: 300_00,
});
const none: PrcPriceList['can'] = {
  cost: false,
  containers: false,
  services: true,
  editContainers: false,
  editServices: false,
  stopContainers: false,
  stopServices: false,
  import: false,
  saveImport: false,
  export: false,
  log: true,
  viewReviews: true,
  review: false,
  rules: false,
};
const reader: PrcPriceList['can'] = { ...none, cost: true, containers: true };
const manager: PrcPriceList['can'] = {
  ...reader,
  editContainers: true,
  editServices: true,
  stopContainers: true,
  stopServices: true,
  import: true,
  saveImport: true,
  export: true,
  rules: true,
};
const ops: PrcPriceList['can'] = { ...none, review: true };

function page(can: PrcPriceList['can'], tab = ''): string {
  const list: PrcPriceList = {
    can,
    rules: {
      ...(can.cost ? { markupPercent: 35, markupProvisional: true } : {}),
      vatPercent: 15,
      deliveryIncludesVat: false,
      deliveryProvisional: true,
    },
    indoorNote: can.containers ? 'ملاحظة القائمة الداخلية' : '',
    containers: can.containers ? [box, waiting] : [],
    delivery: [trip],
    cranes: [],
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData([...PRICES_KEY, 'list'], list);
  return renderToStaticMarkup(
    h(
      QueryClientProvider,
      { client: qc },
      h(
        PreferencesProvider,
        null,
        h(
          ToastProvider,
          null,
          h(MemoryRouter, { initialEntries: [`/procurement/prices${tab}`] }, h(PrcPricesPage)),
        ),
      ),
    ),
  );
}
const tabsOf = (html: string) => [...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((m) => m[1]);

describe('the page', () => {
  it('Procurement: the three tabs, the cost beside the minimum price and the price with VAT, and its actions', () => {
    const html = page(manager);
    expect(tabsOf(html)).toEqual([words.tabs.container, words.tabs.delivery, words.tabs.crane]);
    for (const shown of [
      '1,000.00',
      '1,350.00',
      '202.50',
      '1,552.50',
      words.placement.outdoor,
      words.placement.indoor,
    ])
      expect(html, shown).toContain(shown);
    for (const action of [words.newPrice, words.add.container, words.import.open, words.export])
      expect(html).toContain(action);
    expect(html).toContain(ar.prc.settings.provisional);
    // The employee works on the prices; the rules of the calculation are the manager's page.
    expect(html).toContain(words.rules.settings);
    expect(page({ ...manager, rules: false })).not.toContain(words.rules.settings);
    expect(html).toContain('ملاحظة القائمة الداخلية');
    // The container without a price says so; it never shows a zero.
    expect(html).toContain(words.noPrice);
    expect(html).not.toContain('>0.00<');
  });

  it('Finance and the executive: the same figures, no action', () => {
    const html = page(reader);
    expect(html).toContain('1,000.00');
    for (const action of [
      words.newPrice,
      words.add.container,
      words.import.open,
      words.export,
      words.review.add,
    ])
      expect(html, action).not.toContain(action);
  });

  it('Operations: the two service tabs only, with «ملاحظة مراجعة» and no edit', () => {
    const html = page(ops);
    expect(tabsOf(html)).toEqual([words.tabs.delivery, words.tabs.crane]);
    for (const shown of ['300.00', '45.00', '345.00', words.review.add, words.review.onList])
      expect(html, shown).toContain(shown);
    for (const hidden of [words.newPrice, words.add.delivery, words.import.open, words.cost])
      expect(html, hidden).not.toContain(hidden);
    // An address that asks for the containers lands on the first list the reader has.
    expect(tabsOf(page(ops, '?tab=container'))).toHaveLength(2);
    expect(page(ops, '?tab=container')).toContain('345.00');
  });
});

describe('the first day of an imported file', () => {
  it('is none, today or a coming day; a day half typed or past is never sent', () => {
    for (const day of ['', '2026-12-24', '2027-01-01'])
      expect(dayAccepted(day, '2026-12-24'), day).toBe(true);
    for (const day of ['0002-12-24', '0202-12-24', '2026-12-23', '20261-01-01'])
      expect(dayAccepted(day, '2026-12-24'), day).toBe(false);
  });
});

describe('the way to it', () => {
  const only =
    (...held: string[]) =>
    (r: string, a: string) =>
      held.includes(`${r}:${a}`);
  const context = (held: string[], department: string): NavContext => ({
    can: only(...held),
    scope: () => undefined,
    hasRole: () => false,
    department,
    employee: true,
    team: false,
    teamInbox: 0,
    meta: {},
  });
  const entries = (c: NavContext) =>
    visibleGroups(c).flatMap((g) =>
      g.items.filter((i) => i.to === '/procurement/prices').map((i) => `${g.code} ${i.label}`),
    );

  it('opens for a reader of either list, and for nobody else', () => {
    const { allow } = ACCESS_GATES.procurementPrices;
    expect(allow([], only('procurement.prices:view'))).toBe(true);
    expect(allow([], only('procurement.deliveryPrices:view'))).toBe(true);
    expect(allow([], only('procurement.requests:view'))).toBe(false);
  });

  it('is one menu entry per person: in «المشتريات» for whoever reads the containers, in «التشغيل» for Operations', () => {
    expect(
      entries(context(['procurement.prices:view', 'procurement.deliveryPrices:view'], 'procurement')),
    ).toEqual(['procurement nav.prcPrices']);
    expect(entries(context(['procurement.deliveryPrices:view'], 'ops'))).toEqual([
      'ops nav.opsDeliveryPrices',
    ]);
    // Slice 2: Sales reads the lowest prices from its own group; whoever may not read them has no entry.
    const reads = ['procurement.prices:view', 'procurement.deliveryPrices:view'];
    expect(entries(context(['sales.quotes:view', 'sales.quotes:create', ...reads], 'sales'))).toEqual([
      'sales nav.salesContainerPrices',
    ]);
    // Finance and the executive read quotes and make none: theirs stays in «المشتريات».
    expect(entries(context(['sales.quotes:view', ...reads], 'finance'))).toEqual([
      'procurement nav.prcPrices',
    ]);
    expect(entries(context(['sales.quotes:create'], 'sales'))).toEqual([]);
  });
});
