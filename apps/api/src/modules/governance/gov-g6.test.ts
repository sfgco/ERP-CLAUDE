import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { riyadhDate } from '../../core/dates/businessDays';
import { Target, TargetVersion } from '../../core/targets/model';
import { takeOverModuleTargets } from '../../core/targets/takeover';
import { loginAs, makeDepartment, makeUser } from '../../test/helpers';
import { english, govApi as api, govSetup, messagesOf } from '../../test/govFixtures';
import { SalesTargetVersion } from '../sales/management.model';
import { CsTarget } from '../cs/model';
import { PrcTarget } from '../procurement/kpi.model';
import { ItTarget } from '../it/security.model';
import { MktTarget } from '../marketing/model';
import { SusTarget } from '../sustainability/model';
import { Invoice } from '../finance/invoices.model';

/**
 * Governance g6 [GOV §1.4, §1.5; answer a; DECISIONS §34 Q16]: the six modules keep their target screens, but every
 * target is one record of the one target store. A Governance target and a module target of the same cell are versions of
 * the same record; the module shows Governance's value and Governance shows the module's; the old collections receive
 * nothing; their existing rows are carried over once. Invented data only.
 */
const year = Number(riyadhDate(new Date()).slice(0, 4));
const month = riyadhDate(new Date()).slice(0, 7);
const lastYear = year - 1;

async function setup() {
  const fx = await govSetup();
  const [cs, procurement, it, marketing, sustainability] = await Promise.all([
    makeDepartment('cs', 'خدمة العملاء'),
    makeDepartment('procurement', 'المشتريات'),
    makeDepartment('it', 'التقنية'),
    makeDepartment('marketing', 'التسويق'),
    makeDepartment('sustainability', 'التنمية المستدامة والشراكات'),
  ]);
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const m = {
    cs: await makeUser('muneera@eayni.local', mgr(cs), { departmentId: cs._id, displayNameAr: 'منيرة' }),
    procurement: await makeUser('nasser@eayni.local', mgr(procurement), { departmentId: procurement._id, displayNameAr: 'ناصر' }),
    it: await makeUser('faisal@eayni.local', mgr(it), { departmentId: it._id, displayNameAr: 'فيصل' }),
    marketing: await makeUser('hind@eayni.local', mgr(marketing), { departmentId: marketing._id, displayNameAr: 'هند' }),
    sustainability: await makeUser('dana@eayni.local', mgr(sustainability), { departmentId: sustainability._id, displayNameAr: 'دانة' }),
  };
  const mt = {
    sales: fx.t.sultan,
    cs: await loginAs(m.cs.email),
    procurement: await loginAs(m.procurement.email),
    it: await loginAs(m.it.email),
    marketing: await loginAs(m.marketing.email),
    sustainability: await loginAs(m.sustainability.email),
  };
  return { ...fx, depts: { sales: fx.dept.sales, cs, procurement, it, marketing, sustainability }, m, mt };
}
type Fx = Awaited<ReturnType<typeof setup>>;
type Mod = 'sales' | 'cs' | 'procurement' | 'it' | 'marketing' | 'sustainability';
type Row = { kpiCode?: string; metricCode?: string; period: string; value: number; scope?: string; metric?: string; dimension?: string; current?: boolean };

/**
 * Per module: the registry measure, the bound Governance sets (in the registry unit), the module's own write and read
 * (in the module's unit) and the factor between the two (Sustainability keeps tons, the store kilograms).
 */
const CASES: {
  mod: Mod;
  measure: string;
  bound: 'minValue' | 'maxValue';
  factor: number;
  values: [number, number, number];
  set: (fx: Fx, value: number, reason?: string) => Promise<{ status: number; body: Record<string, unknown> }>;
  read: (fx: Fx) => Promise<number | null>;
}[] = [
  {
    mod: 'sales',
    measure: 'sales.revenue',
    bound: 'minValue',
    factor: 1,
    values: [1_000_000, 1_200_000, 1_300_000],
    set: (fx, value, reason) => api(fx.mt.sales).post('/sales/management/targets', { period: month, scope: 'department', metric: 'revenue', value, reason }),
    read: async (fx) => ((await api(fx.mt.sales).get(`/sales/management/targets?period=${month}`)).body.items as Row[]).find((i) => i.scope === 'department' && i.metric === 'revenue' && i.dimension === 'none')?.value ?? null,
  },
  {
    mod: 'cs',
    measure: 'cs.response_time',
    bound: 'maxValue',
    factor: 1,
    values: [6, 5, 4],
    set: (fx, value, reason) => api(fx.mt.cs).post('/cs/targets', { kpiCode: 'cs.response_time', period: month, value, reason }),
    read: async (fx) => ((await api(fx.mt.cs).get('/cs/targets?kpiCode=cs.response_time')).body.items as Row[]).find((i) => i.period === month)?.value ?? null,
  },
  {
    mod: 'procurement',
    measure: 'prc.supplier_on_time',
    bound: 'minValue',
    factor: 1,
    values: [80, 85, 90],
    set: (fx, value, reason) => api(fx.mt.procurement).post('/procurement/targets', { kpiCode: 'prc.supplier_on_time', period: month, value, reason }),
    read: async (fx) => ((await api(fx.mt.procurement).get('/procurement/targets')).body.items as Row[]).find((i) => i.kpiCode === 'prc.supplier_on_time' && i.period === month)?.value ?? null,
  },
  {
    mod: 'it',
    measure: 'it.k3_late_rate',
    bound: 'maxValue',
    factor: 1,
    values: [20, 15, 10],
    set: (fx, value, reason) => api(fx.mt.it).post('/it/targets', { kpiCode: 'it.k3_late_rate', period: month, value, reason }),
    read: async (fx) => ((await api(fx.mt.it).get('/it/targets')).body.items as Row[]).find((i) => i.kpiCode === 'it.k3_late_rate' && i.period === month)?.value ?? null,
  },
  {
    mod: 'marketing',
    measure: 'mkt.posts',
    bound: 'minValue',
    factor: 1,
    values: [20, 25, 30],
    set: (fx, value, reason) => api(fx.mt.marketing).post('/marketing/targets', { metricCode: 'posts', period: month, scope: 'department', value, reason }),
    read: async (fx) => ((await api(fx.mt.marketing).get(`/marketing/targets?period=${month}`)).body.items as Row[]).find((i) => i.metricCode === 'posts' && i.scope === 'department')?.value ?? null,
  },
  {
    mod: 'sustainability',
    measure: 'sus.tons_diverted',
    bound: 'minValue',
    factor: 1000,
    values: [5, 7, 9],
    set: (fx, value, reason) => api(fx.mt.sustainability).post('/sustainability/targets', { kpiCode: 'sus.tons_diverted', period: month, value, reason }),
    read: async (fx) => ((await api(fx.mt.sustainability).get('/sustainability/targets?kpiCode=sus.tons_diverted')).body.items as Row[]).find((i) => i.current && i.period === month)?.value ?? null,
  },
];

const OLD = [SalesTargetVersion, CsTarget, PrcTarget, ItTarget, MktTarget, SusTarget] as const;
const oldRows = async () => (await Promise.all(OLD.map((m) => (m as typeof CsTarget).countDocuments({})))).reduce((a, b) => a + b, 0);
const bounds = (c: (typeof CASES)[number], value: number) => ({ minValue: c.bound === 'minValue' ? value * c.factor : null, maxValue: c.bound === 'maxValue' ? value * c.factor : null });
const written = (status: number) => status === 200 || status === 201;

describe('GOV g6 — one target store for the six modules [GOV §1.4, §1.5; answer a; DECISIONS §34 Q16]', () => {
  it('Governance first: the module shows Governance\'s value; the module\'s change and Governance\'s next edit are versions 2 and 3 of the same record', async () => {
    const fx = await setup();
    for (const c of CASES) {
      const [v1, v2, v3] = c.values;
      const created = await api(fx.t.ziad).post('/governance/targets', { year, periodKind: 'monthly', period: month, departmentId: String(fx.depts[c.mod]._id), measure: c.measure, ...bounds(c, v1) });
      expect(created.status, `${c.mod} ${JSON.stringify(created.body)}`).toBe(201);
      expect(await c.read(fx), c.mod).toBe(v1);
      // The module's own screen and permission: a change needs its reason, then lands on the same record.
      const noReason = await c.set(fx, v2);
      expect(noReason.status, c.mod).toBe(400);
      expect(messagesOf(noReason.body as never).filter(english), c.mod).toEqual([]);
      const changed = await c.set(fx, v2, 'تعديل من الإدارة المالكة');
      expect(written(changed.status), `${c.mod} ${JSON.stringify(changed.body)}`).toBe(true);
      expect(changed.body.version, c.mod).toBe(2);
      const cells = await Target.find({ departmentCode: c.mod }).lean();
      expect(cells, c.mod).toHaveLength(1);
      expect(String(cells[0]._id)).toBe(created.body._id);
      expect(cells[0][c.bound], c.mod).toBe(v2 * c.factor);
      // Governance sees the module's value and its version by «الإدارة المالكة للمؤشر».
      const detail = await api(fx.t.ziad).get(`/governance/targets/${created.body._id}`);
      expect(detail.body[c.bound], c.mod).toBe(v2 * c.factor);
      const versions = (detail.body.versions as { version: number; byRoleAr: string }[]).sort((a, b) => a.version - b.version);
      expect(versions.map((v) => v.byRoleAr), c.mod).toEqual(['الحوكمة والرقابة', 'الإدارة المالكة للمؤشر']);
      // Governance's edit is version 3; the module screen follows.
      const edit = await api(fx.t.ziad).post(`/governance/targets/${created.body._id}/versions`, { ...bounds(c, v3), reason: 'مواءمة مع الخطة السنوية', version: 2 });
      expect(edit.status, `${c.mod} ${JSON.stringify(edit.body)}`).toBe(201);
      expect(await c.read(fx), c.mod).toBe(v3);
      expect((await TargetVersion.find({ targetId: cells[0]._id }).sort({ version: 1 }).lean()).map((v) => [v.version, v.byRole]), c.mod).toEqual([
        [1, 'governance'],
        [2, 'module'],
        [3, 'governance'],
      ]);
    }
    expect(await Target.countDocuments()).toBe(CASES.length);
    expect(await oldRows()).toBe(0);
  });

  it('module first: Governance lists the module\'s cell (by «الإدارة المالكة للمؤشر»), and its edit is the next version the module shows', async () => {
    const fx = await setup();
    for (const c of CASES) {
      const [v1, , v3] = c.values;
      const set = await c.set(fx, v1);
      expect(written(set.status), `${c.mod} ${JSON.stringify(set.body)}`).toBe(true);
      // The same cell from Governance is refused: one record per cell.
      const again = await api(fx.t.ziad).post('/governance/targets', { year, periodKind: 'monthly', period: month, departmentId: String(fx.depts[c.mod]._id), measure: c.measure, ...bounds(c, v3) });
      expect(again.status, c.mod).toBe(409);
    }
    const list = await api(fx.t.ziad).get(`/governance/targets?period=${month}&limit=50`);
    expect(list.status).toBe(200);
    for (const c of CASES) {
      const row = (list.body.items as { _id: string; measure: string; source: string; departmentId: string; version: number; minValue: number | null; maxValue: number | null }[]).find((r) => r.measure === c.measure);
      expect(row, c.mod).toMatchObject({ source: c.mod, departmentId: String(fx.depts[c.mod]._id), version: 1, [c.bound]: c.values[0] * c.factor });
      const detail = await api(fx.t.ziad).get(`/governance/targets/${row!._id}`);
      expect(detail.body.versions.map((v: { byRoleAr: string }) => v.byRoleAr), c.mod).toEqual(['الإدارة المالكة للمؤشر']);
      const edit = await api(fx.t.ziad).post(`/governance/targets/${row!._id}/versions`, { ...bounds(c, c.values[2]), reason: 'مواءمة مع الخطة السنوية', version: 1 });
      expect(edit.status, `${c.mod} ${JSON.stringify(edit.body)}`).toBe(201);
      expect(await c.read(fx), c.mod).toBe(c.values[2]);
    }
    expect(await oldRows()).toBe(0);
  });

  it('the takeover carries every old row (withdrawals, reasons, editors, times; tons into kilograms) once, and skips a cell already in the store', async () => {
    const fx = await setup();
    const at = (d: string) => new Date(`${d}T09:00:00+03:00`);
    const sultan = fx.u.sultan._id;
    const salesPeriod = `${lastYear}-03`;
    const salesKey = `${salesPeriod}|department|-|none|-|revenue`;
    await SalesTargetVersion.collection.insertMany([
      { key: salesKey, period: salesPeriod, scope: 'department', departmentId: fx.dept.sales._id, dimension: 'none', metric: 'revenue', value: 500_000, previousValue: null, version: 1, withdrawn: false, byUserId: sultan, byName: 'سلطان', at: at(`${lastYear}-02-20`) },
      { key: salesKey, period: salesPeriod, scope: 'department', departmentId: fx.dept.sales._id, dimension: 'none', metric: 'revenue', value: 600_000, previousValue: 500_000, version: 2, withdrawn: false, reason: 'رفع المستهدف', byUserId: sultan, byName: 'سلطان', at: at(`${lastYear}-02-25`) },
      { key: salesKey, period: salesPeriod, scope: 'department', departmentId: fx.dept.sales._id, dimension: 'none', metric: 'revenue', value: 600_000, previousValue: 600_000, version: 3, withdrawn: true, reason: 'أُلغي المستهدف', byUserId: sultan, byName: 'سلطان', at: at(`${lastYear}-03-02`) },
    ]);
    const dana = fx.m.sustainability._id;
    await SusTarget.collection.insertMany([
      { kpiCode: 'sus.tons_diverted', period: `${lastYear}-05`, value: 3, version: 1, previousValue: null, byUserId: dana, byName: 'دانة', at: at(`${lastYear}-04-28`) },
      { kpiCode: 'sus.tons_diverted', period: `${lastYear}-05`, value: 4.5, version: 2, previousValue: 3, reason: 'مبادرات إضافية', byUserId: dana, byName: 'دانة', at: at(`${lastYear}-05-03`) },
    ]);
    await PrcTarget.collection.insertOne({ kpiCode: 'prc.supplier_on_time', period: `${lastYear}-06`, value: 88, version: 1, previousValue: null, byUserId: fx.m.procurement._id, byName: 'ناصر', at: at(`${lastYear}-06-01`) });
    await ItTarget.collection.insertOne({ kpiCode: 'it.k3_late_rate', period: `${lastYear}-06`, value: 12, version: 1, previousValue: null, byUserId: fx.m.it._id, byName: 'فيصل', at: at(`${lastYear}-06-01`) });
    const mktKey = `${lastYear}-07|department|-|-|posts`;
    await MktTarget.collection.insertOne({ key: mktKey, metricCode: 'posts', period: `${lastYear}-07`, scope: 'department', value: 40, previousValue: null, version: 1, withdrawn: false, byUserId: fx.m.marketing._id, byName: 'هند', at: at(`${lastYear}-07-01`) });
    // A CS cell Governance already holds: the old row of the same cell is not carried (the store wins).
    const held = await api(fx.t.ziad).post('/governance/targets', { year: lastYear, periodKind: 'monthly', period: `${lastYear}-08`, departmentId: String(fx.depts.cs._id), measure: 'cs.satisfaction', minValue: 90 });
    expect(held.status, JSON.stringify(held.body)).toBe(201);
    await CsTarget.collection.insertOne({ kpiCode: 'cs.satisfaction', period: `${lastYear}-08`, value: 70, version: 1, previousValue: null, byUserId: fx.m.cs._id, byName: 'منيرة', at: at(`${lastYear}-08-01`) });

    const first = await takeOverModuleTargets();
    expect(first).toMatchObject({ sales: { cells: 1, versions: 3 }, sustainability: { cells: 1, versions: 2 }, procurement: { cells: 1, versions: 1 }, it: { cells: 1, versions: 1 }, marketing: { cells: 1, versions: 1 }, cs: { cells: 0, versions: 0 } });
    const counts = { targets: await Target.countDocuments(), versions: await TargetVersion.countDocuments() };
    expect(counts).toEqual({ targets: 6, versions: 9 });

    // Sales: three versions in order, the withdrawal kept with its reason, editor and time.
    const sales = (await Target.findOne({ departmentCode: 'sales', period: salesPeriod }).lean())!;
    expect(sales).toMatchObject({ source: 'sales', measure: 'sales.revenue', unit: 'halalas', version: 3, withdrawn: true, minValue: 600_000, maxValue: null });
    expect(String(sales.departmentId)).toBe(String(fx.dept.sales._id));
    const sv = await TargetVersion.find({ targetId: sales._id }).sort({ version: 1 }).lean();
    expect(sv.map((v) => [v.version, v.minValue, v.withdrawn, v.reason, v.byName, v.byRole])).toEqual([
      [1, 500_000, false, '', 'سلطان', 'module'],
      [2, 600_000, false, 'رفع المستهدف', 'سلطان', 'module'],
      [3, 600_000, true, 'أُلغي المستهدف', 'سلطان', 'module'],
    ]);
    expect(sv.map((v) => v.at.toISOString())).toEqual([at(`${lastYear}-02-20`), at(`${lastYear}-02-25`), at(`${lastYear}-03-02`)].map((d) => d.toISOString()));
    expect(String(sv[2].byUserId)).toBe(String(sultan));
    // The Sales screen shows the withdrawn target in its history, with the old key, and nothing current.
    const salesScreen = (await api(fx.t.sultan).get(`/sales/management/targets?period=${salesPeriod}`)).body;
    expect(salesScreen.items).toHaveLength(0);
    expect(salesScreen.withdrawn).toHaveLength(1);
    expect(salesScreen.withdrawn[0].map((h: { key: string; version: number; withdrawn: boolean }) => [h.key, h.version, h.withdrawn])).toEqual([
      [salesKey, 3, true],
      [salesKey, 2, false],
      [salesKey, 1, false],
    ]);

    // Sustainability: tons on the module's screen, kilograms in the store.
    const sus = (await Target.findOne({ departmentCode: 'sustainability' }).lean())!;
    expect(sus).toMatchObject({ unit: 'kg', minValue: 4500, version: 2, periodKind: 'monthly', year: lastYear });
    expect((await TargetVersion.find({ targetId: sus._id }).sort({ version: 1 }).lean()).map((v) => [v.minValue, v.previousMin, v.reason])).toEqual([
      [3000, null, ''],
      [4500, 3000, 'مبادرات إضافية'],
    ]);
    const susScreen = (await api(fx.mt.sustainability).get(`/sustainability/targets?kpiCode=sus.tons_diverted&year=${lastYear}`)).body.items as (Row & { previousValue: number | null; byName: string })[];
    expect(susScreen.map((r) => [r.value, r.previousValue, r.current, r.byName])).toEqual([
      [4.5, 3, true, 'دانة'],
      [3, null, false, 'دانة'],
    ]);

    // Lower-is-better keeps its maximum; Marketing answers on its own screen.
    expect(await Target.findOne({ departmentCode: 'it' }).lean()).toMatchObject({ maxValue: 12, minValue: null, direction: 'lower' });
    expect(((await api(fx.mt.marketing).get(`/marketing/targets?period=${lastYear}-07`)).body.items as Row[]).map((r) => [r.metricCode, r.value])).toEqual([['posts', 40]]);
    // The cell Governance held is untouched.
    expect(await Target.findById(held.body._id).lean()).toMatchObject({ version: 1, minValue: 90, source: 'governance' });

    // Twice adds nothing.
    const second = await takeOverModuleTargets();
    for (const r of Object.values(second)) expect(r).toEqual({ cells: 0, versions: 0 });
    expect({ targets: await Target.countDocuments(), versions: await TargetVersion.countDocuments() }).toEqual(counts);
  });

  it('every module target endpoint answers an empty or invalid body in Arabic only', async () => {
    const fx = await setup();
    const someId = String(new Types.ObjectId());
    const doors: [Mod, string][] = [
      ['sales', '/sales/management/targets'],
      ['sales', `/sales/management/targets/${someId}/withdraw`],
      ['cs', '/cs/targets'],
      ['procurement', '/procurement/targets'],
      ['it', '/it/targets'],
      ['marketing', '/marketing/targets'],
      ['marketing', `/marketing/targets/${someId}/withdraw`],
      ['sustainability', '/sustainability/targets'],
    ];
    const invalid = { kpiCode: 7, metricCode: 7, period: 202612, scope: 'x', scopeId: 'x', userId: 'x', platform: 3, dimension: 'x', metric: 'x', value: 'كثير', reason: 5, extra: true };
    for (const [mod, path] of doors) {
      for (const body of [{}, invalid]) {
        const res = await api(fx.mt[mod]).post(path, body);
        expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(400);
        const msgs = messagesOf(res.body);
        expect(msgs.length, path).toBeGreaterThan(0);
        expect(msgs.filter(english), `${path} ${JSON.stringify(body)}`).toEqual([]);
      }
    }
    expect(await Target.countDocuments()).toBe(0);
    expect(await oldRows()).toBe(0);
  });

  it('a module\'s own cell shows the module\'s actual in Governance as well: a Sales rep\'s revenue, a Marketing KPI (self-check)', async () => {
    const fx = await setup();
    // Sales: this month's invoices of reem's customers (500,000) and of majed's (900,000), before VAT.
    const at = new Date();
    for (const [owner, subtotal] of [[fx.u.reem._id, 300_000], [fx.u.reem._id, 200_000], [fx.u.majed._id, 900_000]] as const) {
      await Invoice.collection.insertOne({ source: 'other', status: 'issued', docType: 'invoice', issueDateTime: at, subtotalHalalas: subtotal, vatTotalHalalas: Math.round(subtotal * 0.15), totalHalalas: Math.round(subtotal * 1.15), remainingHalalas: 0, collectedHalalas: 0, serviceType: 'sortingContract', salesOwnerUserId: owner, salesDepartmentId: fx.dept.sales._id, deletedAt: null, payments: [], lines: [] });
    }
    const set = await api(fx.mt.sales).post('/sales/management/targets', { period: month, scope: 'user', userId: String(fx.u.reem._id), metric: 'revenue', value: 1_000_000 });
    expect(written(set.status), JSON.stringify(set.body)).toBe(true);
    const own = ((await api(fx.mt.sales).get(`/sales/management/targets?period=${month}`)).body.items as (Row & { achieved: number | null })[]).find((i) => i.scope === 'user');
    const rec = await Target.findOne({ measure: 'sales.revenue', period: month, 'scope.userId': { $in: [String(fx.u.reem._id), fx.u.reem._id] } }).lean();
    expect(rec, 'one record in the store').toBeTruthy();
    const gov = await api(fx.t.ziad).get(`/governance/targets/${rec!._id}`);
    expect(gov.status, JSON.stringify(gov.body)).toBe(200);
    expect(gov.body.actual).toBe(500_000);
    // Governance names whose cell it is: the rep, not «كل الإدارة» (self-check).
    expect(gov.body.scopeAr).toBe('المندوب: ريم');
    const listed = ((await api(fx.t.ziad).get('/governance/targets')).body.items as { _id: string; scopeAr: string | null }[]).find((i) => i._id === String(rec!._id));
    expect(listed?.scopeAr).toBe('المندوب: ريم');
    expect(gov.body.actualNoteAr).toBeNull();
    expect(own?.achieved, 'Sales shows its own achievement').toBe(500_000);
    // Marketing: the department's «عدد المنشورات» — the same figure as Marketing's own card, not «لا يوجد مصدر».
    const mset = await api(fx.mt.marketing).post('/marketing/targets', { metricCode: 'posts', period: month, scope: 'department', value: 20 });
    expect(written(mset.status), JSON.stringify(mset.body)).toBe(true);
    const card = ((await api(fx.mt.marketing).get(`/marketing/kpi?period=${month}`)).body.kpis as { code: string; actual: number | null }[]).find((k) => k.code === 'posts');
    const mrec = await Target.findOne({ measure: 'mkt.posts', period: month }).lean();
    const mgov = await api(fx.t.ziad).get(`/governance/targets/${mrec!._id}`);
    expect(mgov.status, JSON.stringify(mgov.body)).toBe(200);
    expect(card, 'Marketing shows the card').toBeTruthy();
    expect(mgov.body.actual).toBe(card!.actual);
    expect(mgov.body.actualNoteAr).toBeNull();
    expect(mgov.body.scopeAr, 'a department-wide Marketing cell names no rep, campaign or platform').toBeNull();
    // An analysis metric that is not one of Marketing's KPIs («عدد المشاهدات»): Governance shows Marketing's Arabic name and
    // Marketing's figure, never the code «mkt.views» or «لا يوجد مصدر».
    const vset = await api(fx.mt.marketing).post('/marketing/targets', { metricCode: 'views', period: month, scope: 'department', value: 5000 });
    expect(written(vset.status), JSON.stringify(vset.body)).toBe(true);
    const vrec = await Target.findOne({ measure: 'mkt.views', period: month }).lean();
    const vgov = await api(fx.t.ziad).get(`/governance/targets/${vrec!._id}`);
    expect(vgov.status, JSON.stringify(vgov.body)).toBe(200);
    expect(vgov.body.measureAr).toBe('عدد المشاهدات');
    expect(vgov.body.status).not.toBe('no_source');
    expect(vgov.body.actualNoteAr).toBeNull();
    const vlisted = ((await api(fx.t.ziad).get('/governance/targets')).body.items as { _id: string; measureAr: string }[]).find((i) => i._id === String(vrec!._id));
    expect(vlisted?.measureAr).toBe('عدد المشاهدات');
  });

  it('no edit crosses the bounds: Governance, the department\'s manager and every module screen are refused a minimum above the maximum, in Arabic (owner 2026-12-09)', async () => {
    const fx = await setup();
    for (const c of CASES) {
      // Three values inside the module's own limits (a percentage stays under 100): Governance sets two bounds, the module
      // tries the third one beyond Governance's other bound.
      const [lo, mid, hi] = [...c.values].sort((a, b) => a - b).map((v) => v * c.factor);
      const [govMin, govMax] = c.bound === 'minValue' ? [lo, mid] : [mid, hi];
      // Governance: a new cell, then a new version, with the minimum above the maximum.
      const cell = { year, periodKind: 'monthly', period: month, departmentId: String(fx.depts[c.mod]._id), measure: c.measure };
      const crossedNew = await api(fx.t.ziad).post('/governance/targets', { ...cell, minValue: govMax, maxValue: govMin });
      expect(crossedNew.status, c.mod).toBe(400);
      expect(messagesOf(crossedNew.body as never).join(' '), c.mod).toMatch(/الحد الأقصى لا يقل عن الحد الأدنى/);
      expect(messagesOf(crossedNew.body as never).filter(english), c.mod).toEqual([]);
      const created = await api(fx.t.ziad).post('/governance/targets', { ...cell, minValue: govMin, maxValue: govMax });
      expect(created.status, `${c.mod} ${JSON.stringify(created.body)}`).toBe(201);
      const crossedEdit = await api(fx.t.ziad).post(`/governance/targets/${created.body._id}/versions`, { minValue: govMax, maxValue: govMin, reason: 'تجربة قيم متعارضة', version: 1 });
      expect(crossedEdit.status, c.mod).toBe(400);
      expect(messagesOf(crossedEdit.body as never).filter(english), c.mod).toEqual([]);
      // The module's own screen writes its one bound and keeps Governance's other one: it may not cross it.
      const crossing = (c.bound === 'minValue' ? hi : lo) / c.factor;
      const refused = await c.set(fx, crossing, 'تعديل يتجاوز حد الحوكمة');
      expect(refused.status, `${c.mod} ${JSON.stringify(refused.body)}`).toBe(400);
      expect((refused.body as { error: { message: string } }).error.message, c.mod).toMatch(c.bound === 'minValue' ? /أعلى من الحد الأقصى الذي حددته الحوكمة والرقابة/ : /أقل من الحد الأدنى الذي حددته الحوكمة والرقابة/);
      expect(messagesOf(refused.body as never).filter(english), c.mod).toEqual([]);
      // Nothing was written: still version 1 with Governance's two bounds.
      const after = await Target.findById(created.body._id).lean();
      expect([after!.version, after!.minValue, after!.maxValue], c.mod).toEqual([1, govMin, govMax]);
      expect(await TargetVersion.countDocuments({ targetId: after!._id }), c.mod).toBe(1);
      // Up to the other bound (equal is allowed) is accepted as the next version.
      const inside = await c.set(fx, mid / c.factor, 'تعديل يساوي حد الحوكمة الآخر');
      expect(written(inside.status), `${c.mod} ${JSON.stringify(inside.body)}`).toBe(true);
      expect((await Target.findById(created.body._id).lean())!.version, c.mod).toBe(2);
    }
    // The department's manager (answer a) on his own department's cell: the same refusal.
    const sales = await Target.findOne({ departmentCode: 'sales' }).lean();
    const byManager = await api(fx.t.sultan).post(`/governance/targets/${sales!._id}/versions`, { minValue: 9_000_000, maxValue: 1_000_000, reason: 'تجربة قيم متعارضة', version: sales!.version });
    expect(byManager.status).toBe(400);
    expect(messagesOf(byManager.body as never).filter(english)).toEqual([]);
  });
});
