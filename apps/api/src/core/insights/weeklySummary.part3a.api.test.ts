import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { Notification } from '../notifications/model';
import { User } from '../auth/model';
import { Department } from '../org/model';
import { riyadhDate, riyadhWeekday } from '../dates/businessDays';
import { seed } from '../../seed';
import { Opportunity } from '../../modules/sales/model';
import { Quote } from '../../modules/sales/quotes.model';
import { FinCase } from '../../modules/finance/cases.model';
import { HrRequest } from '../../modules/hr/requests.model';
import { Training } from '../../modules/hr/training.model';
import { Employee } from '../../modules/hr/model';
import { runWeeklySummaries, summaryDepartments } from './weeklySummary';
import { WeeklySummary } from './weeklySummary.model';
import type { Id } from '../../db';

/**
 * Insights I9 part 3a — «الملخص الأسبوعي» for Sales, Finance and HR [INSIGHTS_PLAN §3.6; DECISIONS §45 Q14 (a), Q30,
 * «I9 built — part 3a»]: Sales reads its dashboard's period cards at the department's reach (the Sales manager's), Finance
 * its reader cards in the executive's view (HR's payroll sources left out), HR its period cards over the dashboard's
 * employee list. Their managers — «مدير المالية» and «مدير الموارد البشرية» too — and the executive read them and are
 * notified; staff, another department's manager and the system admin do not. Every name and figure here is invented.
 */
const app = () => testApp();
const get = (token: string, path: string) => request(app()).get(`/api/v1${path}`).set(auth(token));
const SUNDAY = new Date('2026-12-20T06:00:00+03:00');
const at = (s: string) => new Date(`${s}+03:00`);
const oid = () => new Types.ObjectId();

async function setup() {
  app();
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const [sales, finance, hr, ops] = await Promise.all([
    makeDepartment('sales', 'المبيعات'),
    makeDepartment('finance', 'المالية'),
    makeDepartment('hr', 'الموارد البشرية'),
    makeDepartment('ops', 'التشغيل'),
  ]);
  const mgr = (d: { _id: unknown }) => [
    { role: 'employee' },
    { role: 'department_manager', departmentId: String(d._id) },
  ];
  await makeUser('salesm@eayni.local', mgr(sales), { departmentId: sales._id });
  await makeUser('rep@eayni.local', [{ role: 'employee' }], { departmentId: sales._id });
  // «مدير المالية» and «مدير الموارد البشرية» by their own role, without `department_manager`.
  await makeUser('fm@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], {
    departmentId: finance._id,
  });
  await makeUser('fstaff@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }], {
    departmentId: finance._id,
  });
  await makeUser('hrm@eayni.local', [{ role: 'employee' }, { role: 'hr_manager' }], { departmentId: hr._id });
  await makeUser('hro@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }], { departmentId: hr._id });
  await makeUser('opsm@eayni.local', mgr(ops), { departmentId: ops._id });
  await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
  await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
  const id = async (email: string) => String((await User.findOne({ email }).lean())!._id);
  const ids = {
    salesm: await id('salesm@eayni.local'),
    rep: await id('rep@eayni.local'),
    fm: await id('fm@eayni.local'),
    fstaff: await id('fstaff@eayni.local'),
    hrm: await id('hrm@eayni.local'),
    hro: await id('hro@eayni.local'),
    opsm: await id('opsm@eayni.local'),
    ceo: await id('ceo@eayni.local'),
    admin: await id('admin@eayni.local'),
  };
  return { dept: { sales, finance, hr, ops }, ids };
}

type Fx = Awaited<ReturnType<typeof setup>>;
let n = 0;
const num = (prefix: string) => `${prefix}-2026-${String(++n).padStart(5, '0')}`;

/**
 * The week just ended is 13–19 December 2026, the week before 6–12 December. Sales: three deals won in the week — one on
 * Saturday at 23:30 Riyadh — against one; one lost against two; quotes 1 of 2 accepted against 2 of 2. A deal and a quote
 * of Operations' department are outside the department's reach and change nothing.
 */
async function salesWeek(fx: Fx) {
  const opp = (stage: 'won' | 'lost', when: string, departmentId: Id = fx.dept.sales._id) =>
    Opportunity.create({
      number: num('OPP'),
      customerId: oid(),
      title: 'فرصة تجريبية',
      ownerUserId: fx.ids.rep,
      departmentId,
      stage,
      ...(stage === 'won' ? { wonAt: at(when) } : { lostAt: at(when) }),
    });
  await opp('won', '2026-12-14T10:00:00');
  await opp('won', '2026-12-16T10:00:00');
  await opp('won', '2026-12-19T23:30:00');
  await opp('won', '2026-12-08T10:00:00');
  await opp('won', '2026-12-15T10:00:00', fx.dept.ops._id);
  await opp('lost', '2026-12-17T10:00:00');
  await opp('lost', '2026-12-07T10:00:00');
  await opp('lost', '2026-12-09T10:00:00');
  const quote = (state: 'sent' | 'accepted', when: string, departmentId: Id = fx.dept.sales._id) =>
    Quote.create({
      number: num('QUO'),
      customerId: oid(),
      ownerUserId: fx.ids.rep,
      departmentId,
      subtotalHalalas: 0,
      discountTotalHalalas: 0,
      vatTotalHalalas: 0,
      totalHalalas: 0,
      validityDays: 30,
      state,
      sentAt: at(when),
    });
  await quote('accepted', '2026-12-14T10:00:00');
  await quote('sent', '2026-12-15T10:00:00');
  await quote('accepted', '2026-12-08T10:00:00');
  await quote('accepted', '2026-12-09T10:00:00');
  await quote('accepted', '2026-12-16T10:00:00', fx.dept.ops._id);
}

/**
 * Finance: three invoices received in the week — one on Saturday at 23:30 — against two; what was approved, 2,000.00
 * against 1,000.00. A payroll run received and approved in the week is HR's source: the executive's view leaves it out of
 * both, so no salary total is read.
 */
async function financeWeek() {
  const fin = (extra: Record<string, unknown>) =>
    FinCase.create({
      sourceType: 'fin_request',
      sourceId: String(oid()),
      number: num('FRQ'),
      departmentCode: 'ops',
      kind: 'approval_only',
      finState: 'under_review',
      ...extra,
    });
  await fin({ receivedAt: at('2026-12-14T09:00:00') });
  await fin({ receivedAt: at('2026-12-16T09:00:00') });
  await fin({ receivedAt: at('2026-12-19T23:30:00') });
  await fin({ receivedAt: at('2026-12-07T09:00:00') });
  await fin({ receivedAt: at('2026-12-10T09:00:00') });
  const approved = (halalas: number, when: string) =>
    fin({
      kind: 'payable',
      finState: 'approved',
      receivedAt: at('2026-11-10T09:00:00'),
      approvedHalalas: halalas,
      approvedAt: at(when),
    });
  await approved(200_000, '2026-12-16T09:00:00');
  await approved(100_000, '2026-12-09T09:00:00');
  await fin({
    sourceType: 'hr_payroll_run',
    departmentCode: 'hr',
    kind: 'payable',
    finState: 'approved',
    receivedAt: at('2026-12-15T09:00:00'),
    approvedHalalas: 5_000_000,
    approvedAt: at('2026-12-15T12:00:00'),
  });
}

/** HR: one request approved in the week against two; two trainings ended — one on Saturday at 23:30 — against one. */
async function hrWeek() {
  const decided = (when: string) =>
    HrRequest.create({
      number: num('REQ'),
      type: 'leave',
      employeeId: oid(),
      requesterUserId: oid(),
      details: { days: 1 },
      state: 'approved',
      stateEnteredAt: at(when),
      decision: { at: at(when), outcome: 'approved' },
    });
  await decided('2026-12-14T09:00:00');
  await decided('2026-12-07T09:00:00');
  await decided('2026-12-09T09:00:00');
  const training = (end: string) =>
    Training.create({
      number: num('TRN'),
      title: 'دورة تجريبية',
      startAt: at('2026-12-01T09:00:00'),
      endAt: at(end),
      state: 'completed',
    });
  await training('2026-12-15T12:00:00');
  await training('2026-12-19T23:30:00');
  await training('2026-12-08T12:00:00');
}

const notified = async (userId: string) =>
  (await Notification.find({ userId, type: 'insights.weekly_summary' }).lean()).map((x) => x.link).sort();
const linesOf = async (department: string) =>
  ((await WeeklySummary.findOne({ department }).lean())?.lines ?? []).map((l) => [l.text, l.link]);
type Facts = { figures: { key: string; unit: string; value: number | null; compare: { tone: string } }[] };
const factsOf = async (department: string) =>
  (await WeeklySummary.findOne({ department }).lean())!.facts as unknown as Facts;

describe('I9 part 3a — Sales, Finance and HR', () => {
  it("each compares its dashboard's period cards of the week with the week before; a second run writes nothing", async () => {
    const fx = await setup();
    expect(summaryDepartments()).toEqual(expect.arrayContaining(['sales', 'finance', 'hr']));
    await salesWeek(fx);
    await financeWeek();
    await hrWeek();

    const run = await runWeeklySummaries(SUNDAY);
    expect(run.failed).toEqual([]);
    expect((run.departments as string[]).sort()).toEqual(['finance', 'hr', 'ops', 'sales']);

    // Sales: the five KPIs of the strip, then the dashboard's period cards, each once.
    const sales = await factsOf('sales');
    expect(sales.figures.map((f) => f.key)).toEqual([
      'sales.revenue',
      'sales.tons_sold',
      'sales.quote_conversion',
      'sales.avg_price_per_ton',
      'sales.avg_collection_days',
      'won',
      'lost',
      'customersNew',
      'quotesSent',
      'quotesAccepted',
      'quotesRejected',
      'invoicesAmount',
      'paidAmount',
    ]);
    const salesValue = (key: string) => sales.figures.find((f) => f.key === key)!.value;
    // Operations' deal and quote are outside the department's reach.
    expect(salesValue('won')).toBe(3);
    expect(salesValue('quotesSent')).toBe(2);
    expect(salesValue('sales.quote_conversion')).toBe(5000);
    // No invoice in Finance's register yet: the revenue side has no data, and nothing is said of it.
    expect(salesValue('sales.revenue')).toBeNull();
    // «سيئ» first (the conversion rate, declared higher-is-better, fell), then the grey cards in the dashboard's order.
    expect(await linesOf('sales')).toEqual([
      ['انخفض نسبة تحويل العروض بـ 50 نقطة عن الأسبوع السابق', '/sales/kpi'],
      [
        'ارتفع الصفقات الناجحة بنسبة 200٪ عن الأسبوع السابق',
        '/sales/pipeline?stage=won&closedFrom=2026-12-13&closedTo=2026-12-19&view=table',
      ],
      [
        'انخفض الصفقات الخاسرة بنسبة 50٪ عن الأسبوع السابق',
        '/sales/pipeline?stage=lost&closedFrom=2026-12-13&closedTo=2026-12-19&view=table',
      ],
      [
        'انخفض العروض المقبولة بنسبة 50٪ عن الأسبوع السابق',
        '/sales/quotes?sentFrom=2026-12-13&sentTo=2026-12-19&latest=true&state=accepted',
      ],
    ]);

    // Finance: the five reader cards that compare, in the executive's view — the payroll run is in neither figure.
    const finance = await factsOf('finance');
    expect(finance.figures.map((f) => [f.key, f.unit])).toEqual([
      ['incoming', 'count'],
      ['approved', 'count'],
      ['paid', 'halalas'],
      ['revenue', 'halalas'],
      ['expenses', 'halalas'],
    ]);
    expect(finance.figures.find((f) => f.key === 'incoming')!.value).toBe(3);
    expect(finance.figures.find((f) => f.key === 'expenses')!.value).toBe(200_000);
    expect(finance.figures.every((f) => f.compare.tone === 'neutral')).toBe(true);
    expect(await linesOf('finance')).toEqual([
      [
        'ارتفع الفواتير الواردة بنسبة 50٪ عن الأسبوع السابق',
        '/finance/inbox?queue=all&from=2026-12-13&to=2026-12-19',
      ],
      [
        'ارتفع إجمالي المصروفات بنسبة 100٪ عن الأسبوع السابق',
        '/finance/expenses?from=2026-12-13&to=2026-12-19',
      ],
    ]);

    // HR: the period cards of its dashboard, grey, each opening its drill-down.
    const hr = await factsOf('hr');
    expect(hr.figures.map((f) => f.key)).toEqual([
      'requestsNew',
      'requestsApproved',
      'requestsRejected',
      'absent',
      'late',
      'workedHours',
      'missingPunches',
      'trainingsCompleted',
    ]);
    expect(await linesOf('hr')).toEqual([
      [
        'انخفض الطلبات المعتمدة بنسبة 50٪ عن الأسبوع السابق',
        '/hr/requests?view=all&outcome=approved&decidedFrom=2026-12-13&decidedTo=2026-12-19',
      ],
      [
        'ارتفع الدورات التدريبية المنفذة بنسبة 100٪ عن الأسبوع السابق',
        '/hr/training?state=completed&endFrom=2026-12-13&endTo=2026-12-19',
      ],
    ]);

    const again = await runWeeklySummaries(SUNDAY);
    expect(again.written).toBe(0);
    expect(await WeeklySummary.countDocuments()).toBe(4);
    expect(await Notification.countDocuments({ type: 'insights.weekly_summary', userId: fx.ids.ceo })).toBe(
      4,
    );
  });

  it('a quiet week: «لا تغييرات تستحق الذكر هذا الأسبوع» for each of the three', async () => {
    await setup();
    await runWeeklySummaries(SUNDAY);
    for (const d of ['sales', 'finance', 'hr'])
      expect(await linesOf(d), d).toEqual([['لا تغييرات تستحق الذكر هذا الأسبوع', null]]);
  });
});

describe('I9 part 3a — who reads and who is notified (Q14 (a))', () => {
  it('each department its manager — «مدير المالية» and «مدير الموارد البشرية» by their role —, the executive all; staff, another manager and the admin none', async () => {
    const { ids } = await setup();
    await runWeeklySummaries(SUNDAY);
    expect(await notified(ids.salesm)).toEqual(['/insights/weekly?department=sales']);
    expect(await notified(ids.fm)).toEqual(['/insights/weekly?department=finance']);
    expect(await notified(ids.hrm)).toEqual(['/insights/weekly?department=hr']);
    expect(await notified(ids.opsm)).toEqual(['/insights/weekly?department=ops']);
    expect(await notified(ids.ceo)).toEqual([
      '/insights/weekly?department=finance',
      '/insights/weekly?department=hr',
      '/insights/weekly?department=ops',
      '/insights/weekly?department=sales',
    ]);
    for (const k of ['rep', 'fstaff', 'hro', 'admin'] as const) expect(await notified(ids[k]), k).toEqual([]);

    const own = async (email: string, department: string) => {
      const token = await loginAs(email);
      const res = await get(token, '/insights/weekly');
      expect(res.status, email).toBe(200);
      expect(res.body.departments.map((d: { code: string }) => d.code)).toEqual([department]);
      expect(res.body.items.map((i: { department: string }) => i.department)).toEqual([department]);
      return token;
    };
    const salesm = await own('salesm@eayni.local', 'sales');
    expect((await get(salesm, '/insights/weekly?department=finance')).status).toBe(403);
    const fm = await own('fm@eayni.local', 'finance');
    expect((await get(fm, '/insights/weekly?department=hr')).status).toBe(403);
    const hrm = await own('hrm@eayni.local', 'hr');
    expect((await get(hrm, '/insights/weekly?department=sales')).status).toBe(403);
    const opsm = await own('opsm@eayni.local', 'ops');
    for (const d of ['sales', 'finance', 'hr'])
      expect((await get(opsm, `/insights/weekly?department=${d}`)).status, d).toBe(403);

    const ceo = await loginAs('ceo@eayni.local');
    const all = await get(ceo, '/insights/weekly');
    expect(all.body.departments.map((d: { code: string }) => d.code).sort()).toEqual([
      'finance',
      'hr',
      'ops',
      'sales',
    ]);
    for (const d of ['sales', 'finance', 'hr'])
      expect((await get(ceo, `/insights/weekly?department=${d}`)).body.items, d).toHaveLength(1);

    for (const email of ['rep@eayni.local', 'fstaff@eayni.local', 'hro@eayni.local', 'admin@eayni.local'])
      expect((await get(await loginAs(email), '/insights/weekly')).status, email).toBe(403);
  });
});

describe('I9 part 3a — no personal data in the facts pack', () => {
  it("on the seed: the three departments' summaries carry no personal key, no person's name and no salary", async () => {
    app();
    await seed();
    await setSetting('insights.stale.businessDays', 1, SYSTEM_ACTOR);
    // The Sunday of the current Riyadh week, so the seeded records fall in the weeks read.
    const now = new Date();
    const sunday = new Date(
      `${riyadhDate(new Date(now.getTime() - riyadhWeekday(now) * 86_400_000))}T06:00:00+03:00`,
    );
    const r = await runWeeklySummaries(sunday);
    expect(r.failed).toEqual([]);
    const rows = await WeeklySummary.find({ department: { $in: ['sales', 'finance', 'hr'] } }).lean();
    expect(rows.map((x) => x.department).sort()).toEqual(['finance', 'hr', 'sales']);
    const personal =
      /"(?:name|nameAr|fullName|fullNameAr|displayNameAr|firstNameAr|lastNameAr|phone|mobile|email|address|nationalAddress|identity|identityNumber|iban|ibanLast4|bank|salary|basicSalary|allowances|userId|employeeId|customerId|payee)"\s*:/i;
    // A person's name has two parts; a department's own name (a mailbox's display name) is not a person.
    const departments = new Set(
      (await Department.find().select('nameAr').lean()).map((d) => d.nameAr as string),
    );
    const people = [
      ...(await User.find().select('displayNameAr').lean()).map((u) => u.displayNameAr as string | undefined),
      ...(await Employee.find().select('fullNameAr').lean()).map((e) => e.fullNameAr as string | undefined),
    ];
    const names = [...new Set(people.map((x) => x?.trim()))].filter(
      (x): x is string => !!x && x.includes(' ') && !departments.has(x),
    );
    expect(names.length).toBeGreaterThan(5);
    for (const row of rows) {
      const text = JSON.stringify({ facts: row.facts, lines: row.lines });
      expect(text, row.department).not.toMatch(personal);
      expect(
        names.filter((x) => text.includes(x)),
        row.department,
      ).toEqual([]);
    }
  }, 300_000);
});
