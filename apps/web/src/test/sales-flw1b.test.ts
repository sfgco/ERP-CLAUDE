import { describe, expect, it } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FINANCE_OPTION_TYPES,
  OPS_STAGE_STATES,
  SALES_SERVICE_TYPES,
  type RequestRoute,
} from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { NewRequestPage } from '@/pages/sales/requests/NewRequestPage';
import { RouteStrip } from '@/pages/sales/requests/RouteStrip';
import { FinanceOption, financeOptionMode, hasFinanceOption } from '@/pages/sales/requests/FinanceOption';

/**
 * QA owner FLW-1b (2026-12-24) [SAL §5.2, §5.3 «استكمال الاعتمادات المالية والمشتريات عند الحاجة», §6.1; DECISIONS §50]:
 * «حط خيار ان يمديك تحولها للمالية». A sorting or cleaning contract carries the option «تحويل للمالية» on its form and on
 * its page; «مسار الطلب» shows Finance only when the request passes there. The rule is the API's (`requests.service.ts`,
 * `route.ts`, `qa-flows-sales.test.ts` «FLW-1b»); the page only hides what the API refuses — a recorded option is taken
 * off by the Sales manager alone, and not after Finance acted on it.
 */
const webSrc = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(join(webSrc, p), 'utf8');
const route = ar.sales.requests.route;

function render(el: ReactElement, opts: { path?: string; at?: string } = {}): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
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
            { initialEntries: [opts.at ?? '/'] },
            h(Routes, null, h(Route, { path: opts.path ?? '/', element: el })),
          ),
        ),
      ),
    ),
  );
}
const newForm = (type: string) =>
  render(h(NewRequestPage), { path: '/sales/requests/new/:type', at: `/sales/requests/new/${type}` });
const strip = (stages: RequestRoute['stages'], atSales = false) =>
  render(h(RouteStrip, { route: { stages, atSales, closed: false } }));
const checkbox = (html: string) => html.match(/<input type="checkbox"[^>]*>/)?.[0];

describe('FLW-1b — «تحويل للمالية» on the new request’s form', () => {
  it('is the option of the two contracts only, from the shared list the API reads', () => {
    expect([...FINANCE_OPTION_TYPES]).toEqual(['sortingContract', 'cleaningContract']);
    for (const type of SALES_SERVICE_TYPES)
      expect(hasFinanceOption(type), type).toBe(type === 'sortingContract' || type === 'cleaningContract');
  });

  it('a sorting or a cleaning contract shows an unticked checkbox «تحويل للمالية» with what it means; other services do not', () => {
    for (const type of ['sortingContract', 'cleaningContract']) {
      const html = newForm(type);
      expect(html, type).toContain(route.needsFinanceApproval);
      const box = checkbox(html);
      expect(box, type).toBeDefined();
      expect(box, type).not.toContain('checked');
      expect(html, type).toContain(route.financeOption.off);
    }
    for (const type of ['containerSale', 'containerRental', 'destruction', 'scrap', 'materialSale'])
      expect(newForm(type), type).not.toContain(route.needsFinanceApproval);
  });

  it('the form sends the answer for the two contracts, ticked or not, and nothing for the other services', () => {
    const src = read('pages/sales/requests/NewRequestPage.tsx');
    expect(src).toContain('...(financeOption ? { needsFinanceApproval: toFinance } : {}),');
    expect(src).toContain('<FinanceOption checked={toFinance} mode="edit" onChange={setToFinance} />');
  });
});

describe('FLW-1b — «تحويل للمالية» on the request’s page, as the API lets the reader change it', () => {
  const contract = {
    type: 'sortingContract',
    state: 'contracting',
    canEdit: true,
    holder: 'sales',
    relations: ['owner'],
  };
  const manager = { ...contract, relations: ['sales_manager'] };

  it('the rep turns it on; once on, only the Sales manager takes it off — the rep sees the answer, not the control', () => {
    expect(financeOptionMode({ ...contract, needsFinanceApproval: false })).toEqual({ mode: 'edit' });
    expect(financeOptionMode({ ...contract, needsFinanceApproval: true })).toEqual({
      mode: 'read',
      note: 'managerOnly',
    });
    expect(financeOptionMode({ ...manager, needsFinanceApproval: true })).toEqual({ mode: 'edit' });
    const rep = render(h(FinanceOption, { checked: true, mode: 'read', note: 'managerOnly' }));
    expect(checkbox(rep)).toBeUndefined();
    expect(rep).toContain(route.needsFinanceApproval);
    expect(rep).toContain(`<strong>${route.yes}</strong>`);
    expect(rep).toContain(route.financeOption.managerOnly);
    const mgr = render(h(FinanceOption, { checked: true, mode: 'edit' }));
    expect(checkbox(mgr)).toContain('checked');
    expect(mgr).toContain(route.financeOption.on);
  });

  it('nobody changes it while Finance holds the request or after it approved; after Finance asked for completion it stays', () => {
    expect(financeOptionMode({ ...manager, holder: 'finance', needsFinanceApproval: true })).toEqual({
      mode: 'read',
    });
    expect(
      financeOptionMode({ ...manager, needsFinanceApproval: true, finance: { decision: 'approved' } }),
    ).toEqual({ mode: 'read' });
    expect(
      financeOptionMode({ ...manager, needsFinanceApproval: true, finance: { decision: 'needs_info' } }),
    ).toEqual({ mode: 'read', note: 'financeDecided' });
    // Turning it on stays open while Sales holds the request, as the other answers.
    expect(
      financeOptionMode({ ...contract, needsFinanceApproval: false, finance: { decision: 'needs_info' } }),
    ).toEqual({ mode: 'edit' });
    expect(financeOptionMode({ ...contract, canEdit: false, needsFinanceApproval: false })).toEqual({
      mode: 'read',
    });
    expect(render(h(FinanceOption, { checked: true, mode: 'read', note: 'financeDecided' }))).toContain(
      route.financeOption.financeDecided,
    );
  });

  it('review note 1: once referred to Operations it changes no more — at Operations’ stage or back with Sales from it', () => {
    for (const state of OPS_STAGE_STATES)
      for (const who of [contract, manager])
        for (const needsFinanceApproval of [true, false])
          expect(
            financeOptionMode({ ...who, state, needsFinanceApproval }),
            `${state} ${who.relations[0]} ${needsFinanceApproval}`,
          ).toEqual({ mode: 'read', note: 'afterOperations' });
    // «مكتمل», «ملغي» and «مرفوض» are Sales' again — the list holds them, as the API's does.
    expect(OPS_STAGE_STATES).toEqual(
      expect.arrayContaining(['ops_completed', 'ops_cancelled', 'ops_rejected']),
    );
    // Taken back by «إعادة إلى المبيعات للتعديل», it is open again.
    expect(
      financeOptionMode({ ...contract, state: 'customer_approved', needsFinanceApproval: false }),
    ).toEqual({
      mode: 'edit',
    });
    const html = render(h(FinanceOption, { checked: false, mode: 'read', note: 'afterOperations' }));
    expect(checkbox(html)).toBeUndefined();
    expect(html).toContain(route.financeOption.afterOperations);
  });

  it('other services have no such option on their page', () => {
    for (const type of [
      'containerSale',
      'containerRental',
      'destruction',
      'scrap',
      'assetReturn',
      'materialSale',
    ])
      expect(financeOptionMode({ ...manager, type }), type).toEqual({ mode: 'none' });
    expect(render(h(FinanceOption, { checked: false, mode: 'none' }))).not.toContain(
      route.needsFinanceApproval,
    );
  });

  it('the page’s «مسار الطلب» card carries the option and saves it on the request', () => {
    const src = read('pages/sales/requests/RequestDetailPage.tsx');
    expect(src).toContain('const finance = financeOptionMode(r);');
    expect(src).toContain('onChange={(v) => save.mutate({ needsFinanceApproval: v })}');
  });

  it('fits a 375px phone: no fixed width, and the checkbox row is a 44px target', () => {
    const src = read('pages/sales/requests/FinanceOption.tsx');
    expect(src).not.toMatch(/\b(min-)?w-(\d|\[)/);
    expect(src).toContain("cx('flex items-center gap-2 text-sm font-medium text-slate-700', TAP_ROW)");
  });
});

describe('FLW-1b — «مسار الطلب» with and without the option', () => {
  const finance = ar.sales.requests.holders.finance;
  const ops = ar.sales.requests.holders.ops;

  it('chosen: Finance before Operations, and Finance «تم» after the referral', () => {
    const before = strip(
      [
        { holder: 'finance', status: 'next' },
        { holder: 'ops', status: 'next' },
      ],
      true,
    );
    expect(before).toContain(finance);
    expect(before.indexOf(finance)).toBeLessThan(before.indexOf(ops));
    const after = strip([
      { holder: 'finance', status: 'done' },
      { holder: 'ops', status: 'current' },
    ]);
    expect(after).toContain(`✓ </span>${finance}`);
    expect(after).toContain(ops);
  });

  it('not chosen: Operations alone, before and after the referral', () => {
    for (const html of [
      strip([{ holder: 'ops', status: 'next' }], true),
      strip([{ holder: 'ops', status: 'current' }]),
    ]) {
      expect(html).toContain(ops);
      expect(html).not.toContain(finance);
    }
  });
});
