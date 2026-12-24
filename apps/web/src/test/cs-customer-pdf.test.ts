import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../i18n';
import ar from '../locales/ar/common.json';
import type * as PdfModule from '@/shared/ui/PdfButton';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { CsCustomerPage } from '@/pages/cs/CustomersPages';
import { ShareLogPage } from '@/pages/cs/SharePages';
import type { CustomerFile } from '@/pages/cs/_data';

/**
 * «تنزيل PDF» on Customer Service's customer file [CS §6.3, §6.6; DECISIONS §52 ط]: the page header carries the one
 * PDF button, pointed at this customer's printable page `cs.customer-file` — the kind the API registers in
 * `modules/cs/print.ts`. What the print holds is the API's (the share policy, `cs-print.test.ts`); the button is for
 * every reader of the page. The button opens its page on click, so the test wraps it to show the address it opens.
 * Every name and number is invented.
 */
vi.mock('@/shared/ui/PdfButton', async (importOriginal) => {
  const real = await importOriginal<typeof PdfModule>();
  return {
    ...real,
    PdfButton: (p: Parameters<typeof real.PdfButton>[0]) =>
      h('span', { 'data-href': real.printPath(p.kind ?? '', p.id ?? '') }, h(real.PdfButton, p)),
  };
});

const ID = 'c'.repeat(24);
const web = join(__dirname, '..');
const api = join(web, '..', '..', 'api', 'src');
const read = (p: string) => readFileSync(p, 'utf8');

const file = (customer: Partial<CustomerFile['customer']> = {}): CustomerFile =>
  ({
    customer: {
      _id: ID,
      number: 'CUS-2026-00061',
      kind: 'organization',
      nameAr: 'جهة تجريبية',
      segment: null,
      contacts: [],
      ...customer,
    },
    conversations: [],
    counts: { conversations: 0, open: 0, complaints: 0 },
    data: {},
    hidden: [],
    can: { setSegment: false },
    segments: [],
  }) as unknown as CustomerFile;

function page(data: CustomerFile): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  qc.setQueryData(['cs', 'customer', ID], data);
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
          h(
            MemoryRouter,
            { initialEntries: [`/cs/customers/${ID}`] },
            h(Routes, null, h(Route, { path: '/cs/customers/:id', element: h(CsCustomerPage) })),
          ),
        ),
      ),
    ),
  );
}
/** The page header: everything before the counters under it (the page rendered, not its spinner). */
function header(html: string): string {
  const end = html.indexOf('grid-cols-3');
  expect(end, html).toBeGreaterThan(html.indexOf('<h1'));
  expect(html.indexOf('<h1')).toBeGreaterThanOrEqual(0);
  return html.slice(0, end);
}

describe('§52 ط — «تنزيل PDF» on the customer file', () => {
  it('the header carries the PDF button for this customer’s print', () => {
    const html = page(
      file({ phone: '0500000061', email: 'print@example.test', ownerName: 'arwa' } as Partial<
        CustomerFile['customer']
      >),
    );
    const top = header(html);
    expect(top).toContain(`data-href="/api/v1/print/cs.customer-file/${ID}"`);
    expect(top).toContain(ar.pdfDoc.download);
    expect(top).toContain(`title="${ar.pdfDoc.hint}"`);
    expect(top).toContain('print:hidden');
    expect(html.match(/data-href="\/api\/v1\/print\//g)).toHaveLength(1);
  });

  it('is there for a reader without the basic data too (name and number only)', () => {
    const top = header(page(file()));
    expect(top).toContain(`data-href="/api/v1/print/cs.customer-file/${ID}"`);
    expect(top).toContain(ar.pdfDoc.download);
  });

  it('points at the kind the API registers and loads', async () => {
    const real = await vi.importActual<typeof PdfModule>('@/shared/ui/PdfButton');
    expect(real.printPath('cs.customer-file', ID)).toBe(`/api/v1/print/cs.customer-file/${ID}`);
    expect(read(join(api, 'modules', 'cs', 'print.ts'))).toContain("kind: 'cs.customer-file'");
    expect(read(join(api, 'printables.ts'))).toContain("import './modules/cs/print';");
  });
});

describe('§52 ط — a print of the file in «سجل الاطلاع والإرسال»', () => {
  it('shows the row’s note, the marker of a print, under its kind', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    const row = {
      _id: 'r'.repeat(24),
      at: '2026-12-25T09:00:00Z',
      action: 'download',
      dataKindAr: ar.cs.share.contracts,
      recordNumber: 'CNT-2026-09061',
      channelAr: '',
      recipient: '',
      customerId: ID,
      customerName: 'جهة تجريبية',
      customerNumber: 'CUS-2026-00061',
      byName: 'arwa',
      note: 'ملف العميل PDF',
    };
    qc.setQueryData(['cs', 'share-log', { customerId: '', action: '', mine: '', limit: 100 }], {
      items: [row],
      total: 1,
    });
    const html = renderToStaticMarkup(
      h(
        QueryClientProvider,
        { client: qc },
        h(
          PreferencesProvider,
          null,
          h(ToastProvider, null, h(MemoryRouter, { initialEntries: ['/cs/share-log'] }, h(ShareLogPage))),
        ),
      ),
    );
    expect(html).toContain('CNT-2026-09061');
    expect(html).toContain('ملف العميل PDF');
  });
});
