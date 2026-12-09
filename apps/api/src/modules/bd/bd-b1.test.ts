import { describe, expect, it } from 'vitest';
import { BD_READ_MAP, BD_READ_RESOURCES, BD_TILES, DEFAULT_LEGAL_SENDER_DEPARTMENT_CODES, DEPARTMENT_CODES, DEPARTMENT_NAMES_AR, LEGAL_DEMO_DEPARTMENTS_AR, TICKET_TARGET_CODES } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { listExportResources } from '../../core/export/service';
import { GOV_HUB_READER } from '../governance/hub.service';
import { BD_HUB_READER, bdPayField } from './door';
import { bdApi as api, bdSetup, english, messagesOf } from '../../test/bdFixtures';

/**
 * Business Development b1 [BD §1, §1.1, §1.7, §2; answers b, c, f; DECISIONS §35 Q2, Q3, Q36]: the department joins the
 * official ones with the code Legal's seed always used, its roles come with membership, the menu draws the PDF's twelve
 * tiles, and the door reads only what §2 lists — personal data, salaries, payroll and Legal's requests left out — while
 * Governance's own door stays as it was. Every name and text here is invented.
 */
describe('BD b1 — one department, the code Legal already used [BD; DECISIONS §35]', () => {
  it('business_development is an official department once, named «تطوير الأعمال»; Legal keeps sending from it; it receives no tickets', () => {
    expect(DEPARTMENT_CODES.filter((c) => c === 'business_development')).toHaveLength(1);
    expect(DEPARTMENT_NAMES_AR.business_development).toBe('تطوير الأعمال');
    expect(LEGAL_DEMO_DEPARTMENTS_AR.business_development).toBe(DEPARTMENT_NAMES_AR.business_development);
    expect(DEFAULT_LEGAL_SENDER_DEPARTMENT_CODES).toContain('business_development');
    expect(TICKET_TARGET_CODES).not.toContain('business_development');
  });

  it('membership makes «موظف تطوير الأعمال», management «مدير تطوير الأعمال»; the executive reads; anyone else is told where his work is', async () => {
    const fx = await bdSetup();
    expect((await api(fx.t.raghad).get('/bd/meta')).body).toMatchObject({ member: true, manager: false, reader: true, door: true });
    expect((await api(fx.t.nawaf).get('/bd/meta')).body).toMatchObject({ member: true, manager: true, reader: true, door: true });
    expect((await api(fx.t.ceo).get('/bd/meta')).body).toMatchObject({ member: false, executive: true, reader: true, door: false });
    const reem = (await api(fx.t.reem).get('/bd/meta')).body;
    expect(reem).toMatchObject({ member: false, reader: false, door: false });
    expect(reem.noPlaceAr).toMatch(/مهامي/);
  });

  it('«القائمة» [BD §1.7]: the twelve tiles in the PDF\'s order, each with its title and caption', async () => {
    const fx = await bdSetup();
    const tiles = (await api(fx.t.raghad).get('/bd/meta')).body.tiles as { key: string; titleAr: string; captionAr: string; ready: boolean }[];
    expect(tiles.map((x) => x.titleAr)).toEqual(['لوحة الأداء', 'المستهدفات', 'الخطط التشغيلية', 'المشاريع', 'التحليل والتقارير', 'إدارة المهام', 'فرص التطوير', 'المخاطر والتحديات', 'الفرص والشراكات', 'الشؤون القانونية', 'الإشعارات', 'الأرشيف']);
    expect(tiles.map((x) => x.captionAr)).toEqual(BD_TILES.map((x) => x.captionAr));
    // The legal tile opens Legal's own sender screens (answer b); the executive is no sender.
    expect(tiles.find((x) => x.key === 'legal')?.ready).toBe(true);
    const ceoTiles = (await api(fx.t.ceo).get('/bd/meta')).body.tiles as { key: string; ready: boolean }[];
    expect(ceoTiles.find((x) => x.key === 'legal')?.ready).toBe(false);
  });
});

describe('BD b1 — the door is BD\'s own, checked before anything is read [BD §1.1; plan §15.2]', () => {
  it('another department, its manager, the executive and the system admin are refused on every door route, before the body', async () => {
    const fx = await bdSetup();
    for (const who of ['reem', 'sultan', 'ceo', 'admin', 'ziad'] as const) {
      for (const path of ['/bd/departments', '/bd/departments/sales', '/bd/employees', '/bd/reports']) {
        const res = await api(fx.t[who]).get(path);
        expect(res.status, `${who} ${path}`).toBe(403);
        expect(res.body.error.message, `${who} ${path}`).toMatch(/لقسم تطوير الأعمال فقط/);
      }
      const run = await api(fx.t[who]).post('/bd/reports/sales.report.customers', { format: 'bogus' });
      expect(run.status, who).toBe(403);
    }
  });

  it('a refused report run says why in Arabic only, whatever the body', async () => {
    const fx = await bdSetup();
    for (const body of [{ format: 'bogus' }, { fields: 'x' }, { limit: -1 }]) {
      const res = await api(fx.t.raghad).post('/bd/reports/sales.report.customers', body);
      expect(res.status).toBe(400);
      expect(messagesOf(res.body).filter(english)).toEqual([]);
    }
  });
});

describe('BD b1 — only what §2 lists, without personal data or salaries [BD §2; answers b, c; Q2, Q3]', () => {
  it('the map names only registered reports, and the door lists exactly them — never Legal, the accounts or payroll', async () => {
    const fx = await bdSetup();
    const registered = new Set(listExportResources().map((r) => r.resource));
    expect([...BD_READ_RESOURCES].filter((r) => !registered.has(r))).toEqual([]);
    const listed = ((await api(fx.t.raghad).get('/bd/reports')).body.items as { resource: string; departmentCode: string }[]).map((r) => r.resource);
    expect(listed.sort()).toEqual([...BD_READ_RESOURCES].sort());
    expect(listed.filter((r) => r.startsWith('legal.') || r === 'users' || /payroll|payslip|settlement/.test(r))).toEqual([]);
    // Each §2 row of the PDF is a row of the map, in its order.
    expect(BD_READ_MAP.map((r) => r.departmentCode)).toEqual(['sales', 'marketing', 'ops', 'finance', 'sustainability', 'hr', 'cs', 'it', 'procurement', 'governance', 'legal']);
  });

  it('a report off the map is refused with the reason; Governance still reads it through its own door (salaries are Governance\'s, Q22)', async () => {
    const fx = await bdSetup();
    const res = await api(fx.t.raghad).post('/bd/reports/hr.payroll_register', {});
    expect(res.status).toBe(404);
    expect(res.body.error.message).toMatch(/دون الرواتب/);
    expect(GOV_HUB_READER.excluded('hr.payroll_register')).toBe(false);
    expect(BD_HUB_READER.excluded('hr.payroll_register')).toBe(true);
    expect((await api(fx.t.raghad).post('/bd/reports/legal.report.requests', {})).status).toBe(404);
  });

  it('every pay column and every personal column is left out by key; business figures stay', () => {
    for (const key of ['basicSalaryHalalas', 'housingAllowance', 'netPay', 'deductions', 'payslipNumber', 'overtimePayHalalas', 'advanceHalalas', 'settlementAmount'])
      expect(bdPayField(key), key).toBe(true);
    for (const key of ['phone', 'mobile', 'email', 'nationalAddress', 'iban', 'identityNumber']) expect(BD_HUB_READER.personal('sales.report.customers', key), key).toBe(true);
    for (const key of ['revenue', 'expectedValue', 'total', 'approvedHalalas', 'nameAr', 'stage', 'endDate']) expect(BD_HUB_READER.personal('sales.report.customers', key), key).toBe(false);
  });

  it('a run is read-only, keeps no personal column even when asked by name, and is audited as `bd.hub`', async () => {
    const fx = await bdSetup();
    const items = (await api(fx.t.raghad).get('/bd/reports?department=sales')).body.items as { resource: string; fields: { key: string }[]; omitted: number }[];
    const customers = items.find((r) => r.resource === 'sales.report.customers')!;
    expect(customers.fields.map((f) => f.key)).not.toContain('phone');
    expect(customers.fields.map((f) => f.key)).not.toContain('email');
    expect(customers.omitted).toBeGreaterThanOrEqual(2);
    const asked = await api(fx.t.raghad).post('/bd/reports/sales.report.customers', { fields: ['nameAr', 'phone'] });
    expect(asked.status).toBe(400);
    expect(asked.body.error.message).toMatch(/المحجوبة عن تطوير الأعمال/);
    const run = await api(fx.t.raghad).post('/bd/reports/sales.report.contracts', {});
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    expect(run.body.columns.map((c: { key: string }) => c.key)).toEqual(expect.arrayContaining(['number', 'customer', 'endDate', 'state']));
    expect(await AuditLog.countDocuments({ resource: 'bd.hub', action: 'view' })).toBeGreaterThanOrEqual(1);
    expect(await AuditLog.countDocuments({ resource: 'governance.hub' })).toBe(0);
  });

  it('the departments and the employees: facts and what §2 lets BD read — no salary, mobile or address', async () => {
    const fx = await bdSetup();
    const list = (await api(fx.t.raghad).get('/bd/departments')).body.items as { code: string; dataAr: string | null; reports: number }[];
    expect(list.find((d) => d.code === 'sales')).toMatchObject({ dataAr: 'الإيرادات، المستهدفات، العقود، العملاء، الفرص البيعية' });
    const legal = await api(fx.t.raghad).get('/bd/departments/governance');
    expect(legal.status).toBe(200);
    const emp = await api(fx.t.nawaf).get('/bd/employees');
    expect(emp.status).toBe(200);
    const keys = new Set((emp.body.items as Record<string, unknown>[]).flatMap((r) => Object.keys(r)));
    for (const k of keys) expect(/salary|mobile|phone|address|iban|identity|allowance/i.test(k), k).toBe(false);
    expect(await AuditLog.countDocuments({ resource: 'bd.employees' })).toBe(1);
  });

  it('BD\'s roles open no other module: the module screens keep refusing a BD member (answer f)', async () => {
    const fx = await bdSetup();
    for (const path of ['/crm/customers', '/hr/payroll', '/finance/requests', '/sales/contracts', '/governance/dashboard']) {
      const res = await api(fx.t.raghad).get(path);
      expect([403, 404], path).toContain(res.status);
    }
  });
});
