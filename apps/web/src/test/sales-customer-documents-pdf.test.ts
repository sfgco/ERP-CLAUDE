import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { printPath } from '@/shared/ui/PdfButton';
import type * as PdfModule from '@/shared/ui/PdfButton';
import {
  CUSTOMER_DOCUMENTS_PRINT,
  CustomerCodesCard,
  type CustomerCode,
  type CustomerCodePending,
} from '../pages/sales/CustomerCodes';

/**
 * «تنزيل PDF» on «مستندات العميل» [SAL §7.3; POL-ADM-001; DECISIONS §52 ط, ح]: the button sits in the card's header
 * once the card has loaded — an empty card too — and opens the printable page of the customer's documents,
 * `GET /api/v1/print/sales.customer-documents/:customerId`; a reader who may see none of the lists has no button.
 * The real button is rendered; the wrapper only shows the address it opens (the page has no DOM to click in).
 * Every name and number here is invented.
 */
vi.mock('@/shared/ui/PdfButton', async (importOriginal) => {
  const real = await importOriginal<typeof PdfModule>();
  const { createElement } = await import('react');
  return {
    ...real,
    PdfButton: (p: Parameters<typeof real.PdfButton>[0]) =>
      createElement(
        'span',
        { 'data-print': p.href ?? (p.kind && p.id ? real.printPath(p.kind, p.id) : '') },
        createElement(real.PdfButton, p),
      ),
  };
});

function render(el: ReactElement): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  return renderToStaticMarkup(
    h(
      QueryClientProvider,
      { client: qc },
      h(PreferencesProvider, null, h(ToastProvider, null, h(MemoryRouter, null, el))),
    ),
  );
}
const CUSTOMER = '64b7f0c2a1b2c3d4e5f60718';
const code: CustomerCode = {
  code: 'QTN-GEN-2026-001',
  kind: 'quote',
  typeAr: 'عروض الأسعار',
  classification: 'QTN-GEN',
  classificationAr: 'عام',
  documentId: 'q1',
  recordNumber: 'QUO-2026-00001',
  link: '/sales/quotes/q1',
  issuedAt: '2026-12-20T07:00:00.000Z',
  state: 'approved',
  stateAr: 'معتمد',
  amendsCode: null,
  amendedBy: null,
  cancelledAt: null,
  cancelReason: '',
};
const pending: CustomerCodePending = {
  kind: 'contract',
  documentId: 'c9',
  recordNumber: 'CNT-2026-00009',
  version: 1,
  link: '/sales/contracts/c9',
  state: 'draft',
  stateAr: 'مسودة',
};
const href = `/api/v1/print/sales.customer-documents/${CUSTOMER}`;
const label = ar.pdfDoc.download;

describe('§52 ط — «مستندات العميل» › «تنزيل PDF»', () => {
  it('the card’s header opens the printable page of this customer’s documents', () => {
    expect(CUSTOMER_DOCUMENTS_PRINT).toBe('sales.customer-documents');
    expect(printPath(CUSTOMER_DOCUMENTS_PRINT, CUSTOMER)).toBe(href);
    const html = render(h(CustomerCodesCard, { customerId: CUSTOMER, codes: [code], pending: [pending] }));
    expect(html).toContain(`data-print="${href}"`);
    expect(html).toContain(label);
    // In the header, beside the card's title, before the rows.
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    expect(header).toContain(ar.sales.customers.docs.codes);
    expect(header).toContain(label);
    expect(html.indexOf(label)).toBeLessThan(html.indexOf('QTN-GEN-2026-001'));
    expect(html.match(new RegExp(label, 'g'))).toHaveLength(1);
  });

  it('an empty card has the button too (it prints the empty sentence); no list to see, no button', () => {
    for (const p of [[], null]) {
      const empty = render(h(CustomerCodesCard, { customerId: CUSTOMER, codes: [], pending: p }));
      expect(empty).toContain(ar.sales.customers.docs.codesEmpty);
      expect(empty).toContain(`data-print="${href}"`);
    }
    const none = render(h(CustomerCodesCard, { customerId: CUSTOMER, codes: null, pending: null }));
    expect(none).toContain(ar.sales.customers.docs.noAccess);
    expect(none).not.toContain('data-print');
    expect(none).not.toContain(label);
  });

  it('the customer file passes its id; the copy stays in the locale file', () => {
    const web = join(__dirname, '..');
    const page = readFileSync(join(web, 'pages/sales/CustomerDocuments.tsx'), 'utf8');
    expect(page.replace(/\s+/g, ' ')).toContain('<CustomerCodesCard customerId={customerId}');
    const card = readFileSync(join(web, 'pages/sales/CustomerCodes.tsx'), 'utf8');
    expect(card).toContain('<PdfButton kind={CUSTOMER_DOCUMENTS_PRINT} id={customerId} />');
    expect(card.replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')).not.toMatch(
      /\p{Script=Arabic}/u,
    );
    expect(label).toBe('تنزيل PDF');
  });
});
