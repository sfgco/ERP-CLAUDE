import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { testApp } from '../../test/helpers';
import { govApi as api, govSetup, type GovFx } from '../../test/govFixtures';
import { AuditLog } from '../audit/model';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR, type Actor } from '../http/context';
import { CodingClassification, DocumentCode, DocumentCodeEvent } from './model';
import { cancelCode, ensureCodingRegistry, issueCode } from './service';

/**
 * «سجل الترميز» and «الترميز» over HTTP [the owner's request for NUM1; DECISIONS §47 C1, C8–C11]: who reads which numbers,
 * that no route issues or edits a number, the registry screen and its editors, the export. People from the Governance
 * fixtures: bassam (Governance manager), ziad (Governance staff), sultan (Sales manager), reem (Sales staff), rashed
 * (Operations staff), ceo (executive), admin (system admin). Every name and text is invented.
 */
const AT = new Date('2026-06-01T09:00:00Z');

async function setup() {
  await Promise.all([DocumentCode.init(), DocumentCodeEvent.init(), CodingClassification.init()]);
  await ensureCodingRegistry();
  const fx = await govSetup();
  const actor: Actor = {
    userId: String(fx.u.bassam._id),
    email: fx.u.bassam.email,
    roleCodes: ['gov_manager'],
  };
  let n = 0;
  const issue = (dept: { _id: unknown }, over: Record<string, unknown> = {}) => {
    n += 1;
    return issueCode(
      {
        classification: 'CTR-SRV',
        documentType: 'test.contract',
        documentId: `doc-${n}`,
        title: `عقد صيانة المكيّفات ${n}`,
        departmentId: String(dept._id),
        link: `/governance/letters/doc-${n}`,
        ...over,
      },
      actor,
      null,
      AT,
    );
  };
  // Issued in this order: the tests read the serials (gov1 001, sales1 002, ops1 003).
  const gov1 = (await issue(fx.dept.governance)).code;
  const gov2 = (await issue(fx.dept.governance, { classification: 'MIN-MTG', title: 'محضر اجتماع تجريبي' }))
    .code;
  const sales1 = await issue(fx.dept.sales);
  const codes = {
    gov1,
    gov2,
    sales1: sales1.code,
    sales2: (await issue(fx.dept.sales, { classification: 'QTN-GEN', title: 'عرض سعر تجريبي' })).code,
    ops1: (await issue(fx.dept.ops)).code,
  };
  await cancelCode(sales1, 'ألغي العقد بطلب العميل', actor, null, AT);
  return { ...fx, actor, codes, issue };
}
type Fx = GovFx & Awaited<ReturnType<typeof setup>>;
const list = (fx: Fx, who: keyof GovFx['t'], qs = '') => api(fx.t[who]).get(`/coding/register${qs}`);

type Row = {
  code: string;
  restricted: boolean;
  title: string;
  link: string | null;
  departmentNameAr: string;
};
const rowsOf = (body: { items: Row[] }) => new Map(body.items.map((r) => [r.code, r]));

describe('NUM1 — who reads «سجل الترميز» [DECISIONS §47 C10, widened by §52 ز]', () => {
  it('Governance and the executive read every number in full; a department manager every number, his department’s in full; a department’s staff every number, restricted; an account with no department is refused', async () => {
    const fx = await setup();
    // `test.contract` has no open check registered: no row has a link for anyone (fail closed — core/coding/access.ts).
    for (const who of ['bassam', 'ziad', 'ceo'] as const) {
      const res = await list(fx, who);
      expect(res.status, who).toBe(200);
      expect(res.body.total, who).toBe(5);
      for (const r of res.body.items as Row[])
        expect([r.restricted, r.link, !!r.title], who).toEqual([false, null, true]);
    }
    // §52 ز: the department manager reads the whole register; his department's numbers keep their content (C10).
    const sultan = await list(fx, 'sultan');
    expect(sultan.status).toBe(200);
    expect(sultan.body.total).toBe(5);
    for (const r of sultan.body.items as Row[])
      expect(r.restricted, r.code).toBe(r.departmentNameAr !== 'المبيعات');
    expect(rowsOf(sultan.body).get(fx.codes.sales2)).toMatchObject({
      title: 'عرض سعر تجريبي',
      restricted: false,
    });
    expect(rowsOf(sultan.body).get(fx.codes.gov2)).toMatchObject({ title: '', restricted: true, link: null });
    // Another department's number: its code, type, department, date and state only.
    const other = await api(fx.t.sultan).get(`/coding/register/${fx.codes.gov1}`);
    expect(other.status).toBe(200);
    expect(other.body).toMatchObject({ restricted: true, title: '', departmentNameAr: 'الحوكمة والرقابة' });
    expect((await list(fx, 'sultan', `?departmentId=${fx.dept.governance._id}`)).body.total).toBe(2);
    const own = await api(fx.t.sultan).get(`/coding/register/${fx.codes.sales1}`);
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject({
      code: fx.codes.sales1,
      state: 'cancelled',
      stateAr: 'ملغي',
      cancelReason: 'ألغي العقد بطلب العميل',
      typeAr: 'العقود',
      classificationAr: 'خدمات',
      departmentNameAr: 'المبيعات',
      restricted: false,
      link: null,
    });
    expect(own.body.events.map((e: { type: string }) => e.type)).toEqual(['issued', 'cancelled']);
    // A department's staff read every number (§52 ز), none of whose documents they may open here: all restricted.
    for (const who of ['reem', 'rashed'] as const) {
      const res = await list(fx, who);
      expect(res.status, who).toBe(200);
      expect(res.body.total, who).toBe(5);
      expect(
        (res.body.items as Row[]).every((r) => r.restricted && !r.title && !r.link),
        who,
      ).toBe(true);
      expect((await api(fx.t[who]).get(`/coding/register/${fx.codes.gov1}`)).status, who).toBe(200);
    }
    // The system admin of the fixtures has no department: refused, as C10 refused him.
    expect((await list(fx, 'admin')).status).toBe(403);
    expect((await api(fx.t.admin).get(`/coding/register/${fx.codes.gov1}`)).status).toBe(403);
    expect((await request(testApp()).get('/api/v1/coding/register')).status).toBe(401);
  });

  it('searches by number, by title (Arabic normalized), by sender, classification, type, state and issue dates', async () => {
    const fx = await setup();
    const total = async (qs: string) => (await list(fx, 'bassam', qs)).body.total as number;
    expect(await total(`?q=${encodeURIComponent(fx.codes.gov2)}`)).toBe(1);
    expect(await total('?q=ctr-srv-2026')).toBe(3);
    expect(await total(`?q=${encodeURIComponent('عقد صيانه المكيفات')}`)).toBe(3);
    expect(await total('?classification=MIN-MTG')).toBe(1);
    expect(await total('?type=QTN')).toBe(1);
    expect(await total('?state=cancelled')).toBe(1);
    expect(await total('?state=approved')).toBe(4);
    expect(await total(`?departmentId=${fx.dept.ops._id}`)).toBe(1);
    expect(await total('?from=2026-06-01&to=2026-06-01')).toBe(5);
    expect(await total('?from=2026-06-02')).toBe(0);
    expect(await total('?to=2026-05-31')).toBe(0);
    expect((await list(fx, 'bassam', '?state=bogus')).status).toBe(400);
    expect((await list(fx, 'bassam', '?from=2026-13-01')).status).toBe(400);
    const page = await list(fx, 'bassam', '?limit=2&page=2');
    expect(page.body).toMatchObject({ total: 5, page: 2, limit: 2 });
    expect(page.body.items).toHaveLength(2);
  });

  it('the menu’s answer: who reads the register, in which reach, and who manages the registry', async () => {
    const fx = await setup();
    const meta = async (who: keyof GovFx['t']) => (await api(fx.t[who]).get('/coding/meta')).body;
    expect(await meta('bassam')).toMatchObject({
      register: true,
      scope: 'all',
      details: 'all',
      registry: true,
      editor: true,
    });
    for (const who of ['ziad', 'ceo'] as const)
      expect(await meta(who), who).toMatchObject({
        register: true,
        scope: 'all',
        details: 'all',
        registry: true,
        editor: false,
      });
    // §52 ز: the manager and the staff read every row; the manager reads his department's in full; neither reads «الترميز».
    const every = [fx.dept.governance, fx.dept.sales, fx.dept.ops].map((d) => String(d._id)).sort();
    const sultan = await meta('sultan');
    expect(sultan).toMatchObject({
      register: true,
      scope: 'all',
      details: 'department',
      registry: false,
      editor: false,
    });
    expect(sultan.departments.map((d: { id: string }) => d.id).sort()).toEqual(every);
    const reem = await meta('reem');
    expect(reem).toMatchObject({
      register: true,
      scope: 'all',
      details: null,
      registry: false,
      editor: false,
    });
    expect(reem.departments.map((d: { id: string }) => d.id).sort()).toEqual(every);
    expect(reem.classifications).toHaveLength(26);
    expect(await meta('admin')).toMatchObject({
      register: false,
      details: null,
      registry: false,
      editor: false,
      departments: [],
      classifications: [],
    });
    expect((await meta('bassam')).classifications).toHaveLength(26);
  });
});

describe('NUM1 — no route issues or edits a number [POL-ADM-001 controls 1, 2, 4]', () => {
  it('every write on the register is refused for everyone, the Governance manager and the executive included', async () => {
    const fx = await setup();
    const code = fx.codes.gov1;
    for (const who of ['bassam', 'ziad', 'ceo', 'sultan', 'admin', 'reem'] as const) {
      const a = api(fx.t[who]);
      const manual = await a.post('/coding/register', {
        code: 'CTR-SRV-2026-050',
        classification: 'CTR-SRV',
        title: 'رقم يدوي',
      });
      expect(manual.status, who).toBe(405);
      expect(manual.body.error.code).toBe('manual_number_forbidden');
      expect((await a.patch(`/coding/register/${code}`, { code: 'CTR-SRV-2026-099' })).status, who).toBe(405);
      expect(
        (await a.put(`/coding/register/${code}`, { code: 'CTR-SRV-2026-099', title: 'تعديل' })).status,
        who,
      ).toBe(405);
      expect((await a.patch(`/coding/register/${code}`, { state: 'cancelled' })).status, who).toBe(405);
      expect((await a.del(`/coding/register/${code}`)).status, who).toBe(405);
      expect((await a.post(`/coding/register/${code}/cancel`, { reason: 'سبب' })).status, who).toBe(405);
      expect((await a.post('/coding/issue', { classification: 'CTR-SRV' })).status, who).toBe(405);
    }
    expect(
      (await request(testApp()).patch(`/api/v1/coding/register/${code}`).send({ code: 'X' })).status,
    ).toBe(401);
    expect(await DocumentCode.findOne({ code }).lean()).toMatchObject({ code, state: 'approved', seq: 1 });
    expect(await DocumentCode.countDocuments()).toBe(5);
  });
});

describe('NUM1 — the registry screen «الترميز» [DECISIONS §47 C1, C8, C9]', () => {
  it('Governance and the executive read it, its manager manages it; a department manager, staff and the system admin are refused', async () => {
    const fx = await setup();
    const bassam = await api(fx.t.bassam).get('/coding/registry');
    expect(bassam.status).toBe(200);
    expect(bassam.body.canEdit).toBe(true);
    expect(bassam.body.items).toHaveLength(26);
    const srv = bassam.body.items.find((r: { code: string }) => r.code === 'CTR-SRV');
    expect(srv).toMatchObject({ seeded: true, active: true, used: 3, renamable: false, groupAr: 'العقود' });
    expect(bassam.body.items.find((r: { code: string }) => r.code === 'CTR-MNT')).toMatchObject({
      used: 0,
      renamable: false,
    });
    for (const who of ['ziad', 'ceo'] as const) {
      const res = await api(fx.t[who]).get('/coding/registry');
      expect(res.status, who).toBe(200);
      expect(res.body.canEdit, who).toBe(false);
    }
    const add = { type: 'CTR', classification: 'ENV', nameAr: 'بيئي', nameEn: 'Environmental Contracts' };
    for (const who of ['sultan', 'reem', 'admin'] as const)
      expect((await api(fx.t[who]).get('/coding/registry')).status, who).toBe(403);
    // 403 before any validation.
    for (const who of ['ziad', 'ceo', 'sultan', 'reem', 'admin'] as const) {
      expect((await api(fx.t[who]).post('/coding/registry', add)).status, who).toBe(403);
      expect((await api(fx.t[who]).post('/coding/registry', { bogus: true })).status, who).toBe(403);
      expect((await api(fx.t[who]).post('/coding/registry/CTR-SRV/deactivate', {})).status, who).toBe(403);
      expect((await api(fx.t[who]).post('/coding/registry/CTR-SRV/activate', {})).status, who).toBe(403);
      expect((await api(fx.t[who]).patch('/coding/registry/CTR-SRV', { nameAr: 'اسم' })).status, who).toBe(
        403,
      );
      expect(
        (await api(fx.t[who]).put('/coding/settings/registryEditors', { value: [who] })).status,
        who,
      ).toBe(403);
    }
    expect(await CodingClassification.countDocuments()).toBe(26);
  });

  it('adds a classification under a known type or a new one; a code is never reused, edited or deleted; a used one is not renamed', async () => {
    const fx = await setup();
    const a = api(fx.t.bassam);
    const added = await a.post('/coding/registry', {
      type: 'ctr',
      classification: 'env',
      nameAr: 'بيئي',
      nameEn: 'Environmental Contracts',
      groupAr: 'مجموعة أخرى',
      approvalRef: 'موافقة تجريبية 1',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body).toMatchObject({
      code: 'CTR-ENV',
      type: 'CTR',
      classification: 'ENV',
      groupAr: 'العقود',
      seeded: false,
      active: true,
      approvalRef: 'موافقة تجريبية 1',
    });
    expect(
      (
        await a.post('/coding/registry', {
          type: 'CTR',
          classification: 'ENV',
          nameAr: 'مكرر',
          nameEn: 'Duplicate',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await a.post('/coding/registry', {
          type: 'PLN',
          classification: 'GEN',
          nameAr: 'خطة',
          nameEn: 'Plan',
        })
      ).status,
    ).toBe(400);
    const newType = await a.post('/coding/registry', {
      type: 'PLN',
      classification: 'GEN',
      nameAr: 'خطة',
      nameEn: 'Plan',
      groupAr: 'الخطط',
    });
    expect(newType.status).toBe(201);
    expect(newType.body.groupAr).toBe('الخطط');
    for (const bad of [
      { type: 'C1R', classification: 'ABC', nameAr: 'س', nameEn: 'X' },
      { type: 'CTR', classification: 'ABCD', nameAr: 'س', nameEn: 'X' },
      { type: 'CTR', classification: 'ABC', nameAr: '', nameEn: 'X' },
      { type: 'CTR', classification: 'ABC', nameAr: 'س', nameEn: 'X', code: 'CTR-ABC' },
    ])
      expect((await a.post('/coding/registry', bad)).status, JSON.stringify(bad)).toBe(400);
    // A rename: names only, of an unused classification added here; never the policy's names, never a code.
    expect((await a.patch('/coding/registry/CTR-ENV', { nameAr: 'عقود بيئية' })).body.nameAr).toBe(
      'عقود بيئية',
    );
    expect((await a.patch('/coding/registry/CTR-ENV', { code: 'CTR-ENX' })).status).toBe(400);
    expect((await a.patch('/coding/registry/CTR-ENV', {})).status).toBe(400);
    expect((await a.patch('/coding/registry/CTR-MNT', { nameAr: 'صيانة عامة' })).status).toBe(409);
    expect((await a.patch('/coding/registry/NOP-NOP', { nameAr: 'اسم' })).status).toBe(404);
    await fx.issue(fx.dept.governance, { classification: 'CTR-ENV' });
    const used = await a.patch('/coding/registry/CTR-ENV', { nameAr: 'اسم آخر' });
    expect(used.status).toBe(409);
    expect(used.body.error.message).toMatch(/مستخدم/);
    // Nothing is deleted or replaced.
    expect((await a.del('/coding/registry/CTR-ENV')).status).toBe(405);
    expect((await a.put('/coding/registry/CTR-ENV', { code: 'CTR-ENX' })).status).toBe(405);
    expect(await CodingClassification.findOne({ code: 'CTR-ENV' }).lean()).toMatchObject({
      nameAr: 'عقود بيئية',
      active: true,
    });
    const audit = await AuditLog.find({ resource: 'coding.registry' }).sort({ _id: 1 }).lean();
    expect(audit.map((x) => [x.action, x.resourceId])).toEqual([
      ['create', 'CTR-ENV'],
      ['create', 'PLN-GEN'],
      ['update', 'CTR-ENV'],
    ]);
  });

  it('a stopped classification issues no number, keeps its numbers, and starts again', async () => {
    const fx = await setup();
    const a = api(fx.t.bassam);
    const stop = await a.post('/coding/registry/MIN-MTG/deactivate', { note: 'يُستبدل بتصنيف آخر' });
    expect(stop.status).toBe(200);
    expect(stop.body).toMatchObject({ active: false, deactivationNote: 'يُستبدل بتصنيف آخر' });
    expect((await a.post('/coding/registry/MIN-MTG/deactivate', {})).status).toBe(409);
    await expect(fx.issue(fx.dept.governance, { classification: 'MIN-MTG' })).rejects.toMatchObject({
      status: 400,
    });
    expect((await list(fx, 'bassam', '?classification=MIN-MTG')).body.total).toBe(1);
    expect((await a.post('/coding/registry/MIN-MTG/activate', {})).body.active).toBe(true);
    expect((await fx.issue(fx.dept.governance, { classification: 'MIN-MTG' })).code).toBe('MIN-MTG-2026-002');
    const audit = await AuditLog.find({ resource: 'coding.registry', resourceId: 'MIN-MTG' })
      .sort({ _id: 1 })
      .lean();
    expect(audit.map((x) => x.meta)).toEqual([
      expect.objectContaining({ deactivated: true, note: 'يُستبدل بتصنيف آخر' }),
      expect.objectContaining({ activated: true }),
    ]);
  });

  it('coding.registryEditors: the Governance manager by default, changed by an editor only, never from the general settings', async () => {
    const fx = await setup();
    const s = await api(fx.t.bassam).get('/coding/settings');
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({
      canEdit: true,
      registryEditors: { value: ['gov_manager'], provisional: true },
    });
    expect(s.body.registryEditors.roles.map((r: { code: string }) => r.code)).toEqual(
      expect.arrayContaining(['gov_manager', 'gov_staff', 'executive']),
    );
    expect((await api(fx.t.ziad).get('/coding/settings')).body.canEdit).toBe(false);
    for (const who of ['sultan', 'reem', 'admin'] as const)
      expect((await api(fx.t[who]).get('/coding/settings')).status, who).toBe(403);
    const add = { type: 'CTR', classification: 'ENV', nameAr: 'بيئي', nameEn: 'Environmental Contracts' };
    expect((await api(fx.t.ziad).post('/coding/registry', add)).status).toBe(403);
    for (const value of [[], ['no_such_role'], 'gov_manager', [42]])
      expect(
        (await api(fx.t.bassam).put('/coding/settings/registryEditors', { value })).status,
        JSON.stringify(value),
      ).toBe(400);
    // A role nobody active holds would lock the registry: refused.
    const nobody = await api(fx.t.bassam).put('/coding/settings/registryEditors', {
      value: ['legal_officer'],
    });
    expect(nobody.status, JSON.stringify(nobody.body)).toBe(400);
    expect(nobody.body.error.message).toContain('لا يحمل أي مستخدم نشط');
    const put = await api(fx.t.bassam).put('/coding/settings/registryEditors', {
      value: ['gov_manager', 'gov_staff'],
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.registryEditors.value).toEqual(['gov_manager', 'gov_staff']);
    expect((await api(fx.t.ziad).post('/coding/registry', add)).status).toBe(201);
    // The system admin's settings screen refuses the group.
    expect(
      (await api(fx.t.admin).put('/settings/coding.registryEditors', { value: ['system_admin'] })).status,
    ).toBe(403);
    await setSetting('coding.registryEditors', ['gov_manager'], SYSTEM_ACTOR);
    expect((await api(fx.t.ziad).post('/coding/registry/CTR-ENV/deactivate', {})).status).toBe(403);
    expect(
      await AuditLog.countDocuments({ resource: 'settings', resourceId: 'coding.registryEditors' }),
    ).toBe(2);
  });
});

describe('NUM1 — the export of «سجل الترميز» [the owner’s request: «فيها بحث وتصدير»]', () => {
  const FIELDS = [
    'code',
    'typeAr',
    'classificationAr',
    'title',
    'issuedAt',
    'departmentNameAr',
    'stateAr',
    'link',
  ];
  const exportAs = (
    fx: Fx,
    who: keyof GovFx['t'],
    filters: Record<string, unknown> = {},
    format = 'preview',
  ) =>
    api(fx.t[who]).post('/export', {
      resource: 'coding.register',
      fields: FIELDS,
      filters,
      format,
      limit: 1000,
    });

  it('exports with the list’s reach and filters, and every export is audited', async () => {
    const fx = await setup();
    const gov = await exportAs(fx, 'bassam');
    expect(gov.status, JSON.stringify(gov.body)).toBe(200);
    expect(gov.body.header).toEqual([
      'الرقم',
      'نوع المستند',
      'التصنيف',
      'عنوان المستند',
      'تاريخ الإصدار',
      'القسم المسؤول',
      'الحالة',
      'رابط المستند',
    ]);
    expect(gov.body.total).toBe(5);
    expect((await exportAs(fx, 'ziad')).body.total).toBe(5);
    const sales = await exportAs(fx, 'sultan');
    expect(sales.status).toBe(200);
    expect(sales.body.rows.map((r: unknown[]) => r[0]).sort()).toEqual(
      [fx.codes.sales1, fx.codes.sales2].sort(),
    );
    expect(sales.body.rows.every((r: unknown[]) => r[5] === 'المبيعات')).toBe(true);
    expect(
      (await exportAs(fx, 'bassam', { state: 'cancelled' })).body.rows.map((r: unknown[]) => [r[0], r[6]]),
    ).toEqual([[fx.codes.sales1, 'ملغي']]);
    expect((await exportAs(fx, 'bassam', { state: 'bogus' })).status).toBe(400);
    for (const who of ['reem', 'rashed', 'admin'] as const)
      expect((await exportAs(fx, who)).status, who).toBe(403);
    const xlsx = await exportAs(fx, 'ceo', {}, 'xlsx');
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    const listed = (await api(fx.t.sultan).get('/export/resources')).body.items.map(
      (r: { resource: string }) => r.resource,
    );
    expect(listed).toContain('coding.register');
    const audit = await AuditLog.find({ action: 'export', resource: 'coding.register' }).lean();
    expect(audit.length).toBeGreaterThanOrEqual(5);
  });
});
