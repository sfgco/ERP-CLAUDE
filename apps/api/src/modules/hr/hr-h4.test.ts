import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { hrDashboardDrills, hrDrillApi, HR_REQUEST_AGE_BUCKETS, type HrDrill, type HrRequestAgeBucket } from '@eayni/shared';
import { auth, loginAs, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { riyadhDate } from '../../core/dates/businessDays';
import { seed } from '../../seed';
import { AuditLog } from '../../core/audit/model';
import { Department } from '../../core/org/model';
import { Employee } from './model';

const app = () => testApp();
const SAMPLE_PASSWORD = 'Sample12345!';
const get = (token: string, path: string) => request(app()).get(`/api/v1${path}`).set(auth(token));

/** The whole sample set (every department's seed) with the HR manager logged in. */
async function seeded() {
  await seed();
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  return { hr: await loginAs('noura@eayni.local', SAMPLE_PASSWORD) };
}

function periods(today: string) {
  const [y, m] = today.split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return {
    thisMonth: { from: `${y}-${pad(m)}-01`, to: today },
    lastMonth: { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(last)}` },
    last90: { from: riyadhDate(new Date(Date.now() - 90 * 86_400_000)), to: today },
  };
}

/**
 * H4 — «التقارير والتكامل» [HR §8 المرحلة الرابعة]. The dashboard part: HR §5 ends with «يجب أن تسمح لوحة التحكم
 * بالانتقال من المؤشر الإجمالي إلى التفاصيل», so every figure must equal the number of rows its card opens.
 */
describe('H4 — HR dashboard: every card opens the records it counts [HR §5]', () => {
  it('each tile and each bar equals the total of its drill-down list, in the three dashboard periods', async () => {
    const { hr } = await seeded();
    const today = riyadhDate(new Date());
    const nonZero = new Set<string>();
    for (const [periodName, period] of Object.entries(periods(today))) {
      const dash = await get(hr, `/hr/dashboard/hr?from=${period.from}&to=${period.to}`);
      expect(dash.status, JSON.stringify(dash.body)).toBe(200);
      const d = dash.body;
      const drill = hrDashboardDrills(period, today);
      const list = async (x: HrDrill) => {
        const res = await get(hr, hrDrillApi(x));
        expect(res.status, `${hrDrillApi(x)} → ${JSON.stringify(res.body)}`).toBe(200);
        return res.body;
      };
      const check = async (card: string, value: number, x: HrDrill) => {
        const body = await list(x);
        const total = typeof body.total === 'number' ? body.total : body.items.length;
        expect.soft(total, `${periodName} · ${card} → ${hrDrillApi(x)}`).toBe(value);
        if (value > 0) nonZero.add(card);
      };
      const sum = (b: { d30: number; d60: number; d90: number }) => b.d30 + b.d60 + b.d90;

      // أولاً: بيانات الموظفين
      await check('headcount', d.headcount.total, drill.headcount);
      for (const x of d.headcount.byDepartment) await check(`byDepartment:${x.key}`, x.count, drill.byDepartment(String(x.departmentId)));
      for (const x of d.headcount.byBranch) await check(`byBranch:${x.key}`, x.count, drill.byBranch(x.branchId ? String(x.branchId) : null));
      for (const x of d.headcount.byNationality) await check(`byNationality:${x.key}`, x.count, drill.byNationality(x.key));
      for (const x of d.headcount.byEmploymentType) await check(`byEmploymentType:${x.key}`, x.count, drill.byEmploymentType(x.key));
      for (const x of d.headcount.byContractType) await check(`byContractType:${x.key}`, x.count, drill.byContractType(x.key));
      for (const x of d.headcount.byStatus) await check(`byStatus:${x.key}`, x.count, drill.byStatus(x.key));
      await check('onLeaveToday', d.attendance.onLeaveToday, drill.onLeaveToday);

      // ثانياً: الحضور والانصراف
      await check('attAbsent', d.attendance.absent, drill.attAbsent);
      await check('attLate', d.attendance.late, drill.attLate);
      await check('attMissing', d.attendance.missingPunches, drill.attMissing);
      const hours = await list(drill.attHours);
      expect.soft(hours.summary.workedMinutes, `${periodName} · attHours`).toBe(d.attendance.workedMinutes);
      expect.soft(hours.summary.overtimeApprovedMinutes, `${periodName} · overtime`).toBe(d.attendance.overtimeApprovedMinutes);
      if (d.attendance.workedMinutes > 0) nonZero.add('attHours');

      // ثالثاً: العقود والوثائق
      await check('contractsExpiring', sum(d.expiring.contracts), drill.contractsExpiring);
      await check('identitiesExpiring', sum(d.expiring.identities), drill.identitiesExpiring);
      await check('documentsExpiring', sum(d.expiring.documents), drill.documentsExpiring);
      await check('needsUpdate', d.expiring.needsUpdate, drill.needsUpdate);
      await check('probation', d.probationEnding30, drill.probation);

      // رابعاً: طلبات الموظفين
      await check('reqNew', d.requestsByState.new, drill.reqNew);
      await check('reqPending', d.requestsByState.pending, drill.reqPending);
      await check('reqApproved', d.requestsByState.approved, drill.reqApproved);
      await check('reqRejected', d.requestsByState.rejected, drill.reqRejected);
      await check('reqNeedsCompletion', d.requestsByState.needsCompletion, drill.reqNeedsCompletion);
      await check('reqOpen', d.requests.open, drill.reqOpen);
      for (const x of d.requests.byType) await check(`reqByType:${x.key}`, x.count, drill.reqByType(x.key));
      for (const x of d.requests.byPendingWith) await check(`reqByPendingWith:${x.key}`, x.count, drill.reqByPendingWith(x.key === '—' ? 'none' : x.key));
      for (const k of Object.keys(HR_REQUEST_AGE_BUCKETS) as HrRequestAgeBucket[]) await check(`reqByAge:${k}`, d.requests.byAge[k], drill.reqByAge(k));

      // خامساً: مؤشرات الأداء
      await check('perfAppraisals', d.performance.appraisalsTotal, drill.perfAppraisals);
      await check('perfAppraisalsDone', d.performance.appraisalsDone, drill.perfAppraisalsDone);
      await check('perfWithGoals', d.performance.employeesWithGoals, drill.perfWithGoals);
      await check('perfTrainings', d.performance.trainingsCompleted, drill.perfTrainings);
      await check('perfPromotions', d.performance.promotions, drill.perfPromotions);
      await check('recentChanges', d.recentChangesTotal, drill.recentChanges);
      await check('secondments', d.secondmentsWithoutReport, drill.secondments);
    }
    // The sample data must exercise the cards, otherwise 0 = 0 would prove nothing.
    for (const card of ['headcount', 'onLeaveToday', 'attAbsent', 'attLate', 'attHours', 'contractsExpiring', 'identitiesExpiring', 'reqNew', 'reqPending', 'reqApproved', 'reqOpen', 'perfAppraisals', 'perfAppraisalsDone', 'perfWithGoals', 'perfTrainings', 'perfPromotions', 'secondments', 'probation', 'needsUpdate', 'attMissing', 'reqRejected', 'reqNeedsCompletion', 'documentsExpiring'])
      expect.soft(nonZero.has(card), `sample data never makes «${card}» non-zero`).toBe(true);
  }, 600_000);
});

/**
 * HR §4 «التقارير والتصدير»: the seven steps on every HR export resource, and the scope the section lists —
 * «بيانات الموظفين والحضور والغياب والإجازات والطلبات والرواتب والتقييمات والتدريب والعقود والوثائق».
 */
const EXPORT_SCOPE: Record<string, string[]> = {
  'بيانات الموظفين': ['employees'],
  'الحضور والغياب': ['hr.attendance_log', 'hr.lateness_log', 'hr.absence_log', 'hr.hours_overtime', 'hr.corrections', 'hr.attendance_monthly_employee', 'hr.attendance_totals'],
  الإجازات: ['hr.leave_balances', 'hr.leave_taken'],
  الطلبات: ['hr.requests'],
  الرواتب: ['hr.payroll_register'],
  التقييمات: ['hr.appraisals', 'hr.goals', 'hr.discipline'],
  التدريب: ['hr.trainings', 'hr.training_participants'],
  'العقود والوثائق': ['employees', 'hr.documents_expiring'],
  'التوظيف وإنهاء الخدمة': ['hr.requisitions', 'hr.applicants', 'hr.offers', 'hr.offboardings'],
  'تقارير الموظفين': ['employee_reports'],
};
const HR_RESOURCES = [...new Set(Object.values(EXPORT_SCOPE).flat())];
/** Resources with one row per employee: steps 1 and 2 (department / branch, chosen employees) must narrow them. */
const PER_EMPLOYEE = ['employees', 'hr.attendance_log', 'hr.lateness_log', 'hr.absence_log', 'hr.hours_overtime', 'hr.corrections', 'hr.attendance_monthly_employee', 'hr.leave_balances', 'hr.leave_taken', 'hr.requests', 'hr.payroll_register', 'hr.appraisals', 'hr.goals', 'hr.discipline', 'hr.training_participants', 'hr.documents_expiring', 'hr.offboardings'];
/** Resources that carry a department column without being per employee. */
const PER_DEPARTMENT = ['hr.requisitions', 'hr.offers'];

interface Res { resource: string; scope: string; fields: { key: string; sensitive: boolean }[] }
const post = (token: string, body: object) => request(app()).post('/api/v1/export').set(auth(token)).send(body);

describe('H4 — reports and export: the seven steps on every HR resource [HR §4]', () => {
  it('department or branch, employees, fields, filters, preview, Excel and permissions hold for each resource', async () => {
    const { hr } = await seeded();
    const today = riyadhDate(new Date());
    const wide = { from: riyadhDate(new Date(Date.now() - 60 * 86_400_000)), to: today };
    const resources: Res[] = (await get(hr, '/export/resources')).body.items;
    const byName = new Map(resources.map((r) => [r.resource, r]));
    // The scope sentence of §4: every listed kind of data has a resource the HR manager may export.
    for (const [kind, list] of Object.entries(EXPORT_SCOPE)) for (const r of list) expect.soft(byName.has(r), `${kind}: ${r}`).toBe(true);
    // …and no HR resource exists outside this table (a new one must be added here and pass the steps).
    const registered = resources.map((r) => r.resource).filter((r) => r.startsWith('hr.') || r === 'employees' || r === 'employee_reports');
    expect(registered.sort()).toEqual([...HR_RESOURCES].sort());

    const sales = await Department.findOne({ code: 'sales' }).lean();
    const ops = await Department.findOne({ code: 'ops' }).lean();
    const reem = await Employee.findOne({ workEmail: 'reem@eayni.local' }).lean();
    const omar = await Employee.findOne({ workEmail: 'omar@eayni.local' }).lean();
    const withBranch = await Employee.findOne({ branchId: { $ne: null }, deletedAt: null }).lean();
    const preview = async (token: string, resource: string, fields: string[], filters: object = {}) => {
      const res = await post(token, { resource, fields, filters: { ...wide, ...filters }, format: 'preview' });
      expect(res.status, `${resource} ${JSON.stringify(filters)} → ${JSON.stringify(res.body)}`).toBe(200);
      return res.body as { header: string[]; rows: unknown[][]; total: number };
    };
    const withRows: string[] = [];
    for (const name of HR_RESOURCES) {
      const r = byName.get(name)!;
      const keys = r.fields.map((f) => f.key);
      // Step 3 «اختيار الحقول»: only the chosen fields, in the chosen order; an unknown field is refused.
      const two = keys.slice(0, 2).reverse();
      const p = await preview(hr, name, two);
      expect.soft(p.header, `${name} header`).toHaveLength(two.length);
      for (const row of p.rows) expect(row).toHaveLength(two.length);
      expect.soft((await post(hr, { resource: name, fields: ['_id'], filters: wide, format: 'preview' })).status, `${name} unknown field`).toBe(400);
      // Step 5 «معاينة»: at most 50 rows with the full count beside them.
      expect.soft(p.rows.length, `${name} preview rows`).toBeLessThanOrEqual(50);
      expect.soft(p.total, `${name} total`).toBeGreaterThanOrEqual(p.rows.length);
      if (p.total > 0) withRows.push(name);
      // Step 6 «تصدير إلى Excel».
      const x = await post(hr, { resource: name, fields: two, filters: wide, format: 'xlsx' });
      expect.soft(x.status, `${name} xlsx`).toBe(200);
      expect.soft(String(x.headers['content-type']), `${name} xlsx type`).toContain('spreadsheetml');

      // Step 1 «اختيار القسم أو الفرع» and step 2 «تحديد الموظفين المستهدفين».
      if (PER_EMPLOYEE.includes(name) || PER_DEPARTMENT.includes(name)) {
        expect(keys, `${name} has a department column`).toContain('departmentName');
        const all = await preview(hr, name, ['departmentName']);
        for (const dept of [sales!, ops!]) {
          const one = await preview(hr, name, ['departmentName'], { departmentId: String(dept._id) });
          for (const row of one.rows) expect.soft(row[0], `${name} departmentId=${dept.code}`).toBe(dept.nameAr);
          expect.soft(one.total, `${name} department subset`).toBeLessThanOrEqual(all.total);
        }
        const s = await preview(hr, name, ['departmentName'], { departmentId: String(sales!._id) });
        const o = await preview(hr, name, ['departmentName'], { departmentId: String(ops!._id) });
        if (all.total > 0) expect.soft(s.total + o.total, `${name}: the department filter narrows`).toBeLessThanOrEqual(all.total);
        if (all.total > 0 && s.total === all.total && o.total === all.total) expect.soft(false, `${name} ignores departmentId`).toBe(true);
      }
      if (PER_EMPLOYEE.includes(name)) {
        expect(keys, `${name} has the employee number`).toContain('employeeNumber');
        for (const e of [reem!, omar!]) {
          const one = await preview(hr, name, ['employeeNumber'], { employeeIds: [String(e._id)] });
          for (const row of one.rows) expect.soft(row[0], `${name} employeeIds=${e.workEmail}`).toBe(e.employeeNumber);
        }
        const b = await preview(hr, name, ['employeeNumber'], { branchId: String(withBranch!.branchId) });
        const inBranch = new Set((await Employee.find({ branchId: withBranch!.branchId }).select('employeeNumber').lean()).map((e) => e.employeeNumber));
        for (const row of b.rows) expect.soft(inBranch.has(String(row[0])), `${name} branchId row ${row[0]}`).toBe(true);
      }
    }
    // The sample data fills most resources, so the checks above ran on real rows.
    for (const name of ['employees', 'hr.attendance_log', 'hr.absence_log', 'hr.hours_overtime', 'hr.attendance_monthly_employee', 'hr.leave_balances', 'hr.leave_taken', 'hr.requests', 'hr.payroll_register', 'hr.appraisals', 'hr.goals', 'hr.trainings', 'hr.training_participants', 'hr.documents_expiring', 'hr.requisitions', 'hr.applicants', 'hr.offboardings'])
      expect.soft(withRows, `sample rows for ${name}`).toContain(name);

    // Step 4 «تطبيق الفلاتر»: the period of the attendance reports and the state of the requests.
    const oneDay = await preview(hr, 'hr.absence_log', ['day'], { from: wide.from, to: wide.from });
    for (const row of oneDay.rows) expect.soft(row[0]).toBe(wide.from);
    const approved = await preview(hr, 'hr.requests', ['stateAr'], { state: 'approved' });
    expect(approved.total).toBeGreaterThan(0);
    expect(new Set(approved.rows.map((r) => r[0])).size).toBe(1);

    // Step 7 «الالتزام بصلاحيات المستخدم»: for other roles, a resource outside their list is refused, a field hidden
    // from them is refused, and a department-scoped role only gets its own department's rows.
    const sensitiveAudits = await AuditLog.countDocuments({ action: 'export', sensitive: true });
    const salary = await preview(hr, 'hr.payroll_register', ['employeeNumber', 'net']);
    expect(salary.total).toBeGreaterThan(0);
    expect(await AuditLog.countDocuments({ action: 'export', sensitive: true })).toBe(sensitiveAudits + 1);
    const lastAudit = await AuditLog.findOne({ action: 'export', sensitive: true }).sort({ _id: -1 }).lean();
    expect((lastAudit!.meta as { sensitiveFields: string[] }).sensitiveFields).toEqual(['net']);
    for (const who of ['khalid', 'sultan', 'omar', 'abdulaziz', 'sara']) {
      const token = await loginAs(`${who}@eayni.local`, SAMPLE_PASSWORD);
      const mine = await get(token, '/export/resources');
      const allowed = new Map<string, Res>(mine.status === 200 ? mine.body.items.map((r: Res) => [r.resource, r]) : []);
      const me = await Employee.findOne({ workEmail: `${who}@eayni.local` }).lean();
      const myDept = await Department.findById(me!.departmentId).lean();
      for (const name of HR_RESOURCES) {
        const full = byName.get(name)!;
        const a = allowed.get(name);
        if (!a) {
          const res = await post(token, { resource: name, fields: [full.fields[0].key], filters: wide, format: 'preview' });
          expect.soft(res.status, `${who} must not export ${name}`).toBe(403);
          continue;
        }
        const hidden = full.fields.filter((f) => !a.fields.some((x) => x.key === f.key));
        for (const f of hidden) {
          const res = await post(token, { resource: name, fields: [f.key], filters: wide, format: 'preview' });
          expect.soft(res.status, `${who} must not export ${name}.${f.key}`).toBe(400);
        }
        if (a.scope === 'department' && (PER_EMPLOYEE.includes(name) || PER_DEPARTMENT.includes(name))) {
          const rows = await preview(token, name, ['departmentName']);
          for (const row of rows.rows) expect.soft(row[0], `${who} sees only their department in ${name}`).toBe(myDept!.nameAr);
          // Asking for another department never widens the scope.
          const other = await preview(token, name, ['departmentName'], { departmentId: String((who === 'sultan' ? ops : sales)!._id) });
          for (const row of other.rows) expect.soft(row[0], `${who} asked for another department in ${name}`).toBe(myDept!.nameAr);
        }
        if (a.scope === 'own' && PER_EMPLOYEE.includes(name)) {
          const rows = await preview(token, name, ['employeeNumber']);
          for (const row of rows.rows) expect.soft(row[0], `${who} sees only their own rows in ${name}`).toBe(me!.employeeNumber);
        }
      }
    }
  }, 900_000);
});
