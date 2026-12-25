import { describe, expect, it } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { FinInboxPage } from '@/pages/finance/InboxPage';
import { FinReviewPage } from '@/pages/finance/ReviewPage';
import type { FinCaseFile, FinCaseRow, FinInboxMeta } from '@/pages/finance/_data';

/**
 * QA owner FLW-3 (DECISIONS §50) on the web: an «اعتماد فقط» file Finance closed with its source shows «مغلق» under
 * «المنتهية» in the inbox, and its page says it closed by itself with its source, with the log line «إغلاق تلقائي مع
 * المصدر» by «النظام» — all in Arabic from the translation file. The API test (`qa-owner-finance.test.ts`) proves the move.
 */
const ID = '64b0000000000000000000aa';
const row: FinCaseRow = {
  _id: '64b0000000000000000000bb',
  sourceType: 'sales_request',
  sourceTypeAr: 'طلب مبيعات',
  sourceId: ID,
  number: 'CLN-2026-00001',
  departmentCode: 'sales',
  departmentAr: 'المبيعات',
  kind: 'approval_only',
  kindAr: 'اعتماد فقط',
  title: 'عقد نظافة — عميل تجريبي',
  stateAr: 'تم الإغلاق بنجاح',
  finState: 'closed',
  finStateAr: 'مغلق',
  priority: 'normal',
  receivedAt: '2026-12-20T09:00:00.000Z',
  sourceAmountHalalas: null,
  totalHalalas: null,
  approvedHalalas: null,
  payeeName: '',
  supplierInvoiceNumber: '',
  dueDate: null,
  reviewerUserId: null,
  reviewerName: '',
  requiredRole: '',
  requiredRoleAr: '',
  flags: [],
  reviewDueAt: null,
};
const caseFile: FinCaseFile = {
  ...row,
  facts: [],
  attachments: [],
  sourceLog: [],
  sourceLink: `/sales/requests/${ID}`,
  figuresFrom: 'entered',
  figures: null,
  lines: [],
  supplier: null,
  authority: { role: 'finance_manager', roleAr: 'مدير المالية', unset: false },
  approvalSteps: [],
  approvedAt: '2026-12-21T09:00:00.000Z',
  completions: [],
  events: [
    {
      type: 'closed_with_source',
      byName: 'النظام',
      at: '2026-12-22T09:00:00.000Z',
      note: 'أُغلق ملف المالية تلقائياً لانتهاء مصدره: «تم الإغلاق بنجاح»',
    },
  ],
  actions: [],
  can: { take: false, figures: false },
  ledger: {
    payments: [],
    paymentState: null,
    custody: null,
    lastPaidAt: null,
    canPay: false,
    canReverse: false,
    payBlockedAr: '',
    payingAccounts: [],
    proofRequired: false,
    advanceRequired: false,
  },
  closedAt: '2026-12-22T09:00:00.000Z',
  closedWithSource: {
    at: '2026-12-22T09:00:00.000Z',
    sourceStateAr: 'تم الإغلاق بنجاح',
    event: 'sales.request.closed_success',
    transition: 'close_success',
  },
  lists: { expenseTypes: [], taxCategories: [], costCentres: [] },
};
const meta: FinInboxMeta = {
  queues: [
    { queue: 'review', count: 0 },
    { queue: 'completion', count: 0 },
    { queue: 'approval', count: 0 },
    { queue: 'approved', count: 0 },
    { queue: 'payment', count: 0 },
    { queue: 'done', count: 1 },
  ],
  mine: 0,
  late: 0,
  reviewTargetSet: false,
  sources: [{ code: 'sales_request', labelAr: 'طلب مبيعات' }],
  departments: [{ code: 'sales', nameAr: 'المبيعات' }],
  finance: true,
  financeManager: true,
  executive: false,
  invoiceApprovals: [],
};

function render(
  path: string,
  route: string,
  el: ReactElement,
  data: [readonly unknown[], unknown][],
): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  for (const [key, value] of data) qc.setQueryData(key, value);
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
            { initialEntries: [path] },
            h(Routes, null, h(Route, { path: route, element: el })),
          ),
        ),
      ),
    ),
  );
}

describe('QA owner FLW-3 — the closed approval-only file on Finance’s screens [FIN §5; DECISIONS §50]', () => {
  it('FLW-3: the inbox lists it under «المنتهية» with «مغلق» and the source’s own «تم الإغلاق بنجاح»', () => {
    const params = {
      queue: 'done',
      source: null,
      department: null,
      priority: null,
      flag: null,
      mine: null,
      late: null,
      from: null,
      to: null,
      q: null,
      page: 1,
      limit: 20,
    };
    const html = render('/finance/inbox?queue=done', '/finance/inbox', h(FinInboxPage), [
      [['finance', 'inbox', 'meta'], meta],
      [['finance', 'inbox', params], { items: [row], total: 1 }],
    ]);
    expect(html).toContain(ar.fin.inbox.queues.done);
    expect(html).toContain('CLN-2026-00001');
    expect(html).toContain(`>${ar.fin.states.closed}<`);
    expect(html).toContain(`${ar.fin.inbox.sourceState}: تم الإغلاق بنجاح`);
    expect(html).toContain('اعتماد فقط');
  });

  it('FLW-3: the file page says it closed by itself with its source, and its log names the move in Arabic', () => {
    const html = render(
      `/finance/review/sales_request/${ID}`,
      '/finance/review/:sourceType/:id',
      h(FinReviewPage),
      [[['finance', 'case', 'sales_request', ID], caseFile]],
    );
    expect(ar.fin.review.events.closed_with_source).toBe('إغلاق تلقائي مع المصدر');
    expect(ar.fin.review.closedWithSource).toContain('{{at}}');
    expect(ar.fin.review.closedWithSource).toContain('{{state}}');
    expect(html).toContain(ar.fin.review.events.closed_with_source);
    expect(html).toContain('النظام');
    expect(html).toContain('لانتهاء مصدره («تم الإغلاق بنجاح»)');
    // Not the payable file's «أُرشف … لا تُسجَّل عليه مدفوعات» notice, and no raw code.
    expect(html).not.toContain(ar.fin.pay.closed.split('{{at}}')[0]!);
    expect(html).not.toContain('closed_with_source');
  });

  it('FLW-3: the notice names the state the source had when the file closed, not the one it moved to since (a return after the receipt)', () => {
    const PID = '64b0000000000000000000cc';
    const purchase: FinCaseFile = {
      ...caseFile,
      sourceType: 'prc_request',
      sourceTypeAr: 'طلب شراء',
      sourceId: PID,
      number: 'PRQ-2026-00001',
      stateAr: 'استلام جزئي',
      closedWithSource: {
        at: caseFile.closedAt!,
        sourceStateAr: 'تم الاستلام',
        event: 'procurement.request.updated',
        transition: 'receive_full',
      },
    };
    const html = render(
      `/finance/review/prc_request/${PID}`,
      '/finance/review/:sourceType/:id',
      h(FinReviewPage),
      [[['finance', 'case', 'prc_request', PID], purchase]],
    );
    expect(html).toContain('لانتهاء مصدره («تم الاستلام»)');
    expect(html).not.toContain('لانتهاء مصدره («استلام جزئي»)');
  });

  it('FLW-3: a payable file Finance closed and archived keeps its own notice', () => {
    const payable: FinCaseFile = {
      ...caseFile,
      kind: 'payable',
      kindAr: 'مستحق السداد',
      closedWithSource: null,
      events: [],
    };
    const html = render(
      `/finance/review/sales_request/${ID}`,
      '/finance/review/:sourceType/:id',
      h(FinReviewPage),
      [[['finance', 'case', 'sales_request', ID], payable]],
    );
    expect(html).toContain(ar.fin.pay.closed.split('{{at}}')[0]!);
    expect(html).not.toContain('لانتهاء مصدره');
  });
});

describe('«ورقة مراجعة المالية» — «تنزيل PDF» on the file page [FIN §5, §11; DECISIONS §52 ط]', () => {
  it('the file page offers the review sheet beside its header actions, labelled from the translation file', () => {
    const html = render(
      `/finance/review/sales_request/${ID}`,
      '/finance/review/:sourceType/:id',
      h(FinReviewPage),
      [[['finance', 'case', 'sales_request', ID], caseFile]],
    );
    expect(html).toContain(ar.pdfDoc.download);
    expect(html).toContain(`title="${ar.pdfDoc.hint}"`);
    // Beside «استقبال ومراجعة الفواتير» and «فتح السجل الأصلي», in the header's wrapping row (no overflow at 375px).
    const header = html.slice(0, html.indexOf(ar.fin.review.openSource));
    expect(header).toContain(ar.pdfDoc.download);
    expect(header).toContain('flex flex-wrap gap-2');
  });
});
