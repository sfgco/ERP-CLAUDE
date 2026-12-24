import { describe, expect, it } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NOTIFICATION_TITLES_AR, NOTIFICATION_TYPES } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import { VisitItem, type VisitCard } from '@/pages/ops/VisitsPages';

/**
 * QA owner FLW-13, web side [OPS §2.4, §7; DECISIONS §50 «قرارات المالك 2026-12-24»]: the visit the system cancelled with
 * its request shows on the field employee's day as «ملغاة» with its reason and nothing to do on it; its notice and its log
 * row are named in Arabic. The API refuses every step on it (`apps/api/src/qa-owner-ops.test.ts`).
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const render = (el: ReactElement) =>
  renderToStaticMarkup(
    h(
      QueryClientProvider,
      { client: new QueryClient() },
      h(PreferencesProvider, null, h(MemoryRouter, null, el)),
    ),
  );
const reason =
  'أُلغيت تلقائياً: «سحب التحويل» على طلب خدمة العملاء TRF-2026-00001 — السبب: العميل ألغى الطلب';
const card = (over: Partial<VisitCard>): VisitCard => ({
  _id: '64b000000000000000000001',
  number: 'VST-2026-00001',
  sourceType: 'cs_transfer',
  sourceId: '64b000000000000000000002',
  sourceNumber: 'TRF-2026-00001',
  departmentAr: 'خدمة العملاء',
  type: 'collect',
  typeAr: 'جمع',
  finishRuleAr: '',
  beneficiaryName: 'جهة تجريبية',
  contact: { name: '', phone: '' },
  region: 'الرياض',
  city: 'الرياض',
  address: '',
  locationUrl: '',
  lat: null,
  lng: null,
  scheduledStart: '2026-12-24T07:00:00.000Z',
  scheduledEnd: '2026-12-24T08:00:00.000Z',
  assignees: [],
  teamId: null,
  teamName: '',
  final: false,
  state: 'cancelled',
  stateAr: 'ملغاة',
  reason,
  late: false,
  ...over,
});

describe('QA owner FLW-13 — the cancelled visit on the field employee’s day [OPS §2.4, §7]', () => {
  it('shows «ملغاة» with its reason and no camera; a visit under way keeps its camera and shows no reason line', () => {
    const cancelled = render(h(VisitItem, { v: card({}) }));
    expect(cancelled).toContain('ملغاة');
    expect(cancelled).toContain(reason);
    expect(cancelled).not.toContain('?photo=1');
    const working = render(
      h(VisitItem, { v: card({ state: 'in_progress', stateAr: 'قيد التنفيذ', reason: '' }) }),
    );
    expect(working).toContain('?photo=1');
    expect(working).not.toContain('أُلغيت تلقائياً');
  });

  it('the notice is a known type with an Arabic title, labelled and in the Operations group; the log row is named', () => {
    expect(NOTIFICATION_TYPES as readonly string[]).toContain('ops.visit.cancelled');
    expect(NOTIFICATION_TITLES_AR['ops.visit.cancelled']).toBe('أُلغيت زيارة ميدانية مع إلغاء طلبها أو سحبه');
    expect(ar.notifications.types.ops.visit.cancelled).toBe('زيارة ملغاة مع طلبها');
    expect(read('../pages/NotificationsPage.tsx')).toContain("'ops.visit.cancelled'");
    expect(ar.ops.visits.event.source_closed).toBe('إلغاء تلقائي مع إلغاء الطلب أو سحبه');
  });

  it('the two notices that cancel nothing — a request suspended, a visit with weights to finish — are known, titled and grouped', () => {
    const page = read('../pages/NotificationsPage.tsx');
    for (const type of ['ops.visit.finish_required', 'ops.job.suspended'] as const) {
      expect(NOTIFICATION_TYPES as readonly string[]).toContain(type);
      expect(NOTIFICATION_TITLES_AR[type]).toMatch(/[؀-ۿ]/);
      expect(page).toContain(`'${type}'`);
    }
    expect(ar.notifications.types.ops.visit.finish_required).toBe('زيارة بانتظار إنهائها');
    expect(ar.notifications.types.ops.job.suspended).toBe('طلب موقوف بزيارة مفتوحة');
  });

  it('the monthly report names a first visit cancelled with its request and says it is out of the on-time rate', () => {
    expect(ar.ops.monthly.facts.source).toBe('أُلغيت مع طلبها');
    expect(ar.ops.monthly.blocks.bySource).toContain('{{n}}');
    expect(read('../pages/ops/MonthlyReportPage.tsx')).toContain("t('ops.monthly.blocks.bySource'");
  });
});
