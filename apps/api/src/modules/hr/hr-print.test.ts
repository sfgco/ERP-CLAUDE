import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPRAISAL_TEMPLATE, type DisciplinaryState } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { setSetting } from '../../core/settings/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { User } from '../../core/auth/model';
import { activateAccount, loginAs, makeDepartment, makeUser } from '../../test/helpers';
import { finApi as api, finSetup, makeEmployee } from '../../test/financeFixtures';
import { Offboarding } from './offboarding.model';
import { Offer } from './recruitment.model';
import { AttendanceDay } from './attendance.model';
import { addDays } from './attendance.service';
import { Appraisal, DisciplinaryAction } from './performance.model';

/**
 * «تنزيل PDF» for HR's documents [HR §3.2, §3.7, §3.10, §6; DECISIONS §52 ط, ي]: «عرض العمل» — HR with the salary,
 * the department's manager without it, others refused — «المخالصة النهائية» — HR, Finance and the employee himself;
 * the department's manager and the executive read the record but not the settlement — «نموذج تقييم الأداء» and
 * «خطاب الإنذار أو الجزاء» — exactly the readers of their pages, each refused with the page's own status, the HR
 * indicators as that reader's card shows them. Every print is a sensitive download. Invented data only.
 */
const print = (token: string, kind: string, id: string) => api(token).get(`/print/${kind}/${id}`);

describe('«عرض العمل» as a PDF [HR §3.2.8; DECISIONS §52 ط]', () => {
  it('HR prints it with the salary, the department’s manager without it; another manager, staff and the admin cannot', async () => {
    const fx = await finSetup();
    const o = await Offer.create({
      number: 'OFR-2026-99001',
      applicantId: new Types.ObjectId(),
      requisitionId: new Types.ObjectId(),
      departmentId: fx.dept.ops._id,
      employmentType: 'full_time',
      contractType: 'fixed_term',
      durationMonths: 12,
      basicSalaryHalalas: 777_700,
      startDate: '2027-02-01',
      validUntil: '2027-01-20',
      createdBy: fx.u.huda._id,
      state: 'approved',
      stateEnteredAt: new Date(),
    });
    const id = String(o._id);
    const hr = await print(fx.t.huda, 'hr.offer', id);
    expect(hr.status, hr.text).toBe(200);
    expect(hr.text).toContain('عرض عمل');
    expect(hr.text).toContain('OFR-2026-99001');
    expect(hr.text).toContain('7,777.00');
    const mgr = await print(fx.t.khalid, 'hr.offer', id);
    expect(mgr.status, mgr.text).toBe(200);
    expect(mgr.text).not.toContain('7,777.00');
    expect((await print(fx.t.lama, 'hr.offer', id)).status).toBe(404);
    for (const who of ['turki', 'admin', 'shahad'] as const)
      expect((await print(fx.t[who], 'hr.offer', id)).status, who).toBe(403);
    const audits = await AuditLog.find({ action: 'download', resource: 'hr.offers', resourceId: id }).lean();
    expect(audits).toHaveLength(2);
    expect(audits.every((a) => a.sensitive)).toBe(true);
  });
});

describe('«المخالصة النهائية» as a PDF [HR §3.10; DECISIONS §22, §52 ط]', () => {
  it('HR, Finance and the employee print it; the manager and the executive are refused the settlement; others 403', async () => {
    const fx = await finSetup();
    const e = await makeEmployee(fx.u.turki, fx.dept.ops._id, 1);
    const o = await Offboarding.create({
      number: 'EOS-2026-99001',
      employeeId: e._id,
      departmentId: fx.dept.ops._id,
      reason: 'mutual_agreement',
      initiatedBy: 'mutual',
      requestedBy: fx.u.huda._id,
      lastWorkingDay: '2027-01-31',
      state: 'approved',
      stateEnteredAt: new Date(),
      settlement: {
        state: 'computed',
        lines: [
          {
            code: 'award',
            labelAr: 'مكافأة نهاية الخدمة (تجريبي)',
            kind: 'earning',
            amountHalalas: 1_234_500,
            computed: true,
          },
          {
            code: 'advance',
            labelAr: 'سلفة (تجريبي)',
            kind: 'deduction',
            amountHalalas: 34_500,
            computed: true,
          },
        ],
        earningsHalalas: 1_234_500,
        deductionsHalalas: 34_500,
        netHalalas: 1_200_000,
      },
    });
    const id = String(o._id);
    for (const who of ['huda', 'shahad', 'turki'] as const) {
      const res = await print(fx.t[who], 'hr.settlement', id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('المخالصة النهائية');
      expect(res.text).toContain('12,000.00');
      expect(res.text).toContain('غير معتمدة');
    }
    for (const who of ['khalid', 'ceo'] as const)
      expect((await print(fx.t[who], 'hr.settlement', id)).status, who).toBe(403);
    expect((await print(fx.t.lama, 'hr.settlement', id)).status).toBe(404);
    expect((await print(fx.t.admin, 'hr.settlement', id)).status).toBe(404);
    expect(
      await AuditLog.countDocuments({
        action: 'download',
        resource: 'hr.offboarding',
        resourceId: id,
        sensitive: true,
      }),
    ).toBe(3);
  });
});

// ---- «نموذج تقييم الأداء» and «خطاب الإنذار أو الجزاء» [HR §3.7; DECISIONS §52 ط, ي] ----------------------------
const DAY = 86_400_000;
const FROM = '2026-03-01';
const TO = '2026-03-31';
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
const today = () => riyadhDate(new Date());

/** The people of the appraisal and the action, as in `appraisal-hr-indicators.test.ts`, and an open cycle for March. */
async function perfSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const ops = await makeDepartment('ops', 'التشغيل');
  const gov = await makeDepartment('governance', 'الحوكمة والرقابة');
  const sales = await makeDepartment('sales', 'المبيعات');
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_manager' }]);
  await makeUser('hro@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
  await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
  await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
  // No HR grant at all: both pages refuse him before reading anything (403).
  await makeUser('it@eayni.local', [{ role: 'it_staff' }]);
  await makeUser(
    'dm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }],
    { departmentId: ops._id },
  );
  await makeUser(
    'sdm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sales._id) }],
    { departmentId: sales._id },
  );
  const [hr, hro, admin, ceo, it, dm, sdm] = await Promise.all(
    ['hr', 'hro', 'admin', 'ceo', 'it', 'dm', 'sdm'].map((u) => loginAs(`${u}@eayni.local`)),
  );
  let n = 0;
  const mk = async (
    email: string,
    first: string,
    directManagerId?: string,
    departmentId = String(ops._id),
  ) => {
    const r = await api(hr).post('/hr/employees', {
      firstNameAr: first,
      lastNameAr: 'التجربة',
      gender: 'male',
      nationality: 'سعودي',
      workEmail: email,
      identity: {
        type: 'national_id',
        number: `10${String(71000000 + ++n).padStart(8, '0')}`,
        expiryDate: new Date(Date.now() + 400 * DAY),
      },
      hireDate: '2024-01-10',
      departmentId,
      directManagerId,
      basicSalaryHalalas: 500_000,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return {
      employeeId: r.body._id as string,
      userId: r.body.userId as string,
      token: await activateAccount(email, r.body.temporaryPassword),
    };
  };
  const mgr = await mk('mgr@eayni.local', 'مدير');
  const a = await mk('a@eayni.local', 'موظف', mgr.employeeId);
  const other = await mk('other@eayni.local', 'زميل', mgr.employeeId);
  const otherMgr = await mk('othermgr@eayni.local', 'مشرف');
  await mk('otherreport@eayni.local', 'تابع آخر', otherMgr.employeeId);
  // «الحوكمة والرقابة»: its manager is the direct manager of a member (GOV-r ب: he reads no one's attendance).
  const gmgr = await mk('gmgr@eayni.local', 'قائد', undefined, String(gov._id));
  await User.updateOne(
    { _id: gmgr.userId },
    { $set: { roles: [{ role: 'employee' }, { role: 'department_manager', departmentId: gov._id }] } },
  );
  const gstaff = await mk('gstaff@eayni.local', 'عضو', gmgr.employeeId, String(gov._id));
  const tpl = await api(hr).post('/hr/performance/templates', DEFAULT_APPRAISAL_TEMPLATE);
  expect(tpl.status).toBe(201);
  const cycle = await api(hr).post('/hr/performance/cycles', {
    year: 2026,
    kind: 'semi_annual_1',
    from: FROM,
    to: TO,
    opensAt: today(),
    dueAt: addDays(today(), 30),
    templateId: tpl.body._id,
  });
  expect(cycle.status, JSON.stringify(cycle.body)).toBe(201);
  expect((await api(hr).post(`/hr/performance/cycles/${cycle.body._id}/open`)).status).toBe(200);
  const ofEmployee = async (employeeId: string) =>
    String((await Appraisal.findOne({ employeeId }).select('_id').lean())!._id);
  return {
    hr,
    hro,
    admin,
    ceo,
    it,
    dm,
    sdm,
    ops,
    mgr,
    a,
    other,
    otherMgr,
    gmgr,
    gstaff,
    appraisalId: await ofEmployee(a.employeeId),
    gAppraisalId: await ofEmployee(gstaff.employeeId),
  };
}
type PerfFx = Awaited<ReturnType<typeof perfSetup>>;

/** The page's GET and the print, for one reader: the same status, and the print's page. */
async function pageAndPrint(token: string, pagePath: string, kind: string, id: string) {
  const page = await api(token).get(pagePath);
  const pdf = await print(token, kind, id);
  expect(pdf.status, `${kind} ${pagePath}: ${pdf.text}`).toBe(page.status);
  return pdf;
}
const ribbon = (text: string) => `<div class="ribbon">${text}</div>`;
const sign = (text: string) => `<div>${text}</div>`;
/** The attendance figures of «مؤشرات الموارد البشرية» (DECISIONS §52 ي ruling 4), as rows of the indicators' table. */
const ATTENDANCE_ROWS = [
  'أيام التأخير',
  'دقائق التأخير',
  'أيام الغياب',
  'الساعات الفعلية',
  'الساعات المطلوبة',
  'طلبات تعديل البصمة',
].map((k) => `<td>${k}</td>`);

describe('«نموذج تقييم الأداء» as a PDF [HR §3.7; DECISIONS §52 ط, ي]', () => {
  async function scored(fx: PerfFx) {
    await Appraisal.updateOne(
      { _id: fx.appraisalId },
      {
        $set: {
          scores: [{ key: 'quality', value: 4, note: '<script>alert(1)</script>' }],
          overallScoreBp: 7_500,
          overallRatingLabel: 'جيد جداً',
          managerNotes: 'ملاحظة <b>تجريبية</b> من المدير',
        },
      },
    );
    // A late day of the employee inside the period: an attendance figure for the readers who may see it.
    await AttendanceDay.create({
      employeeId: fx.a.employeeId,
      day: '2026-03-02',
      status: 'late',
      scheduled: true,
      final: true,
      computedAt: new Date(),
      lateMinutes: 20,
      workedMinutes: 460,
      expectedStart: at('2026-03-02', '08:00'),
      expectedEnd: at('2026-03-02', '16:00'),
    });
  }

  it('every reader of the page prints it, escaped, with the ribbon while open; the others get the page’s refusal; audited as sensitive', async () => {
    const fx = await perfSetup();
    await scored(fx);
    const id = fx.appraisalId;
    const pagePath = `/hr/performance/appraisals/${id}`;
    for (const who of ['hr', 'hro', 'dm', 'ceo'] as const) {
      const res = await pageAndPrint(fx[who], pagePath, 'hr.appraisal', id);
      expect(res.status, who).toBe(200);
    }
    const res = await pageAndPrint(fx.mgr.token, pagePath, 'hr.appraisal', id);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('نموذج تقييم الأداء');
    expect(res.text).toContain('موظف التجربة');
    expect(res.text).toContain('نصف سنوي (النصف الأول)');
    expect(res.text).toContain('جودة العمل');
    expect(res.text).toContain('4 — جيد جداً');
    expect(res.text).toContain('75% · جيد جداً');
    expect(res.text).toContain(ribbon('مفتوح — غير معتمد'));
    for (const s of ['الموظف', 'المدير المباشر', 'الموارد البشرية']) expect(res.text).toContain(sign(s));
    // Every value is escaped.
    expect(res.text).not.toContain('<script>alert(1)</script>');
    expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(res.text).toContain('&lt;b&gt;تجريبية&lt;/b&gt;');
    // The employee before the approval, an unrelated colleague, a manager who is not his, another department's
    // manager, a Governance member and the admin: 404 as on the page; no HR grant at all: 403 as on the page.
    for (const token of [fx.a.token, fx.other.token, fx.otherMgr.token, fx.sdm, fx.gstaff.token, fx.admin])
      expect((await pageAndPrint(token, pagePath, 'hr.appraisal', id)).status).toBe(404);
    expect((await pageAndPrint(fx.it, pagePath, 'hr.appraisal', id)).status).toBe(403);
    const audits = await AuditLog.find({
      action: 'download',
      resource: 'hr.appraisals',
      resourceId: id,
    }).lean();
    expect(audits).toHaveLength(5);
    expect(audits.every((x) => x.sensitive && (x.meta as { print?: string }).print === 'hr.appraisal')).toBe(
      true,
    );
  });

  it('«مؤشرات الموارد البشرية» as each reader’s card shows them: HR and the direct manager with attendance and no score while the weights are empty; none for the department manager or the executive', async () => {
    const fx = await perfSetup();
    await scored(fx);
    const id = fx.appraisalId;
    for (const token of [fx.hr, fx.mgr.token]) {
      const res = await print(token, 'hr.appraisal', id);
      expect(res.status).toBe(200);
      expect(res.text).toContain('مؤشرات الموارد البشرية');
      for (const k of ATTENDANCE_ROWS) expect(res.text).toContain(k);
      expect(res.text).toContain('لا درجة: أوزان المؤشرات لم يحددها المالك بعد');
      expect(res.text).not.toContain('<th>الدرجة</th><td>');
    }
    // They see the appraisal, not the card (DECISIONS §52 ي ruling 1): the print has no section either.
    for (const token of [fx.dm, fx.ceo]) {
      expect((await api(token).get(`/hr/performance/appraisals/${id}`)).body.canReadHrIndicators).toBe(false);
      const res = await print(token, 'hr.appraisal', id);
      expect(res.status).toBe(200);
      expect(res.text).not.toContain('مؤشرات الموارد البشرية');
      for (const k of ATTENDANCE_ROWS) expect(res.text).not.toContain(k);
    }
  });

  it('the employee prints his approved appraisal with no ribbon; a cancelled one says so', async () => {
    const fx = await perfSetup();
    await scored(fx);
    const id = fx.appraisalId;
    await Appraisal.updateOne(
      { _id: id },
      { $set: { state: 'approved', approvedAt: new Date(), hrNotes: 'اعتماد تجريبي' } },
    );
    const mine = await pageAndPrint(fx.a.token, `/hr/performance/appraisals/${id}`, 'hr.appraisal', id);
    expect(mine.status).toBe(200);
    expect(mine.text).toContain('معتمد');
    expect(mine.text).toContain('اعتماد تجريبي');
    expect(mine.text).not.toContain('class="ribbon"');
    expect(mine.text).toContain('مؤشرات الموارد البشرية');
    expect(mine.text).toContain('أيام التأخير');
    await Appraisal.updateOne({ _id: id }, { $set: { state: 'cancelled' } });
    expect((await print(fx.a.token, 'hr.appraisal', id)).status).toBe(404);
    expect((await print(fx.hr, 'hr.appraisal', id)).text).toContain(ribbon('ملغي'));
    expect(
      await AuditLog.countDocuments({
        action: 'download',
        resource: 'hr.appraisals',
        resourceId: id,
        sensitive: true,
      }),
    ).toBe(2);
  });

  it('GOV-r ب: the Governance manager as direct manager prints no attendance figure, and the score counts only what he is shown', async () => {
    const fx = await perfSetup();
    await AttendanceDay.create({
      employeeId: fx.gstaff.employeeId,
      day: '2026-03-02',
      status: 'late',
      scheduled: true,
      final: true,
      computedAt: new Date(),
      lateMinutes: 25,
      workedMinutes: 455,
      expectedStart: at('2026-03-02', '08:00'),
      expectedEnd: at('2026-03-02', '16:00'),
    });
    await DisciplinaryAction.create({
      number: 'DSC-2026-98001',
      employeeId: fx.gstaff.employeeId,
      kind: 'warning_1',
      kindLabelAr: 'إنذار أول',
      violationDate: '2026-03-02',
      description: 'تأخر تجريبي',
      issuedBy: fx.gmgr.userId,
      state: 'delivered',
      stateEnteredAt: new Date(),
    });
    const id = fx.gAppraisalId;
    const g = await pageAndPrint(fx.gmgr.token, `/hr/performance/appraisals/${id}`, 'hr.appraisal', id);
    expect(g.status).toBe(200);
    expect(g.text).toContain('مؤشرات الموارد البشرية');
    expect(g.text).toContain('لا تظهر لك لهذا الموظف');
    for (const k of ATTENDANCE_ROWS) expect(g.text).not.toContain(k);
    expect(g.text).toContain('الإنذارات والجزاءات');
    expect(g.text).toContain('لا درجة');
    // Once the owner sets weights, his score counts only the action; HR's counts the late day too.
    await setSetting('hr.appraisal.hrWeights', { lateDays: 100, disciplinaryActions: 300 }, SYSTEM_ACTOR);
    const scoredG = await print(fx.gmgr.token, 'hr.appraisal', id);
    expect(scoredG.text).toContain('<th>الدرجة</th><td>97%</td>');
    expect(scoredG.text).not.toContain('أيام التأخير');
    const full = await print(fx.hr, 'hr.appraisal', id);
    expect(full.text).toContain('<th>الدرجة</th><td>96%</td>');
    expect(full.text).toContain('أيام التأخير');
  });
});

describe('«خطاب الإنذار أو الجزاء» as a PDF [HR §3.7; DECISIONS §52 ط]', () => {
  /** A fine of two days' wage on employee `a`, issued by his direct manager and approved. */
  async function fine(fx: PerfFx, state: DisciplinaryState = 'approved') {
    const d = await DisciplinaryAction.create({
      number: 'DSC-2026-99001',
      employeeId: fx.a.employeeId,
      departmentId: fx.ops._id,
      kind: 'fine',
      kindLabelAr: 'خصم من الأجر (تجريبي)',
      payrollEffect: 'fine',
      fineDays: 2,
      fineHalalas: 33_333,
      violationDate: '2026-03-03',
      discoveryDate: '2026-03-04',
      investigationEndDate: '2026-03-05',
      investigationMode: 'written',
      investigationRecordText: 'محضر تجريبي <script>alert(1)</script>',
      description: 'تأخر متكرر <b>تجريبي</b>',
      issuedBy: fx.mgr.userId,
      issuedByRelation: 'direct_manager',
      state,
      stateEnteredAt: new Date(),
      approvedAt: new Date(),
    });
    return String(d._id);
  }

  it('every reader of the page prints the approved letter with the deduction the page shows; the others get the page’s refusal; audited as sensitive', async () => {
    const fx = await perfSetup();
    const id = await fine(fx);
    const pagePath = `/hr/discipline/${id}`;
    for (const who of ['hr', 'hro', 'dm'] as const)
      expect((await pageAndPrint(fx[who], pagePath, 'hr.discipline', id)).status, who).toBe(200);
    const res = await pageAndPrint(fx.mgr.token, pagePath, 'hr.discipline', id);
    expect(res.status).toBe(200);
    expect(res.text).toContain('خطاب جزاء');
    expect(res.text).toContain('DSC-2026-99001');
    expect(res.text).toContain('موظف التجربة');
    expect(res.text).toContain('جزاء — خصم من الأجر');
    expect(res.text).toContain('خصم من الأجر (تجريبي)');
    expect(res.text).toContain('333.33 ر.س (أجر 2 يوم)');
    expect(res.text).toContain('المادتان 66 و70');
    expect(res.text).toContain('معتمد');
    expect(res.text).not.toContain('class="ribbon"');
    for (const s of ['الموارد البشرية', 'الموظف (بالاستلام)']) expect(res.text).toContain(sign(s));
    expect(res.text).not.toContain('<script>alert(1)</script>');
    expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(res.text).toContain('&lt;b&gt;تجريبي&lt;/b&gt;');
    // The employee before the delivery, an unrelated colleague, a manager who is not his, another department's manager,
    // the executive, a Governance manager and the admin: 404 as on the page; no HR grant at all: 403 as on the page.
    for (const token of [
      fx.a.token,
      fx.other.token,
      fx.otherMgr.token,
      fx.sdm,
      fx.ceo,
      fx.gmgr.token,
      fx.admin,
    ])
      expect((await pageAndPrint(token, pagePath, 'hr.discipline', id)).status).toBe(404);
    expect((await pageAndPrint(fx.it, pagePath, 'hr.discipline', id)).status).toBe(403);
    const audits = await AuditLog.find({
      action: 'download',
      resource: 'hr.discipline',
      resourceId: id,
    }).lean();
    expect(audits).toHaveLength(4);
    expect(audits.every((x) => x.sensitive && (x.meta as { print?: string }).print === 'hr.discipline')).toBe(
      true,
    );
  });

  it('the ribbon follows the state; the employee prints his letter once delivered, with his acknowledgment once recorded', async () => {
    const fx = await perfSetup();
    const id = await fine(fx, 'draft');
    expect((await print(fx.hr, 'hr.discipline', id)).text).toContain(ribbon('مسودة — غير معتمد'));
    expect((await print(fx.a.token, 'hr.discipline', id)).status).toBe(404);
    await DisciplinaryAction.updateOne({ _id: id }, { $set: { state: 'pending_approval' } });
    expect((await print(fx.hr, 'hr.discipline', id)).text).toContain(ribbon('بانتظار الاعتماد — غير معتمد'));
    await DisciplinaryAction.updateOne(
      { _id: id },
      {
        $set: {
          state: 'delivered',
          deliveredAt: new Date(),
          appealDeadline: new Date(Date.now() + 30 * DAY),
        },
      },
    );
    const delivered = await pageAndPrint(fx.a.token, `/hr/discipline/${id}`, 'hr.discipline', id);
    expect(delivered.status).toBe(200);
    expect(delivered.text).toContain('تم إبلاغ الموظف');
    expect(delivered.text).toContain('آخر موعد للتظلم');
    expect(delivered.text).toContain('333.33 ر.س');
    expect(delivered.text).not.toContain('class="ribbon"');
    expect(delivered.text).not.toContain('أقرّ الموظف بالاستلام');
    await DisciplinaryAction.updateOne(
      { _id: id },
      { $set: { state: 'upheld', employeeAck: { at: new Date('2026-03-08T09:00:00Z') } } },
    );
    const acked = await print(fx.a.token, 'hr.discipline', id);
    expect(acked.text).toContain('أقرّ الموظف بالاستلام في 08/03/2026 12:00');
    expect(acked.text).not.toContain('class="ribbon"');
    await DisciplinaryAction.updateOne(
      { _id: id },
      { $set: { state: 'appealed', appeal: { at: new Date(), note: 'تظلم تجريبي' } } },
    );
    const appealed = await print(fx.a.token, 'hr.discipline', id);
    expect(appealed.text).toContain(ribbon('قيد التظلم — الإجراء غير نهائي'));
    expect(appealed.text).toContain('تظلم تجريبي');
    await DisciplinaryAction.updateOne({ _id: id }, { $set: { state: 'withdrawn' } });
    expect((await print(fx.hr, 'hr.discipline', id)).text).toContain(ribbon('مسحوب — لا يُعمل به'));
    expect((await print(fx.a.token, 'hr.discipline', id)).status).toBe(404);
  });

  it('a warning prints as «خطاب إنذار» with no deduction', async () => {
    const fx = await perfSetup();
    const d = await DisciplinaryAction.create({
      number: 'DSC-2026-99002',
      employeeId: fx.a.employeeId,
      departmentId: fx.ops._id,
      kind: 'warning_1',
      kindLabelAr: 'إنذار أول',
      payrollEffect: 'none',
      violationDate: '2026-03-10',
      description: 'غياب تجريبي',
      issuedBy: fx.mgr.userId,
      state: 'delivered',
      stateEnteredAt: new Date(),
      deliveredAt: new Date(),
    });
    const res = await print(fx.hr, 'hr.discipline', String(d._id));
    expect(res.status).toBe(200);
    expect(res.text).toContain('خطاب إنذار');
    expect(res.text).toContain('<th>النوع</th><td>إنذار</td>');
    expect(res.text).toContain('المادة 66');
    expect(res.text).not.toContain('<th>الخصم</th>');
    expect(res.text).not.toContain('ر.س');
  });
});
