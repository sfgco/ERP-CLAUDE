import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  GROUPS,
  landingOf,
  sectionByKey,
  visibleGroups,
  visibleSections,
  visibleTabs,
  type NavContext,
  type NavMetas,
} from '@/shared/layout/portalNav';
import { employeeFacts } from '@/pages/governance/HubPages';
import { alarming } from '@/pages/governance/CompliancePage';

/**
 * GOV-r, web side [DECISIONS §34 «GOV-r»; the reviewer's notes of 2026-12-20, items أ, ب, ج]: «لوحة تحكم الفريق» of a
 * Governance member is the whole organisation, Governance's screens carry no attendance, and the «الحوكمة» menu has one
 * entry per category of «المرفقات الإدارية المعتمدة». The API decides who reads what (gov-review-1.test.ts in the API);
 * these check that the screens ask it and show only its answer. Names are invented.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const locale = JSON.parse(read('../locales/ar/common.json')) as {
  nav: { govLibrary: Record<string, string> };
  gov: {
    team: Record<string, unknown>;
    library: Record<string, string>;
    compliance: { cols: Record<string, string>; subtitle: string };
    hub: { empFacts: Record<string, string>; employeesNoteNoAttendance: string; employeesSubtitle: string };
  };
};

type Gov = NonNullable<NavMetas['governance']>;
const govMeta = (o: Partial<Gov> = {}): Gov => ({
  member: false,
  manager: false,
  executive: false,
  reader: false,
  targetsReader: false,
  ...o,
});
const ctx = (o: Partial<NavContext> = {}): NavContext => ({
  can: (r, a) => ['tasks:view', 'calendar:view', 'discussions:view'].includes(`${r}:${a}`),
  scope: () => undefined,
  hasRole: () => false,
  department: null,
  employee: true,
  team: false,
  teamInbox: 0,
  meta: {},
  ...o,
});
const tabs = (c: NavContext) => visibleTabs(sectionByKey('team'), c).map((t) => t.to);

describe('GOV-r (أ), (ب) — «لوحة تحكم الفريق» of Governance', () => {
  it('a Governance member with no team finds the section, opening on the organisation; no «حضور الفريق»', () => {
    const c = ctx({
      department: 'governance',
      meta: { governance: govMeta({ member: true, reader: true }) },
    });
    expect(visibleSections(c).map((s) => s.key)).toContain('team');
    expect(tabs(c)).toEqual(['/manager/dashboard', '/manager/team']);
    expect(landingOf(sectionByKey('team'), c)).toBe('/manager/dashboard');
  });

  it('the Governance manager keeps his direct reports’ tabs — requests, appraisals, secondments — and never «حضور الفريق»', () => {
    const c = ctx({
      department: 'governance',
      team: true,
      meta: { governance: govMeta({ member: true, manager: true, reader: true }) },
    });
    expect(tabs(c)).toEqual([
      '/manager/dashboard',
      '/manager/requests',
      '/manager/team',
      '/manager/appraisals',
      '/manager/secondments',
    ]);
  });

  it('every other manager is unchanged: Sales keeps «حضور الفريق»; the executive alone is not a Governance member', () => {
    const sales = ctx({ department: 'sales', team: true, meta: { governance: govMeta() } });
    expect(tabs(sales)).toContain('/manager/attendance');
    const exec = ctx({ meta: { governance: govMeta({ executive: true, reader: true }) } });
    expect(visibleSections(exec).map((s) => s.key)).not.toContain('team');
  });

  it('the overview and the team tab read Governance’s own API for a member, HR’s team for anyone else', () => {
    const dash = read('../pages/dashboards/ManagerDashboardPage.tsx');
    expect(dash).toContain('return gov.data?.member ? <GovTeamOverview /> : <TeamDashboard />;');
    const team = read('../pages/manager/TeamPage.tsx');
    expect(team).toContain('return gov.data?.member ? <GovTeamMembers /> : <MyTeam />;');
    const board = read('../pages/governance/TeamBoard.tsx');
    expect(board).toContain('`/governance/compliance?${qs}`');
    expect(board).toContain('<EmployeesTable');
    // No HR route and no attendance on Governance's board.
    expect(board).not.toMatch(/\/hr\/|lateDays|absentDays|missingPunchDays/);
  });

  it('the columns follow the API: the warnings count for Governance, the attendance counts for Business Development only', () => {
    const gov = employeeFacts({ attendance: false, warnings: true });
    expect(gov).toContain('warnings');
    expect(gov).toEqual(
      expect.arrayContaining(['tasksDone', 'tasksOpen', 'tasksLate', 'govTasksDone', 'govTasksOpen']),
    );
    for (const k of ['lateDays', 'absentDays', 'missingPunchDays']) expect(gov).not.toContain(k);
    const bd = employeeFacts({ attendance: true, warnings: false });
    expect(bd).toContain('lateDays');
    expect(bd).not.toContain('warnings');
  });

  it('«لوحة الالتزام» has no attendance column; only late work, open notes and unread notices are marked red', () => {
    const page = read('../pages/governance/CompliancePage.tsx');
    expect(page).not.toMatch(/lateDays|absentDays|missingPunchDays/);
    expect(Object.keys(locale.gov.compliance.cols)).not.toEqual(expect.arrayContaining(['lateDays']));
    expect(locale.gov.compliance.subtitle).toContain('دون الحضور والانصراف');
    for (const k of ['tasksLate', 'govTasksLate', 'notesOpen', 'unreadNotices'])
      expect(alarming(k), k).toBe(true);
    for (const k of ['tasksDone', 'headcount', 'warnings', 'tasksOpen']) expect(alarming(k), k).toBe(false);
  });

  it('the employee file shows someone else’s attendance only to whoever reads beyond his own', () => {
    const file = read('../pages/hr/EmployeePage.tsx');
    expect(file).toContain("?.scope ?? 'own') !== 'own' || e.userId === user?.id)");
  });
});

describe('GOV-r (ج) — the «الحوكمة» menu', () => {
  const group = (library?: string[]) =>
    visibleGroups(ctx({ meta: { governance: govMeta({ library }) } })).find(
      (g) => g.code === 'governanceLibrary',
    );

  it('one entry per category the reader has a file in, in the reviewer’s order; none without one', () => {
    expect(group(undefined)).toBeUndefined();
    expect(group([])).toBeUndefined();
    expect(group(['policies'])!.items.map((i) => i.to)).toEqual(['/governance/library/policies']);
    expect(
      group([
        'regulations',
        'policies',
        'bylaws',
        'financial_statements',
        'surveys',
        'procedures',
        'manuals',
      ])!.items.map((i) => i.label),
    ).toEqual([
      'nav.govLibrary.regulations',
      'nav.govLibrary.policies',
      'nav.govLibrary.bylaws',
      'nav.govLibrary.financialStatements',
      'nav.govLibrary.surveys',
      // POL-ADM-001 adds «الإجراءات» and «الأدلة» (DECISIONS §47 NUM2 G6).
      'nav.govLibrary.procedures',
      'nav.govLibrary.manuals',
    ]);
    expect(locale.nav.govLibrary).toEqual({
      group: 'الحوكمة',
      regulations: 'اللوائح',
      policies: 'السياسات',
      bylaws: 'اللائحة الأساسية',
      financialStatements: 'القوائم المالية',
      surveys: 'الاستبيانات',
      procedures: 'الإجراءات',
      manuals: 'الأدلة',
    });
    // Just above «الحوكمة والرقابة», open for Governance's own members.
    const codes = GROUPS.map((g) => g.code);
    expect(codes.indexOf('governanceLibrary')).toBe(codes.indexOf('governance') - 1);
    expect(
      GROUPS.find((g) => g.code === 'governanceLibrary')!.openFor(ctx({ department: 'governance' })),
    ).toBe(true);
  });

  it('each entry lists the names of its category from the place and opens the file through its logged download', () => {
    const page = read('../pages/governance/LibraryPage.tsx');
    expect(page).toContain('`/governance/attachments?category=${category}&limit=100`');
    expect(page).toContain("const { open, error } = useOpenFile('/governance');");
    expect(page).toContain('onClick={() => void open(r._id, r.version)}');
    expect(read('../router.tsx')).toContain(
      "{ path: '/governance/library/:category', element: <GovLibraryPage /> }",
    );
    for (const k of ['subtitle', 'subtitleKeeper', 'manage', 'empty', 'unknown', 'version', 'more'])
      expect(typeof locale.gov.library[k], k).toBe('string');
  });

  it('every new label of (أ) and (ب) is in the ar locale', () => {
    for (const k of [
      'overviewTitle',
      'overviewSubtitle',
      'membersTitle',
      'membersSubtitle',
      'range',
      'note',
      'directReportsHint',
      'empty',
      'allDepartments',
    ])
      expect(typeof locale.gov.team[k], k).toBe('string');
    for (const k of ['govTasksDone', 'tasksDone', 'warnings'])
      expect(typeof locale.gov.hub.empFacts[k], k).toBe('string');
    expect(locale.gov.hub.employeesNoteNoAttendance).toContain('لا يظهر الحضور والانصراف');
    expect(locale.gov.hub.employeesSubtitle).not.toContain('الحضور');
  });
});
