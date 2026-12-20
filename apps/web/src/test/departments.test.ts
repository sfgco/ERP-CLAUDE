import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

/**
 * Department smoke test, web side (docs/WORKTREES.md §4): every department keeps its routes in the router, its entries
 * in the navigation, their Arabic labels, its API routers mounted and its module registered. A branch that drops any of
 * them — however the drop happened (a bad merge, a rename, a deleted page) — fails CI before it reaches main.
 */
const webSrc = fileURLToPath(new URL('..', import.meta.url));
const repo = join(webSrc, '..', '..', '..');
const read = (p: string) => readFileSync(join(repo, p), 'utf8');
const router = read('apps/web/src/router.tsx');
// The menu's one config (DECISIONS §40, EP1): the seven sections, their tabs, the bottom bar and the department groups.
const nav = read('apps/web/src/shared/layout/portalNav.ts');
const home = read('apps/web/src/pages/DashboardPage.tsx');
const app = read('apps/api/src/app.ts');
const bootstrap = read('apps/api/src/bootstrap.ts');

const DEPARTMENTS: { code: string; routes: string[]; nav: string[]; apiMounts: string[]; modules: string[] }[] = [
  {
    code: 'sales',
    routes: ['/sales', '/sales/customers', '/sales/pipeline', '/sales/leads', '/sales/requests', '/sales/quotes', '/sales/pricelist', '/sales/discount-matrix', '/sales/contracts', '/sales/invoices', '/sales/kpi', '/sales/targets', '/incoming', '/insights/weekly'],
    nav: ['/sales', '/sales/customers', '/sales/pipeline', '/sales/leads', '/sales/requests', '/sales/quotes', '/sales/pricelist', '/sales/contracts', '/sales/invoices', '/sales/kpi', '/insights/weekly'],
    apiMounts: ['/crm', '/sales/requests', '/sales/pricelist', '/sales/quotes', '/sales/contracts', '/sales/management', '/sales'],
    modules: ['registerSalesModule', 'registerCrmModule'],
  },
  {
    code: 'hr',
    routes: ['/hr', '/hr/employees', '/hr/dashboard', '/hr/org-chart', '/hr/requests', '/hr/attendance', '/hr/shifts', '/hr/leave', '/hr/payroll', '/hr/performance', '/hr/discipline', '/hr/training', '/hr/recruitment', '/hr/offboarding', '/hr/export', '/insights/weekly'],
    nav: ['/hr', '/hr/employees', '/hr/dashboard', '/hr/requests', '/hr/attendance', '/hr/shifts', '/hr/leave', '/hr/payroll', '/hr/performance', '/hr/discipline', '/hr/training', '/hr/recruitment', '/hr/offboarding', '/insights/weekly'],
    apiMounts: ['/hr', '/hr/requests', '/hr/attendance', '/hr/shifts', '/hr/leave', '/hr/payroll', '/hr/performance', '/hr/discipline', '/hr/training', '/hr/recruitment', '/hr/offboarding', '/hr/dashboard'],
    modules: ['registerHrModule'],
  },
  {
    code: 'finance',
    // F1: the financial request, statements, delegates, the party master and the Finance settings; F2: the inbox and the review file; F3: payments, the expense register, dues and custody (DECISIONS §29).
    routes: ['/finance/payroll', '/finance/settlements', '/sales/invoices', '/finance/invoices', '/finance/invoices/ready', '/finance/invoices/:id', '/finance/receipts', '/finance/receipts/new', '/finance/receipts/other/new', '/finance/revenue', '/finance/receipts/:id', '/finance/statement', '/finance/ageing', '/financial-requests', '/financial-requests/new', '/financial-requests/:id', '/financial-requests/:id/edit', '/financial-requests/statements', '/financial-requests/statements/:id', '/financial-requests/delegates', '/finance/parties', '/finance/parties/:id', '/finance/settings', '/finance/inbox', '/finance/review/:sourceType/:id', '/finance/expenses', '/finance/payables', '/finance/payments', '/finance/custodies', '/finance/custodies/:id', '/finance', '/finance/reports', '/finance/archive', '/finance/ledger-exports', '/insights/weekly'],
    nav: ['/finance/payroll', '/finance/settlements', '/finance/invoices', '/finance/invoices/ready', '/finance/receipts', '/finance/revenue', '/finance/statement', '/finance/ageing', '/financial-requests', '/financial-requests/statements', '/financial-requests/delegates', '/finance/parties', '/finance/settings', '/finance/inbox', '/finance/expenses', '/finance/payables', '/finance/payments', '/finance/custodies', '/finance', '/finance/reports', '/finance/archive', '/finance/ledger-exports', '/insights/weekly'],
    apiMounts: ['/finance/payroll', '/finance/settlements', '/finance/invoices', '/finance', '/parties'],
    modules: ['registerFinanceModule'],
  },
  {
    code: 'marketing',
    routes: ['/marketing', '/marketing/projects', '/marketing/projects/:id', '/marketing/campaigns', '/marketing/campaigns/:id', '/marketing/plans', '/marketing/plans/:id', '/marketing/content', '/marketing/tasks', '/marketing/expenses', '/marketing/expenses/:id', '/marketing/procurement', '/marketing/procurement/:id', '/incoming/marketing-expenses', '/incoming/marketing-procurement', '/marketing/leads', '/marketing/assets', '/marketing/oauth/callback', '/marketing/dashboard', '/marketing/kpi', '/marketing/reports', '/calendar/shared', '/insights/weekly'],
    nav: ['/marketing', '/marketing/dashboard', '/marketing/projects', '/marketing/campaigns', '/marketing/plans', '/marketing/content', '/marketing/tasks', '/marketing/assets', '/marketing/leads', '/marketing/expenses', '/marketing/procurement', '/incoming/marketing-expenses', '/incoming/marketing-procurement', '/marketing/kpi', '/marketing/reports', '/calendar/shared', '/insights/weekly'],
    apiMounts: ['/marketing', '/calendar'],
    modules: ['registerMarketingModule'],
  },
  {
    code: 'sustainability',
    routes: ['/sustainability', '/sustainability/initiatives', '/sustainability/initiatives/:id', '/sustainability/destruction', '/sustainability/destruction/:id', '/sustainability/partners', '/sustainability/partners/:id', '/ops/sustainability', '/ops/weights', '/ops/weights/new', '/sustainability/reports', '/sustainability/impact', '/sustainability/dashboard', '/sustainability/targets', '/sustainability/certificates', '/sustainability/revenue', '/finance/sustainability-revenue', '/sustainability/partnerships', '/sustainability/partnerships/:id', '/sustainability/agreements', '/sustainability/grants', '/sustainability/grants/:id', '/sustainability/leads', '/sustainability/volunteering', '/sustainability/volunteering/:id', '/sustainability/plans', '/sustainability/annual-report', '/insights/weekly'],
    // SR3 [DECISIONS §43 Q7 (a)]: eight entries; destruction, agreements, grants, leads, reports, impact, the annual report and
    // the certificates are tabs of their entries' pages (their routes stay above).
    nav: ['/sustainability', '/sustainability/partners', '/sustainability/initiatives', '/sustainability/partnerships', '/sustainability/agreements', '/sustainability/volunteering', '/sustainability/dashboard', '/sustainability/plans', '/sustainability/revenue', '/finance/sustainability-revenue', '/insights/weekly'],
    apiMounts: ['/sustainability'],
    modules: ['registerSustainabilityModule'],
  },
  {
    code: 'cs',
    routes: ['/cs', '/cs/inbox', '/cs/conversations/:id', '/cs/customers', '/cs/customers/:id', '/cs/settings', '/cs/refer-lead', '/cs/transfers', '/cs/transfers/:id', '/incoming/cs', '/cs/leads', '/cs/individuals', '/cs/organizations', '/cs/share-log', '/cs/share-policy', '/cs/dashboard', '/cs/kpi', '/cs/reports', '/cs/inactive', '/cs/reactivation', '/cs/reactivation/:id', '/insights/weekly'],
    nav: ['/cs', '/cs/inbox', '/cs/customers', '/cs/settings', '/cs/refer-lead', '/cs/transfers', '/incoming/cs', '/cs/leads', '/cs/individuals', '/cs/organizations', '/cs/share-log', '/cs/share-policy', '/cs/dashboard', '/cs/kpi', '/cs/reports', '/cs/inactive', '/cs/reactivation', '/insights/weekly'],
    apiMounts: ['/cs'],
    modules: ['registerCsModule'],
  },
  {
    code: 'ops',
    routes: ['/ops', '/ops/requests', '/ops/requests/:type/:id', '/ops/settings', '/ops/visits', '/ops/visits/:id', '/ops/field', '/ops/calendar', '/ops/scrap', '/ops/sustainability', '/ops/weights', '/ops/weights/new', '/ops/containers', '/ops/containers/:id', '/ops/containers/labels', '/ops/c/:token', '/ops/scan', '/ops/vehicles', '/ops/vehicles/:id', '/ops/availability', '/ops/deliveries', '/ops/dashboard', '/ops/reports', '/ops/finance', '/ops/monthly-report', '/insights/weekly'],
    // O2: the weights form and the daily report moved here from the Sustainability group (DECISIONS §28 Q19).
    // OR7: «الزيارات الميدانية» left the menu (DECISIONS §44 Q37 (c)); `/ops/visits` stays a route above.
    nav: ['/ops', '/ops/requests', '/ops/settings', '/ops/field', '/ops/calendar', '/ops/scrap', '/ops/weights/new', '/ops/weights', '/ops/deliveries', '/ops/containers', '/ops/vehicles', '/ops/availability', '/ops/scan', '/ops/dashboard', '/ops/reports', '/ops/finance', '/ops/monthly-report', '/insights/weekly'],
    apiMounts: ['/ops'],
    modules: ['registerOpsModule'],
  },
  {
    code: 'procurement',
    // P1 [DECISIONS §31]: the department's «طلب شراء», the inbox over every source, the file of one source, the settings.
    routes: ['/purchase-requests', '/purchase-requests/new', '/purchase-requests/:id', '/purchase-requests/:id/edit', '/procurement/requests', '/procurement/requests/:type/:id', '/procurement/settings', '/insights/weekly'],
    nav: ['/procurement/requests', '/purchase-requests', '/procurement/settings', '/insights/weekly'],
    apiMounts: ['/procurement'],
    modules: ['registerProcurementModule'],
  },
  {
    code: 'it',
    // it1 [DECISIONS §32]: «طلبات الدعم الفني» over the three sources, the file of one source, the settings, HR's offboarding queue.
    // it2: «سجل الأصول التقنية», a device's page, «أجهزة مستلمة بانتظار التسجيل», «الاشتراكات».
    // it3: «الموردون والعقود التقنية», «الأنظمة والمنصات», «الأعطال والانقطاعات», «الشبكات والبنية التحتية».
    routes: [
      '/it/support',
      '/it/support/:type/:id',
      '/it/settings',
      '/it/offboarding',
      '/it/assets',
      '/it/assets/new',
      '/it/assets/received',
      '/it/assets/:id',
      '/it/subscriptions',
      '/it/contracts',
      '/it/contracts/:id',
      '/it/systems',
      '/it/systems/:id',
      '/it/outages',
      '/it/outages/:id',
      '/it/infrastructure',
      '/it/projects',
      '/it/projects/:id',
      '/it',
      '/it/security',
      '/it/security/items/:id',
      '/it/reports',
      '/insights/weekly',
    ],
    nav: ['/it', '/it/support', '/it/settings', '/it/offboarding', '/it/assets', '/it/subscriptions', '/it/contracts', '/it/systems', '/it/outages', '/it/infrastructure', '/it/projects', '/it/security', '/it/reports', '/insights/weekly'],
    apiMounts: ['/it/offboarding', '/it'],
    modules: ['registerItModule'],
  },
  {
    code: 'legal',
    // l1 [LEG; DECISIONS §33]: the requests (list, new, one request), «البريد الصادر», the legal manager's settings.
    // l2: «ردود غير مطابقة».
    // l3: «تعديل وإعادة إرسال».
    // l4: the summary and the registers.
    routes: ['/legal', '/legal/requests', '/legal/requests/new', '/legal/requests/:id', '/legal/requests/:id/edit', '/legal/outbox', '/legal/unmatched', '/legal/reports', '/legal/settings'],
    nav: ['/legal', '/legal/requests', '/legal/requests/new', '/legal/outbox', '/legal/unmatched', '/legal/reports', '/legal/settings'],
    apiMounts: ['/legal'],
    modules: ['registerLegalModule'],
  },
  {
    code: 'governance',
    // g1 [GOV §1.8, §3; DECISIONS §34]: the home, the tasks (list, new, one task), «مهامي من الحوكمة», the settings.
    // g2: notices and circulars, «إشعاراتي من الحوكمة».
    routes: ['/governance', '/governance/tasks', '/governance/tasks/new', '/governance/tasks/:id', '/governance/my-tasks', '/governance/settings', '/governance/notices', '/governance/notices/new', '/governance/notices/:id', '/governance/my-notices', '/governance/my-notices/:id', '/governance/notes', '/governance/notes/new', '/governance/notes/:id', '/governance/targets', '/governance/targets/new', '/governance/targets/:id', '/governance/compliance', '/governance/departments', '/governance/departments/:code', '/governance/employees', '/governance/log', '/governance/attachments', '/governance/attachments/:id', '/governance/letters', '/governance/letters/new', '/governance/letters/:id', '/governance/library/:category', '/governance/library/:category', '/insights/weekly'],
    nav: ['/governance', '/governance/tasks', '/governance/tasks/new', '/governance/my-tasks', '/governance/settings', '/governance/notices', '/governance/notices/new', '/governance/my-notices', '/governance/notes', '/governance/notes/new', '/governance/targets', '/governance/targets/new', '/governance/compliance', '/governance/departments', '/governance/employees', '/governance/log', '/governance/attachments', '/governance/letters', '/governance/library/regulations', '/governance/library/policies', '/governance/library/bylaws', '/governance/library/financial_statements', '/governance/library/surveys', '/insights/weekly'],
    apiMounts: ['/governance'],
    modules: ['registerGovernanceModule'],
  },
  {
    code: 'bd',
    // b1 [BD §1, §1.7, §2; DECISIONS §35]: the menu of twelve tiles and the door to the other departments.
    // b2: the targets (Governance's screens through /bd), the analysis.
    routes: ['/bd', '/bd/departments', '/bd/departments/:code', '/bd/employees', '/bd/targets', '/bd/targets/new', '/bd/targets/:id', '/bd/analysis', '/bd/projects', '/bd/projects/new', '/bd/projects/:id', '/bd/tasks', '/bd/notices', '/bd/notices/new', '/bd/notices/:id', '/bd/my-notices', '/bd/my-notices/:id', '/bd/plans', '/bd/plans/new', '/bd/plans/:id', '/bd/improvements', '/bd/improvements/new', '/bd/improvements/:id', '/bd/risks', '/bd/risks/new', '/bd/risks/:id', '/bd/recommendations', '/bd/recommendations/new', '/bd/recommendations/:id', '/bd/growth', '/bd/growth/new', '/bd/growth/:id', '/bd/archive', '/bd/archive/new', '/bd/archive/:id', '/bd/kpi', '/bd/alerts', '/bd/log', '/bd/savings', '/bd/settings', '/bd/attachments', '/bd/attachments/:id', '/insights/weekly'],
    // b3: projects, tasks, notices.
    nav: ['/bd', '/bd/departments', '/bd/employees', '/bd/targets', '/bd/analysis', '/bd/projects', '/bd/tasks', '/bd/notices', '/bd/my-notices', '/bd/plans', '/bd/improvements', '/bd/risks', '/bd/recommendations', '/bd/growth', '/bd/archive', '/bd/kpi', '/bd/alerts', '/bd/log', '/bd/savings', '/bd/settings', '/bd/attachments', '/insights/weekly'],
    apiMounts: ['/bd'],
    modules: ['registerBdModule'],
  },
  {
    code: 'portal',
    // EP1 (DECISIONS §40): the seven sections and their tabs; the old addresses stay as routes that lead to their tab.
    // EP3 adds «الإنذارات» and «العهدة» (Q13, Q14).
    routes: ['/', '/me/profile', '/me/profile/data', '/me/profile/finance', '/me/profile/requests', '/me/profile/attendance', '/me/profile/performance', '/me/profile/warnings', '/me/profile/custody', '/me/profile/security', '/me/requests', '/me/attendance', '/me/payslips', '/me/performance', '/me/training', '/me/tickets', '/me/security', '/me/offboarding', '/me/reports', '/tickets', '/news', '/tasks', '/tasks/assigned', '/tasks/secondments', '/tasks/board', '/manager', '/manager/dashboard', '/manager/requests', '/manager/team', '/manager/attendance', '/manager/appraisals', '/manager/secondments', '/calendar', '/calendar/shared', '/discussions', '/notifications'],
    nav: ['/', '/me/profile', '/me/profile/data', '/me/profile/finance', '/me/profile/requests', '/me/profile/attendance', '/me/profile/performance', '/me/profile/warnings', '/me/profile/custody', '/me/profile/security', '/tasks', '/tasks/assigned', '/tasks/secondments', '/tasks/board', '/manager', '/manager/dashboard', '/manager/requests', '/manager/team', '/manager/attendance', '/manager/appraisals', '/manager/secondments', '/calendar', '/calendar/shared', '/discussions', '/notifications'],
    apiMounts: ['/tickets', '/news', '/tasks', '/calendar', '/notifications'],
    modules: ['registerTicketsModule', 'registerNewsModule'],
  },
];

const routePaths = new Set([...router.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]));
const navEntries = [...nav.matchAll(/to:\s*'([^']+)'[^}]*?label:\s*'([^']+)'/gs)].map((m) => ({ to: m[1], label: m[2] }));
const navPaths = new Set(navEntries.map((e) => e.to));
const mounts = new Set([...app.matchAll(/v1\.use\('([^']+)'/g)].map((m) => m[1]));
const label = (key: string) => key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), ar);

describe('department smoke — routes, navigation, labels, API mounts and module registration never disappear', () => {
  for (const d of DEPARTMENTS) {
    it(`${d.code} is present everywhere`, () => {
      expect(d.routes.filter((r) => !routePaths.has(r)), `${d.code} routes missing from router.tsx`).toEqual([]);
      expect(d.nav.filter((r) => !navPaths.has(r)), `${d.code} navigation entries missing from portalNav.ts`).toEqual([]);
      const unlabeled = navEntries.filter((e) => d.nav.includes(e.to) && typeof label(e.label) !== 'string').map((e) => `${e.to} → ${e.label}`);
      expect(unlabeled, `${d.code} navigation labels missing from the Arabic locale`).toEqual([]);
      expect(d.apiMounts.filter((m) => !mounts.has(m)), `${d.code} API routers not mounted in app.ts`).toEqual([]);
      expect(d.modules.filter((m) => !bootstrap.includes(`${m}(`)), `${d.code} modules not registered in bootstrap.ts`).toEqual([]);
    });
  }
  it('every address the portal menu listed before EP1 is still reached (DECISIONS §40 «Nothing is deleted»)', () => {
    // A tab now: the old address leads to it.
    const moved: Record<string, string> = {
      '/me/requests': '/me/profile/requests',
      '/me/attendance': '/me/profile/attendance',
      '/me/payslips': '/me/profile/finance',
      '/me/performance': '/me/profile/performance',
      // EP3: one page, the courses under the appraisals (Q15).
      '/me/training': '/me/profile/performance',
      '/me/tickets': '/me/profile/requests?list=tickets',
      '/me/security': '/me/profile/security',
    };
    for (const [from, to] of Object.entries(moved)) expect(router, `${from} → ${to}`).toContain(`{ path: '${from}', element: <MovedTo to="${to}" /> }`);
    // A section or a tab of the menu.
    for (const p of ['/', '/me/profile', '/manager/attendance', '/manager/appraisals', '/manager/requests', '/manager/team', '/manager/dashboard', '/tasks', '/tasks/board', '/calendar', '/calendar/shared', '/discussions'])
      expect(navPaths.has(p), p).toBe(true);
    // The resignation: its own page and a list of «طلباتي».
    expect(routePaths.has('/me/offboarding')).toBe(true);
    expect(read('apps/web/src/pages/me/ProfileTabs.tsx')).toContain('<MyOffboardingPage />');
    // The home cards of EP2 open the full pages (Q3, Q6–Q8, Q19); the notifications also keep the bell and the bottom bar.
    for (const p of ['/me/reports', '/news', '/notifications']) expect(home, p).toContain(`to="${p}"`);
    expect(read('apps/web/src/shared/layout/AppShell.tsx')).toContain('to="/notifications"');
  });
  it('the departments table of scripts/wt.mjs names every module that exists in the API', () => {
    const wt = read('scripts/wt.mjs');
    for (const m of ['sales', 'hr', 'finance', 'marketing', 'sustainability', 'cs', 'procurement', 'it', 'legal', 'governance', 'bd']) expect(wt).toContain(`apps/api/src/modules/${m}/`);
  });
});
