import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from './test/helpers';
import { setSetting } from './core/settings/service';
import { SYSTEM_ACTOR } from './core/http/context';

/**
 * Department smoke test (docs/WORKTREES.md §4): every department's API is mounted and answers a user who holds that
 * department's roles. Work on one department's worktree must never make another department disappear — a 404 on any
 * of these routes, or a missing permission, fails CI for every branch.
 *
 * Add a row when a department module lands (Finance phase 1, CS, Operations, …): its roles, its list endpoints and the
 * permission resources its navigation relies on.
 */
const DEPARTMENTS: { code: string; roles: string[]; endpoints: string[]; permissions: string[] }[] = [
  {
    code: 'sales',
    roles: ['employee', 'sales_manager'],
    endpoints: ['/crm/meta', '/crm/customers', '/crm/leads', '/sales/home', '/sales/opportunities', '/sales/requests', '/sales/requests/meta', '/sales/quotes', '/sales/pricelist', '/sales/contracts', '/sales/management/kpi', '/sales/management/dashboard', '/sales/management/library'],
    permissions: ['crm.customers', 'crm.leads', 'sales.opportunities', 'sales.requests', 'sales.quotes', 'sales.pricelist', 'sales.contracts', 'sales.dashboard', 'sales.kpi'],
  },
  {
    code: 'hr',
    roles: ['employee', 'hr_manager'],
    endpoints: ['/hr/employees', '/hr/org-chart', '/hr/requests', '/hr/requests/types', '/hr/attendance/policy', '/hr/attendance/days', '/hr/shifts', '/hr/leave/policies', '/hr/leave/balances', '/hr/payroll', '/hr/performance/cycles', '/hr/performance/kpis', '/hr/discipline/policy', '/hr/discipline', '/hr/training/trainings', '/hr/recruitment/policy', '/hr/recruitment/requisitions', '/hr/recruitment/offers', '/hr/offboarding/policy', '/hr/offboarding', '/hr/dashboard/hr', '/hr/dashboard/expiring', '/hr/invitations'],
    permissions: ['hr.employees', 'hr.requests', 'hr.attendance', 'hr.shifts', 'hr.leave', 'hr.payroll', 'hr.appraisals', 'hr.discipline', 'hr.training', 'hr.recruitment', 'hr.offers', 'hr.offboarding', 'hr.invitations'],
  },
  {
    code: 'finance',
    roles: ['employee', 'finance_manager'],
    endpoints: ['/finance/payroll', '/finance/invoices', '/finance/meta', '/finance/requests', '/finance/statements', '/finance/settings', '/finance/cost-centres', '/finance/delegates', '/finance/inbox', '/finance/inbox/meta', '/finance/dashboard', '/finance/archive', '/finance/ledger-exports', '/finance/payments', '/finance/expenses', '/finance/payables', '/finance/custodies', '/parties'],
    permissions: ['finance.payroll', 'finance.invoices', 'finance.requests', 'finance.statements', 'finance.inbox', 'finance.payments', 'finance.reports', 'finance.archive', 'finance.ledgerExport', 'finance.settings', 'parties'],
  },
  {
    code: 'marketing',
    roles: ['employee', 'department_manager'],
    endpoints: ['/marketing/home', '/marketing/meta', '/marketing/projects', '/marketing/campaigns', '/marketing/plans', '/marketing/content', '/marketing/metrics', '/marketing/targets', '/marketing/kpi', '/marketing/dashboard', '/marketing/reports', '/calendar/shared/meta'],
    permissions: ['marketing.projects', 'marketing.projects.file', 'marketing.accounts', 'marketing.contracts', 'marketing.campaigns', 'marketing.content', 'marketing.plans', 'marketing.analysis', 'marketing.kpi', 'marketing.dashboard', 'marketing.reports', 'marketing.lists'],
  },
  {
    code: 'sustainability',
    roles: ['employee', 'department_manager'],
    endpoints: ['/sustainability/home', '/sustainability/meta', '/sustainability/entities', '/sustainability/initiatives', '/sustainability/destruction', '/sustainability/receipts', '/sustainability/weights/summary', '/sustainability/impact', '/sustainability/impact/summary', '/sustainability/targets', '/sustainability/dashboard', '/sustainability/certificates', '/sustainability/revenue', '/sustainability/partnerships', '/sustainability/partnerships/meta', '/sustainability/agreements', '/sustainability/grants', '/sustainability/leads', '/sustainability/volunteering', '/sustainability/volunteering/meta', '/sustainability/plans', '/sustainability/kpi-actuals', '/sustainability/annual-report/2026'],
    permissions: ['sustainability.entities', 'sustainability.initiatives', 'sustainability.destruction', 'sustainability.receipts', 'sustainability.lists', 'sustainability.impact', 'sustainability.kpi', 'sustainability.dashboard', 'sustainability.reports', 'sustainability.certificates', 'sustainability.revenue', 'sustainability.partnerships', 'sustainability.agreements', 'sustainability.grants', 'sustainability.leads', 'sustainability.volunteering', 'sustainability.plans'],
  },
  {
    code: 'cs',
    roles: ['employee', 'department_manager'],
    endpoints: ['/cs/meta', '/cs/home', '/cs/conversations', '/cs/settings', '/cs/customers/search?q=00', '/cs/transfers', '/cs/transfers/meta', '/cs/leads', '/cs/customers?kind=individual', '/cs/share-log', '/cs/share-policy', '/cs/dashboard', '/cs/kpi', '/cs/targets', '/cs/inactive', '/cs/reactivation'],
    permissions: ['cs.conversations', 'cs.customers', 'cs.lists', 'cs.transfers', 'cs.leads', 'cs.dashboard', 'cs.kpi', 'cs.reports', 'cs.reactivation'],
  },
  {
    code: 'ops',
    roles: ['employee', 'department_manager'],
    // OR6 [DECISIONS §44 N5]: «التقرير الشهري»; NUM2 [DECISIONS §47]: «التقارير الصادرة».
    endpoints: ['/ops/meta', '/ops/home', '/ops/requests', '/ops/settings', '/ops/teams', '/ops/visits', '/ops/visits/day', '/ops/weights', '/ops/materials', '/ops/containers', '/ops/vehicles', '/ops/deliveries', '/ops/dashboard', '/ops/finance/operations', '/ops/reports/monthly', '/ops/reports/monthly/issued'],
    permissions: ['ops.jobs', 'ops.visits', 'ops.receipts', 'ops.containers', 'ops.vehicles', 'ops.teams', 'ops.lists', 'ops.dashboard', 'ops.reports'],
  },
  {
    // P1 [DECISIONS §31]: the department manager of «المشتريات» is «مدير المشتريات» by implication (Q4).
    code: 'procurement',
    roles: ['employee', 'department_manager'],
    // DECISIONS §51: «قائمة أسعار الحاويات والتوصيل».
    endpoints: ['/procurement/meta', '/procurement/requests', '/procurement/inbox', '/procurement/settings', '/procurement/prices', '/procurement/prices/log', '/procurement/prices/reviews'],
    permissions: ['procurement.cases', 'procurement.requests', 'procurement.settings', 'procurement.prices', 'procurement.deliveryPrices', 'procurement.priceReviews'],
  },
  {
    // it1 [DECISIONS §32]: the department manager of «التقنية» is «مدير التقنية» by implication; members are «موظف التقنية».
    code: 'it',
    roles: ['employee', 'department_manager'],
    // it2: the asset register, the Procurement queue and the subscriptions [IT §7.3, closing note].
    // it3: contracts, systems, outages and the branch cards [IT §7.4–§7.6].
    endpoints: ['/it/meta', '/it/support', '/it/settings', '/it/offboarding', '/it/assets', '/it/assets/meta', '/it/assets/received', '/it/subscriptions', '/it/contracts', '/it/contracts/meta', '/it/systems', '/it/outages', '/it/infrastructure', '/it/projects', '/it/projects/meta', '/it/dashboard', '/it/kpi', '/it/targets', '/it/security/meta', '/it/security/items', '/it/security/backups', '/it/security/reviews', '/it/security/facts'],
    permissions: ['it.support', 'it.settings', 'it.offboarding', 'it.assets', 'it.systems', 'it.contracts', 'it.projects', 'it.security', 'it.reports'],
  },
  {
    code: 'legal',
    roles: ['employee', 'department_manager'],
    // l1 [LEG; DECISIONS §33]: the requests, «البريد الصادر» and the legal manager's settings.
    // l2: «ردود غير مطابقة».
    // l4: «ملخص الطلبات القانونية».
    endpoints: ['/legal/meta', '/legal/requests', '/legal/outbox', '/legal/settings', '/legal/inbound', '/legal/summary'],
    permissions: ['legal.requests', 'legal.mail', 'legal.settings', 'legal.reports'],
  },
  {
    code: 'governance',
    roles: ['employee', 'department_manager'],
    // g1 [GOV §1.8, §3; DECISIONS §34]: the tasks and the Governance manager's settings.
    // g2: the notices register and «إشعاراتي من الحوكمة».
    // GOV-r د [DECISIONS §34 GOV-r]: «الخطابات الصادرة» and their settings.
    // NUM2 G9 [DECISIONS §47 «الوارد»]: «الخطابات والمستندات الواردة».
    endpoints: ['/governance/meta', '/governance/tasks', '/governance/settings', '/governance/notices', '/governance/my-notices', '/governance/notes', '/governance/targets', '/governance/dashboard', '/governance/compliance', '/governance/departments', '/governance/employees', '/governance/reports', '/governance/log', '/governance/attachments', '/governance/attachments/log', '/governance/letters', '/governance/letters/meta', '/governance/letters/settings', '/governance/incoming', '/governance/incoming/meta', '/coding/meta', '/coding/register', '/coding/registry', '/coding/settings'],
    // NUM1 [DECISIONS §47]: «سجل الترميز» and «الترميز» — the Governance manager reads every number and manages the registry.
    permissions: ['governance.tasks', 'governance.reports', 'coding.register'],
  },
  {
    code: 'business_development',
    roles: ['employee', 'department_manager'],
    // b1 [BD §1, §1.7, §2; DECISIONS §35]: the menu and the door to the other departments.
    // b2: targets, the dashboard, the analysis.
    endpoints: ['/bd/meta', '/bd/departments', '/bd/employees', '/bd/reports', '/bd/targets', '/bd/targets/meta', '/bd/dashboard', '/bd/analysis', '/bd/projects', '/bd/tasks', '/bd/notices', '/bd/my-notices', '/bd/plans', '/bd/improvements', '/bd/risks', '/bd/recommendations', '/bd/growth', '/bd/archive', '/bd/archive/files', '/bd/kpi', '/bd/alerts', '/bd/log', '/bd/savings', '/bd/settings', '/bd/attachments', '/bd/attachments/log'],
    permissions: ['bd.records', 'bd.reports'],
  },
  {
    code: 'portal',
    roles: ['employee'],
    // NUM2 [DECISIONS §47 NUM2 M8, M10]: «محاضر الاجتماعات» — every employee reads the minutes that concern him.
    endpoints: ['/hr/requests/types', '/hr/requests', '/hr/attendance/policy', '/tickets/targets', '/tickets', '/news', '/tasks', '/calendar/events?from=2026-01-01&to=2026-01-31', '/calendar/minutes', '/notifications'],
    permissions: ['hr.requests', 'tickets', 'news', 'tasks', 'calendar', 'calendar.minutes', 'notifications'],
  },
];

describe('department smoke — every department answers for its own roles (docs/WORKTREES.md §4)', () => {
  for (const d of DEPARTMENTS) {
    it(`${d.code}: ${d.endpoints.length} routes mounted and ${d.permissions.length} permissions granted`, async () => {
      await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
      const dep = await makeDepartment(d.code, d.code);
      const email = `${d.code}.smoke@eayni.local`;
      await makeUser(email, d.roles.map((role) => ({ role, ...(role === 'department_manager' ? { departmentId: String(dep._id) } : {}) })), { departmentId: dep._id });
      const token = await loginAs(email);
      const me = await request(testApp()).get('/api/v1/auth/me').set(auth(token));
      expect(me.status).toBe(200);
      const granted = new Set((me.body.permissions ?? me.body.user?.permissions ?? []).map((p: { resource: string }) => p.resource));
      const missingPermissions = d.permissions.filter((p) => !granted.has(p));
      expect(missingPermissions, `permissions missing for ${d.roles.join('+')}`).toEqual([]);
      const results = await Promise.all(d.endpoints.map(async (path) => ({ path, status: (await request(testApp()).get(`/api/v1${path}`).set(auth(token))).status })));
      // 200 = answered; anything else (404 route gone, 403 permission gone, 500 module broken) names the department that disappeared.
      expect(results.filter((r) => r.status !== 200), `${d.code} routes that stopped answering`).toEqual([]);
    });
  }
});
