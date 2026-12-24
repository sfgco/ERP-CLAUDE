import { describe, expect, it } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import {
  CustomerCodesSection,
  type CustomerCode,
  type CustomerCodePending,
} from '@/pages/sales/CustomerDocuments';

/**
 * «مستندات العميل» on the customer file [POL-ADM-001; SAL §4, §7.3; DECISIONS §52 ح]: every official code of the
 * customer's documents with its state, each opening its page, and a document still before its approval with its own
 * state and «يصدر الرمز عند الاعتماد» instead of a code. The rows are the API's (`customerFile.ts`, tested in
 * `sales-customer-codes.test.ts`); every name and number here is invented.
 */
const L = ar.sales.customers.docs.customerCodes;

function render(el: ReactElement): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  return renderToStaticMarkup(
    h(QueryClientProvider, { client: qc }, h(PreferencesProvider, null, h(MemoryRouter, null, el))),
  );
}
const code = (o: Partial<CustomerCode>): CustomerCode => ({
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
  ...o,
});
const pending: CustomerCodePending = {
  kind: 'quote',
  documentId: 'q9',
  recordNumber: 'QUO-2026-00009',
  version: 2,
  link: '/sales/quotes/q9',
  state: 'pending_approval',
  stateAr: 'بانتظار الاعتماد',
};

describe('§52 ح — «مستندات العميل»', () => {
  it('lists each code with its kind, classification, state and the record’s internal reference, linked to its page', () => {
    const html = render(
      h(CustomerCodesSection, {
        codes: [
          code({ state: 'superseded', stateAr: 'مستبدل بإصدار معدّل', amendedBy: 'QTN-GEN-2026-002' }),
          code({
            code: 'CTR-CLN-2026-001',
            kind: 'contract',
            classificationAr: 'نظافة',
            documentId: 'c1',
            recordNumber: 'CNT-2026-00001',
            link: '/sales/contracts/c1',
            state: 'cancelled',
            stateAr: 'ملغي',
            cancelReason: 'طلب العميل إنهاء العقد',
          }),
          code({
            code: 'CRT-CMP-2026-001',
            kind: 'sus_certificate',
            classificationAr: 'إنجاز',
            documentId: 's1',
            recordNumber: 'CRT-2026-00001',
            link: '/sustainability/certificates',
          }),
        ],
        pending: [],
      }),
    );
    expect(html).toContain(L.title);
    expect(html).toContain('QTN-GEN-2026-001');
    expect(html).toContain('href="/sales/quotes/q1"');
    expect(html).toContain('href="/sales/contracts/c1"');
    expect(html).toContain('href="/sustainability/certificates"');
    for (const kind of ['quote', 'contract', 'sus_certificate'] as const)
      expect(html).toContain(L.kinds[kind]);
    expect(html).toContain('نظافة');
    expect(html).toContain('QUO-2026-00001');
    expect(html).toContain('مستبدل بإصدار معدّل');
    expect(html).toContain(L.amendedBy.replace('{{code}}', 'QTN-GEN-2026-002'));
    expect(html).toContain(L.cancelReason.replace('{{reason}}', 'طلب العميل إنهاء العقد'));
    expect(html).not.toContain(L.awaiting);
  });

  it('a document before its approval shows its state and «يصدر الرمز عند الاعتماد», and no code', () => {
    const html = render(h(CustomerCodesSection, { codes: [], pending: [pending] }));
    expect(L.awaiting).toBe('يصدر الرمز عند الاعتماد');
    expect(html).toContain(L.awaiting);
    expect(html).toContain('بانتظار الاعتماد');
    expect(html).toContain('QUO-2026-00009');
    expect(html).toContain('href="/sales/quotes/q9"');
    expect(html).not.toMatch(/QTN-GEN-\d{4}-\d{3}/);
  });

  it('says so when there is nothing yet, and when the reader may see none of the lists', () => {
    expect(render(h(CustomerCodesSection, { codes: [], pending: [] }))).toContain(L.empty);
    expect(render(h(CustomerCodesSection, { codes: null, pending: null }))).toContain(
      ar.sales.customers.docs.noAccess,
    );
  });

  it('every kind the API returns has its Arabic label', () => {
    expect(Object.keys(L.kinds).sort()).toEqual(['certificate', 'contract', 'quote', 'sus_certificate']);
    for (const v of Object.values(L.kinds)) expect(v).toBeTruthy();
  });
});
