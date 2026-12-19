import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ar from '../locales/ar/common.json';
import { visibleGroups, type NavContext, type NavMetas } from '../shared/layout/portalNav';
import { kpiAddressForOwnTargets } from '../pages/sales/management/targetsRedirect';

/**
 * R8 on the web side — the menu of the Sales review [SAL §15; DECISIONS §42 Q25–Q27, Q42, Q43, «The menu»]: the
 * entries each person of the reviewer's checks (S7, S8, S15) finds in the department groups, and the address
 * `/sales/targets` that sends a representative to «مؤشرات الأداء». The grants are the ones the seed's roles give
 * (`core/rbac/defaults.ts`, `modules/sales/roles.ts`), cut to what the menu reads; the `/meta` answers are the modules'.
 */
type Grants = Record<string, string>; // 'resource:action' → scope
const person = (o: {
  grants: Grants;
  roles: string[];
  department: string | null;
  meta?: NavMetas;
}): NavContext => ({
  can: (r, a) => `${r}:${a}` in o.grants,
  scope: (r) => Object.entries(o.grants).find(([k]) => k.startsWith(`${r}:`))?.[1],
  hasRole: (...roles) => o.roles.some((r) => roles.includes(r)),
  department: o.department,
  employee: true,
  team: false,
  teamInbox: 0,
  meta: o.meta ?? {},
});
const at = (scope: string, ...keys: string[]): Grants => Object.fromEntries(keys.map((k) => [k, scope]));
/** Every entry the person sees, as `group address` → its label key. */
const menu = (c: NavContext) =>
  new Map<string, string>(
    visibleGroups(c).flatMap((g) => g.items.map((i): [string, string] => [`${g.code} ${i.to}`, i.label])),
  );
const label = (key: string) =>
  key
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      ar,
    );

const gov = (o: Partial<NonNullable<NavMetas['governance']>> = {}) => ({
  member: false,
  manager: false,
  executive: false,
  reader: false,
  targetsReader: false,
  ...o,
});
const bd = (o: Partial<NonNullable<NavMetas['bd']>> = {}) => ({
  member: false,
  manager: false,
  executive: false,
  reader: false,
  door: false,
  ...o,
});
const fin = (o: Partial<NonNullable<NavMetas['finance']>> = {}) => ({
  finance: false,
  executive: false,
  reader: false,
  canRaise: false,
  canSend: false,
  ...o,
});
const prc = (o: Partial<NonNullable<NavMetas['procurement']>> = {}) => ({
  reader: false,
  canRaise: false,
  ...o,
});

// What the Sales roles give the Sales menu [SAL §15]: the manager's scope is the department, the representative's his own.
const SALES = (scope: string): Grants => ({
  ...at(scope, 'crm.customers:view', 'crm.leads:view', 'sales.opportunities:view', 'sales.requests:view'),
  ...at(scope, 'sales.quotes:view', 'sales.contracts:view', 'finance.invoices:view'),
  ...at(scope, 'sales.targets:view', 'sales.kpi:view', 'sales.dashboard:view'),
  'sales.pricelist:view': 'all',
  'sales.library:view': 'department',
});
// The department manager's own grants that open the HR group (`department_manager` in the defaults).
const DEPARTMENT_MANAGER = at(
  'department',
  'hr.employees:view',
  'hr.requests:view',
  'tasks:view',
  'tasks:create',
);

const sultan = person({
  grants: {
    ...SALES('department'),
    'sales.targets:edit': 'department',
    'sales.reports:export': 'department',
    ...DEPARTMENT_MANAGER,
  },
  roles: ['employee', 'department_manager', 'sales_manager'],
  department: 'sales',
  meta: {
    governance: gov({ targetsReader: true }),
    bd: bd(),
    finance: fin({ canRaise: true, canSend: true }),
    procurement: prc({ canRaise: true }),
  },
});
const reemMeta = { governance: gov(), bd: bd(), finance: fin(), procurement: prc() };
const reem = person({
  grants: { ...SALES('own'), 'hr.employees:view': 'own' },
  roles: ['employee', 'sales_rep'],
  department: 'sales',
  meta: reemMeta,
});

describe('R8 — the Sales manager’s menu (S8, check 1)', () => {
  it('none of the six entries: «الموظفون المفوضون», «الهيكل التنظيمي», «الملاحظات الرقابية» and Governance’s and BD’s personal entries', () => {
    const m = menu(sultan);
    for (const gone of [
      'finance /financial-requests/delegates',
      'hr /hr/org-chart',
      'governance /governance/notes',
      'governance /governance/my-tasks',
      'governance /governance/my-notices',
      'bd /bd/my-notices',
    ])
      expect(m.has(gone), gone).toBe(false);
  });

  it('keeps «المستهدفات» and «الطلبات المالية» (where the delegates are named); the routes stay', () => {
    const m = menu(sultan);
    expect(m.get('sales /sales/targets')).toBe('nav.salesTargets');
    expect(m.get('sales /sales/kpi')).toBe('nav.salesKpi');
    expect(m.get('finance /financial-requests')).toBe('nav.finRequests');
    // His people's files are in «لوحة تحكم الفريق» outside HR (§43 Q18–Q20, S9): the entry leaves his menu, the route stays.
    expect(m.has('hr /hr/employees')).toBe(false);
    const router = readFileSync(join(__dirname, '..', 'router.tsx'), 'utf8');
    for (const route of [
      '/financial-requests/delegates',
      '/hr/org-chart',
      '/governance/notes',
      '/governance/notes/:id',
    ])
      expect(router, route).toContain(`path: '${route}'`);
  });

  it('S7, check 1: «طلبات الشراء» is «طلب تعاون مع موردين» for him', () => {
    expect(menu(sultan).get('procurement /purchase-requests')).toBe('nav.prcSupplierCooperation');
    expect(label('nav.prcSupplierCooperation')).toBe('طلب تعاون مع موردين');
  });
});

describe('R8 — the representative’s menu (S15, check 1)', () => {
  it('none of the five: «الملاحظات الرقابية», «مهامي من الحوكمة», «إشعاراتي من الحوكمة», «إشعاراتي من تطوير الأعمال», «المستهدفات»', () => {
    const m = menu(reem);
    for (const gone of [
      'governance /governance/notes',
      'governance /governance/my-tasks',
      'governance /governance/my-notices',
      'bd /bd/my-notices',
      'sales /sales/targets',
    ])
      expect(m.has(gone), gone).toBe(false);
    // Nothing of Governance or BD is left for her, so neither group is drawn.
    expect(visibleGroups(reem).map((g) => g.code)).not.toContain('governance');
    expect(visibleGroups(reem).map((g) => g.code)).not.toContain('bd');
  });

  it('keeps «مؤشرات الأداء», where her own target is (R10)', () => {
    expect(menu(reem).get('sales /sales/kpi')).toBe('nav.salesKpi');
  });

  it('S7, check 5: neither manager nor delegate — no purchase entry; once named a delegate, «طلب تعاون مع موردين»', () => {
    expect(menu(reem).has('procurement /purchase-requests')).toBe(false);
    const delegate = person({
      grants: { ...SALES('own') },
      roles: ['employee', 'sales_rep'],
      department: 'sales',
      meta: { ...reemMeta, finance: fin({ canRaise: true }), procurement: prc({ canRaise: true }) },
    });
    expect(menu(delegate).get('procurement /purchase-requests')).toBe('nav.prcSupplierCooperation');
    expect(menu(delegate).has('finance /financial-requests/delegates')).toBe(false);
  });
});

describe('R8 — the other departments (every department where the ruling says so)', () => {
  it('S7, check 4: the Operations manager keeps «طلبات الشراء»; he too loses the delegates, the org chart and the notes', () => {
    const khalid = person({
      grants: DEPARTMENT_MANAGER,
      roles: ['employee', 'department_manager', 'ops_manager'],
      department: 'ops',
      meta: {
        governance: gov({ targetsReader: true }),
        finance: fin({ canRaise: true, canSend: true }),
        procurement: prc({ canRaise: true }),
      },
    });
    const m = menu(khalid);
    expect(m.get('procurement /purchase-requests')).toBe('nav.prcRequests');
    for (const gone of [
      'finance /financial-requests/delegates',
      'hr /hr/org-chart',
      'governance /governance/notes',
    ])
      expect(m.has(gone), gone).toBe(false);
  });

  it('Governance and the executive keep «الملاحظات الرقابية» (§43 S9 shipped Q25 so)', () => {
    const ziad = person({
      grants: {},
      roles: ['employee', 'gov_staff'],
      department: 'governance',
      meta: { governance: gov({ member: true, reader: true, targetsReader: true }) },
    });
    expect(menu(ziad).get('governance /governance/notes')).toBe('nav.govNotes');
    const ceo = person({
      grants: {
        ...at('all', 'hr.employees:view', 'sales.targets:view', 'sales.kpi:view', 'crm.customers:view'),
      },
      roles: ['employee', 'executive'],
      department: 'executive',
      meta: { governance: gov({ executive: true, reader: true, targetsReader: true }) },
    });
    const m = menu(ceo);
    expect(m.get('governance /governance/notes')).toBe('nav.govNotes');
    expect(m.get('governance /governance')).toBe('nav.govHome');
    // Q27 and Q43: no org chart in his menu; «المستهدفات» stays (his scope is all).
    expect(m.has('hr /hr/org-chart')).toBe(false);
    expect(m.get('sales /sales/targets')).toBe('nav.salesTargets');
  });

  it('HR keeps «الهيكل التنظيمي»: the HR officer and HR’s department manager', () => {
    const officer = person({
      grants: at('all', 'hr.employees:view', 'hr.employees:create'),
      roles: ['employee', 'hr_officer'],
      department: 'hr',
    });
    const noura = person({
      grants: { ...DEPARTMENT_MANAGER, ...at('all', 'hr.employees:view', 'hr.employees:create') },
      roles: ['employee', 'department_manager', 'hr_manager'],
      department: 'hr',
    });
    for (const c of [officer, noura]) expect(menu(c).get('hr /hr/org-chart')).toBe('nav.orgChart');
  });
});

describe('R8 — `/sales/targets` sends a representative to «مؤشرات الأداء» for the same month (S15, check 3)', () => {
  it('the same month, the same months, or the current one; nothing else of the address is carried', () => {
    expect(kpiAddressForOwnTargets('own', true, '?period=2026-11')).toBe('/sales/kpi?period=2026-11');
    expect(kpiAddressForOwnTargets('own', true, '?from=2026-01&to=2026-03')).toBe(
      '/sales/kpi?from=2026-01&to=2026-03',
    );
    expect(kpiAddressForOwnTargets('own', true, '')).toBe('/sales/kpi');
    expect(kpiAddressForOwnTargets('own', true, '?period=2026-11&userId=abc')).toBe(
      '/sales/kpi?period=2026-11',
    );
  });

  it('the manager and the executive stay on «المستهدفات»; without «مؤشرات الأداء» nobody is sent there', () => {
    expect(kpiAddressForOwnTargets('department', true, '?period=2026-11')).toBeNull();
    expect(kpiAddressForOwnTargets('all', true, '?period=2026-11')).toBeNull();
    expect(kpiAddressForOwnTargets('own', false, '?period=2026-11')).toBeNull();
    expect(kpiAddressForOwnTargets(undefined, true, '')).toBeNull();
  });

  it('the page decides before it asks for any target, and the route stays behind `sales.targets:view`', () => {
    const page = readFileSync(join(__dirname, '..', 'pages/sales/management/SalesTargetsPage.tsx'), 'utf8');
    expect(page).toContain("kpiAddressForOwnTargets(scope, can('sales.kpi', 'view'), search)");
    expect(page).toContain('<Navigate to={kpi} replace />');
    const wrapper = page.slice(
      page.indexOf('export function SalesTargetsPage'),
      page.indexOf('function SalesTargetsManager'),
    );
    expect(wrapper).not.toContain('useSalesTargets');
    const router = readFileSync(join(__dirname, '..', 'router.tsx'), 'utf8');
    expect(router).toMatch(
      /resource="sales\.targets" action="view" \/>,\s*children: \[\{ path: '\/sales\/targets', element: <SalesTargetsPage \/> \}\]/,
    );
  });
});
