import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

const webSrc = fileURLToPath(new URL('..', import.meta.url));
const src = (p: string) => readFileSync(join(webSrc, p), 'utf8');
const data = src('pages/me/ProfilePage.tsx');
const finance = src('pages/me/FinanceTab.tsx');
const tabs = src('pages/me/ProfileTabs.tsx');
const requests = src('pages/requests/RequestsListPage.tsx');
const warnings = src('pages/me/WarningsTab.tsx');
const custody = src('pages/me/CustodyTab.tsx');
const performance = src('pages/me/PerformancePage.tsx');
const security = src('pages/me/SecurityPage.tsx');
const appraisal = src('pages/hr/AppraisalPage.tsx');
const router = src('router.tsx');

describe('EP3 «الملف الشخصي» [EP §5–§9, §11; HR §3.3, §3.6.9, §3.7, §3.8; DECISIONS §40 Q10–Q18]', () => {
  it("the tabs carry the owner's words", () => {
    expect(ar.nav.portal.tabs).toMatchObject({
      data: 'البيانات',
      finance: 'المالية',
      requests: 'طلباتي',
      attendance: 'الحضور والانصراف',
      performance: 'الأداء والتدريب',
      warnings: 'الإنذارات',
      custody: 'العهدة',
      security: 'الأمان والإعدادات',
    });
  });

  it('«المالية» holds the financial details, the bank changes and the payslips; «البيانات» no longer does (Q16)', () => {
    for (const s of [
      "'/hr/me/bank-change'",
      "'/hr/me/change-requests'",
      'basicSalaryHalalas',
      '<PayslipsPage embedded />',
    ])
      expect(finance, s).toContain(s);
    for (const s of ["'/hr/me/bank-change'", "'/hr/me/change-requests'", 'basicSalaryHalalas'])
      expect(data, s).not.toContain(s);
    // The payslips show only for their own grant.
    expect(finance).toContain("can('hr.payslips', 'view') && <PayslipsPage embedded />");
    expect(router).toContain("{ path: '/me/profile/finance', element: <MyFinanceTab /> }");
  });

  it('«طلباتي»: the resignation is a row among my requests, still the EOS record with its own page (Q11, Q12)', () => {
    expect(requests).toContain("get<{ items: OffboardingRow[] }>('/me/offboarding')");
    expect(requests).toContain('<Link to="/me/offboarding"');
    // Only on my own list, for whoever may resign, and never under a filter that would hide it from the API's count.
    expect(requests).toContain(
      "view === 'mine' && can('hr.offboarding', 'create') && !type && !state && !extraFilters",
    );
    // Tickets stay the second list; the end-of-service list stands alone only without «رفع طلب».
    expect(tabs).toContain("key: 'tickets'");
    expect(tabs).toContain("show: can('hr.offboarding', 'create') && !can('hr.requests', 'create')");
  });

  it('«الأداء والتدريب»: approved appraisals and courses, no goal or plan cards (Q15)', () => {
    expect(tabs).toContain('<MyAppraisalsCard />');
    expect(tabs).toContain('<MyTrainingPage embedded />');
    expect(performance).not.toMatch(/goals\.map|plans\.map|\/progress`/);
    // The plan shows inside the appraisal that opened it, objectives included.
    expect(appraisal).toContain('a.plan.objectives.map');
  });

  it('«الإنذارات»: my delivered actions, with the acknowledgement and the appeal only (Q13)', () => {
    expect(warnings).toContain("'/hr/discipline/me'");
    expect(warnings).toContain('/transition');
    const transitions = [...warnings.matchAll(/transition: '([a-z_]+)'/g)].map((m) => m[1]);
    expect(new Set(transitions)).toEqual(new Set(['acknowledge', 'appeal']));
    expect(router).toContain("{ path: '/me/profile/warnings', element: <MyWarningsTab /> }");
  });

  it('«العهدة»: the HR register, then the Finance custodies I hold — read-only (Q14)', () => {
    expect(custody).toContain("'/hr/me/custody'");
    expect(custody).not.toMatch(/\b(post|patch|del)\(/);
    expect(custody.indexOf("t('profile.custody.hrTitle')")).toBeLessThan(
      custody.indexOf("t('profile.custody.finTitle')"),
    );
    expect(router).toContain("{ path: '/me/profile/custody', element: <MyCustodyTab /> }");
  });

  it('«الأمان والإعدادات»: the Gregorian/Hijri preference and nothing new (Q18)', () => {
    expect(security).toContain('setCalendar(k)');
    expect(security).toContain("t('profile.settings')");
  });
});
