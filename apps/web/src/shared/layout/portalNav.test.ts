import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ar from '../../locales/ar/common.json';
import {
  BOTTOM_BAR,
  GROUPS,
  MENU_RULES,
  SECTIONS,
  activeAddress,
  landingOf,
  resolve,
  sectionByKey,
  under,
  visibleGroups,
  visibleSections,
  visibleTabs,
  type NavContext,
  type NavRule,
} from './portalNav';

/**
 * EP1 «القائمة» (DECISIONS §40 «The menu», Q26–Q29; §42 «The menu»): the seven sections and their tabs by role, the
 * department groups, the owner's menu rules, and the vocabulary slice R8 writes the Sales review's rules in.
 */

type Grants = Record<string, string>; // 'resource:action' → scope
const ctx = (
  o: { grants?: Grants; roles?: string[] } & Partial<Omit<NavContext, 'can' | 'scope' | 'hasRole'>> = {},
): NavContext => {
  const grants = o.grants ?? {};
  return {
    can: (r, a) => `${r}:${a}` in grants,
    scope: (r) => Object.entries(grants).find(([k]) => k.startsWith(`${r}:`))?.[1],
    hasRole: (...roles) => (o.roles ?? []).some((r) => roles.includes(r)),
    department: o.department ?? null,
    employee: o.employee ?? true,
    team: o.team ?? false,
    teamInbox: o.teamInbox ?? 0,
    meta: o.meta ?? {},
  };
};
const own = (...keys: string[]): Grants => Object.fromEntries(keys.map((k) => [k, 'own']));
// What the seed's employee role holds for the portal.
const EMPLOYEE = own(
  'hr.requests:create',
  'tickets:view',
  'hr.offboarding:create',
  'hr.attendance:create',
  'hr.payslips:view',
  'hr.goals:view',
  'hr.training:view',
  'hr.discipline:view',
  'hr.custody:view',
  'tasks:view',
  'calendar:view',
  'discussions:view',
);
const keys = (c: NavContext) => visibleSections(c).map((s) => s.key);
const tabs = (key: Parameters<typeof sectionByKey>[0], c: NavContext) =>
  visibleTabs(sectionByKey(key), c).map((t) => t.to);
const entry = (code: string, to: string) =>
  GROUPS.find((g) => g.code === code)!.items.find((i) => i.to === to)!;
const label = (key: string) =>
  key
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      ar,
    );

describe('the seven sections (DECISIONS §40 «The menu», Q29)', () => {
  it("are in the owner's order", () => {
    expect(SECTIONS.map((s) => s.key)).toEqual([
      'home',
      'profile',
      'tasks',
      'team',
      'calendar',
      'sharedCalendar',
      'discussions',
    ]);
  });

  it('an employee without a team: no «لوحة تحكم الفريق», every profile tab, «المسندة إليّ» only', () => {
    const c = ctx({ grants: EMPLOYEE });
    expect(keys(c)).toEqual(['home', 'profile', 'tasks', 'calendar', 'discussions']);
    expect(tabs('profile', c)).toEqual([
      '/me/profile/data',
      '/me/profile/finance',
      '/me/profile/requests',
      '/me/profile/attendance',
      '/me/profile/performance',
      '/me/profile/warnings',
      '/me/profile/custody',
      '/me/profile/security',
    ]);
    // EP5: «تقارير الانتداب» for everyone with «مهامي»; «المسندة» only for whoever assigns tasks.
    expect(tabs('tasks', c)).toEqual(['/tasks', '/tasks/secondments']);
    expect(landingOf(sectionByKey('profile'), c)).toBe('/me/profile/data');
  });

  it('EP3: «الإنذارات» and «العهدة» need an employee file and their own grant; «المالية» shows the file to whoever has one', () => {
    // A file without the payslip, discipline or custody grants: the financial details and bank changes still show.
    const bare = ctx({ grants: own('tasks:view') });
    expect(tabs('profile', bare)).toEqual([
      '/me/profile/data',
      '/me/profile/finance',
      '/me/profile/security',
    ]);
    // The grants without a file: there is nothing of mine to list (Q29).
    const noFile = ctx({ grants: own('hr.discipline:view', 'hr.custody:view'), employee: false });
    expect(tabs('profile', noFile)).toEqual(['/me/profile/security']);
    // QA HR-5 (owner 2026-12-24): the payslips are the file's too — without one, «المالية» leaves the menu.
    expect(tabs('profile', ctx({ grants: own('hr.payslips:view'), employee: false }))).toEqual([
      '/me/profile/security',
    ]);
  });

  it('QA HR-5: an account with the employee grants but no employee file keeps only what needs no file', () => {
    // The seeded system admin holds «employee» beside «system_admin», and has no file.
    const admin = ctx({
      grants: { ...EMPLOYEE, 'users:view': 'all', 'tickets:view': 'all', 'calendar:view': 'all' },
      roles: ['system_admin', 'employee'],
      employee: false,
    });
    // «طلباتي» stays for the tickets I opened; the data, finance, attendance, performance, warnings and custody leave.
    expect(tabs('profile', admin)).toEqual(['/me/profile/requests', '/me/profile/security']);
    expect(landingOf(sectionByKey('profile'), admin)).toBe('/me/profile/requests');
    // Without the tickets grant, «طلباتي» has nothing either: an HR request and a resignation need the file.
    const noTickets = Object.fromEntries(Object.entries(EMPLOYEE).filter(([k]) => k !== 'tickets:view'));
    expect(tabs('profile', ctx({ grants: noTickets, employee: false }))).toEqual(['/me/profile/security']);
    // The same grants with a file: every tab, as before.
    expect(tabs('profile', { ...admin, employee: true })).toEqual([
      '/me/profile/data',
      '/me/profile/finance',
      '/me/profile/requests',
      '/me/profile/attendance',
      '/me/profile/performance',
      '/me/profile/warnings',
      '/me/profile/custody',
      '/me/profile/security',
    ]);
  });

  it('a direct manager: the team section opens on «نظرة عامة»; «لوحة مهام القسم» for whoever assigns tasks', () => {
    const c = ctx({ grants: { ...EMPLOYEE, 'tasks:create': 'team' }, team: true });
    expect(keys(c)).toContain('team');
    expect(tabs('team', c)).toEqual([
      '/manager/dashboard',
      '/manager/requests',
      '/manager/team',
      '/manager/attendance',
      '/manager/appraisals',
      '/manager/secondments',
    ]);
    expect(landingOf(sectionByKey('team'), c)).toBe('/manager/dashboard');
    expect(tabs('tasks', c)).toEqual(['/tasks', '/tasks/assigned', '/tasks/secondments', '/tasks/board']);
  });

  it('a user with no team but a request waiting on them (the executive) keeps «طلبات الفريق» only', () => {
    const c = ctx({ grants: EMPLOYEE, roles: ['executive'], teamInbox: 2 });
    expect(keys(c)).toContain('team');
    expect(tabs('team', c)).toEqual(['/manager/requests']);
    expect(landingOf(sectionByKey('team'), c)).toBe('/manager/requests');
  });

  it('the system admin without an employee file: the profile has «الأمان والإعدادات» only (Q29)', () => {
    const c = ctx({
      grants: { 'users:view': 'all', 'calendar:view': 'all' },
      roles: ['system_admin'],
      employee: false,
    });
    expect(keys(c)).toEqual(['home', 'profile', 'calendar']);
    expect(tabs('profile', c)).toEqual(['/me/profile/security']);
    expect(landingOf(sectionByKey('profile'), c)).toBe('/me/profile/security');
  });

  it("«التقويم المشترك» for the shared calendar's members and Marketing's approver", () => {
    expect(keys(ctx({ grants: EMPLOYEE, meta: { sharedCalendar: { member: true } } }))).toContain(
      'sharedCalendar',
    );
    expect(keys(ctx({ grants: { ...EMPLOYEE, 'marketing.plans:approve': 'all' } }))).toContain(
      'sharedCalendar',
    );
    expect(keys(ctx({ grants: EMPLOYEE, meta: { sharedCalendar: { member: false } } }))).not.toContain(
      'sharedCalendar',
    );
    // EP7 (Q24): a department a shared-calendar rule names, or a participant of a shared event.
    expect(
      keys(ctx({ grants: EMPLOYEE, meta: { sharedCalendar: { member: false, reader: true } } })),
    ).toContain('sharedCalendar');
    expect(
      keys(ctx({ grants: EMPLOYEE, meta: { sharedCalendar: { member: false, reader: false } } })),
    ).not.toContain('sharedCalendar');
  });

  it('the bottom bar: الرئيسية · مهامي · التقويم · الإشعارات (Q28; the menu button is the fifth)', () => {
    expect(BOTTOM_BAR.map((e) => e.to)).toEqual(['/', '/tasks', '/calendar', '/notifications']);
  });

  it('every section, tab, group entry and bottom-bar label is in the Arabic locale', () => {
    const all = [
      ...SECTIONS.flatMap((s) => [s.label, ...(s.tabs ?? []).map((t) => t.label)]),
      ...BOTTOM_BAR.map((e) => e.label),
      ...GROUPS.flatMap((g) => [g.label, ...g.items.map((i) => i.label)]),
      ...MENU_RULES.flatMap((r) => (r.label ? [r.label] : [])),
    ];
    expect(all.filter((k) => typeof label(k) !== 'string')).toEqual([]);
  });

  it('every section and tab address is a route of the router', () => {
    const webSrc = fileURLToPath(new URL('../..', import.meta.url));
    const router = readFileSync(join(webSrc, 'router.tsx'), 'utf8');
    const routes = new Set([...router.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]));
    const addresses = SECTIONS.flatMap((s) => [s.to, ...(s.tabs ?? []).map((t) => t.to), ...(s.also ?? [])]);
    expect(addresses.filter((a) => !routes.has(a))).toEqual([]);
  });
});

describe('the department groups (Q26, Q27)', () => {
  it('a group with no entry for the user is left out', () => {
    expect(visibleGroups(ctx({ grants: EMPLOYEE })).map((g) => g.code)).toEqual([]);
    const sales = ctx({ grants: { ...EMPLOYEE, 'crm.customers:view': 'own' }, department: 'sales' });
    expect(visibleGroups(sales).map((g) => g.code)).toEqual(['sales']);
  });

  it("open by default for the user's own department; the admin group for the system admin", () => {
    const sales = GROUPS.find((g) => g.code === 'sales')!;
    expect(sales.openFor(ctx({ department: 'sales' }))).toBe(true);
    expect(sales.openFor(ctx({ department: 'hr' }))).toBe(false);
    expect(GROUPS.find((g) => g.code === 'admin')!.openFor(ctx({ roles: ['system_admin'] }))).toBe(true);
  });

  it("Governance's and BD's personal entries are for their members only (Q27)", () => {
    const outsider = ctx({
      meta: {
        governance: { member: false, manager: false, executive: false, reader: false, targetsReader: false },
      },
    });
    const member = ctx({
      meta: {
        governance: { member: true, manager: false, executive: false, reader: true, targetsReader: true },
      },
    });
    for (const to of ['/governance/my-tasks', '/governance/my-notices']) {
      expect(entry('governance', to).show(outsider), to).toBe(false);
      expect(entry('governance', to).show(member), to).toBe(true);
    }
    expect(
      entry('bd', '/bd/my-notices').show(
        ctx({
          meta: { bd: { member: false, manager: false, executive: false, reader: false, door: false } },
        }),
      ),
    ).toBe(false);
    expect(
      entry('bd', '/bd/my-notices').show(
        ctx({ meta: { bd: { member: true, manager: false, executive: false, reader: true, door: true } } }),
      ),
    ).toBe(true);
  });

  it('the agreements entry is «اعتماد الاتفاقيات» for whoever approves them (§26 Q7); the others reach them as a tab (§43 Q7)', () => {
    const viewer = ctx({ grants: { 'sustainability.agreements:view': 'all' } });
    const approver = ctx({
      grants: { 'sustainability.agreements:view': 'all', 'sustainability.agreements:approve': 'all' },
    });
    const e = entry('sustainability', '/sustainability/agreements');
    expect(resolve(e, 'sustainability', viewer)).toBeNull();
    expect(resolve(e, 'sustainability', approver)?.label).toBe('nav.susAgreementApprovals');
  });

  it('SR3: the department’s menu is eight entries in SUS §5’s order, each tab page under its entry (§43 Q7 (a))', () => {
    const all = [
      'initiatives',
      'destruction',
      'entities',
      'partnerships',
      'agreements',
      'grants',
      'leads',
      'volunteering',
      'plans',
      'dashboard',
      'receipts',
      'reports',
      'impact',
      'certificates',
      'revenue',
    ];
    const member = ctx({
      grants: Object.fromEntries(all.map((r) => [`sustainability.${r}:view`, 'department'])),
    });
    const group = visibleGroups(member).find((g) => g.code === 'sustainability')!;
    expect(group.items.map((i) => i.label)).toEqual([
      'nav.susHome',
      'nav.susEntities',
      'nav.susInitiatives',
      'nav.susPartnerships',
      'nav.susVolunteering',
      'nav.susKpiReports',
      'nav.susPlans',
      'nav.susCertsRevenue',
    ]);
    const byTo = (to: string) => group.items.find((i) => i.to === to)!;
    expect(byTo('/sustainability/initiatives').also).toEqual(['/sustainability/destruction']);
    expect(byTo('/sustainability/partnerships').also).toEqual([
      '/sustainability/agreements',
      '/sustainability/grants',
      '/sustainability/leads',
    ]);
    expect(byTo('/sustainability/dashboard').also).toEqual(
      expect.arrayContaining([
        '/sustainability/reports',
        '/sustainability/annual-report',
        '/sustainability/impact',
      ]),
    );
    expect(byTo('/sustainability/revenue').also).toEqual(['/sustainability/certificates']);
  });
});

describe('menu rules (DECISIONS §42 «The menu»): the vocabulary slice R8 writes in', () => {
  // The Sales review's five menu changes, written as R8 will add them to MENU_RULES. EP1 ships none of them.
  const R8: NavRule[] = [
    {
      to: '/governance/notes',
      in: 'governance',
      when: { notDepartments: ['governance'] },
      hide: true,
      why: 'DECISIONS §42 Q25',
    },
    { to: '/financial-requests/delegates', hide: true, why: 'DECISIONS §42 Q26' },
    {
      to: '/hr/org-chart',
      when: { roles: ['department_manager', 'executive'], notRoles: ['hr_officer', 'hr_manager'] },
      hide: true,
      why: 'DECISIONS §42 Q27',
    },
    // The entry is shown to department managers and their delegates (Procurement's `canRaise`); the rule picks Sales.
    {
      to: '/purchase-requests',
      in: 'procurement',
      when: { departments: ['sales'] },
      label: 'nav.prcRequests',
      why: 'DECISIONS §42 «طلب تعاون مع موردين»',
    },
    {
      to: '/sales/targets',
      when: { scope: { resource: 'sales.targets', in: ['own'] } },
      hide: true,
      why: 'DECISIONS §42 Q43',
    },
  ];
  const govMeta = { member: false, manager: false, executive: false, reader: false, targetsReader: false };

  it('Q25–Q27 ship with §43 S9 for every department; R8 adds the other two', () => {
    const shipped = MENU_RULES.map((r) => r.to);
    for (const to of [
      '/governance/notes',
      '/financial-requests/delegates',
      '/hr/org-chart',
      '/purchase-requests',
      '/sales/targets',
    ])
      expect(shipped).toContain(to);
  });

  it('every rule names the decision it records', () => {
    expect(MENU_RULES.filter((r) => !r.why.trim())).toEqual([]);
  });

  it('Q25 — «الملاحظات الرقابية» hidden outside Governance', () => {
    const e = entry('governance', '/governance/notes');
    expect(
      resolve(e, 'governance', ctx({ department: 'sales', meta: { governance: govMeta } }), R8),
    ).toBeNull();
    expect(
      resolve(e, 'governance', ctx({ department: 'governance', meta: { governance: govMeta } }), R8),
    ).not.toBeNull();
  });

  it('Q26 — «الموظفون المفوضون» leaves the menu; its route stays', () => {
    const e = entry('finance', '/financial-requests/delegates');
    const c = ctx({
      meta: { finance: { finance: false, executive: false, reader: false, canRaise: true, canSend: true } },
    });
    expect(resolve(e, 'finance', c, [])).not.toBeNull();
    expect(resolve(e, 'finance', c, R8)).toBeNull();
    expect(resolve(e, 'finance', c)).toBeNull();
  });

  it('Q27 — «الهيكل التنظيمي» hidden for department managers and the executive, kept for HR', () => {
    const e = entry('hr', '/hr/org-chart');
    const grants = { 'hr.employees:view': 'department' };
    expect(resolve(e, 'hr', ctx({ grants, roles: ['department_manager'] }), R8)).toBeNull();
    expect(
      resolve(e, 'hr', ctx({ grants: { 'hr.employees:view': 'all' }, roles: ['executive'] }), R8),
    ).toBeNull();
    const hr = ctx({
      grants: { 'hr.employees:view': 'all', 'hr.employees:create': 'all' },
      roles: ['hr_officer', 'department_manager'],
    });
    expect(resolve(e, 'hr', hr, R8)).not.toBeNull();
  });

  it('«طلب تعاون مع موردين» — another label for the Sales department only', () => {
    const e = entry('procurement', '/purchase-requests');
    const rules: NavRule[] = [{ ...R8[3], label: 'nav.portal.tasks' }]; // any existing key stands in for R8's new one
    const meta = { procurement: { reader: false, canRaise: true } };
    expect(resolve(e, 'procurement', ctx({ department: 'sales', meta }), rules)?.label).toBe(
      'nav.portal.tasks',
    );
    expect(resolve(e, 'procurement', ctx({ department: 'marketing', meta }), rules)?.label).toBe(e.label);
    expect(
      resolve(
        e,
        'procurement',
        ctx({ department: 'sales', meta: { procurement: { reader: false, canRaise: false } } }),
        rules,
      ),
    ).toBeNull();
  });

  it('Q43 — «المستهدفات» leaves the menu of a user whose scope is own', () => {
    const e = entry('sales', '/sales/targets');
    expect(resolve(e, 'sales', ctx({ grants: { 'sales.targets:view': 'own' } }), R8)).toBeNull();
    expect(resolve(e, 'sales', ctx({ grants: { 'sales.targets:view': 'all' } }), R8)).not.toBeNull();
  });

  it('a rule never shows what `show` hides', () => {
    const e = entry('sales', '/sales/targets');
    expect(
      resolve(e, 'sales', ctx(), [{ to: '/sales/targets', label: 'nav.salesTargets', why: 'test' }]),
    ).toBeNull();
  });

  it('a section hidden by a rule leaves the menu; a section whose tabs are all hidden leaves it too', () => {
    const c = ctx({ grants: EMPLOYEE });
    expect(keys(c)).toContain('discussions');
    expect(
      visibleSections(c, [{ to: '/discussions', hide: true, why: 'test' }]).map((s) => s.key),
    ).not.toContain('discussions');
    const noTasks = [{ to: '/tasks', in: 'tasks' as const, hide: true as const, why: 'test' }];
    expect(visibleSections(c, noTasks).map((s) => s.key)).not.toContain('tasks');
  });
});

describe('the highlighted address', () => {
  it('`under` matches whole segments; «/» only itself', () => {
    expect(under('/', '/')).toBe(true);
    expect(under('/tasks', '/')).toBe(false);
    expect(under('/tasks/123', '/tasks')).toBe(true);
    expect(under('/tasksboard', '/tasks')).toBe(false);
  });

  it('the longest address wins: a tab over its section, the shared calendar over the calendar', () => {
    expect(activeAddress('/tasks/board', ['/tasks', '/tasks/board'])).toBe('/tasks/board');
    expect(activeAddress('/tasks/abc', ['/tasks', '/tasks/board'])).toBe('/tasks');
    expect(activeAddress('/calendar/shared', ['/calendar', '/calendar/shared'])).toBe('/calendar/shared');
    expect(activeAddress('/me/requests/42', ['/me/profile', '/me/requests'])).toBe('/me/requests');
    expect(activeAddress('/sales', ['/', '/tasks'])).toBeUndefined();
  });
});

describe("the owner's EP1 walk (2026-12-16)", () => {
  const webSrc = fileURLToPath(new URL('../..', import.meta.url));
  const src = (p: string) => readFileSync(join(webSrc, p), 'utf8');
  const shell = src('shared/layout/AppShell.tsx');

  it('1 — «القائمة» in the bottom bar has the same caption size as the links', () => {
    // The global `button { font: inherit }` outranks a button's own classes, so the size sits on the caption.
    expect(shell).toContain("const caption = 'truncate text-[11px] font-medium';");
    expect(shell).toContain("<span className={caption}>{t('nav.menu')}</span>");
    expect(shell.match(/<span className=\{caption\}>/g)).toHaveLength(2);
  });

  it("2 — the groups' open state is kept per user, not for the whole browser (Q26)", () => {
    expect(shell).toContain('const key = `${GROUPS_KEY}.${userId');
    expect(shell).toContain('useGroupState(user?.id)');
    expect(shell).not.toMatch(/localStorage\.(getItem|setItem)\(GROUPS_KEY/);
  });

  it('3 — the tab bar scrolls sideways only', () => {
    const bar = src('shared/layout/PortalSection.tsx');
    expect(bar).toContain('overflow-x-auto overflow-y-hidden');
    expect(bar).not.toContain('-mb-px');
  });

  it('4 — «مهامي» has no second switcher beside the tabs', () => {
    const tasks = src('pages/tasks/TasksPage.tsx');
    expect(tasks).not.toContain('to="/tasks/board"');
    expect(tasks).toContain('{wideReader && (');
  });

  it("5 — the team page carries the section's name", () => {
    expect((ar as { dash: { manager: { title: string } } }).dash.manager.title).toBe(
      label('nav.portal.team'),
    );
  });

  it('6 — the personal card stacks the photo over the fields on a phone', () => {
    const profile = src('pages/me/ProfilePage.tsx');
    expect(profile).toContain('flex flex-col items-start gap-4 sm:flex-row');
    expect(profile).toContain('grid-cols-[140px_minmax(0,1fr)]');
  });

  it('7 — the employee column is «الموظف», not the directory', () => {
    for (const f of ['pages/requests/RequestsListPage.tsx', 'pages/hr/ProfileChangesPage.tsx'])
      expect(src(f), f).not.toContain("t('hr.directory')");
  });

  it('8 — the menu is pinned to the screen; only its links scroll, the logo and the sign-out stay put', () => {
    // The desktop column holds the screen's height while the page scrolls beside it.
    expect(shell).toContain('sticky top-0 hidden h-dvh self-start');
    // Logo, links, user: the links alone scroll, in the column and in the phone drawer alike.
    expect(shell).toContain('<div className="flex h-full flex-col">');
    expect(shell).toContain('min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain');
    expect(shell).toContain('<div className="shrink-0 border-t border-slate-200 p-3">');
    // The drawer no longer scrolls as a whole, which would carry the logo and the sign-out away.
    expect(shell).not.toContain('max-w-[85vw] overflow-y-auto');
    expect(shell).not.toContain('mt-auto border-t');
  });
});

describe('the menu outside the department (DECISIONS §43 Q18–Q20, the Sustainability plan S9)', () => {
  // A department manager of Sustainability, as the seed's role gives him, who may raise his department's financial requests.
  const MANAGER_GRANTS: Grants = {
    ...EMPLOYEE,
    'hr.employees:view': 'department',
    'hr.attendance:view': 'department',
    'hr.leave:view': 'department',
    'hr.discipline:view': 'department',
    'finance.reports:view': 'department',
    'exports:create': 'department',
  };
  const finance = { finance: false, executive: false, reader: false, canRaise: true, canSend: true };
  const governance = { member: false, manager: false, executive: false, reader: false, targetsReader: true };
  const manager = ctx({
    grants: MANAGER_GRANTS,
    roles: ['employee', 'department_manager'],
    department: 'sustainability',
    team: true,
    meta: { finance, governance },
  });
  const items = (c: NavContext, code: string) =>
    visibleGroups(c)
      .find((g) => g.code === code)
      ?.items.map((i) => i.to) ?? [];

  it('Finance: he keeps «الطلبات المالية» and «الأرشيف الإلكتروني» only', () => {
    expect(items(manager, 'finance')).toEqual(
      ['/financial-requests', '/finance/archive'].filter((to) =>
        GROUPS.find((g) => g.code === 'finance')!.items.some((i) => i.to === to && i.show(manager)),
      ),
    );
    for (const to of [
      '/finance',
      '/finance/custodies',
      '/financial-requests/statements',
      '/financial-requests/delegates',
      '/finance/reports',
    ])
      expect(items(manager, 'finance'), to).not.toContain(to);
    expect(items(manager, 'finance')).toContain('/financial-requests');
  });

  it('HR: his people, their attendance, leave and actions leave the menu; HR keeps its entries', () => {
    for (const to of ['/hr/employees', '/hr/attendance', '/hr/leave', '/hr/discipline', '/hr/org-chart'])
      expect(items(manager, 'hr'), to).not.toContain(to);
    const officer = ctx({
      grants: {
        ...MANAGER_GRANTS,
        'hr.employees:view': 'all',
        'hr.employees:create': 'all',
        'hr.attendance:view': 'all',
        'hr.leave:view': 'all',
      },
      roles: ['employee', 'hr_officer', 'department_manager'],
      department: 'hr',
    });
    // (attendance's own rule reads the first grant of the resource, the employee's own check-in: not this rule's to test)
    for (const to of ['/hr/employees', '/hr/leave', '/hr/org-chart'])
      expect(items(officer, 'hr'), to).toContain(to);
  });

  it('Governance: «المستهدفات» and «الملاحظات الرقابية» leave his menu; Governance keeps them', () => {
    expect(items(manager, 'governance')).not.toContain('/governance/targets');
    expect(items(manager, 'governance')).not.toContain('/governance/notes');
    const gov = ctx({
      grants: MANAGER_GRANTS,
      roles: ['employee', 'department_manager'],
      department: 'governance',
      meta: { governance: { ...governance, member: true } },
    });
    expect(items(gov, 'governance')).toEqual(
      expect.arrayContaining(['/governance/notes', '/governance/targets']),
    );
  });

  it('Finance keeps its own menu; an employee who is not a manager is not touched by the rule', () => {
    const staff = ctx({
      grants: { ...MANAGER_GRANTS, 'finance.reports:view': 'all' },
      roles: ['employee', 'finance_staff'],
      department: 'finance',
      meta: { finance: { ...finance, finance: true, reader: true } },
    });
    for (const to of ['/finance', '/finance/custodies', '/financial-requests/statements'])
      expect(items(staff, 'finance'), to).toContain(to);
    // A delegate who is not a department manager keeps the statements (the ruling is about department managers).
    const delegate = ctx({
      grants: EMPLOYEE,
      roles: ['employee'],
      department: 'sustainability',
      meta: { finance: { ...finance, canSend: false } },
    });
    expect(items(delegate, 'finance')).toContain('/financial-requests/statements');
  });
});
