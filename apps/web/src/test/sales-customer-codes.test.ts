import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CUSTOMER_CODE_KINDS } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import {
  CustomerCodesCard,
  codeNote,
  type CustomerCode,
  type CustomerCodePending,
} from '../pages/sales/CustomerCodes';
import { STATE_TONE } from '../pages/coding/_data';

/**
 * «مستندات العميل» on the customer file [POL-ADM-001; DECISIONS §47, §52 ح]: the official codes of the customer's
 * quotes, contracts and cooperation certificates — and Sustainability's certificates to the entity of the customer's
 * party — with their state, and a document still before its approval with its own state and «يصدر الرمز عند الاعتماد».
 * The rows are the API's; the page only names them. Every name and number here is invented.
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const docs = ar.sales.customers.docs as unknown as Record<string, unknown>;

describe('§52 ح — «مستندات العميل»', () => {
  it('names every kind the API returns (one shared list), and every state of «سجل الترميز» has its tone', () => {
    expect([...CUSTOMER_CODE_KINDS]).toEqual(['quote', 'contract', 'certificate', 'sus_certificate']);
    const kinds = docs.codeKinds as Record<string, string>;
    expect(Object.keys(kinds).sort()).toEqual([...CUSTOMER_CODE_KINDS].sort());
    for (const k of CUSTOMER_CODE_KINDS) expect(kinds[k], k).toMatch(/\p{Script=Arabic}/u);
    expect(Object.keys(STATE_TONE).sort()).toEqual(['approved', 'cancelled', 'superseded']);
    for (const key of [
      'codes',
      'codesEmpty',
      'codesHint',
      'recordNumber',
      'issuedOn',
      'codeAmendedBy',
      'codeAmends',
      'codeCancelReason',
      'codeAwaiting',
    ])
      expect(docs[key], key).toMatch(/\p{Script=Arabic}/u);
    expect(docs.codeAwaiting).toBe('يصدر الرمز عند الاعتماد');
  });

  it('notes what replaced a code, what it amends, or why it was cancelled', () => {
    const base = { amendsCode: null, amendedBy: null, cancelReason: '' };
    expect(codeNote({ ...base, state: 'approved' })).toBeNull();
    expect(codeNote({ ...base, state: 'superseded', amendedBy: 'QTN-GEN-2026-002' })).toEqual({
      key: 'codeAmendedBy',
      code: 'QTN-GEN-2026-002',
    });
    expect(codeNote({ ...base, state: 'cancelled', cancelReason: 'سبب تجريبي' })).toEqual({
      key: 'codeCancelReason',
      reason: 'سبب تجريبي',
    });
    // A new version that is itself live names the code it amends.
    expect(codeNote({ ...base, state: 'approved', amendsCode: 'QTN-GEN-2026-001' })).toEqual({
      key: 'codeAmends',
      code: 'QTN-GEN-2026-001',
    });
    for (const n of ['codeAmendedBy', 'codeAmends', 'codeCancelReason']) expect(docs[n], n).toBeTruthy();
  });

  it('sits at the top of «العقود والمستندات», each row opening its page, the code left to right', () => {
    const page = read('pages/sales/CustomerDocuments.tsx');
    expect(page.replace(/\s+/g, ' ')).toContain(
      '<CustomerCodesCard customerId={customerId} codes={d.codes ?? null} pending={d.codesPending ?? null} />',
    );
    const card = read('pages/sales/CustomerCodes.tsx');
    expect(card).toContain('<Link to={c.link}');
    expect(card).toContain('<Link to={p.link}');
    expect(card).toContain('TAP_BLOCK');
    expect(card).toMatch(/<bdi dir="ltr"/);
    // C19: no copy in the component itself.
    expect(card.replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')).not.toMatch(
      /\p{Script=Arabic}/u,
    );
  });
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
const kinds = docs.codeKinds as Record<string, string>;

describe('§52 ح — the card as the reader sees it', () => {
  it('each code with its kind, classification, state and internal reference, opening its page', () => {
    const html = render(
      h(CustomerCodesCard, {
        customerId: 'cu1',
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
    expect(html).toContain(docs.codes as string);
    expect(html).toContain('QTN-GEN-2026-001');
    for (const href of ['/sales/quotes/q1', '/sales/contracts/c1', '/sustainability/certificates'])
      expect(html).toContain(`href="${href}"`);
    for (const kind of ['quote', 'contract', 'sus_certificate']) expect(html).toContain(kinds[kind]);
    expect(html).toContain('نظافة');
    expect(html).toContain('QUO-2026-00001');
    expect(html).toContain('مستبدل بإصدار معدّل');
    expect(html).toContain('QTN-GEN-2026-002');
    expect(html).toContain('طلب العميل إنهاء العقد');
    expect(html).not.toContain(docs.codeAwaiting as string);
  });

  it('a document before its approval shows its state and «يصدر الرمز عند الاعتماد», and no code', () => {
    const html = render(h(CustomerCodesCard, { customerId: 'cu1', codes: [], pending: [pending] }));
    expect(html).toContain(docs.codeAwaiting as string);
    expect(html).toContain('بانتظار الاعتماد');
    expect(html).toContain('QUO-2026-00009');
    expect(html).toContain('href="/sales/quotes/q9"');
    expect(html).not.toMatch(/QTN-GEN-\d{4}-\d{3}/);
  });

  it('says so when there is nothing yet, and when the reader may see none of the lists', () => {
    expect(render(h(CustomerCodesCard, { customerId: 'cu1', codes: [], pending: [] }))).toContain(
      docs.codesEmpty as string,
    );
    expect(render(h(CustomerCodesCard, { customerId: 'cu1', codes: null, pending: null }))).toContain(
      docs.noAccess as string,
    );
  });
});
