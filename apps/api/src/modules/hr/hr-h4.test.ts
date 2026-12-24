import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { hrDashboardDrills, hrDrillApi, HR_REQUEST_AGE_BUCKETS, type HrDrill, type HrRequestAgeBucket } from '@eayni/shared';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { riyadhDate } from '../../core/dates/businessDays';
import { seed } from '../../seed';
import { collectRoutes } from '../../core/openapi/service';
import { HR_SELF_SERVICE_ROUTES } from './apiAccess';
import { AuditLog } from '../../core/audit/model';
import { Department } from '../../core/org/model';
import { Employee } from './model';
import { NOTIFICATION_TYPES } from '@eayni/shared';
import { User } from '../../core/auth/model';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { Task } from '../../core/tasks/model';
import { CalendarEvent } from '../../core/calendar/model';
import { kpiDefinition } from '../../core/kpi/registry';
import { AdvanceSchedule, Payslip } from './payroll.model';
import { currentPeriod, nextPeriod } from './payroll.service';
import { Goal } from './performance.model';
import { Training, TrainingParticipant } from './training.model';
import { Offboarding } from './offboarding.model';
import type { Id } from '../../db';
import type { Types } from 'mongoose';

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

/** HR §7.2 «واجهات برمجية (APIs)» and §9.14 «توثيق واجهات الربط البرمجية»: the generated document covers every HR route. */
const HR_API = /^\/api\/v1\/(hr|me\/offboarding|it\/offboarding|finance\/payroll|finance\/settlements|org|holidays)(\/|$)/;

describe('H4 — API document: every HR route with its permission [HR §7.2, §9.14]', () => {
  it('lists each mounted HR route, authenticated, with its permission or its self-service rule', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    await makeUser('it-admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
    await makeUser('plain@eayni.local');
    const admin = await loginAs('it-admin@eayni.local');
    expect((await get(await loginAs('plain@eayni.local'), '/openapi.json')).status).toBe(403);
    const doc = await get(admin, '/openapi.json');
    expect(doc.status).toBe(200);
    const routes = collectRoutes(app()).filter((r) => HR_API.test(r.path));
    expect(routes.length).toBeGreaterThan(190);
    const selfService = new Set(Object.keys(HR_SELF_SERVICE_ROUTES));
    const seen = new Set<string>();
    for (const r of routes) {
      const op = doc.body.paths[r.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}')]?.[r.method];
      const key = `${r.method} ${r.path}`;
      expect(op, key).toBeDefined();
      // No HR route is public, and each states who may call it.
      expect.soft(r.authRequired, `${key} needs a session`).toBe(true);
      expect.soft(op.security, key).toEqual([{ session: [] }, { bearer: [] }]);
      if (r.permission) {
        expect.soft(op['x-permission'], key).toBe(`${r.permission.resource}:${r.permission.action}`);
        expect.soft(op.responses['403'], key).toBeDefined();
      } else {
        expect.soft(selfService.has(key), `${key} has neither a permission nor a self-service rule`).toBe(true);
        expect.soft(op['x-access'], key).toBe('self');
        expect.soft(op.description, key).toBe(HR_SELF_SERVICE_ROUTES[key]);
        seen.add(key);
      }
      // Path parameters are documented.
      for (const m of r.path.matchAll(/:([A-Za-z0-9_]+)/g))
        expect.soft((op.parameters ?? []).some((p: { name: string; in: string }) => p.name === m[1] && p.in === 'path'), `${key} param ${m[1]}`).toBe(true);
    }
    // The self-service table names live routes only.
    expect([...selfService].filter((k) => !seen.has(k))).toEqual([]);

    // The request shapes come from the same zod schemas the routes enforce.
    const paths = doc.body.paths;
    expect(paths['/api/v1/hr/attendance/me/punch'].post.requestBody.content['application/json'].schema.properties).toBeDefined();
    expect(paths['/api/v1/hr/requests'].post['x-permission']).toBe('hr.requests:create');
    expect(paths['/api/v1/hr/requests'].get.parameters.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(['view', 'activeOn', 'decidedFrom']));
    expect(paths['/api/v1/hr/employees'].get.parameters.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(['onStaff', 'contractType']));
    expect(paths['/api/v1/hr/payroll'].get['x-permission']).toBe('hr.payroll:view');
    expect(paths['/api/v1/hr/dashboard/changes'].get['x-permission']).toBe('hr.employees:view');
    // The readable page narrowed to HR: Arabic section names, no script, nothing from other modules.
    const html = await get(admin, '/docs?prefix=/api/v1/hr');
    expect(html.status).toBe(200);
    expect(html.text).toContain('/api/v1/hr/attendance/me/punch');
    expect(html.text).toContain('الموارد البشرية');
    expect(html.text).not.toContain('/api/v1/sales/');
    expect(html.text).not.toContain('<script');
  });
});

/**
 * HR §7.1 «تصميم النظام بطريقة تسمح بالتكامل مع بقية وحدات ERP» and §8 «اختبار التكامل مع بقية وحدات ERP»: the chains
 * that leave HR — Finance (payroll, advances), IT (end of service), the KPI registry, tasks, calendar and
 * notifications — each followed across the module boundary on one record. The single steps have their own tests in
 * hr-h3a / hr-h3b; here the hand-offs are checked end to end on the sample data.
 */
const sendTo = (token: string, path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body);
async function logins<T extends string>(names: T[]): Promise<Record<T, string>> {
  const out = {} as Record<T, string>;
  for (const n of names) out[n] = await loginAs(`${n}@eayni.local`, SAMPLE_PASSWORD);
  return out;
}
const userOf = async (name: string) => (await User.findOne({ email: `${name}@eayni.local` }))!;
const unread = (userId: Id) => Notification.countDocuments({ userId });

describe('H4 — integration with the other modules [HR §7.1, §8 المرحلة الرابعة]', () => {
  it('advance → payroll → Finance: one request number from the employee to the payment, the instalment on the payslip, Finance pays, the employee sees the payslip', async () => {
    const { hr } = await seeded();
    const t = await logins(['rashed', 'khalid', 'sara', 'abdulaziz', 'shahad']);
    const rashed = (await Employee.findOne({ workEmail: 'rashed@eayni.local' }))!;
    const [abdulaziz, rashedUser] = [await userOf('abdulaziz'), await userOf('rashed')];

    // The employee asks, the direct manager and HR approve, Finance gives the final approval [HR §3.5, FIN §11].
    const adv = await sendTo(t.rashed, '/hr/requests', { type: 'advance', details: { amountHalalas: 40_000, reason: 'ظرف أسري', instalments: 2 }, attachmentIds: [] });
    expect(adv.status, JSON.stringify(adv.body)).toBe(201);
    const id = adv.body._id as string;
    const financeBefore = await unread(abdulaziz._id);
    expect((await sendTo(t.khalid, `/hr/requests/${id}/transition`, { transition: 'approve' })).status).toBe(200);
    // HR cannot give Finance's approval, and Finance cannot act before HR has.
    expect((await sendTo(t.abdulaziz, `/hr/requests/${id}/transition`, { transition: 'approve' })).status).toBeGreaterThanOrEqual(400);
    const atFinance = await sendTo(t.sara, `/hr/requests/${id}/transition`, { transition: 'approve' });
    expect(atFinance.body.pendingWith, JSON.stringify(atFinance.body)).toBe('finance');
    expect((await sendTo(t.sara, `/hr/requests/${id}/transition`, { transition: 'approve' })).status).toBeGreaterThanOrEqual(400);
    expect(await unread(abdulaziz._id)).toBeGreaterThan(financeBefore); // Finance is told the request reached it
    const employeeBefore = await unread(rashedUser._id);
    const final = await sendTo(t.abdulaziz, `/hr/requests/${id}/transition`, { transition: 'approve' });
    expect(final.body.state, JSON.stringify(final.body)).toBe('approved');
    expect(final.body.number).toBe(adv.body.number); // the same reference all the way [FIN §11]
    expect(await unread(rashedUser._id)).toBeGreaterThan(employeeBefore);
    const sch = (await AdvanceSchedule.findOne({ requestId: id }).lean())!;
    expect(sch.requestNumber).toBe(adv.body.number);
    expect(sch.instalments.reduce((a, i) => a + i.amountHalalas, 0)).toBe(40_000);
    const period = sch.instalments[0].period;
    expect(period).toBe(nextPeriod(currentPeriod()));

    // HR prepares that period's run: the instalment is a line on the employee's payslip, traced to the request.
    const run = await sendTo(t.sara, '/hr/payroll', { period });
    expect(run.status, JSON.stringify(run.body)).toBe(201);
    const runId = run.body._id as string;
    const slip = (await Payslip.findOne({ runId, employeeId: rashed._id }).lean())!;
    const line = slip.deductions.find((l) => l.code === 'advance_instalment')!;
    expect(line.amountHalalas).toBe(sch.instalments[0].amountHalalas);
    expect(JSON.stringify(line)).toContain(adv.body.number);
    expect((await sendTo(t.sara, `/hr/payroll/${runId}/transition`, { transition: 'submit_for_review' })).body.state).toBe('under_hr_review');
    const sent = await sendTo(hr, `/hr/payroll/${runId}/transition`, { transition: 'hr_approve' });
    expect(sent.body.state, JSON.stringify(sent.body)).toBe('at_finance');
    expect(await Outbox.countDocuments({ type: 'hr.payroll.sent_to_finance', aggregateId: runId })).toBe(1);

    // Finance works on the same record: same number and totals, no re-entry; HR cannot take Finance's steps and the
    // approver cannot also record the payment [FIN §11, §12].
    const queue = await get(t.abdulaziz, '/finance/payroll');
    const inQueue = queue.body.items.find((r: { _id: string }) => r._id === runId);
    expect(inQueue.number).toBe(run.body.number);
    expect(inQueue.totals.net).toBe(sent.body.totals.net);
    expect((await sendTo(hr, `/finance/payroll/${runId}/transition`, { transition: 'finance_approve' })).status).toBe(403);
    expect((await sendTo(t.abdulaziz, `/finance/payroll/${runId}/transition`, { transition: 'finance_approve' })).body.state).toBe('finance_approved');
    expect((await sendTo(t.abdulaziz, `/finance/payroll/${runId}/transition`, { transition: 'record_payment', paidAt: new Date().toISOString(), paymentRef: 'TRF-1' })).status).toBe(403);
    expect(await Payslip.countDocuments({ runId, visibleToEmployeeAt: { $ne: null } })).toBe(0);
    const paid = await sendTo(t.shahad, `/finance/payroll/${runId}/transition`, { transition: 'record_payment', paidAt: new Date().toISOString(), paymentRef: 'TRF-1', proofAttachmentId: await upload(t.shahad, 'transfer.pdf') });
    expect(paid.body.state, JSON.stringify(paid.body)).toBe('paid');
    expect(await Outbox.countDocuments({ type: 'hr.payroll.paid', aggregateId: runId })).toBe(1);

    // Back in HR and the portal: the instalment is settled against this run, and the employee sees the payslip.
    const after = (await AdvanceSchedule.findOne({ requestId: id }).lean())!;
    expect(String(after.instalments[0].runId)).toBe(runId);
    expect(after.instalments[1].runId).toBeFalsy();
    const mine = await get(t.rashed, '/hr/payslips/me');
    expect(mine.body.items.some((p: { _id: string }) => p._id === String(slip._id))).toBe(true);
    expect(await Notification.countDocuments({ userId: rashedUser._id, type: 'payslip.available' })).toBeGreaterThan(0);
    // Finance never edits HR's figures: the run is frozen for everyone once approved.
    expect((await sendTo(t.sara, `/hr/payroll/${runId}/recompute`)).status).toBe(400);
  }, 600_000);

  it('end of service → IT: the approved record lands in the IT queue as a task, IT confirms on the same record, HR sees the step done — without salary data crossing over', async () => {
    const { hr } = await seeded();
    const open = await Offboarding.findOne({ deletedAt: null, state: 'approved', 'steps.it_closure.done': { $ne: true } }).lean();
    expect(open, 'the sample data holds an approved end of service waiting for IT').toBeTruthy();
    const id = String(open!._id);
    const task = (await Task.findOne({ 'source.type': 'offboarding', 'source.id': id }))!;
    expect(task).toBeTruthy();
    const itDept = (await Department.findOne({ code: 'it' }))!;
    expect(String(task.departmentId)).toBe(String(itDept._id));
    expect(await Outbox.countDocuments({ type: 'hr.offboarding.it_requested' })).toBeGreaterThan(0);
    // An IT department member (role implied by the department) and nobody else from outside HR.
    const itUser = (await User.findOne({ departmentId: itDept._id, status: 'active', 'roles.role': { $nin: ['system_admin'] } }))!;
    expect(itUser, 'a sample IT employee').toBeTruthy();
    const it = await loginAs(itUser.email, SAMPLE_PASSWORD);
    const t = await logins(['khalid', 'omar', 'abdulaziz']);
    for (const other of [t.khalid, t.omar, t.abdulaziz]) expect((await get(other, '/it/offboarding')).status).toBe(403);
    const queue = await get(it, '/it/offboarding');
    expect(queue.status).toBe(200);
    const row = queue.body.items.find((o: { _id: string }) => o._id === id);
    expect(row.number).toBe(open!.number); // the same record and number, not a copy
    // Nothing financial or personal beyond name, number and work e-mail reaches IT.
    expect(JSON.stringify(queue.body)).not.toMatch(/settlement|Halalas|salary|identity|iban/i);
    expect([403, 404]).toContain((await get(it, `/hr/offboarding/${id}`)).status); // hidden, not merely refused
    expect((await get(it, '/hr/payroll')).status).toBe(403);
    // The task is in the IT department's task list.
    const tasks = await get(it, `/tasks?departmentId=${itDept._id}&open=1`);
    expect(tasks.status, JSON.stringify(tasks.body)).toBe(200);
    expect(tasks.body.items.some((x: { _id: string }) => x._id === String(task._id))).toBe(true);
    const hrBefore = await Notification.countDocuments({ type: 'offboarding.it_confirmed' });
    const conf = await sendTo(it, `/it/offboarding/${id}/confirm`, { note: 'أُغلق البريد والحسابات', assetsReturned: true });
    expect(conf.status, JSON.stringify(conf.body)).toBe(200);
    expect(conf.body.steps.it_closure.done).toBe(true);
    expect((await Task.findById(task._id))!.status).toBe('done');
    expect(await Notification.countDocuments({ type: 'offboarding.it_confirmed' })).toBeGreaterThan(hrBefore);
    const seenByHr = await get(hr, `/hr/offboarding/${id}`);
    expect(seenByHr.body.steps.it_closure.done).toBe(true);
    expect((await get(it, '/it/offboarding')).body.items.some((o: { _id: string }) => o._id === id)).toBe(false);
  }, 600_000);

  it('goals ↔ department KPIs: every goal\'s KPI is a definition of the shared registry, whatever department owns it', async () => {
    const { hr } = await seeded();
    const t = await logins(['sultan', 'reem']);
    const kpis: { code: string; nameAr: string }[] = (await get(t.reem, '/hr/performance/kpis')).body.items;
    // The registry serves several departments' KPIs through one list.
    expect(kpis.some((k) => k.code.startsWith('sales.'))).toBe(true);
    expect(kpis.some((k) => k.code.startsWith('hr.'))).toBe(true);
    for (const k of kpis) expect(kpiDefinition(k.code)?.nameAr).toBe(k.nameAr);
    const linked = await Goal.find({ deletedAt: null, kpiCode: { $ne: null } }).lean();
    expect(linked.length, 'sample goals linked to KPIs').toBeGreaterThan(0);
    for (const g of linked) expect(kpiDefinition(g.kpiCode!)?.nameAr, `goal ${g.title}`).toBe(g.kpiNameAr);
    // A Sales manager links a team member's goal to a Sales KPI; an unknown code is refused.
    const reem = (await Employee.findOne({ workEmail: 'reem@eayni.local' }))!;
    const sales = kpis.find((k) => k.code.startsWith('sales.'))!;
    const goal = await sendTo(t.sultan, '/hr/performance/goals', { employeeId: String(reem._id), title: 'هدف مرتبط بمؤشر المبيعات', weightBp: 1000, kpiCode: sales.code });
    expect(goal.status, JSON.stringify(goal.body)).toBe(201);
    expect(goal.body.kpiNameAr).toBe(sales.nameAr);
    expect((await sendTo(t.sultan, '/hr/performance/goals', { employeeId: String(reem._id), title: 'هدف بمؤشر غير معروف', weightBp: 1000, kpiCode: 'sales.nope' })).status).toBe(400);
    // The link shows on the employee's own screen and in the HR export.
    expect((await get(t.reem, '/hr/performance/me')).body.goals.some((g: { kpiCode?: string }) => g.kpiCode === sales.code)).toBe(true);
    const exp = await sendTo(hr, '/export', { resource: 'hr.goals', fields: ['fullNameAr', 'title', 'kpiNameAr'], filters: { employeeIds: [String(reem._id)] }, format: 'preview' });
    expect(exp.body.rows.some((r: string[]) => r[2] === sales.nameAr)).toBe(true);
  }, 600_000);

  it('tasks, calendar and notifications: HR records reach «مهامي», the shared calendar and the notification center of the right people', async () => {
    await seeded();
    // Training [HR §3.8]: each nominated participant has a task linked to the course and sees the course on the calendar.
    const course = (await Training.findOne({ deletedAt: null, state: { $in: ['planned', 'open'] }, startAt: { $gt: new Date() } }).lean()) ?? (await Training.findOne({ deletedAt: null, startAt: { $gt: new Date() } }).lean());
    expect(course, 'an upcoming sample course').toBeTruthy();
    const parts = await TrainingParticipant.find({ trainingId: course!._id }).lean();
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) {
      const e = (await Employee.findById(p.employeeId).lean())!;
      const token = await loginAs(e.workEmail!, SAMPLE_PASSWORD);
      const mine = await get(token, '/tasks?mine=1');
      expect(mine.status).toBe(200);
      expect(mine.body.items.some((x: { source?: { type?: string; id?: string } }) => x.source?.type === 'training' && x.source.id === String(course!._id)), `${e.workEmail} has the training task`).toBe(true);
      const from = new Date(course!.startAt.getTime() - 86_400_000).toISOString();
      const to = new Date(course!.endAt.getTime() + 86_400_000).toISOString();
      const cal = await get(token, `/calendar/events?from=${from}&to=${to}`);
      expect(cal.status, JSON.stringify(cal.body)).toBe(200);
      expect(cal.body.items.some((ev: { title: string }) => ev.title.includes(course!.title)), `${e.workEmail} sees the course on the calendar`).toBe(true);
      expect(await Notification.countDocuments({ userId: e.userId, type: 'training.nominated' })).toBeGreaterThan(0);
    }
    // Recruitment [HR §3.2]: interviews are calendar events of the interviewers.
    expect(await CalendarEvent.countDocuments({ type: 'interview' })).toBeGreaterThan(0);
    // Every task HR created points at a record (source type + id), so «مهامي» can open it.
    const hrTasks = await Task.find({ 'source.type': { $in: ['training', 'offboarding', 'appraisal', 'improvement_plan', 'discipline', 'recruitment', 'interview', 'hr_request'] } }).lean();
    expect(hrTasks.length).toBeGreaterThan(0);
    for (const x of hrTasks) expect(x.source?.id, `task ${x.title}`).toBeTruthy();
    // Every notification the sample flows produced is of a registered type, addressed to a live user, with an in-app link.
    const types = await Notification.distinct('type');
    for (const ty of types) expect(NOTIFICATION_TYPES as readonly string[]).toContain(ty);
    const hrTypes = types.filter((x) => /^(hr_request|request|attendance|leave|payroll|payslip|goal|appraisal|training|discipline|recruitment|offer|offboarding|contract|probation|document|employee|secondment)/.test(x));
    expect(hrTypes.length).toBeGreaterThan(10);
    const noLink = await Notification.find({ type: { $in: hrTypes }, link: { $in: [null, ''] } }).select('type').lean();
    expect([...new Set(noLink.map((n) => n.type))]).toEqual([]);
    const orphan = await Notification.countDocuments({ userId: { $nin: await User.find().distinct<'_id', Types.ObjectId>('_id') } });
    expect(orphan).toBe(0);
  }, 600_000);
});
