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
import { MktCampaign, MktContentItem } from '../../modules/marketing/model';
import { WeightReceipt } from '../../modules/ops/weights/model';
import { SusGrant } from '../../modules/sustainability/model';
import { GovNote, GovNotice, GovTask } from '../../modules/governance/model';
import { BdRisk } from '../../modules/bd/model';
import { runWeeklySummaries, summaryDepartments } from './weeklySummary';
import { WeeklySummary } from './weeklySummary.model';
import type { FieldsOf } from '../../db';

/**
 * Insights I9 part 3b — «الملخص الأسبوعي» for Marketing, Sustainability, Governance and Business Development
 * [INSIGHTS_PLAN §3.6; DECISIONS §45 Q14 (a), Q20, Q30, «I9 built — part 3b»]: each department's figures that have a week
 * of their own, the week just ended against the seven days before; their manager and the executive read them and are
 * notified, nobody else; no personal data, nothing of Legal, no attendance in Governance's. Every name here is invented.
 */
const app = () => testApp();
const get = (token: string, path: string) => request(app()).get(`/api/v1${path}`).set(auth(token));
const SUNDAY = new Date('2026-12-20T06:00:00+03:00');
const at = (s: string) => new Date(s);
const FOUR = ['marketing', 'sustainability', 'governance', 'business_development'];

async function setup() {
  app();
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const mkt = await makeDepartment('marketing', 'التسويق');
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const gov = await makeDepartment('governance', 'الحوكمة والرقابة');
  const bd = await makeDepartment('business_development', 'تطوير الأعمال');
  // A department manager by the scoped role, and the departments' own manager roles.
  await makeUser(
    'mktm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(mkt._id) }],
    { departmentId: mkt._id },
  );
  await makeUser('susm@eayni.local', [{ role: 'employee' }, { role: 'sustainability_manager' }], {
    departmentId: sus._id,
  });
  await makeUser(
    'govm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(gov._id) }],
    { departmentId: gov._id },
  );
  await makeUser('bdm@eayni.local', [{ role: 'employee' }, { role: 'bd_manager' }], { departmentId: bd._id });
  await makeUser('mkts@eayni.local', [{ role: 'employee' }], { departmentId: mkt._id });
  await makeUser('govs@eayni.local', [{ role: 'employee' }, { role: 'gov_staff' }], {
    departmentId: gov._id,
  });
  await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
  await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
  const id = async (email: string) => String((await User.findOne({ email }).lean())!._id);
  return {
    depts: { mkt: mkt._id, sus: sus._id, gov: gov._id, bd: bd._id },
    ids: {
      mktm: await id('mktm@eayni.local'),
      susm: await id('susm@eayni.local'),
      govm: await id('govm@eayni.local'),
      bdm: await id('bdm@eayni.local'),
      mkts: await id('mkts@eayni.local'),
      govs: await id('govs@eayni.local'),
      ceo: await id('ceo@eayni.local'),
      admin: await id('admin@eayni.local'),
    },
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;
let n = 0;
const num = (prefix: string) => `${prefix}-2026-${String(++n).padStart(5, '0')}`;

/** The week read is 13–19 December (Riyadh), against 6–12 December. */
async function seedWeeks({ depts, ids }: Ctx) {
  const by = new Types.ObjectId(ids.mktm);
  const project = new Types.ObjectId();
  // Marketing — content published through the system: three in the week (two photos, one video), one photo before.
  const content = (contentType: string, publishedAt: string) =>
    MktContentItem.create({
      projectId: project,
      departmentId: depts.mkt,
      platform: 'instagram',
      contentType,
      title: 'مادة تجريبية',
      state: 'published',
      createdByUserId: by,
      publishedAt: at(publishedAt),
    });
  await content('photo', '2026-12-14T10:00:00+03:00');
  await content('video', '2026-12-16T10:00:00+03:00');
  // Saturday 23:30 Riyadh is still the week just ended.
  await content('photo', '2026-12-19T23:30:00+03:00');
  await content('photo', '2026-12-09T10:00:00+03:00');
  // A draft and a piece published this Sunday are not counted.
  await MktContentItem.create({
    projectId: project,
    departmentId: depts.mkt,
    platform: 'instagram',
    contentType: 'photo',
    title: 'مسودة',
    state: 'draft',
    createdByUserId: by,
  });
  await content('reel', '2026-12-20T01:00:00+03:00');
  // Campaigns running: two in the week (one across the month), one the week before; a cancelled one is not counted.
  const campaign = (
    startDate: string,
    endDate: string,
    state: FieldsOf<typeof MktCampaign>['state'] = 'running',
  ) =>
    MktCampaign.create({
      number: num('MCP'),
      projectId: project,
      departmentId: depts.mkt,
      nameAr: 'حملة تجريبية',
      kind: 'awareness',
      ownerUserId: by,
      startDate,
      endDate,
      state,
    });
  await campaign('2026-12-01', '2026-12-31');
  await campaign('2026-12-15', '2026-12-18');
  await campaign('2026-12-14', '2026-12-16', 'cancelled');

  // Sustainability — kilograms received from its own sources: 400 in the week, 200 before; a grant accepted each week.
  const receipt = (
    receivedOn: string,
    weightKg: number,
    sourceType: FieldsOf<typeof WeightReceipt>['sourceType'] = 'entity',
  ) =>
    WeightReceipt.create({
      number: num('WGT'),
      receivedOn,
      period: receivedOn.slice(0, 7),
      sourceType,
      entityId: new Types.ObjectId(),
      lines: [{ materialCode: 'paper', weightKg }],
      totalKg: weightKg,
      byUserId: new Types.ObjectId(ids.susm),
    });
  await receipt('2026-12-15', 300);
  await receipt('2026-12-19', 100);
  await receipt('2026-12-08', 200);
  // A Sales receipt is not Sustainability's (DECISIONS §26 Q18).
  await receipt('2026-12-16', 900, 'sales_request');
  const grant = (decidedOn: string, awardedHalalas: number) =>
    SusGrant.create({
      number: num('GRT'),
      funderEntityId: new Types.ObjectId(),
      programName: 'برنامج تجريبي',
      ownerUserId: new Types.ObjectId(ids.susm),
      requesterUserId: new Types.ObjectId(ids.susm),
      state: 'accepted',
      awardedHalalas,
      decidedOn,
    });
  await grant('2026-12-14', 500_000);
  await grant('2026-12-07', 1_000_000);

  // Governance — tasks assigned: two in the week, one before; its notices: two in the week, one before (BD's not counted);
  // notes recorded: one in the week, two before.
  const gby = new Types.ObjectId(ids.govm);
  const task = (assignedAt: string) =>
    GovTask.create({
      number: num('GTK'),
      title: 'مهمة تجريبية',
      departmentId: depts.mkt,
      assignees: [{ userId: new Types.ObjectId(ids.mkts), nameAr: 'موظف تجريبي' }],
      details: 'تفاصيل',
      priority: 'normal',
      assignedAt: at(assignedAt),
      dueDate: '2026-12-31',
      createdBy: gby,
      createdByName: 'مدير تجريبي',
    });
  await task('2026-12-14T09:00:00+03:00');
  await task('2026-12-19T23:30:00+03:00');
  await task('2026-12-08T09:00:00+03:00');
  const notice = (sentAt: string, senderDepartmentCode = 'governance') =>
    GovNotice.create({
      number: num('GNT'),
      recipientKind: 'all',
      title: 'تعميم تجريبي',
      body: 'نص',
      type: 'circular',
      sentAt: at(sentAt),
      sentBy: gby,
      sentByName: 'مدير تجريبي',
      senderDepartmentCode,
    });
  await notice('2026-12-13T08:00:00+03:00');
  await notice('2026-12-17T08:00:00+03:00');
  await notice('2026-12-10T08:00:00+03:00');
  await notice('2026-12-16T08:00:00+03:00', 'business_development');
  const note = async (createdAt: string) => {
    const doc = await GovNote.create({
      number: num('GNO'),
      departmentId: depts.mkt,
      kind: 'administrative',
      title: 'ملاحظة تجريبية',
      description: 'وصف',
      createdBy: gby,
      createdByName: 'مدير تجريبي',
    });
    await GovNote.collection.updateOne(
      { _id: new Types.ObjectId(String(doc._id)) },
      { $set: { createdAt: at(createdAt) } },
    );
  };
  await note('2026-12-15T10:00:00+03:00');
  await note('2026-12-07T10:00:00+03:00');
  await note('2026-12-11T10:00:00+03:00');

  // Business Development — risks recorded: two in the week, one before; treated: one in the week, two before.
  const bby = new Types.ObjectId(ids.bdm);
  const risk = async (createdAt: string, treatedAt: string | null) => {
    const doc = await BdRisk.create({
      number: num('BRK'),
      state: treatedAt ? 'treated' : 'recorded',
      createdBy: bby,
      kind: 'operational',
      title: 'خطر تجريبي',
      description: 'وصف',
      likelihood: 'medium',
      impact: 'medium',
      ownerUserId: bby,
      treatedAt: treatedAt ? at(treatedAt) : null,
    });
    await BdRisk.collection.updateOne(
      { _id: new Types.ObjectId(String(doc._id)) },
      { $set: { createdAt: at(createdAt) } },
    );
  };
  await risk('2026-12-07T10:00:00+03:00', '2026-12-08T10:00:00+03:00');
  await risk('2026-12-01T10:00:00+03:00', '2026-12-10T10:00:00+03:00');
  await risk('2026-12-14T10:00:00+03:00', '2026-12-16T10:00:00+03:00');
  await risk('2026-12-15T10:00:00+03:00', null);
}

type Facts = {
  figures: {
    key: string;
    labelAr: string;
    unit: string;
    value: number | null;
    link: string | null;
    compare: { tone: string };
  }[];
};
const summaryOf = async (department: string) => {
  const row = await WeeklySummary.findOne({ department }).lean();
  expect(row, department).toBeTruthy();
  return {
    facts: row!.facts as unknown as Facts,
    lines: row!.lines.map((l) => l.text),
    links: row!.lines.map((l) => l.link),
  };
};
const value = (f: Facts, key: string) => f.figures.find((x) => x.key === key)?.value;
const notified = async (userId: string) =>
  (await Notification.find({ userId, type: 'insights.weekly_summary' }).lean()).map((x) => x.link).sort();

describe('I9 part 3b — the four departments’ figures of the week', () => {
  it('each department compares its own week with the week before; a second run writes nothing', async () => {
    const ctx = await setup();
    await seedWeeks(ctx);
    expect(summaryDepartments()).toEqual(expect.arrayContaining(FOUR));

    const run = await runWeeklySummaries(SUNDAY);
    expect(run.failed).toEqual([]);
    expect((run.departments as string[]).sort()).toEqual([...FOUR].sort());

    // Marketing: only the figures with a week of their own; the monthly cells stay out.
    const mkt = await summaryOf('marketing');
    expect(mkt.facts.figures.map((f) => f.key)).toEqual([
      'campaigns_executed',
      'posts',
      'photos',
      'videos',
      'reels',
      'b2b_leads',
      'spend',
    ]);
    expect([
      value(mkt.facts, 'campaigns_executed'),
      value(mkt.facts, 'posts'),
      value(mkt.facts, 'photos'),
      value(mkt.facts, 'videos'),
      value(mkt.facts, 'reels'),
    ]).toEqual([2, 3, 2, 1, 0]);
    expect(mkt.facts.figures.find((f) => f.key === 'spend')!.unit).toBe('halalas');
    expect(mkt.lines).toEqual([
      'ارتفع عدد الحملات المنفذة بنسبة 100٪ عن الأسبوع السابق',
      'ارتفع عدد المنشورات بنسبة 200٪ عن الأسبوع السابق',
      'ارتفع عدد الصور بنسبة 100٪ عن الأسبوع السابق',
    ]);
    expect(mkt.links[1]).toBe('/marketing/content?period=2026-12');

    // Sustainability: «سيئ» first (the grants fell on a higher-is-better KPI), then «جيد».
    const sus = await summaryOf('sustainability');
    expect(sus.facts.figures.map((f) => f.key)).toEqual([
      'weightsKg',
      'initiativesDone',
      'communityEvents',
      'agreementsSigned',
      'initiativeRevenue',
      'grantsAccepted',
    ]);
    expect(value(sus.facts, 'weightsKg')).toBe(400);
    expect(value(sus.facts, 'grantsAccepted')).toBe(500_000);
    expect(sus.lines).toEqual([
      'انخفض قيمة المنح والدعم المستقطب بنسبة 50٪ عن الأسبوع السابق',
      'ارتفع المواد المحولة عن المرادم بنسبة 100٪ عن الأسبوع السابق',
    ]);
    expect(sus.links[1]).toBe('/sustainability/reports?from=2026-12-13&to=2026-12-19&groupBy=material');

    // Governance: its own work, grey (no KPI); Business Development's notice is not Governance's.
    const gov = await summaryOf('governance');
    expect(gov.facts.figures.map((f) => f.key)).toEqual([
      'tasksAssigned',
      'tasksCompleted',
      'noticesSent',
      'notesRecorded',
      'notesClosed',
      'actionsRequested',
      'actionsClosed',
    ]);
    expect([
      value(gov.facts, 'tasksAssigned'),
      value(gov.facts, 'noticesSent'),
      value(gov.facts, 'notesRecorded'),
    ]).toEqual([2, 2, 1]);
    expect(gov.facts.figures.every((f) => f.compare.tone === 'neutral')).toBe(true);
    expect(gov.lines).toEqual([
      'ارتفع المهام المسندة بنسبة 100٪ عن الأسبوع السابق',
      'ارتفع الإشعارات والتعاميم المرسلة بنسبة 100٪ عن الأسبوع السابق',
      'انخفض الملاحظات الرقابية المسجلة بنسبة 50٪ عن الأسبوع السابق',
    ]);

    // Business Development: the KPI that fell («سيئ») before the grey count that rose.
    const bd = await summaryOf('business_development');
    const keys = bd.facts.figures.map((f) => f.key);
    expect(keys).not.toContain('bd.dept_improvement');
    expect(keys).toEqual(
      expect.arrayContaining([
        'bd.challenges_treated',
        'bd.new_services',
        'risksNew',
        'projectsNew',
        'growthHandedOver',
      ]),
    );
    expect([value(bd.facts, 'bd.challenges_treated'), value(bd.facts, 'risksNew')]).toEqual([1, 2]);
    expect(bd.lines).toEqual([
      'انخفض عدد التحديات التي تمت معالجتها بنسبة 50٪ عن الأسبوع السابق',
      'ارتفع المخاطر والتحديات المسجلة بنسبة 100٪ عن الأسبوع السابق',
    ]);

    const again = await runWeeklySummaries(SUNDAY);
    expect(again.written).toBe(0);
    expect(await WeeklySummary.countDocuments()).toBe(4);
  });

  it('a department with nothing in either week has the one line', async () => {
    await setup();
    await runWeeklySummaries(SUNDAY);
    for (const d of FOUR)
      expect((await summaryOf(d)).lines, d).toEqual(['لا تغييرات تستحق الذكر هذا الأسبوع']);
  });

  it('no Legal figure in any of the four, and no attendance in Governance’s', async () => {
    const ctx = await setup();
    await seedWeeks(ctx);
    await runWeeklySummaries(SUNDAY);
    for (const d of FOUR) {
      const text = JSON.stringify(await WeeklySummary.findOne({ department: d }).lean());
      expect(text, d).not.toMatch(/legal|القانوني/i);
    }
    const gov = JSON.stringify((await WeeklySummary.findOne({ department: 'governance' }).lean())!.facts);
    expect(gov).not.toMatch(/attendance|absen|lateDays|missingPunch|الحضور|الغياب|التأخر/i);
  });
});

describe('I9 part 3b — who reads and who is notified (Q14 (a))', () => {
  it('each manager his department’s, the executive the four; staff, another manager and the admin none', async () => {
    const ctx = await setup();
    await runWeeklySummaries(SUNDAY);
    const { ids } = ctx;
    expect(await notified(ids.mktm)).toEqual(['/insights/weekly?department=marketing']);
    expect(await notified(ids.susm)).toEqual(['/insights/weekly?department=sustainability']);
    expect(await notified(ids.govm)).toEqual(['/insights/weekly?department=governance']);
    expect(await notified(ids.bdm)).toEqual(['/insights/weekly?department=business_development']);
    expect(await notified(ids.ceo)).toEqual(FOUR.map((d) => `/insights/weekly?department=${d}`).sort());
    for (const u of [ids.mkts, ids.govs, ids.admin]) expect(await notified(u)).toEqual([]);

    const mktm = await loginAs('mktm@eayni.local');
    const own = await get(mktm, '/insights/weekly');
    expect(own.status).toBe(200);
    expect(own.body.items.map((i: { department: string }) => i.department)).toEqual(['marketing']);
    expect((await get(mktm, '/insights/weekly?department=governance')).status).toBe(403);
    const susm = await loginAs('susm@eayni.local');
    expect((await get(susm, '/insights/weekly?department=sustainability')).body.items).toHaveLength(1);
    expect((await get(susm, '/insights/weekly?department=marketing')).status).toBe(403);
    const bdm = await loginAs('bdm@eayni.local');
    expect(
      (await get(bdm, '/insights/weekly')).body.departments.map((d: { code: string }) => d.code),
    ).toEqual(['business_development']);
    expect((await get(bdm, '/insights/weekly?department=governance')).status).toBe(403);

    const ceo = await loginAs('ceo@eayni.local');
    const all = await get(ceo, '/insights/weekly');
    expect(all.status).toBe(200);
    expect(all.body.items.map((i: { department: string }) => i.department).sort()).toEqual([...FOUR].sort());

    for (const email of ['mkts@eayni.local', 'govs@eayni.local', 'admin@eayni.local'])
      expect((await get(await loginAs(email), '/insights/weekly')).status, email).toBe(403);
  });
});

describe('I9 part 3b — no personal data in the four facts packs', () => {
  it("on the seed: no personal key and no seeded person's name", async () => {
    await seed();
    const now = new Date();
    const sunday = new Date(
      `${riyadhDate(new Date(now.getTime() - riyadhWeekday(now) * 86_400_000))}T06:00:00+03:00`,
    );
    const r = await runWeeklySummaries(sunday);
    expect((r.failed as string[]).filter((d) => FOUR.includes(d))).toEqual([]);
    const rows = await WeeklySummary.find({ department: { $in: FOUR } }).lean();
    expect(rows.map((x) => x.department).sort()).toEqual([...FOUR].sort());
    const personal =
      /"(?:name|nameAr|fullName|displayNameAr|firstNameAr|lastNameAr|phone|mobile|email|address|nationalAddress|identity|identityNumber|iban|salary|basicSalary|userId|employeeId|customerId|partyName|entityName|ownerName|responsibleName)"\s*:/i;
    const departments = new Set(
      (await Department.find().select('nameAr').lean()).map((d) => d.nameAr as string),
    );
    const names = (await User.find().select('displayNameAr').lean())
      .map((u) => (u.displayNameAr as string | undefined)?.trim())
      .filter((x): x is string => !!x && x.includes(' ') && !departments.has(x));
    expect(names.length).toBeGreaterThan(5);
    for (const row of rows) {
      const text = JSON.stringify({ facts: row.facts, lines: row.lines });
      expect(text, row.department).not.toMatch(personal);
      expect(
        names.filter((x) => text.includes(x)),
        row.department,
      ).toEqual([]);
    }
  }, 240_000);
});
