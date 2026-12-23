import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { Branch, Site } from '../../core/org/model';
import { testApp, auth } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { opsApi as api, opsSetup, rentalAtOps, type OpsFx } from '../../test/opsFixtures';
import { RentalInspection } from '../sales/requests.model';
import { rebuildJobs } from './jobs.service';
import { runReturnDueAlerts } from './containers.service';
import { OpsContainer, OpsContainerMovement } from './model';

const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const CLOTHES = 'حاويات عيني للملابس';
async function sites() {
  const b1 = await Branch.create({ code: 'BR-T1', nameAr: 'فرع تجريبي ١', region: 'الرياض', city: 'الرياض' });
  const b2 = await Branch.create({ code: 'BR-T2', nameAr: 'فرع تجريبي ٢', region: 'المنطقة الشرقية', city: 'الدمام' });
  const riyadh = await Site.create({ branchId: b1._id, nameAr: 'مستودع تجريبي', location: { type: 'Point', coordinates: [46.7, 24.7] } });
  const dammam = await Site.create({ branchId: b2._id, nameAr: 'مستودع تجريبي ٢', location: { type: 'Point', coordinates: [50.1, 26.4] } });
  return { riyadh: String(riyadh._id), dammam: String(dammam._id) };
}
const add = (fx: OpsFx, body: Record<string, unknown>, token = fx.t.khalid) => api(token).post('/ops/containers', { typeLabel: CLOTHES, ...body });
const move = (token: string, body: Record<string, unknown>) => api(token).post('/ops/containers/move', body);

describe('Operations O3 — containers, vehicles, deliveries, availability [OPS §2.3; DECISIONS §28 Q3, Q4, Q5, Q9]', () => {
  it('the registry: numbers without a year, painted numbers kept, the type list, the manager adds, a QR that carries only a token', async () => {
    const fx = await opsSetup();
    const s = await sites();
    expect((await add(fx, { siteId: s.riyadh }, fx.t.turki)).status).toBe(403);
    expect((await add(fx, { typeLabel: 'نوع غير معروف', siteId: s.riyadh })).status).toBe(400);
    const a = await add(fx, { siteId: s.riyadh, size: '1100 لتر', capacity: { value: 1100, unit: 'لتر' } });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ number: 'CON-00001', statusAr: 'متاحة', location: { region: 'الرياض', city: 'الرياض', lat: 24.7, lng: 46.7 } });
    expect((await add(fx, { number: 'EY-0042', siteId: s.riyadh })).body.number).toBe('EY-0042');
    expect((await add(fx, { number: 'ey-0042', siteId: s.riyadh })).status).toBe(409);
    expect(a.body.qrUrl).toMatch(/\/ops\/c\/[A-Za-z0-9_-]{16}$/);
    expect(a.body.qrUrl).not.toContain('CON-00001');
    const token = a.body.qrUrl.split('/').pop();
    expect((await api(fx.t.fahad).get(`/ops/containers/by-token/${token}`)).body.id).toBe(a.body._id);
    const svg = await request(testApp()).get(`/api/v1/ops/containers/${a.body._id}/qr.svg`).set(auth(fx.t.turki));
    expect(svg.headers['content-type']).toContain('image/svg+xml');
    // The status never changes by editing the container — only by a movement.
    expect((await api(fx.t.khalid).patch(`/ops/containers/${a.body._id}`, { status: 'unfit' })).status).toBe(400);
    expect((await api(fx.t.sami).get('/ops/containers')).status).toBe(403);
  });

  it('starting stock by Excel: a dry run lists the errors, nothing is written until every row is valid', async () => {
    const fx = await opsSetup();
    const tpl = await request(testApp()).get('/api/v1/ops/containers/import/template').set(auth(fx.t.khalid)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(tpl.status).toBe(200);
    const file = async (rows: unknown[][]) => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('x');
      ws.addRow(['الرقم', 'النوع', 'المقاس', 'السعة', 'وحدة السعة', 'المنطقة', 'المدينة', 'العنوان', 'الحالة', 'ملاحظات الحالة']);
      for (const r of rows) ws.addRow(r);
      return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    };
    const bad = await file([['EY-1', CLOTHES, '', '', '', 'الرياض', '', '', 'متاحة', ''], ['EY-1', 'نوع خطأ', '', '', '', 'منطقة خطأ', '', '', 'محجوزة', '']]);
    const pre = await api(fx.t.khalid).post('/ops/containers/import', { fileBase64: bad, dryRun: false });
    expect(pre.body).toMatchObject({ rows: 2, valid: 1, imported: 0 });
    expect(pre.body.errors[0].errors).toEqual(expect.arrayContaining(['النوع ليس من القائمة', 'المنطقة ليست من القائمة', 'الرقم مكرر في الملف']));
    expect(await OpsContainer.countDocuments()).toBe(0);
    const good = await file([['EY-1', CLOTHES, '', 240, 'لتر', 'الرياض', 'الرياض', 'مستودع', 'متاحة', ''], ['', 'حاويات النفايات', '20 ياردة', '', '', 'المنطقة الشرقية', 'الدمام', '', 'تحت الصيانة', 'باب مكسور']]);
    expect((await api(fx.t.turki).post('/ops/containers/import', { fileBase64: good, dryRun: false })).status).toBe(403);
    const done = await api(fx.t.khalid).post('/ops/containers/import', { fileBase64: good, dryRun: false });
    expect(done.body).toMatchObject({ rows: 2, valid: 2, imported: 2 });
    expect(await OpsContainerMovement.countDocuments({ kind: 'opening' })).toBe(2);
    const list = await api(fx.t.turki).get('/ops/containers');
    expect(list.body.counts.byStatus).toMatchObject({ available: 1, maintenance: 1 });
  });

  it('from a supplier (Q9): the desk records the receipt with its document; Procurement gets the event', async () => {
    const fx = await opsSetup();
    const s = await sites();
    const doc = await upload(fx.t.turki, 'supplier-receipt.pdf');
    expect((await api(fx.t.fahad).post('/ops/containers/receive', { supplierName: 'مورد تجريبي', documentAttachmentId: doc, typeLabel: CLOTHES, count: 2, siteId: s.riyadh, receivedAt: '2026-11-30' })).status).toBe(403);
    const r = await api(fx.t.turki).post('/ops/containers/receive', { supplierName: 'مورد تجريبي', documentAttachmentId: doc, typeLabel: CLOTHES, count: 3, siteId: s.riyadh, receivedAt: '2026-11-30' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.numbers).toEqual(['CON-00001', 'CON-00002', 'CON-00003']);
    expect(await OpsContainerMovement.countDocuments({ kind: 'received_supplier', 'supplier.name': 'مورد تجريبي' })).toBe(3);
    expect(await Outbox.exists({ type: 'ops.stock.received' })).toBeTruthy();
  });

  it('the delivery flow [§2.3 خامساً]: reserve on the visit, delivered when it finishes (holder, place, return date), due back told once, recovered by the field employee with condition and storage', async () => {
    const fx = await opsSetup();
    const s = await sites();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const c1 = (await add(fx, { siteId: s.riyadh })).body;
    const c2 = (await add(fx, { siteId: s.riyadh })).body;
    const v = (await api(fx.t.turki).post(`/ops/requests/sales_request/${rental.id}/visits`, { type: 'deliver', scheduledStart: inHours(1), assigneeUserIds: [String(fx.u.fahad._id)], final: true })).body;
    expect((await move(fx.t.fahad, { kind: 'reserved', containerIds: [c1._id, c2._id], visitId: v._id })).status).toBe(403); // the desk reserves
    expect((await move(fx.t.turki, { kind: 'reserved', containerIds: [c1._id, c2._id], visitId: v._id })).body.moved).toBe(2);
    expect((await move(fx.t.turki, { kind: 'reserved', containerIds: [c1._id], visitId: v._id })).status).toBe(400); // already reserved
    await api(fx.t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'start' });
    const photo = await upload(fx.t.fahad, 'drop.jpg', 'image/jpeg');
    await api(fx.t.fahad).patch(`/ops/visits/${v._id}`, { photosAfter: [photo] });
    const proof = await upload(fx.t.fahad, 'signed.pdf');
    expect((await api(fx.t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'finish', proofAttachmentId: proof })).body.stateAr).toBe('تمت');
    const delivered = (await api(fx.t.turki).get(`/ops/containers/${c1._id}`)).body;
    expect(delivered).toMatchObject({ statusAr: 'تم تسليمها', holder: { name: 'شركة تجريبية للتغليف', sourceNumber: rental.number }, location: { region: 'الرياض' } });
    expect(new Date(delivered.expectedReturnAt).getTime() - new Date(delivered.deliveredAt).getTime()).toBe(30 * 86_400_000);
    // Due back: told once.
    const later = new Date(Date.now() + 31 * 86_400_000);
    expect((await runReturnDueAlerts(later)).notified).toBe(2);
    expect((await runReturnDueAlerts(later)).notified).toBe(0);
    expect(await Notification.exists({ userId: fx.u.turki._id, type: 'ops.container.return_due' })).toBeTruthy();
    // Recovery on a «استلام» visit by the field employee: condition and storage required; the visit can then finish.
    const back = (await api(fx.t.turki).post(`/ops/requests/sales_request/${rental.id}/visits`, { type: 'receive', scheduledStart: inHours(2), assigneeUserIds: [String(fx.u.yousef._id)] })).body;
    await api(fx.t.yousef).post(`/ops/visits/${back._id}/actions`, { action: 'start' });
    expect((await move(fx.t.yousef, { kind: 'recovered', containerIds: [c1._id], visitId: back._id, siteId: s.riyadh })).status).toBe(400);
    expect((await move(fx.t.fahad, { kind: 'recovered', containerIds: [c1._id], visitId: back._id, siteId: s.riyadh, condition: 'سليمة' })).status).toBe(403); // not his visit
    const rec = await move(fx.t.yousef, { kind: 'recovered', containerIds: [c1._id], visitId: back._id, siteId: s.dammam, condition: 'خدش في الغطاء' });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    expect((await api(fx.t.turki).get(`/ops/containers/${c1._id}`)).body).toMatchObject({ statusAr: 'متاحة', holder: null, location: { region: 'المنطقة الشرقية' }, conditionNote: 'خدش في الغطاء' });
    expect((await api(fx.t.yousef).post(`/ops/visits/${back._id}/actions`, { action: 'finish' })).body.stateAr).toBe('تمت');
    const moves = (await api(fx.t.turki).get(`/ops/containers/${c1._id}`)).body.movements.map((m: { kind: string }) => m.kind);
    expect(moves).toEqual(['opening', 'reserved', 'delivered', 'recovered']);
    // Out of service: the manager only, with a reason.
    expect((await move(fx.t.turki, { kind: 'unfit', containerIds: [c2._id], reason: 'x' })).status).toBe(403);
    expect((await move(fx.t.khalid, { kind: 'to_maintenance', containerIds: [c1._id] })).status).toBe(400);
    expect((await move(fx.t.turki, { kind: 'to_maintenance', containerIds: [c1._id], reason: 'غطاء مكسور' })).body.moved).toBe(1);
    // The deliveries page counts per request.
    const d = await api(fx.t.turki).get('/ops/deliveries');
    expect(d.body.items.find((i: { number: string }) => i.number === rental.number)).toMatchObject({ delivered: 1, returnDue: 0 }); // due back 30 days from now
  });

  it('vehicles: the manager adds, the desk books without overlap, «في مهمة» from a running booking, maintenance blocks, the driver is told', async () => {
    const fx = await opsSetup();
    const s = await sites();
    const body = { plate: 'تجريبي-١٢٣', typeLabel: 'شاحنة صغيرة', capacity: { value: 3, unit: 'طن' }, homeSiteId: s.riyadh, serviceAreas: [{ region: 'الرياض' }], driverUserId: String(fx.u.yousef._id) };
    expect((await api(fx.t.turki).post('/ops/vehicles', body)).status).toBe(403);
    const v = await api(fx.t.khalid).post('/ops/vehicles', body);
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    expect(v.body).toMatchObject({ statusAr: 'متاحة', homeRegion: 'الرياض', driverName: fx.u.yousef.displayNameAr });
    expect((await api(fx.t.khalid).post('/ops/vehicles', body)).status).toBe(409);
    const slot = { from: inHours(-1), to: inHours(2) };
    const b = await api(fx.t.turki).post('/ops/vehicles/bookings', { vehicleId: v.body._id, ...slot });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body.statusAr).toBe('في مهمة');
    // QA-e SUS-2: the vehicle log keeps the booking's window as dates (the page formats them), never as text in `to`.
    expect(b.body.events.find((e: { type: string }) => e.type === 'booked')).toMatchObject({ to: null, bookedFrom: slot.from, bookedTo: slot.to });
    expect(await Notification.exists({ userId: fx.u.yousef._id, type: 'ops.vehicle.booked' })).toBeTruthy();
    expect((await api(fx.t.turki).post('/ops/vehicles/bookings', { vehicleId: v.body._id, from: inHours(1), to: inHours(3) })).status).toBe(409);
    expect((await api(fx.t.turki).post(`/ops/vehicles/${v.body._id}/status`, { status: 'maintenance' })).status).toBe(400);
    expect((await api(fx.t.turki).post(`/ops/vehicles/${v.body._id}/status`, { status: 'unavailable', reason: 'x' })).status).toBe(403);
    expect((await api(fx.t.turki).post(`/ops/vehicles/${v.body._id}/status`, { status: 'maintenance', reason: 'تغيير الإطارات' })).body.statusAr).toBe('تحت الصيانة');
    expect((await api(fx.t.turki).post('/ops/vehicles/bookings', { vehicleId: v.body._id, from: inHours(10), to: inHours(12) })).status).toBe(400);
  });

  it('availability by region [§2.3 رابعاً]: the region asked for, then the other regions nearest first; free vehicles in the window', async () => {
    const fx = await opsSetup();
    const s = await sites();
    for (let i = 0; i < 2; i++) await add(fx, { siteId: s.riyadh });
    for (let i = 0; i < 3; i++) await add(fx, { siteId: s.dammam });
    await add(fx, { typeLabel: 'حاويات النفايات', siteId: s.riyadh });
    await api(fx.t.khalid).post('/ops/vehicles', { plate: 'تجريبي-١', typeLabel: 'شاحنة', homeSiteId: s.riyadh, serviceAreas: [{ region: 'الرياض' }] });
    await api(fx.t.khalid).post('/ops/vehicles', { plate: 'تجريبي-٢', typeLabel: 'شاحنة', homeSiteId: s.dammam, serviceAreas: [{ region: 'المنطقة الشرقية' }] });
    const a = await api(fx.t.turki).get(`/ops/availability?region=${encodeURIComponent('الرياض')}&typeLabel=${encodeURIComponent(CLOTHES)}&count=4&lat=24.6&lng=46.6`);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.containers).toMatchObject({ available: 2, enough: false, otherRegions: [{ region: 'المنطقة الشرقية', count: 3 }] });
    expect(a.body.containers.otherRegions[0].nearestKm).toBeGreaterThan(300);
    expect(a.body.vehicles.inRegion.map((v: { plate: string }) => v.plate)).toEqual(['تجريبي-١']);
    expect(a.body.vehicles.otherRegions.map((v: { plate: string }) => v.plate)).toEqual(['تجريبي-٢']);
    expect((await api(fx.t.fahad).get(`/ops/availability?region=${encodeURIComponent('الرياض')}`)).status).toBe(403);
  });

  it('rental inspections name a registered container by its number (plan §11 item 6)', async () => {
    const fx = await opsSetup();
    const s = await sites();
    const rental = await rentalAtOps(fx);
    await add(fx, { number: 'EY-0777', siteId: s.riyadh });
    const photo = await upload(fx.t.turki, 'before.jpg', 'image/jpeg');
    const r = await api(fx.t.turki).post(`/sales/requests/${rental.id}/inspections`, { phase: 'before_delivery', containerNumber: 'ey-0777', photoIds: [photo], containerCondition: 'سليمة' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const row = await RentalInspection.findOne({ requestId: rental.id }).lean();
    expect(row).toMatchObject({ containerNumber: 'EY-0777' });
    expect(row!.containerId).toBeTruthy();
  });
});
