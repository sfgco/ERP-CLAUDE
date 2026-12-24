import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { PurchaseRequestPage } from '@/pages/procurement/RequestsPages';
import type { PrcMeta, PrcRequestFull } from '@/pages/procurement/_data';

/**
 * QA owner FLW-4 (2026-12-24) [PRC §2, §9; EP §9.1; DECISIONS §50]: «مفوَّض القسم يقرأ كل طلبات الشراء حقت قسمه، قراءة
 * فقط». The rule is the API's (`procurement/requests.service.ts`, `qa-owner-procurement.test.ts`): the delegate's page
 * carries no step and no edit, and says it is read only (`departmentReader`). The page shows what the server offers.
 */
const ID = 'a'.repeat(24);
const meta: PrcMeta = {
  staff: false,
  manager: false,
  executive: false,
  reader: false,
  canRaise: true,
  canSend: false,
  departments: [{ _id: 'd'.repeat(24), nameAr: 'التشغيل', manager: false }],
  types: [],
  units: [],
  priorities: [],
  sources: [],
  phases: [],
  people: [],
};
const request = (extra: Partial<PrcRequestFull>): PrcRequestFull => ({
  _id: ID,
  number: 'PRQ-2026-00001',
  departmentId: 'd'.repeat(24),
  departmentAr: 'التشغيل',
  requesterUserId: 'e'.repeat(24),
  requesterName: 'مدير تجريبي',
  sentByName: 'مدير تجريبي',
  sentAt: '2026-12-20T07:00:00.000Z',
  typeCode: 'supplies',
  typeAr: 'مواد تشغيلية',
  title: 'أوراق تغليف',
  itemsCount: 1,
  neededBy: '2026-12-30',
  priority: 'medium',
  priorityAr: 'متوسط',
  estimatedBudgetHalalas: null,
  state: 'under_review',
  stateAr: 'قيد المراجعة',
  buyerName: '',
  createdAt: '2026-12-20T07:00:00.000Z',
  updatedAt: '2026-12-20T07:00:00.000Z',
  items: [{ description: 'أوراق تغليف', quantity: 20, unit: 'كرتون', specifications: '' }],
  attachmentIds: [],
  projectRef: null,
  notes: '',
  completion: null,
  rejection: null,
  withdrawal: null,
  side: null,
  missing: [],
  actions: [],
  can: { edit: false, delete: false },
  log: [],
  ...extra,
});
function page(data: PrcRequestFull): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  qc.setQueryData(['procurement', 'meta'], meta);
  qc.setQueryData(['procurement', 'request', ID], data);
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
            { initialEntries: [`/purchase-requests/${ID}`] },
            h(Routes, null, h(Route, { path: '/purchase-requests/:id', element: h(PurchaseRequestPage) })),
          ),
        ),
      ),
    ),
  );
}
const button = (html: string, label: string) => new RegExp(`<button[^>]*>(?:<[^>]+>)*${label}<`).test(html);

describe('QA owner FLW-4 — the delegate reads the department’s purchase request, read only [DECISIONS §50]', () => {
  it('the delegate’s page says it is read only and shows no step and no edit', () => {
    const html = page(request({ departmentReader: true }));
    expect(html).toContain(ar.prc.request.delegateReadOnly);
    expect(html).toContain('PRQ-2026-00001');
    for (const label of [
      ar.prc.request.send,
      ar.prc.request.withdraw,
      ar.prc.request.answer,
      ar.actions.edit,
      ar.actions.delete,
      ar.prc.request.procurementFile,
    ])
      expect(button(html, label), label).toBe(false);
  });

  it('the manager’s page keeps its steps and has no read-only line', () => {
    const html = page(
      request({
        side: 'manager',
        departmentReader: false,
        actions: [{ code: 'withdraw', labelAr: 'سحب الطلب', requireReason: true }],
      }),
    );
    expect(html).not.toContain(ar.prc.request.delegateReadOnly);
    expect(button(html, ar.prc.request.withdraw)).toBe(true);
  });

  it('the copy is in the Arabic file and names the manager’s steps', () => {
    expect(ar.prc.request.delegateReadOnly).toMatch(/للقراءة فقط/);
    expect(ar.prc.request.delegateReadOnly).toMatch(/مدير القسم/);
  });
});
