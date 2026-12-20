import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { PRC_KPIS } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { Notification } from '../notifications/model';
import { User } from '../auth/model';
import { ItOutage } from '../../modules/it/infra.model';
import { runWeeklySummaries, summaryDepartments } from './weeklySummary';
import { WeeklySummary } from './weeklySummary.model';

/**
 * Insights I9 part 2 — «الملخص الأسبوعي» for Procurement and IT [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: Procurement
 * reads the five KPIs of «مؤشرات الأداء» that happened in the week («عدد الطلبات المتأخرة» counts now and is left out);
 * IT reads its dashboard's seven period cards. Their managers and the executive read them and are notified. Every name
 * here is invented.
 */
const app = () => testApp();
const get = (token: string, path: string) => request(app()).get(`/api/v1${path}`).set(auth(token));
const SUNDAY = new Date('2026-12-20T06:00:00+03:00');

async function setup() {
  app();
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const prc = await makeDepartment('procurement', 'المشتريات');
  const it = await makeDepartment('it', 'التقنية');
  await makeUser(
    'prcm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(prc._id) }],
    { departmentId: prc._id },
  );
  await makeUser(
    'itm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(it._id) }],
    { departmentId: it._id },
  );
  await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
  await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
  const id = async (email: string) => String((await User.findOne({ email }).lean())!._id);
  return {
    prcm: await id('prcm@eayni.local'),
    itm: await id('itm@eayni.local'),
    ceo: await id('ceo@eayni.local'),
    admin: await id('admin@eayni.local'),
  };
}

const outage = (n: number, startedAt: string) =>
  ItOutage.create({
    number: `OUT-2026-${String(n).padStart(5, '0')}`,
    kindCode: 'internet',
    title: 'انقطاع تجريبي',
    startedAt: new Date(startedAt),
  });

const notified = async (userId: string) =>
  (await Notification.find({ userId, type: 'insights.weekly_summary' }).lean()).map((n) => n.link).sort();

describe('I9 part 2 — Procurement and IT', () => {
  it('both register; Procurement compares its five KPIs of the week, IT its seven cards; a Saturday-evening outage counts', async () => {
    const ids = await setup();
    expect(summaryDepartments()).toEqual(expect.arrayContaining(['ops', 'cs', 'procurement', 'it']));
    // Two outages in the week just ended — one on Saturday at 23:30 Riyadh — one the week before, one this Sunday.
    await outage(1, '2026-12-08T10:00:00+03:00');
    await outage(2, '2026-12-14T10:00:00+03:00');
    await outage(3, '2026-12-19T23:30:00+03:00');
    await outage(4, '2026-12-20T01:00:00+03:00');

    const run = await runWeeklySummaries(SUNDAY);
    expect(run.failed).toEqual([]);
    expect((run.departments as string[]).sort()).toEqual(['it', 'procurement']);

    const prc = await WeeklySummary.findOne({ department: 'procurement' }).lean();
    const prcFacts = prc!.facts as { figures: { key: string; unit: string; compare: { tone: string } }[] };
    expect(prcFacts.figures.map((f) => f.key)).toEqual(
      PRC_KPIS.filter((k) => k.code !== 'prc.late_requests').map((k) => k.code),
    );
    expect(prcFacts.figures.map((f) => f.unit)).toEqual(['days', 'percent', 'percent', 'percent', 'days']);
    // No order was received in either week: nothing to say.
    expect(prc!.lines.map((l) => l.text)).toEqual(['لا تغييرات تستحق الذكر هذا الأسبوع']);

    const it = await WeeklySummary.findOne({ department: 'it' }).lean();
    const itFacts = it!.facts as { figures: { key: string; value: number | null }[] };
    expect(itFacts.figures.map((f) => f.key)).toEqual([
      'averageHours',
      'averageRating',
      'maintenance',
      'releases',
      'availability',
      'outages',
      'financeApproved',
    ]);
    expect(itFacts.figures.find((f) => f.key === 'outages')!.value).toBe(2);
    expect(it!.lines.map((l) => [l.text, l.link])).toEqual([
      ['ارتفع الأعطال بنسبة 100٪ عن الأسبوع السابق', '/it/outages'],
    ]);

    // Readers (Q14 (a)): each department's manager his own, the executive both, the admin none.
    expect(await notified(ids.prcm)).toEqual(['/insights/weekly?department=procurement']);
    expect(await notified(ids.itm)).toEqual(['/insights/weekly?department=it']);
    expect(await notified(ids.ceo)).toEqual([
      '/insights/weekly?department=it',
      '/insights/weekly?department=procurement',
    ]);
    expect(await notified(ids.admin)).toEqual([]);

    const itm = await loginAs('itm@eayni.local');
    const own = await get(itm, '/insights/weekly');
    expect(own.status).toBe(200);
    expect(own.body.items.map((i: { department: string }) => i.department)).toEqual(['it']);
    expect((await get(itm, '/insights/weekly?department=procurement')).status).toBe(403);
  });
});
