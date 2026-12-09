import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  CONTRACT_TYPE_AR,
  EMPLOYEE_STATUS_AR,
  EMPLOYMENT_TYPE_AR,
  GENDER_AR,
  IDENTITY_TYPE_AR,
  OPS_BOOKING_STATE_AR,
  OPS_RECEIPT_SOURCES,
  OPS_VEHICLE_STATUS_AR,
  REPORT_STATE_AR,
  TARGET_UNIT_AR,
  TARGET_UNITS,
  govTaskInputSchema,
} from '@eayni/shared';
import { Position } from '../../core/org/model';
import { encrypt } from '../../core/auth/crypto';
import { auth, testApp } from '../../test/helpers';
import { Employee } from '../hr/model';
import { dayFromToday, english, govApi as api, govSetup, messagesOf, type GovFx } from '../../test/govFixtures';
import { hubLabelsFor, labelCells } from './hubLabels';

/**
 * The owner's second walk of Governance, 2026-12-09 [GOV §1.3, §1.10, §2, §3; DECISIONS §34]: the job title on «الاطلاع
 * على الموظفين» (point 1), the departments' Arabic instead of codes in the hub's reports (point 2), a required day that
 * is empty says «مطلوب» (point 3), and Finance's reports read by Governance as the executive reads them. Points 4 and 5
 * are the web's (`apps/web/src/test/gov-walk2.test.ts`); point 6 is in `gov-g3.test.ts`; the sweep of every report over
 * the full sample set is in `seed.test.ts`. Every name and number here is invented.
 */
const web = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../web/src/locales/ar/common.json', import.meta.url)), 'utf8'));

async function salesEmployee(fx: GovFx, titleAr: string) {
  const position = await Position.create({ code: `GOV-P-${Date.now() % 100000}`, titleAr, departmentId: fx.dept.sales._id });
  return Employee.create({
    employeeNumber: 'GOV-W2-1',
    userId: fx.u.reem._id,
    firstNameAr: 'موظفة',
    lastNameAr: 'تجريبية',
    fullNameAr: 'موظفة تجريبية',
    gender: 'female',
    nationality: 'سعودي',
    identity: { type: 'national_id', numberEnc: encrypt('1000000099') },
    workEmail: 'reem@eayni.local',
    employmentType: 'full_time',
    departmentId: fx.dept.sales._id,
    positionId: position._id,
    hireDate: new Date('2024-01-01'),
  });
}
const binary = (res: request.Response, cb: (e: Error | null, b: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('GOV walk 2 — point 1: «الاطلاع على الموظفين» shows the job title HR shows', () => {
  it('the title comes from HR\'s read function and equals «المسمى الوظيفي» of HR\'s «الموظفون» report', async () => {
    const fx = await govSetup();
    await salesEmployee(fx, 'أخصائية مبيعات');
    const list = await api(fx.t.ziad).get(`/governance/employees?departmentId=${fx.dept.sales._id}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.items[0]).toMatchObject({ fullNameAr: 'موظفة تجريبية', positionAr: 'أخصائية مبيعات' });
    const report = await api(fx.t.ziad).post('/governance/reports/employees', { format: 'preview', fields: ['fullNameAr', 'positionName'], filters: {} });
    expect(report.body.rows).toContainEqual(['موظفة تجريبية', 'أخصائية مبيعات']);
  });
});

describe('GOV walk 2 — point 2: the hub\'s reports in the departments\' own Arabic', () => {
  it('HR\'s «الموظفون» shows ذكر/أنثى, دوام كامل and على رأس العمل in the preview, Excel and PDF — never the code', async () => {
    const fx = await govSetup();
    await salesEmployee(fx, 'أخصائية مبيعات');
    const fields = ['fullNameAr', 'gender', 'employmentType', 'status'];
    const preview = await api(fx.t.ziad).post('/governance/reports/employees', { format: 'preview', fields, filters: {} });
    expect(preview.body.rows).toContainEqual(['موظفة تجريبية', 'أنثى', 'دوام كامل', 'على رأس العمل']);
    const xlsx = await request(testApp()).post('/api/v1/governance/reports/employees').set(auth(fx.t.ziad)).send({ format: 'xlsx', fields, filters: {} }).buffer(true).parse(binary);
    expect(xlsx.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as never);
    const cells = wb.worksheets[0].getSheetValues().flat().map(String);
    for (const v of ['أنثى', 'دوام كامل', 'على رأس العمل']) expect(cells).toContain(v);
    for (const code of ['female', 'full_time', 'active']) expect(cells).not.toContain(code);
    const pdf = await api(fx.t.ziad).post('/governance/reports/employees', { format: 'pdf', fields, filters: {} });
    expect(pdf.text).toContain('<td>أنثى</td>');
    expect(pdf.text).not.toMatch(/<td>(female|full_time|active)<\/td>/);
  });

  it('every code of the departments\' lists has its label; a value with none (a number, a name) is left as it is', async () => {
    const emp = await hubLabelsFor('employees');
    for (const [k, v] of Object.entries(GENDER_AR)) expect(emp.gender[k]).toBe(v);
    for (const [k, v] of Object.entries(EMPLOYMENT_TYPE_AR)) expect(emp.employmentType[k]).toBe(v);
    for (const [k, v] of Object.entries(EMPLOYEE_STATUS_AR)) expect(emp.status[k]).toBe(v);
    for (const [k, v] of Object.entries(CONTRACT_TYPE_AR)) expect(emp.contractType[k]).toBe(v);
    const weights = await hubLabelsFor('ops.report.weights');
    for (const s of OPS_RECEIPT_SOURCES) expect(weights.source[s]).toMatch(/[؀-ۿ]/);
    const vehicles = await hubLabelsFor('ops.report.vehicles');
    expect(vehicles.status.available).toBe(OPS_VEHICLE_STATUS_AR.available);
    expect(vehicles.booking.booked).toBe(OPS_BOOKING_STATE_AR.booked);
    expect((await hubLabelsFor('ops.report.requests')).state.closed).toBe('مغلق');
    // Lists a department edits come from its current setting.
    const applicants = await hubLabelsFor('hr.applicants');
    expect(applicants.source.jadarat).toBe('جدارات');
    expect(applicants.rejectionReason.experience).toBeTruthy();
    expect((await hubLabelsFor('employee_reports')).state.reviewed).toBe('تمت المراجعة');
    expect((await hubLabelsFor('hr.documents_expiring')).titleAr.iqama).toBe('إقامة');
    expect(labelCells([['female', 'CTR-2026-00001', 7]], [{ key: 'gender' }, { key: 'titleAr' }, { key: 'n' }], { gender: GENDER_AR, titleAr: IDENTITY_TYPE_AR })).toEqual([['أنثى', 'CTR-2026-00001', 7]]);
  });

  it('the labels are the ones HR\'s and the targets\' screens show (the web locale)', () => {
    expect(GENDER_AR).toEqual(web.hr.genders);
    expect(REPORT_STATE_AR).toEqual(web.reports.states);
    for (const [k, v] of Object.entries(EMPLOYMENT_TYPE_AR)) expect(web.hr.employmentTypes[k], k).toBe(v);
    for (const [k, v] of Object.entries(CONTRACT_TYPE_AR)) expect(web.hr.contractTypes[k], k).toBe(v);
    for (const [k, v] of Object.entries(IDENTITY_TYPE_AR)) expect(web.hr.identityTypes[k], k).toBe(v);
    for (const [k, v] of Object.entries(EMPLOYEE_STATUS_AR)) expect(web.hr.status[k], k).toBe(v);
    // A count shows bare on the screen; the report column says «عدد» (the screen's hint, without its brackets).
    for (const u of TARGET_UNITS) expect(TARGET_UNIT_AR[u], u).toBe(web.gov.targets.units[u] || web.gov.targets.unitHint[u].replace(/[()]/g, ''));
  });

  it('«المستهدفات ونسب الإنجاز والفجوات» shows riyals and the unit in Arabic, as «المستهدفات» does', async () => {
    const fx = await govSetup();
    const made = await api(fx.t.ziad).post('/governance/targets', { year: 2026, periodKind: 'monthly', period: '2026-12', departmentId: String(fx.dept.sales._id), measure: 'finance.revenue', minValue: 12_000_000 });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const out = await api(fx.t.ziad).post('/governance/reports/gov.targets', { format: 'preview', fields: ['number', 'minValue', 'maxValue', 'unit'], filters: {} });
    expect(out.body.rows).toContainEqual([made.body.number, 120_000, '', 'ر.س']);
  });
});

describe('GOV walk 2 — Finance\'s reports in the hub, as the executive reads them [GOV §2; DECISIONS §34]', () => {
  it('a Governance member and the Governance manager read every department\'s Finance reports; nothing is refused', async () => {
    const fx = await govSetup();
    for (const who of ['ziad', 'bassam'] as const) {
      for (const r of ['fin.report.expenses', 'fin.report.revenue', 'fin.report.ageing', 'fin.report.departments']) {
        const out = await api(fx.t[who]).post(`/governance/reports/${r}`, { format: 'preview', filters: {} });
        expect(out.status, `${who} ${r} ${JSON.stringify(out.body)}`).toBe(200);
      }
    }
    // The export route itself is unchanged: a Governance member holds no Finance export.
    expect((await api(fx.t.ziad).post('/export', { format: 'preview', resource: 'fin.report.expenses', fields: ['number'], filters: {} })).status).toBe(403);
  });
});

describe('GOV walk 2 — point 3: an empty required day says «مطلوب»', () => {
  it('«تاريخ التسليم» and «موعد المعالجة» empty or missing: «… مطلوب»; typed in another shape: «… بصيغة سنة-شهر-يوم»', async () => {
    const fx = await govSetup();
    for (const dueDate of ['', undefined, null]) {
      const res = await api(fx.t.ziad).post('/governance/tasks', { title: 'مهمة تجريبية', departmentId: String(fx.dept.sales._id), assigneeUserIds: [String(fx.u.reem._id)], details: 'تفاصيل تجريبية', priority: 'normal', dueDate });
      expect(res.status).toBe(400);
      const msgs = messagesOf(res.body);
      expect(msgs, String(dueDate)).toContain('تاريخ التسليم مطلوب');
      expect(msgs.filter((m) => m.includes('سنة-شهر-يوم'))).toEqual([]);
      expect(msgs.filter(english)).toEqual([]);
    }
    const shape = await api(fx.t.ziad).post('/governance/tasks', { title: 'مهمة تجريبية', departmentId: String(fx.dept.sales._id), assigneeUserIds: [String(fx.u.reem._id)], details: 'تفاصيل تجريبية', priority: 'normal', dueDate: '9/12/2026' });
    expect(messagesOf(shape.body)).toContain('تاريخ التسليم بصيغة سنة-شهر-يوم');
    expect(messagesOf(shape.body)).not.toContain('تاريخ التسليم مطلوب');
    // One message per field: the shared schema the web checks with says the same.
    const issues = govTaskInputSchema.safeParse({ dueDate: '' });
    expect(issues.success ? [] : issues.error.issues.filter((i) => i.path[0] === 'dueDate').map((i) => i.message)).toEqual(['تاريخ التسليم مطلوب']);
    const note = await api(fx.t.ziad).post('/governance/notes', { departmentId: String(fx.dept.sales._id), kind: 'administrative', title: 'ملاحظة تجريبية', description: 'وصف تجريبي للملاحظة' });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    const action = await api(fx.t.ziad).post(`/governance/notes/${note.body._id}/actions`, { responsibleUserId: String(fx.u.reem._id), required: 'إجراء تجريبي', deadline: '' });
    expect(messagesOf(action.body)).toContain('موعد المعالجة مطلوب');
    expect(dayFromToday(1)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('GOV approval, point 1 — the banner names the first field; every field keeps its own message', () => {
  it('an empty task is headed «عنوان المهمة مطلوب», and the title\'s message is the first on its field', async () => {
    const fx = await govSetup();
    const res = await api(fx.t.ziad).post('/governance/tasks', {});
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('عنوان المهمة مطلوب');
    expect(res.body.error.details[0]).toEqual({ path: 'title', message: 'عنوان المهمة مطلوب' });
    expect(new Set(res.body.error.details.map((d: { path: string }) => d.path)).size).toBeGreaterThan(3);
  });
});
