import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { AuditLog } from '../audit/model';
import { Notification } from '../notifications/model';
import { User } from '../auth/model';
import { Department } from '../org/model';
import { riyadhDate, riyadhWeekday } from '../dates/businessDays';
import { seed } from '../../seed';
import { registerSummarySource, runWeeklySummaries, summaryDepartments } from './weeklySummary';
import { WeeklySummary } from './weeklySummary.model';

/**
 * Insights I9 — «الملخص الأسبوعي» [DECISIONS §45 Q1 (a), Q10, Q11 (d), Q14 (a), Q30; INSIGHTS_PLAN §3.6]: the job on a
 * Sunday writes one summary per department and a second run none; who reads which summary and who is notified; the facts
 * pack carries no personal key and no seeded person's name. Every name here is invented.
 */
const app = () => testApp();
const get = (token: string, path: string) => request(app()).get(`/api/v1${path}`).set(auth(token));
const SUNDAY = new Date('2026-12-20T06:00:00+03:00');
const SATURDAY = new Date('2026-12-19T22:00:00+03:00');

// Two test departments beside the registered ones: HR with figures that move, Legal with one figure. Registered after the
// app, so the fixed HR source replaces the module's own (I9 part 3a registers HR's dashboard; its test is part3a's).
const registerTestSources = () => {
  registerSummarySource({
    department: 'hr',
    figures: async (d) => [
      {
        key: 'up',
        labelAr: 'الطلبات المقدمة',
        unit: 'count',
        value: d.from === '2026-12-13' ? 12 : 10,
        link: '/hr/requests',
      },
      { key: 'same', labelAr: 'الطلبات المعتمدة', unit: 'count', value: 4, link: null },
    ],
  });
  registerSummarySource({
    department: 'legal',
    figures: async (d) => [
      {
        key: 'n',
        labelAr: 'الطلبات القانونية',
        unit: 'count',
        value: d.from === '2026-12-13' ? 2 : 1,
        link: null,
      },
    ],
  });
};

async function setup() {
  app();
  registerTestSources();
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const legal = await makeDepartment('legal', 'الشؤون القانونية');
  const ops = await makeDepartment('ops', 'التشغيل');
  await makeUser(
    'hrm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(hr._id) }],
    { departmentId: hr._id },
  );
  await makeUser(
    'legm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(legal._id) }],
    { departmentId: legal._id },
  );
  await makeUser('opsm@eayni.local', [{ role: 'employee' }, { role: 'ops_manager' }], {
    departmentId: ops._id,
  });
  await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
  await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
  await makeUser('emp@eayni.local', [{ role: 'employee' }], { departmentId: hr._id });
  const ids = async (email: string) => String((await User.findOne({ email }).lean())!._id);
  return {
    ids: {
      hrm: await ids('hrm@eayni.local'),
      legm: await ids('legm@eayni.local'),
      opsm: await ids('opsm@eayni.local'),
      ceo: await ids('ceo@eayni.local'),
      admin: await ids('admin@eayni.local'),
      emp: await ids('emp@eayni.local'),
    },
  };
}

const notified = async (userId: string) =>
  (await Notification.find({ userId, type: 'insights.weekly_summary' }).lean()).map((n) => n.link).sort();

describe('I9 — the weekly summary job', () => {
  it('on Sunday writes one summary per department in the org chart, a second run none; on Saturday nothing', async () => {
    await setup();
    expect(summaryDepartments()).toEqual(expect.arrayContaining(['ops', 'cs', 'hr', 'legal']));
    expect(await runWeeklySummaries(SATURDAY)).toEqual({ skipped: 'not Sunday in Riyadh' });
    expect(await WeeklySummary.countDocuments()).toBe(0);

    const first = await runWeeklySummaries(SUNDAY);
    // Customer Service is registered but not in this org chart: nothing is written for it.
    expect((first.departments as string[]).sort()).toEqual(['hr', 'legal', 'ops']);
    const rows = await WeeklySummary.find().sort({ department: 1 }).lean();
    expect(rows.map((r) => [r.department, r.weekFrom, r.weekTo, r.writer])).toEqual([
      ['hr', '2026-12-13', '2026-12-19', 'rules'],
      ['legal', '2026-12-13', '2026-12-19', 'rules'],
      ['ops', '2026-12-13', '2026-12-19', 'rules'],
    ]);
    expect(rows[0].lines.map((l) => l.text)).toEqual(['ارتفع الطلبات المقدمة بنسبة 20٪ عن الأسبوع السابق']);
    // Operations has no data this week: one line, never a page of zeros; X is empty: no stuck sentence.
    expect(rows[2].lines.map((l) => l.text)).toEqual(['لا تغييرات تستحق الذكر هذا الأسبوع']);
    expect((rows[2].facts as { stale: unknown }).stale).toBeNull();

    const again = await runWeeklySummaries(SUNDAY);
    expect(again.written).toBe(0);
    expect(await WeeklySummary.countDocuments()).toBe(3);
    // One audit entry per run, as the system.
    const audits = await AuditLog.find({ resource: 'insights.weekly_summary' }).lean();
    expect(audits).toHaveLength(2);
    expect(audits.every((a) => a.system)).toBe(true);
  });

  it('with X set, the facts carry the stuck count and its list', async () => {
    await setup();
    await setSetting('insights.stale.businessDays', 3, SYSTEM_ACTOR);
    await runWeeklySummaries(SUNDAY);
    const row = await WeeklySummary.findOne({ department: 'hr' }).lean();
    expect((row!.facts as { stale: unknown }).stale).toEqual({
      businessDays: 3,
      count: 0,
      link: '/insights/stale?department=hr',
    });
    // Nothing is stuck: no stuck sentence.
    expect(row!.lines).toHaveLength(1);
  });
});

describe('I9 — who reads and who is notified (Q14 (a))', () => {
  it('the department manager his own; the executive every department but Legal; Legal its manager; the admin none', async () => {
    const { ids } = await setup();
    await runWeeklySummaries(SUNDAY);
    expect(await notified(ids.hrm)).toEqual(['/insights/weekly?department=hr']);
    expect(await notified(ids.opsm)).toEqual(['/insights/weekly?department=ops']);
    expect(await notified(ids.legm)).toEqual(['/insights/weekly?department=legal']);
    expect(await notified(ids.ceo)).toEqual([
      '/insights/weekly?department=hr',
      '/insights/weekly?department=ops',
    ]);
    expect(await notified(ids.admin)).toEqual([]);
    expect(await notified(ids.emp)).toEqual([]);

    const hrm = await loginAs('hrm@eayni.local');
    const own = await get(hrm, '/insights/weekly');
    expect(own.status).toBe(200);
    expect(own.headers['cache-control']).toContain('no-store');
    expect(own.body.departments.map((d: { code: string }) => d.code)).toEqual(['hr']);
    expect(own.body.items.map((i: { department: string }) => i.department)).toEqual(['hr']);
    expect(own.body.items[0].lines[0].link).toBe('/hr/requests');
    expect((await get(hrm, '/insights/weekly?department=ops')).status).toBe(403);

    const ceo = await loginAs('ceo@eayni.local');
    const all = await get(ceo, '/insights/weekly');
    expect(all.status).toBe(200);
    expect(all.body.departments.map((d: { code: string }) => d.code).sort()).toEqual(['hr', 'ops']);
    expect(all.body.items.map((i: { department: string }) => i.department).sort()).toEqual(['hr', 'ops']);
    expect((await get(ceo, '/insights/weekly?department=legal')).status).toBe(403);
    expect((await get(ceo, '/insights/weekly?department=ops')).body.items).toHaveLength(1);

    const legm = await loginAs('legm@eayni.local');
    const legal = await get(legm, '/insights/weekly?department=legal');
    expect(legal.status).toBe(200);
    expect(legal.body.items.map((i: { department: string }) => i.department)).toEqual(['legal']);

    expect((await get(await loginAs('admin@eayni.local'), '/insights/weekly')).status).toBe(403);
    expect((await get(await loginAs('emp@eayni.local'), '/insights/weekly')).status).toBe(403);
  });
});

describe('I9 — no personal data in the facts pack', () => {
  it("on the seed: no personal key and no seeded person's name in any summary", async () => {
    await seed();
    await setSetting('insights.stale.businessDays', 1, SYSTEM_ACTOR);
    // The Sunday of the current Riyadh week, so the seeded records fall in the weeks read.
    const now = new Date();
    const sunday = new Date(
      `${riyadhDate(new Date(now.getTime() - riyadhWeekday(now) * 86_400_000))}T06:00:00+03:00`,
    );
    const r = await runWeeklySummaries(sunday);
    expect(r.failed).toEqual([]);
    const rows = await WeeklySummary.find().lean();
    expect(rows.map((x) => x.department)).toEqual(expect.arrayContaining(['ops', 'cs']));
    const personal =
      /"(?:name|nameAr|fullName|displayNameAr|firstNameAr|lastNameAr|phone|mobile|email|address|nationalAddress|identity|identityNumber|iban|salary|basicSalary|userId|employeeId|customerId)"\s*:/i;
    // A person's name has two parts; a department's own name (a mailbox's display name) is not a person.
    const departments = new Set(
      (await Department.find().select('nameAr').lean()).map((d) => d.nameAr as string),
    );
    const names = (await User.find().select('displayNameAr').lean())
      .map((u) => (u.displayNameAr as string | undefined)?.trim())
      .filter((n): n is string => !!n && n.includes(' ') && !departments.has(n));
    expect(names.length).toBeGreaterThan(5);
    for (const row of rows) {
      const text = JSON.stringify({ facts: row.facts, lines: row.lines });
      expect(text, row.department).not.toMatch(personal);
      expect(
        names.filter((n) => text.includes(n)),
        row.department,
      ).toEqual([]);
    }
  }, 240_000);
});
