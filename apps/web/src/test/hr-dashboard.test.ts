import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HR_DRILL_PARAMS, hrDashboardDrills, hrDrillApi, hrDrillHref, type HrDrill } from '@eayni/shared';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

/**
 * HR §5 «الانتقال من المؤشر الإجمالي إلى التفاصيل» on the web side (H4). The API test proves that each drill-down
 * query returns exactly what its card counts; here we hold the page to those definitions: no hand-written link on
 * the dashboard, every target screen routed, and every screen forwarding the query keys its drill-downs carry.
 */
describe('HR dashboard drill-downs [HR §5]', () => {
  const drills = hrDashboardDrills({ from: '2026-11-01', to: '2026-11-29' }, '2026-11-29');
  const all: HrDrill[] = Object.values(drills).map((d) => (typeof d === 'function' ? (d as (x: never) => HrDrill)('x' as never) : d));

  it('the dashboard builds every tile and bar link from the shared definitions', () => {
    const page = src('pages/dashboards/HrDashboardPage.tsx');
    // The only literal routes left are the export shortcut and the employee file behind a name.
    const literal = [...page.matchAll(/to=(?:"|\{`)(\/[^"`$]*)/g)].map((m) => m[1]);
    expect(literal.sort()).toEqual(['/hr/employees/', '/hr/export']);
    for (const key of Object.keys(drills)) {
      if (key === 'perfAppraisalsDone') continue; // shown as the «المكتملة / الإجمالي» hint of the completion tile
      expect(page, `drill.${key} is used`).toContain(`drill.${key}`);
    }
  });

  it('every drill-down opens a routed screen that forwards its query to the API', () => {
    const router = src('router.tsx');
    const screens: Record<string, { file: string; params?: readonly string[] }> = {
      '/hr/employees': { file: 'pages/hr/EmployeesPage.tsx', params: HR_DRILL_PARAMS.employees },
      '/hr/requests': { file: 'pages/requests/RequestsListPage.tsx', params: HR_DRILL_PARAMS.requests },
      '/hr/attendance': { file: 'pages/hr/AttendancePage.tsx', params: HR_DRILL_PARAMS.attendance },
      '/hr/performance': { file: 'pages/hr/PerformancePage.tsx', params: HR_DRILL_PARAMS.appraisals },
      '/hr/training': { file: 'pages/hr/TrainingPage.tsx', params: HR_DRILL_PARAMS.trainings },
      '/hr/changes': { file: 'pages/hr/JobChangesPage.tsx', params: HR_DRILL_PARAMS.changes },
      '/hr/expiring': { file: 'pages/hr/ExpiringPage.tsx' },
      '/hr/secondments': { file: 'pages/hr/SecondmentsPage.tsx' },
    };
    for (const d of all) {
      expect(router, d.page).toContain(`path: '${d.page}'`);
      const screen = screens[d.page];
      expect(screen, `screen for ${d.page}`).toBeDefined();
      expect(src(screen.file), `${screen.file} calls ${d.api}`).toContain(d.api);
      // A key the drill-down carries must be one the screen forwards.
      if (screen.params) for (const k of Object.keys(d.query)) expect(screen.params, `${d.page} forwards ${k}`).toContain(k);
      expect(hrDrillHref(d).startsWith(d.page)).toBe(true);
      expect(hrDrillApi(d).startsWith(d.api)).toBe(true);
    }
    // The three screens with their own state read the keys they need by name.
    expect(src('pages/hr/AttendancePage.tsx')).toContain("search.get('missingPunch')");
    expect(src('pages/hr/ExpiringPage.tsx')).toContain("'expired'");
    expect(src('pages/hr/SecondmentsPage.tsx')).toContain('missingReport=true');
    for (const f of ['pages/hr/EmployeesPage.tsx', 'pages/requests/RequestsListPage.tsx', 'pages/hr/PerformancePage.tsx', 'pages/hr/TrainingPage.tsx'])
      expect(src(f), f).toContain('drillParams(search, HR_DRILL_PARAMS.');
  });
});
