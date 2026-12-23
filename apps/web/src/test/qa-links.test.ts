import { describe, expect, it, vi } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, matchRoutes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_ACTIONS, readsMktCampaignFiles } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { ACCESS_GATES } from '@/lib/accessGates';
import { CanOpenProvider, PageLink, pageGuards, pageOpens } from '@/shared/layout/guards';
import { routes } from '../router';
import { HrHomePage } from '@/pages/hr/HrHomePage';
import { OffboardingDetailPage } from '@/pages/hr/OffboardingDetailPage';
import { DiscussionPage } from '@/pages/discussions/DiscussionsPage';
import { JobItem } from '@/pages/ops/_ui';
import { KpiCardView } from '@/pages/marketing/KpiCards';
import { NotificationsPage } from '@/pages/NotificationsPage';
import { CampaignFilesPanel } from '@/pages/marketing/CampaignFilesPanel';

/**
 * QA-c — «روابط تظهر لدور ما يقدر يفتح هدفها» (docs/QA_SWEEP_2026-12.md, common cause 2): HR-4, TSK-3, OPS-2, OPS-3,
 * SAL-2…SAL-5, MKT-1, MKT-2, SUS-1. A link to another page is drawn only for a reader that page lets in — asked of the
 * page's own route guard (`RequirePermission`, `RequireGate`) through `useCanOpen` — and is the same words otherwise; a
 * page whose API decides per record is told by that record's module (`itTaskOpen`, `recordOpen`). Golden rule 1: the
 * grants are the API's, the UI only hides what it already refuses [EP §4; HR §6; SAL §15; MKT §14; SUS §13; OPS §7].
 */

// ---- The signed-in reader, as `/auth/me` gives it: roles and the API's own grants ------------------------------------
type Grant = { resource: string; actions: string[]; scope: string };
const me = vi.hoisted(() => ({
  roles: [] as string[],
  grants: [] as { resource: string; actions: string[]; scope: string }[],
}));
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    loading: false,
    user: {
      id: 'u-reader',
      email: 'reader@eayni.local',
      displayNameAr: 'القارئ',
      roles: me.roles.map((role) => ({ role })),
      permissions: me.grants,
      status: 'active',
      mfaEnabled: false,
      mfaRequired: false,
    },
    mfa: 'none',
    mustChangePassword: false,
    refresh: async () => {},
    login: async () => 'none',
    logout: async () => {},
    can: (resource: string, action: string) =>
      me.grants.some((g) => g.resource === resource && g.actions.includes(action)),
  }),
}));

const webSrc = fileURLToPath(new URL('..', import.meta.url));
const apiSrc = join(webSrc, '..', '..', 'api', 'src');
const read = (p: string) => readFileSync(join(webSrc, p), 'utf8');

/** A role's grants as the API defines them (its role file), not a copy kept here. */
function grantsOf(file: string, code: string): Grant[] {
  const src = readFileSync(join(apiSrc, file), 'utf8');
  const at = src.indexOf(`code: '${code}'`);
  expect(at, `${code} in ${file}`).toBeGreaterThan(-1);
  const next = src.indexOf("code: '", at + 1);
  const block = src.slice(at, next === -1 ? undefined : next);
  return [
    ...block.matchAll(
      /\{\s*resource: '([^']+)',\s*actions: (ALL_ACTIONS|\[[^\]]*\]),\s*scope: '([^']+)'\s*,?\s*\}/g,
    ),
  ].map((m) => ({
    resource: m[1],
    actions: m[2] === 'ALL_ACTIONS' ? [...ALL_ACTIONS] : [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]),
    scope: m[3],
  }));
}
const ROLE_FILE: Record<string, string> = {
  employee: 'core/rbac/defaults.ts',
  system_admin: 'core/rbac/defaults.ts',
  hr_officer: 'core/rbac/defaults.ts',
  hr_manager: 'core/rbac/defaults.ts',
  finance_staff: 'core/rbac/defaults.ts',
  finance_manager: 'core/rbac/defaults.ts',
  executive: 'core/rbac/defaults.ts',
  sales_rep: 'modules/sales/roles.ts',
  marketing_staff: 'modules/marketing/roles.ts',
  marketing_manager: 'modules/marketing/roles.ts',
  sustainability_manager: 'modules/sustainability/roles.ts',
};
/** Sign in as a holder of these roles (the employee role always comes with them). */
function as(...roles: string[]) {
  me.roles = ['employee', ...roles];
  me.grants = me.roles.flatMap((r) => grantsOf(ROLE_FILE[r], r));
}
const can = (resource: string, action: string) =>
  me.grants.some((g) => g.resource === resource && g.actions.includes(action));

// ---- The router's own tree (router.tsx registers it with the guards on import, as in the app) -------------------------
const routerSrc = read('router.tsx');

const OPS_META = ['ops', 'meta'];
function render(
  el: ReactElement,
  opts: { path?: string; at?: string; data?: [readonly unknown[], unknown][] } = {},
): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [key, value] of opts.data ?? []) qc.setQueryData(key, value);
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
            h(CanOpenProvider, null, h(Routes, null, h(Route, { path: opts.path ?? '/', element: el }))),
          ),
        ),
      ),
    ),
  );
}
const hasLink = (html: string, to: string) => html.includes(`href="${to.replace(/&/g, '&amp;')}"`);

describe('QA-c — the one helper: a link asks the guard of the page it opens', () => {
  it('router.tsx exports its tree and hands it to the guards; main.tsx builds the browser router from the same tree', () => {
    expect(routerSrc).toContain('registerPageRoutes(routes);');
    expect(routerSrc).not.toContain('createBrowserRouter');
    expect(read('main.tsx')).toContain('const router = createBrowserRouter(routes);');
    // The real nested tree: the request page sits under the shell, behind its gate.
    const branch = (matchRoutes(routes, '/ops/requests/sales_request/r1') ?? []).map(
      (m) => m.route.path ?? '',
    );
    expect(branch.at(-1)).toBe('/ops/requests/:type/:id');
    expect(branch.length).toBeGreaterThan(3);
    // The shell answers once for all its pages' links.
    expect(read('shared/layout/AppShell.tsx')).toMatch(
      /<CanOpenProvider>\s*<Outlet \/>\s*<\/CanOpenProvider>/,
    );
  });

  it("the guards of the pages this slice links to are the router's own", () => {
    expect(pageGuards('/admin/settings')).toEqual([{ resource: 'settings', action: 'view' }]);
    expect(pageGuards('/sales/customers/6b2b0fdb572008879c5aa4c1')).toEqual([
      { resource: 'crm.customers', action: 'view' },
    ]);
    expect(pageGuards('/sales/leads?lead=6b2b0fe5572008879c5ae466')).toEqual([
      { resource: 'crm.customers', action: 'view' },
    ]);
    expect(pageGuards('/marketing/reports?report=marketing.report.target_vs_actual&from=2026-12')).toEqual([
      { resource: 'marketing.reports', action: 'export' },
    ]);
    expect(pageGuards('/marketing/projects/p1')).toEqual([
      { resource: 'marketing.projects', action: 'view' },
    ]);
    expect(pageGuards('/sustainability/partners/e1')).toEqual([
      { resource: 'sustainability.entities', action: 'view' },
    ]);
    expect(pageGuards('/ops/requests/sales_request/r1')).toEqual([{ gate: 'opsReader' }]);
    expect(pageGuards('/tasks/t1')).toEqual([{ resource: 'tasks', action: 'view' }]);
    // Found once per page shape: any value of a `:param` (an id, a source type) reads the same answer.
    expect(pageGuards('/ops/requests/sales_request/6b2b0fe9572008879c5afbb6')).toBe(
      pageGuards('/ops/requests/cs_transfer/RNT-2026-00001'),
    );
    expect(pageGuards('/sales/requests/new/containerSale')).toBe(
      pageGuards('/sales/requests/new/cleaningContract'),
    );
    // A value that is also a route word («scrap» of /ops/scrap) keeps its own shape — and the same page.
    expect(pageGuards('/sales/requests/new/scrap')).toEqual([{ resource: 'crm.customers', action: 'view' }]);
    // Pages whose API decides per record set no guard of their own: their module tells the linking page.
    expect(pageGuards('/sales/requests/r1')).toEqual([]);
    expect(pageGuards('/ops/visits/v1')).toEqual([]);
    expect(pageGuards('/sustainability/initiatives/i1')).toEqual([]);
  });

  it('OPS-2: one Operations request opens for the readers `/ops/meta` names — the page is gated before it asks', () => {
    expect(routerSrc).toMatch(
      /element: <RequireGate gate="opsReader" \/>,\s*children: \[\{ path: '\/ops\/requests\/:type\/:id', element: <JobPage \/> \}\]/,
    );
    expect(ACCESS_GATES.opsReader.allow([{ reader: true }], () => false)).toBe(true);
    expect(ACCESS_GATES.opsReader.allow([{ reader: false, field: true }], () => false)).toBe(false);
  });

  it('the decisions for representative roles, from the API role files', () => {
    const opens = (to: string, opsReader = false) => pageOpens(to, can, () => opsReader);
    // HR-4: the settings are the system admin's.
    as('system_admin');
    expect(opens('/admin/settings')).toBe(true);
    for (const r of ['hr_officer', 'hr_manager', 'finance_manager']) {
      as(r);
      expect(opens('/admin/settings'), r).toBe(false);
    }
    // SAL-2, MKT-2, SUS-1: Finance reads the record, not the customer, the project or the entity behind it.
    as('finance_staff');
    expect(opens('/sales/customers/c1')).toBe(false);
    expect(opens('/marketing/projects/p1')).toBe(false);
    expect(opens('/sustainability/partners/e1')).toBe(false);
    expect(opens('/sales/requests/r1')).toBe(true);
    as('sales_rep');
    expect(opens('/sales/customers/c1')).toBe(true);
    expect(opens('/sales/leads?lead=l1')).toBe(true);
    // SAL-3: Sustainability's manager opens its partners, not Sales' leads.
    as('sustainability_manager');
    expect(opens('/sales/leads?lead=l1')).toBe(false);
    expect(opens('/sustainability/partners/e1')).toBe(true);
    // MKT-1: the report export is the Marketing manager's.
    as('marketing_staff');
    expect(opens('/marketing/reports?report=x')).toBe(false);
    expect(opens('/marketing/projects/p1')).toBe(true);
    as('marketing_manager');
    expect(opens('/marketing/reports?report=x')).toBe(true);
    // OPS-2: the request page follows Operations' reach.
    as();
    expect(opens('/ops/requests/sales_request/r1', false)).toBe(false);
    expect(opens('/ops/requests/sales_request/r1', true)).toBe(true);
  });

  it('PageLink draws a link for a reader the page lets in, the same words otherwise', () => {
    const link = () =>
      render(
        h(PageLink, { to: '/sales/customers/c1', className: 'text-brand-700', children: 'شركة تجريبية' }),
      );
    as('finance_staff');
    expect(hasLink(link(), '/sales/customers/c1')).toBe(false);
    expect(link()).toContain('شركة تجريبية');
    as('sales_rep');
    expect(hasLink(link(), '/sales/customers/c1')).toBe(true);
  });
});

describe('QA-c — each page draws the link for the reader who opens it, and the words for the others', () => {
  it('HR-4 [HR §6]: «إعدادات نظامية غير مكتملة» on /hr opens the settings for the system admin only', () => {
    const dash = {
      headcount: { total: 3 },
      expiring: { contracts: { d30: 0 }, documents: { d30: 0 } },
      requestsByState: { pending: 0, needsCompletion: 0 },
      secondmentsWithoutReport: 0,
      probationEnding30: 0,
      attendance: { missingPunches: 0, late: 0, absent: 0, onLeaveToday: 0 },
      performance: { appraisalsTotal: 0, appraisalsDone: 0, appraisalCompletionBp: null },
      offboarding: { resignationsPending: 0, awaitingReview: 0, inProgress: 0, settlementsDueSoon: 0 },
      legalSettings: { complete: false, missing: [{ key: 'hr.gov', labelAr: 'مهل قوى' }] },
    };
    const page = () => render(h(HrHomePage), { data: [[['dashboard', 'hr', 'home'], dash]] });
    as('hr_officer');
    expect(page()).toContain(ar.hr.home.legalSettings);
    expect(hasLink(page(), '/admin/settings')).toBe(false);
    as('system_admin', 'hr_officer');
    expect(hasLink(page(), '/admin/settings')).toBe(true);
  });

  it('TSK-3 [EP §10]: the IT task of an end of service is a link only when the record says its reader opens it', () => {
    const detail = (itTaskOpen: boolean) => ({
      _id: 'o1',
      number: 'EOS-2026-00001',
      employeeId: 'e1',
      reason: 'resignation',
      reasonLabel: 'استقالة',
      initiatedBy: 'employee',
      lastWorkingDay: '2026-12-31',
      legalWarnings: [],
      state: 'approved',
      custodyChecklist: [],
      custody: [],
      events: [],
      stages: [],
      actions: [],
      it: { taskId: 't1', requestedAt: '2026-12-20T08:00:00.000Z' },
      itTaskOpen,
    });
    const page = (open: boolean) =>
      render(h(OffboardingDetailPage), {
        path: '/hr/offboarding/:id',
        at: '/hr/offboarding/o1',
        data: [[['offboarding', 'detail', 'o1'], detail(open)]],
      });
    as('finance_staff');
    expect(hasLink(page(false), '/tasks/t1')).toBe(false);
    expect(page(false)).toContain(ar.offboarding.itTask);
    as('hr_officer');
    expect(hasLink(page(true), '/tasks/t1')).toBe(true);
  });

  it('SAL-4 [SAL §10.3]: a thread links its record only for a reader its module lets open it', () => {
    const thread = (recordOpen: boolean) => ({
      _id: 'd1',
      number: 'DSC-2026-00001',
      kind: 'record',
      recordType: 'sales_request',
      recordId: 'r1',
      recordLabel: 'CSR-2026-00001',
      title: 'موعد التسليم',
      details: 'نحتاج موعداً أبكر',
      openedByUserId: 'u2',
      targetDepartmentId: 'dep-ops',
      participantUserIds: [],
      state: 'new',
      lastActivityAt: '2026-12-20T08:00:00.000Z',
      createdAt: '2026-12-20T08:00:00.000Z',
      attachmentIds: [],
      participants: [],
      entries: [],
      side: 'handler',
      canReply: true,
      canAddParticipants: true,
      allowedStates: [],
      recordOpen,
    });
    const page = (open: boolean) =>
      render(h(DiscussionPage), {
        path: '/discussions/:id',
        at: '/discussions/d1',
        data: [[['discussion', 'd1'], thread(open)]],
      });
    as();
    expect(hasLink(page(false), '/sales/requests/r1')).toBe(false);
    expect(page(false)).toContain('CSR-2026-00001');
    expect(hasLink(page(true), '/sales/requests/r1')).toBe(true);
  });

  it("OPS-2 [OPS §7]: field staff read their job's card; Operations' readers open it", () => {
    const job = {
      _id: 'j1',
      sourceType: 'sales_request',
      sourceAr: 'المبيعات',
      sourceId: 'r1',
      number: 'RNT-2026-00001',
      departmentCode: 'sales',
      departmentAr: 'المبيعات',
      beneficiaryName: 'جهة تجريبية',
      serviceAr: 'تأجير حاويات',
      phase: 'new',
      stateAr: 'جديد',
      referredAt: '2026-12-20T08:00:00.000Z',
      late: false,
    };
    const card = (reader: boolean) =>
      render(h(JobItem, { j: job as never }), { data: [[OPS_META, { reader, field: !reader }]] });
    as();
    expect(hasLink(card(false), '/ops/requests/sales_request/r1')).toBe(false);
    expect(card(false)).toContain('RNT-2026-00001');
    expect(hasLink(card(true), '/ops/requests/sales_request/r1')).toBe(true);
    // The daily weights, the intake table and a container's holder ask the same question.
    expect(read('pages/ops/WeightsPages.tsx')).toContain('return canOpen(to) ? <Link');
    expect(read('pages/ops/IntakePages.tsx')).toContain('{canOpen(jobPath(j)) ? (');
    expect(read('pages/ops/ContainersPages.tsx')).toContain(
      "<PageLink className={cx('text-brand-700 hover:underline', TAP)} to={`/ops/requests/${c.holder.sourceType}/${c.holder.sourceId}`}>",
    );
  });

  it('MKT-1 [MKT §13, §14]: a card opens the target-vs-actual report for the manager; staff read the card', () => {
    const link = '/marketing/reports?report=marketing.report.target_vs_actual&from=2026-12&to=2026-12';
    const card = {
      code: 'posts',
      nameAr: 'المنشورات',
      unit: 'count',
      actual: 4,
      target: 10,
      targetFrom: 'manual',
      achievementBp: 4000,
      remaining: 6,
      status: 'below',
      statusAr: 'أقل من المستهدف',
      pace: null,
      expectedNow: null,
      sources: [],
      link,
    };
    const view = () => render(h(KpiCardView, { card: card as never }));
    as('marketing_staff');
    expect(hasLink(view(), link)).toBe(false);
    expect(view()).toContain('المنشورات');
    // A card that opens nothing does not light up under the pointer.
    expect(view()).not.toContain('hover:border-brand-300');
    as('marketing_manager');
    expect(hasLink(view(), link)).toBe(true);
    expect(view()).toContain('hover:border-brand-300');
  });

  it('SAL-3 [EP §15]: a notice links to a page its reader opens; Sales’ leads page is not Sustainability’s', () => {
    const list = {
      items: [
        {
          _id: 'n1',
          type: 'crm.lead.referred',
          titleAr: 'عميل محتمل جديد',
          link: '/sales/leads?lead=l1',
          createdAt: new Date().toISOString(),
        },
      ],
      unread: 1,
      total: 1,
    };
    const page = () =>
      render(h(NotificationsPage), {
        data: [
          [['notifications', 'list', false, '', 30], list],
          [OPS_META, { reader: false }],
        ],
      });
    as('sustainability_manager');
    expect(hasLink(page(), '/sales/leads?lead=l1')).toBe(false);
    expect(page()).toContain('عميل محتمل جديد');
    as('sales_rep');
    expect(hasLink(page(), '/sales/leads?lead=l1')).toBe(true);
    // The home card asks the same question of each notice.
    expect(read('pages/DashboardPage.tsx')).toContain('{n.link && canOpen(n.link) ? (');
  });

  it('SAL-5 [MKT §14; SAL §15]: the campaign files are asked for only by Marketing and Sales — the API’s two lists', () => {
    expect(readsMktCampaignFiles(['employee', 'executive'])).toBe(false);
    expect(readsMktCampaignFiles(['employee', 'sales_rep'])).toBe(true);
    expect(readsMktCampaignFiles(['employee', 'marketing_staff'])).toBe(true);
    const api = readFileSync(join(apiSrc, 'modules/marketing/campaignFiles.service.ts'), 'utf8');
    expect(api).toContain('marketing: MKT_CAMPAIGN_FILE_MARKETING_ROLES.some((r) => codes.includes(r)),');
    expect(api).toContain('sales: MKT_CAMPAIGN_FILE_SALES_ROLES.some((r) => codes.includes(r)),');
    as('executive');
    expect(render(h(CampaignFilesPanel, { side: 'sales' }))).not.toContain(ar.mkt.campaignFiles.title);
    as('sales_rep');
    expect(render(h(CampaignFilesPanel, { side: 'sales' }))).toContain(ar.mkt.campaignFiles.title);
    expect(read('pages/marketing/CampaignFilesPanel.tsx')).toContain('enabled: reader,');
  });

  it('SAL-2, MKT-2, SUS-1: the customer, the project and the entity are PageLinks on the records that name them', () => {
    expect(read('pages/sales/requests/RequestDetailPage.tsx')).toContain(
      '<PageLink to={`/sales/customers/${r.customerId}`}',
    );
    expect(read('pages/marketing/RequestsPages.tsx')).toContain(
      '<PageLink to={`/marketing/projects/${x.projectId}`}',
    );
    expect(read('pages/sustainability/RequestsPages.tsx')).toContain(
      "<PageLink className={cx('text-brand-700 hover:underline', TAP)} to={`/sustainability/partners/${r.entityId}`}>",
    );
  });
});
