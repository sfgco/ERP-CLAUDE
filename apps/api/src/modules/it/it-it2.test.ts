import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Branch, Site } from '../../core/org/model';
import { Party } from '../../core/parties/model';
import { Custody, Employee } from '../hr/model';
import { Offboarding } from '../hr/offboarding.model';
import { PrcOrder, PrcReceipt } from '../procurement/orders.model';
import { makeEmployee } from '../../test/financeFixtures';
import { day, itApi as api, itAct, itOffboarding, itSetup, itTicket, support, type ItFx } from '../../test/itFixtures';
import { ItAsset, ItAssetMovement, ItMaintenance } from './assets.model';
import { runItAssetAlerts } from './assets.service';

type Asset = { _id: string; number: string; status: string; statusAr: string; holderName: string; holderEmployeeId: string | null; warranty: string; warrantyAr: string; costHalalas: number | null; costSource: string | null; retired: boolean; locationAr: string };

async function place() {
  const branch = await Branch.create({ code: `B${Math.floor(Math.random() * 1e6)}`, nameAr: 'فرع تجريبي' });
  const site = await Site.create({ branchId: branch._id, nameAr: 'موقع فرز تجريبي' });
  const other = await Branch.create({ code: `C${Math.floor(Math.random() * 1e6)}`, nameAr: 'فرع آخر' });
  return { branchId: String(branch._id), siteId: String(site._id), otherBranchId: String(other._id) };
}
const laptop = (extra: Record<string, unknown> = {}) => ({ typeCode: 'laptop', brand: 'شركة مصنعة', model: 'طراز 14', serialNumber: `SN-${Math.floor(Math.random() * 1e9)}`, receivedAt: day(-30), ...extra });
async function newAsset(fx: ItFx, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.mohammed).post('/it/assets', laptop(extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Asset;
}
const move = (token: string, id: string, body: Record<string, unknown>) => api(token).post(`/it/assets/${id}/moves`, body);
const asset = async (token: string, id: string) => (await api(token).get(`/it/assets/${id}`)).body;

describe('IT it2 — the asset register [IT §7.3; DECISIONS §32 Q11, Q12, Q15]', () => {
  it('fields are validated; numbers come from ITA-#####; an imported tag is kept and unique; the serial is unique per type', async () => {
    const fx = await itSetup();
    const bad = await api(fx.t.mohammed).post('/it/assets', { typeCode: 'laptop', receivedAt: '2026/01/01', warrantyStart: day(10), warrantyEnd: day(1) });
    expect(bad.status).toBe(400);
    const paths = bad.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['serialNumber', 'receivedAt']));
    expect((await api(fx.t.mohammed).post('/it/assets', laptop({ typeCode: 'toaster' }))).body.error.message).toContain('ليس في قائمة الأنواع');
    const a = await newAsset(fx);
    const b = await newAsset(fx);
    expect(a.number).toBe('ITA-00001');
    expect(b.number).toBe('ITA-00002');
    expect(a).toMatchObject({ status: 'working', statusAr: 'يعمل', holderName: '', retired: false, warranty: 'none' });
    // The same serial under the same type is refused (spaces and dashes ignored); under another type it is a different device.
    const dup = await api(fx.t.mohammed).post('/it/assets', laptop({ serialNumber: ` ${(await ItAsset.findById(a._id))!.serialNumber.replace('SN-', 'SN')} ` }));
    expect(dup.status).toBe(400);
    expect(dup.body.error.message).toContain(a.number);
    expect((await api(fx.t.mohammed).post('/it/assets', laptop({ typeCode: 'screen', serialNumber: (await ItAsset.findById(a._id))!.serialNumber }))).status).toBe(201);
    // An imported device keeps its tag; the tag is unique; the counter skips a tag already taken.
    const tagged = await api(fx.t.mohammed).post('/it/assets', laptop({ tag: 'ITA-00004' }));
    expect(tagged.body.number).toBe('ITA-00004');
    expect((await api(fx.t.mohammed).post('/it/assets', laptop({ tag: 'ITA-00004' }))).body.error.message).toContain('مستخدم');
    const next = await newAsset(fx);
    expect(next.number).toBe('ITA-00005');
    // «التكلفة المسجلة» is the IT manager's (Q15).
    expect((await api(fx.t.mohammed).post('/it/assets', laptop({ costHalalas: 350000 }))).status).toBe(403);
    const priced = await api(fx.t.faisal).post('/it/assets', laptop({ costHalalas: 350000 }));
    expect(priced.body).toMatchObject({ costHalalas: 350000, costSource: 'recorded' });
  });

  it('status, holder and place change only by a movement; movements are append-only; a status change needs its reason', async () => {
    const fx = await itSetup();
    const p = await place();
    const a = await newAsset(fx, { location: { branchId: p.branchId } });
    // The edit route takes description and warranty only: a status in the body is refused, not applied.
    const sneaky = await api(fx.t.mohammed).patch(`/it/assets/${a._id}`, { status: 'damaged' });
    expect(sneaky.status).toBe(400);
    expect((await ItAsset.findById(a._id))!.status).toBe('working');
    expect((await api(fx.t.mohammed).patch(`/it/assets/${a._id}`, { model: 'طراز 15', warrantyEnd: day(200) })).body).toMatchObject({ warranty: 'valid' });
    expect((await move(fx.t.mohammed, a._id, { kind: 'status', status: 'needs_maintenance' })).status).toBe(400);
    const st = await move(fx.t.mohammed, a._id, { kind: 'status', status: 'needs_maintenance', reason: 'الشاشة لا تعمل' });
    expect(st.body).toMatchObject({ status: 'needs_maintenance', statusAr: 'يحتاج صيانة' });
    expect((await move(fx.t.mohammed, a._id, { kind: 'status', status: 'needs_maintenance', reason: 'مرة أخرى' })).body.error.message).toContain('أصلاً');
    const mv = await move(fx.t.turki, a._id, { kind: 'move', location: { branchId: p.branchId, siteId: p.siteId } });
    expect(mv.body.locationAr).toBe('فرع تجريبي — موقع فرز تجريبي');
    expect((await move(fx.t.turki, a._id, { kind: 'move', location: { branchId: p.otherBranchId, siteId: p.siteId } })).body.error.message).toContain('لا يتبع هذا الفرع');
    const full = await asset(fx.t.ceo, a._id);
    expect(full.movements.map((m: { kindAr: string }) => m.kindAr)).toEqual(['تسجيل في السجل', 'تغيير الحالة', 'نقل إلى موقع']);
    expect(full.movements[1]).toMatchObject({ from: { status: 'يعمل' }, to: { status: 'يحتاج صيانة' }, note: 'الشاشة لا تعمل' });
    // QA-b IT-1: the registration keeps the names, as the other kinds do — not the code `working` or the location's ids.
    expect(full.movements[0].to).toEqual({ status: 'يعمل', location: 'فرع تجريبي' });
    // No route edits or deletes a movement or a device.
    expect((await api(fx.t.faisal).put(`/it/assets/${a._id}`, {})).status).toBe(404);
    expect((await api(fx.t.faisal).put(`/it/assets/${a._id}/moves`, {})).status).toBe(404);
    expect(await ItAssetMovement.countDocuments({ assetId: a._id })).toBe(3);
  });

  it('who before what: an ordinary employee, another manager, Finance and the system admin get 403 before validation; the executive reads only', async () => {
    const fx = await itSetup();
    const a = await newAsset(fx);
    for (const who of [fx.t.omar, fx.t.khalid, fx.t.shahad, fx.t.admin]) {
      expect((await api(who).get('/it/assets')).status).toBe(403);
      expect((await api(who).get(`/it/assets/${a._id}`)).status).toBe(403);
      expect((await api(who).post('/it/assets', { nonsense: true })).status).toBe(403);
      expect((await api(who).post(`/it/assets/${a._id}/moves`, { kind: 'nope' })).status).toBe(403);
      expect((await api(who).post('/it/subscriptions', {})).status).toBe(403);
      expect((await api(who).get('/it/assets/received')).status).toBe(403);
    }
    expect((await api(fx.t.ceo).get('/it/assets')).body.total).toBe(1);
    expect((await api(fx.t.ceo).get(`/it/assets/${a._id}`)).body.can).toMatchObject({ edit: false, move: false, retire: false });
    expect((await api(fx.t.ceo).post('/it/assets', {})).status).toBe(403);
    expect((await api(fx.t.ceo).post('/it/assets', {})).body.error.message).toContain('الإدارة التنفيذية');
    expect((await move(fx.t.ceo, a._id, {})).status).toBe(403);
    // Staff may not retire or import: refused before the body is read.
    expect((await api(fx.t.mohammed).post(`/it/assets/${a._id}/retire`, {})).status).toBe(403);
    expect((await api(fx.t.mohammed).post('/it/assets/import', {})).status).toBe(403);
    expect((await api(fx.t.faisal).post(`/it/assets/${a._id}/retire`, {})).status).toBe(400);
    expect((await api(fx.t.faisal).get(`/it/assets/${new Types.ObjectId()}`)).status).toBe(404);
  });
});

describe('IT it2 — hand-over and return through HR custody [IT §7.3 «الموظف المستلم»; HR §3.3; DECISIONS §32 Q14]', () => {
  it('a hand-over writes HR’s custody row with the asset id, the employee sees it in his custody list, a return closes it; both are notified and audited', async () => {
    const fx = await itSetup();
    const omarEmp = await makeEmployee(fx.u.omar, fx.dept.ops._id, 850);
    const a = await newAsset(fx);
    const out = await move(fx.t.mohammed, a._id, { kind: 'assign', employeeId: String(omarEmp._id), note: 'للعمل الميداني' });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body).toMatchObject({ holderEmployeeId: String(omarEmp._id), holderName: omarEmp.fullNameAr });
    const row = await Custody.findOne({ assetId: a._id });
    expect(row).toMatchObject({ assetTag: a.number });
    expect(row!.returnedAt ?? null).toBeNull();
    expect(String(row!.employeeId)).toBe(String(omarEmp._id));
    // «عهدي»: the employee reads his own custody list in HR.
    const mine = await api(fx.t.omar).get(`/hr/employees/${omarEmp._id}/custody`);
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((c: { assetTag: string }) => c.assetTag)).toContain(a.number);
    expect(await Notification.countDocuments({ userId: fx.u.omar._id, type: 'it.asset.assigned' })).toBe(1);
    // A device held is not handed over again, nor retired.
    expect((await move(fx.t.turki, a._id, { kind: 'assign', employeeId: String(omarEmp._id) })).body.error.message).toContain('استرده أولاً');
    expect((await api(fx.t.faisal).post(`/it/assets/${a._id}/retire`, { reason: 'قديم' })).body.error.message).toContain('استرده قبل الاستبعاد');
    const back = await move(fx.t.turki, a._id, { kind: 'return', condition: 'سليم' });
    expect(back.body).toMatchObject({ holderEmployeeId: null, holderName: '' });
    expect((await Custody.findById(row!._id))!.returnedAt).not.toBeNull();
    expect((await Custody.findById(row!._id))!.condition).toBe('سليم');
    expect(await Notification.countDocuments({ userId: fx.u.omar._id, type: 'it.asset.returned' })).toBe(1);
    expect((await move(fx.t.turki, a._id, { kind: 'return' })).body.error.message).toContain('ليس لدى أحد');
    expect(await AuditLog.countDocuments({ resource: 'hr.custody', resourceId: String(row!._id) })).toBe(2);
    expect(await AuditLog.countDocuments({ resource: 'it.assets', resourceId: a._id })).toBeGreaterThanOrEqual(3);
  });

  it('nobody hands a device to himself or records the return of a device he holds; a damaged device is not handed over; an employee off duty is refused', async () => {
    const fx = await itSetup();
    const mohEmp = await Employee.findOne({ userId: fx.u.mohammed._id });
    const a = await newAsset(fx);
    const self = await move(fx.t.mohammed, a._id, { kind: 'assign', employeeId: String(mohEmp!._id) });
    expect(self.status).toBe(403);
    expect(self.body.error.message).toContain('لا يسلّم موظف التقنية جهازاً لنفسه');
    expect((await move(fx.t.turki, a._id, { kind: 'assign', employeeId: String(mohEmp!._id) })).status).toBe(200);
    const ret = await move(fx.t.mohammed, a._id, { kind: 'return' });
    expect(ret.status).toBe(403);
    expect(ret.body.error.message).toContain('يسجّله زميل');
    expect((await asset(fx.t.mohammed, a._id)).can.return).toBe(false);
    expect((await move(fx.t.faisal, a._id, { kind: 'return' })).status).toBe(200);
    await move(fx.t.faisal, a._id, { kind: 'status', status: 'damaged', reason: 'سقط وانكسر' });
    expect((await move(fx.t.turki, a._id, { kind: 'assign', employeeId: String(mohEmp!._id) })).body.error.message).toContain('تالف');
    const gone = await makeEmployee(fx.u.salem, fx.dept.ops._id, 851, { status: 'terminated' });
    const b = await newAsset(fx);
    expect((await move(fx.t.turki, b._id, { kind: 'assign', employeeId: String(gone._id) })).body.error.message).toContain('ليس على رأس العمل');
  });

  it('HR’s own custody return (end of service) writes IT’s return movement; the end-of-service step lists the devices and computes «أُرجعت الأجهزة»', async () => {
    const fx = await itSetup();
    const eos = await itOffboarding(fx);
    const a = await newAsset(fx);
    await move(fx.t.mohammed, a._id, { kind: 'assign', employeeId: eos.employeeId });
    const before = await support(fx.t.turki, 'offboarding', eos._id);
    const fact = (body: { facts: { labelAr: string; value: string }[] }, label: string) => body.facts.find((f) => f.labelAr === label)?.value;
    expect(fact(before.body, 'الأجهزة التقنية لدى الموظف')).toContain(a.number);
    expect(fact(before.body, 'أُرجعت الأجهزة')).toBe('لا — 1 لدى الموظف');
    // The confirm action has no «أُرجعت الأجهزة» box: it is computed (Q31).
    expect(before.body.actions[0].fields.map((f: { key: string }) => f.key)).toEqual(['note']);
    // HR closes the custody row on its own screen: IT's register follows.
    await Custody.updateOne({ assetId: a._id }, { $set: { returnedAt: new Date(), condition: 'أُعيد عند المخالصة' } });
    const after = await asset(fx.t.mohammed, a._id);
    expect(after.holderEmployeeId).toBeNull();
    expect(after.movements.at(-1)).toMatchObject({ kindAr: 'استرداد من الموظف', byName: 'الموارد البشرية' });
    expect(fact((await support(fx.t.turki, 'offboarding', eos._id)).body, 'أُرجعت الأجهزة')).toBe('نعم');
    // A device still held at confirmation is recorded as not returned, whatever was sent.
    const b = await newAsset(fx);
    await move(fx.t.mohammed, b._id, { kind: 'assign', employeeId: eos.employeeId });
    const ok = await itAct(fx.t.turki, 'offboarding', eos._id, { action: 'confirm', note: 'أُغلقت الحسابات؛ اللابتوب الثاني لم يُسلَّم', values: { assetsReturned: true } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await Offboarding.findById(eos._id))!.it).toMatchObject({ assetsReturned: false });
  });
});

describe('IT it2 — retirement, import and maintenance [IT §7.3 «سجل الصيانة السابقة»; DECISIONS §32 Q11, Q12]', () => {
  it('only the IT manager retires, with a reason; a retired device is read-only and out of the counts', async () => {
    const fx = await itSetup();
    const a = await newAsset(fx);
    await newAsset(fx);
    const r = await api(fx.t.faisal).post(`/it/assets/${a._id}/retire`, { reason: 'انتهى عمره التشغيلي' });
    expect(r.body).toMatchObject({ retired: true, can: { edit: false, move: false, retire: false } });
    expect((await api(fx.t.mohammed).get('/it/assets')).body.counts.total).toBe(1);
    expect((await api(fx.t.mohammed).get('/it/assets?retired=true')).body.items.map((x: Asset) => x.number)).toEqual([a.number]);
    expect((await move(fx.t.mohammed, a._id, { kind: 'status', status: 'working', reason: 'أُصلح' })).body.error.message).toContain('مستبعد');
    expect((await api(fx.t.mohammed).patch(`/it/assets/${a._id}`, { notes: 'x' })).body.error.message).toContain('مستبعد');
  });

  it('import is all or nothing and names the row of each refusal', async () => {
    const fx = await itSetup();
    const existing = await newAsset(fx, { tag: 'OLD-0001' });
    const rows = [
      { tag: 'OLD-0002', typeCode: 'computer', serialNumber: 'PC-1', receivedAt: '2024-03-01' },
      { typeCode: 'printer', serialNumber: 'PR-1', receivedAt: '2024-03-01', costHalalas: 120000 },
      { tag: 'OLD-0001', typeCode: 'kettle', serialNumber: 'PC-1', receivedAt: '2024-03-01' },
    ];
    const bad = await api(fx.t.faisal).post('/it/assets/import', { rows: [...rows, { typeCode: 'computer', serialNumber: 'PC-1', receivedAt: '2024-03-01' }] });
    expect(bad.status).toBe(400);
    const paths = bad.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['rows.2.typeCode', 'rows.2.tag', 'rows.3.serialNumber']));
    expect(await ItAsset.countDocuments()).toBe(1);
    const ok = await api(fx.t.faisal).post('/it/assets/import', { rows: rows.slice(0, 2) });
    expect(ok.body).toEqual({ imported: 2 });
    const numbers = (await ItAsset.find().sort({ number: 1 })).map((x) => x.number);
    expect(numbers).toEqual(['ITA-00001', 'OLD-0001', 'OLD-0002']);
    expect(existing.number).toBe('OLD-0001');
  });

  it('the maintenance log is append-only: who did it is an IT member or a named vendor, the day is not in the future, a correction supersedes', async () => {
    const fx = await itSetup();
    const a = await newAsset(fx);
    const ticket = await itTicket(fx.t.omar);
    const add = (body: Record<string, unknown>) => api(fx.t.mohammed).post(`/it/assets/${a._id}/maintenance`, body);
    expect((await add({ kind: 'corrective', day: day(-1), description: 'تغيير القرص' })).body.error.message).toContain('من نفّذ الصيانة');
    expect((await add({ kind: 'corrective', day: day(2), description: 'تغيير القرص', byUserId: String(fx.u.turki._id) })).body.error.message).toContain('المستقبل');
    expect((await add({ kind: 'corrective', day: day(-1), description: 'تغيير القرص', byUserId: String(fx.u.omar._id) })).body.error.message).toContain('ليس من موظفي التقنية');
    const first = await add({ kind: 'corrective', day: day(-1), description: 'تغيير القرص', byUserId: String(fx.u.turki._id), ticketId: ticket._id, costHalalas: 25000 });
    expect(first.status).toBe(201);
    const rowId = first.body.maintenance[0]._id;
    const fix = await add({ kind: 'corrective', day: day(-1), description: 'تغيير القرص والذاكرة', vendorName: 'مورد صيانة تجريبي', supersedesId: rowId });
    expect(fix.body.maintenance.map((m: { superseded: boolean; byName: string }) => [m.superseded, m.byName])).toEqual(
      expect.arrayContaining([
        [true, 'turki'],
        [false, 'مورد صيانة تجريبي'],
      ]),
    );
    expect(await ItMaintenance.countDocuments({ assetId: a._id })).toBe(2);
    expect((await api(fx.t.ceo).post(`/it/assets/${a._id}/maintenance`, {})).status).toBe(403);
  });
});

describe('IT it2 — devices received through Procurement [PRC §5; DECISIONS §32 Q13, §31 Q18]', () => {
  async function deviceOrder(fx: ItFx, number = 'PO-2026-00077') {
    const party = await Party.create({ legalNameAr: 'مورد أجهزة تجريبي', normalizedName: 'مورد اجهزه تجريبي', roles: ['supplier'] });
    const deviceLine = new Types.ObjectId();
    const containerLine = new Types.ObjectId();
    const order = await PrcOrder.create({
      number,
      sourceType: 'prc_request',
      sourceId: new Types.ObjectId(),
      sourceNumber: 'PRQ-2026-00077',
      departmentId: fx.dept.it._id,
      partyId: party._id,
      supplier: { legalNameAr: party.legalNameAr },
      approvedHalalas: 1_500_000,
      lines: [
        { _id: deviceLine, description: 'لابتوب للموظفين', quantity: 3, unit: 'جهاز', unitPriceHalalas: 420_000, netHalalas: 1_260_000 },
        { _id: containerLine, description: 'حاوية', quantity: 1, unit: 'حاوية', unitPriceHalalas: 100_000, netHalalas: 100_000, registryType: 'clothes' },
      ],
      vatRatePercent: 15,
      netHalalas: 1_360_000,
      vatHalalas: 204_000,
      totalHalalas: 1_564_000,
      expectedDeliveryDate: day(-2),
      deliveryPlace: 'المستودع',
      supplyState: 'partially_received',
    });
    await PrcReceipt.create({
      orderId: order._id,
      sourceType: 'prc_request',
      sourceId: order.sourceId,
      kind: 'receipt',
      seq: 1,
      day: day(-1),
      lines: [
        { lineId: deviceLine, received: 3, accepted: 2, rejected: 1 },
        { lineId: containerLine, received: 1, accepted: 1 },
      ],
      recordedByUserId: fx.u.faisal._id,
    });
    return { orderId: String(order._id), lineId: String(deviceLine) };
  }

  it('the queue shows device lines (not container lines) with what is left; registration never exceeds the accepted quantity and copies the unit price; Procurement is untouched', async () => {
    const fx = await itSetup();
    const o = await deviceOrder(fx);
    const q = await api(fx.t.mohammed).get('/it/assets/received');
    expect(q.body.items).toHaveLength(1);
    expect(q.body.items[0]).toMatchObject({ orderNumber: 'PO-2026-00077', description: 'لابتوب للموظفين', accepted: 2, registered: 0, remaining: 2 });
    const body = { ...o, typeCode: 'laptop', serialNumbers: ['LP-A', 'LP-B', 'LP-C'] };
    const over = await api(fx.t.mohammed).post('/it/assets/received', body);
    expect(over.status).toBe(400);
    expect(over.body.error.message).toContain('يبقى 2 فقط');
    expect((await api(fx.t.mohammed).post('/it/assets/received', { ...body, serialNumbers: ['LP-A', 'lp-a'] })).body.error.message).toContain('مكرر');
    const ok = await api(fx.t.mohammed).post('/it/assets/received', { ...body, serialNumbers: ['LP-A', 'LP-B'] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.items).toHaveLength(0);
    const made = await ItAsset.find({ 'source.kind': 'prc_receipt' }).sort({ number: 1 });
    expect(made.map((x) => [x.number, x.costHalalas, x.costSource, x.receivedAt])).toEqual([
      ['ITA-00001', 420_000, 'procurement', day(-1)],
      ['ITA-00002', 420_000, 'procurement', day(-1)],
    ]);
    expect((await api(fx.t.mohammed).post('/it/assets/received', { ...body, serialNumbers: ['LP-C'] })).body.error.message).toContain('يبقى 0 فقط');
    // The order's cost is not edited by anyone in IT.
    expect((await api(fx.t.faisal).patch(`/it/assets/${made[0]._id}`, { costHalalas: 1 })).body.error.message).toContain('من أمر الشراء');
    expect((await PrcReceipt.findOne({ orderId: o.orderId }))!.lines[0].accepted).toBe(2);
  });

  it('a received line that is not an IT device leaves the queue with its reason, never after a device of it was registered', async () => {
    const fx = await itSetup();
    const o = await deviceOrder(fx);
    expect((await api(fx.t.mohammed).post('/it/assets/received/skip', { ...o, reason: '' })).status).toBe(400);
    expect((await api(fx.t.omar).post('/it/assets/received/skip', { ...o, reason: 'ليس جهازاً' })).status).toBe(403);
    await api(fx.t.mohammed).post('/it/assets/received', { ...o, typeCode: 'laptop', serialNumbers: ['LP-A'] });
    expect((await api(fx.t.mohammed).post('/it/assets/received/skip', { ...o, reason: 'ليس جهازاً تقنياً' })).body.error.message).toContain('لا يُستبعد');
    const locks = await deviceOrder(fx, 'PO-2026-00078');
    const ok = await api(fx.t.turki).post('/it/assets/received/skip', { ...locks, reason: 'أقفال حاويات — ليست جهازاً تقنياً' });
    expect(ok.status).toBe(200);
    expect(ok.body.skipped).toBe(1);
    expect(ok.body.items.map((i: { orderNumber: string }) => i.orderNumber)).toEqual(['PO-2026-00077']);
    expect((await api(fx.t.mohammed).post('/it/assets/received', { ...locks, typeCode: 'laptop', serialNumbers: ['LK-1'] })).status).toBe(404);
    expect((await api(fx.t.turki).post('/it/assets/received/skip', { ...locks, reason: 'مرة ثانية' })).status).toBe(404);
  });
});

describe('IT it2 — alerts on empty days [DECISIONS §32 Q16, Q21]', () => {
  it('no warranty, preventive or renewal alert while the days are empty; once set, one alert, once', async () => {
    const fx = await itSetup();
    const a = await newAsset(fx, { warrantyEnd: day(10), receivedAt: day(-40) });
    await api(fx.t.mohammed).post('/it/subscriptions', { nameAr: 'ترخيص مكتبي', kind: 'ترخيص برنامج', period: 'yearly', costHalalas: 90000, startDate: day(-355), renewalDate: day(10), assetIds: [a._id] });
    expect(await runItAssetAlerts()).toEqual({ warranty: 0, preventive: 0, renewals: 0 });
    // Expired is a fact on the page, not an alert.
    const old = await newAsset(fx, { warrantyEnd: day(-3) });
    expect((await asset(fx.t.mohammed, old._id)).warrantyAr).toBe('الضمان منتهٍ');
    expect((await asset(fx.t.mohammed, a._id)).preventive).toMatchObject({ intervalDays: null, dueDay: null });
    expect((await api(fx.t.mohammed).put('/it/settings/it.assets.warrantyAlertDays', { value: 30 })).status).toBe(403);
    expect((await api(fx.t.faisal).put('/it/settings/it.assets.warrantyAlertDays', { value: 0 })).body.error.message).toContain('يوم واحد على الأقل');
    for (const [key, value] of [
      ['it.assets.warrantyAlertDays', 30],
      ['it.assets.preventiveIntervalDays', { laptop: 30 }],
      ['it.subscriptions.renewalAlertDays', 15],
    ] as const)
      expect((await api(fx.t.faisal).put(`/it/settings/${key}`, { value })).status).toBe(200);
    expect(await runItAssetAlerts()).toEqual({ warranty: 1, preventive: 2, renewals: 1 });
    expect(await runItAssetAlerts()).toEqual({ warranty: 0, preventive: 0, renewals: 0 });
    expect(await Notification.countDocuments({ userId: fx.u.faisal._id, type: 'it.asset.warranty' })).toBe(1);
    expect(await Notification.countDocuments({ userId: fx.u.turki._id, type: 'it.asset.preventive' })).toBe(2);
    expect((await api(fx.t.mohammed).get(`/it/assets/${a._id}`)).body.warranty).toBe('soon');
  });
});

describe('IT it2 — subscriptions with the budget on each device [IT closing note; DECISIONS §32 Q21]', () => {
  it('an equal split sums to the cost in whole halalas; a typed split must sum to it; each device page lists its share; the vendor is a supplier party', async () => {
    const fx = await itSetup();
    const [a, b, c] = [await newAsset(fx), await newAsset(fx), await newAsset(fx)];
    const base = { nameAr: 'خدمة سحابية للبريد', kind: 'خدمة سحابية', period: 'monthly', costHalalas: 1000, startDate: day(-10), renewalDate: day(20) };
    const eq = await api(fx.t.mohammed).post('/it/subscriptions', { ...base, assetIds: [a._id, b._id, c._id] });
    expect(eq.status, JSON.stringify(eq.body)).toBe(201);
    expect(eq.body.devices.map((d: { shareHalalas: number }) => d.shareHalalas)).toEqual([334, 333, 333]);
    expect(eq.body).toMatchObject({ state: 'active', stateAr: 'ساري', periodAr: 'شهري' });
    const wrong = await api(fx.t.mohammed).post('/it/subscriptions', { ...base, assetIds: [a._id, b._id], split: 'per_device', perDevice: [{ assetId: a._id, halalas: 600 }, { assetId: b._id, halalas: 300 }] });
    expect(wrong.body.error.message).toContain('لا يساوي تكلفة الاشتراك');
    const typed = await api(fx.t.mohammed).post('/it/subscriptions', { ...base, assetIds: [a._id, b._id], split: 'per_device', perDevice: [{ assetId: a._id, halalas: 700 }, { assetId: b._id, halalas: 300 }] });
    expect(typed.status).toBe(201);
    const page = await asset(fx.t.ceo, a._id);
    expect(page.subscriptions.map((s: { shareHalalas: number }) => s.shareHalalas).sort()).toEqual([334, 700]);
    expect((await api(fx.t.mohammed).post('/it/subscriptions', { ...base, kind: 'اشتراك مجلة' })).body.error.message).toContain('ليس في القائمة');
    const customer = await Party.create({ legalNameAr: 'عميل تجريبي', normalizedName: 'عميل تجريبي', roles: ['customer'] });
    expect((await api(fx.t.mohammed).post('/it/subscriptions', { ...base, partyId: String(customer._id) })).body.error.message).toContain('سجل الموردين');
    expect((await api(fx.t.mohammed).post('/it/subscriptions', { ...base, renewalDate: day(-20) })).body.error.message).toContain('بعد تاريخ البداية');
    const list = await api(fx.t.ceo).get('/it/subscriptions');
    expect(list.body).toMatchObject({ canEdit: false });
    expect(list.body.items).toHaveLength(2);
    expect((await api(fx.t.ceo).post('/it/subscriptions', base)).status).toBe(403);
  });
});

describe('IT it2 — the device on IT’s file [plan §3.1]', () => {
  it('IT links a request to its device(s); the device page lists the request; an unknown device is refused', async () => {
    const fx = await itSetup();
    const a = await newAsset(fx);
    const ticket = await itTicket(fx.t.omar);
    expect((await api(fx.t.mohammed).patch(`/it/support/ticket/${ticket._id}`, { assetIds: [String(new Types.ObjectId())] })).body.error.message).toContain('غير موجود');
    const linked = await api(fx.t.mohammed).patch(`/it/support/ticket/${ticket._id}`, { assetIds: [a._id] });
    expect(linked.body.assets.map((x: { number: string }) => x.number)).toEqual([a.number]);
    expect(linked.body.log.at(-1)).toMatchObject({ type: 'assets', note: `الأجهزة: ${a.number}` });
    expect((await asset(fx.t.ceo, a._id)).tickets.map((t: { number: string }) => t.number)).toEqual([ticket.number]);
    expect((await api(fx.t.omar).patch(`/it/support/ticket/${ticket._id}`, { assetIds: [a._id] })).status).toBe(403);
  });
});
