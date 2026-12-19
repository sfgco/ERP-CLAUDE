import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTasksQuerySchema } from '@eayni/shared';
import ar from '../locales/ar/common.json';

const webSrc = fileURLToPath(new URL('..', import.meta.url));
const home = readFileSync(join(webSrc, 'pages/DashboardPage.tsx'), 'utf8');

describe('EP2 «الصفحة الرئيسية» [EP §4; DECISIONS §40]', () => {
  it("the cards carry the owner's words", () => {
    expect(ar.dashboard.cards).toEqual({
      myTasks: 'مهامي',
      assigned: 'المهام المسندة',
      reports: 'التقارير الشخصية',
      notifications: 'الإشعارات',
      meetings: 'الاجتماعات',
      news: 'الأخبار',
      // EP4 (DECISIONS §40 Q3): the owner's words of EP §3.1.
      topManagementReports: 'التقارير المطلوبة للإدارة العليا',
    });
  });

  it('the tiles that moved to «الملف الشخصي» are gone from the home page (C1)', () => {
    for (const p of [
      '/me/profile/finance',
      '/me/profile/performance',
      '/me/profile/requests',
      '/me/profile"',
    ])
      expect(home, p).not.toContain(p);
    expect(ar.dashboard).not.toHaveProperty('sections');
  });

  it('«مهامي» and «المهام المسندة» read the server lists, late first (Q1, Q2)', () => {
    expect(home).toContain("'/tasks?mine=true&open=true&sort=urgency&limit=5'");
    expect(home).toContain("'/tasks?view=assigned&open=true&sort=urgency&limit=5'");
    expect(home).toContain("'/tasks/related'");
    expect(listTasksQuerySchema.safeParse({ view: 'assigned', sort: 'urgency' }).success).toBe(true);
    expect(listTasksQuerySchema.safeParse({ view: 'mine' }).success).toBe(false);
    // Shown to whoever assigns tasks, or has given one (Q1).
    expect(home).toContain('(!canAssign && !q.data?.total)');
  });

  it('«الاجتماعات» reads meetings only, from the start of today', () => {
    expect(home).toContain('/calendar/events?type=meeting&from=');
    expect(home).toContain('startOfRiyadhDay()');
  });

  it('the quick actions follow the rights the API checks (Q10, Q17)', () => {
    expect(home).toContain("can('hr.attendance', 'create')");
    expect(home).toContain("can('hr.requests', 'create')");
    expect(home).toContain("can('hr.reports', 'create')");
    expect(home).toContain('sendPunch(type, loc)');
  });

  it("Governance's and BD's notices to me show with their read state (Q27)", () => {
    expect(home).toContain("'/governance/my-notices'");
    expect(home).toContain("'/bd/my-notices'");
    expect(ar.dashboard.official).toBe('إشعارات رسمية');
  });

  it('a failed list says so instead of showing an empty one (review H9)', () => {
    expect(home).toContain("t('common.loadFailed')");
  });
});
