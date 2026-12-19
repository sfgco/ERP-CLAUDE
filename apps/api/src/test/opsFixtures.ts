import { expect } from 'vitest';
import { csApi, csSetup, conversation, transfer } from './csFixtures';
import { loginAs, makeUser } from './helpers';

/**
 * Operations fixtures [DECISIONS §28 Q11] on top of the Customer Service ones (every department exists there):
 *  - khalid — manager of Operations (implied «مدير التشغيل»)
 *  - turki — member of Operations with «موظف التشغيل» granted
 *  - fahad, yousef — members of Operations only (implied «الموظف الميداني»)
 *  - saleh / sami — Sales manager / rep; reem — Sustainability manager; arwa — Customer Service agent; ceo — executive.
 * Names, phones and plates are invented.
 */
export const opsApi = csApi;
export async function opsSetup() {
  const fx = await csSetup();
  const fahad = await makeUser('fahad@eayni.local', [{ role: 'employee' }], { departmentId: fx.dept.ops._id });
  const yousef = await makeUser('yousef@eayni.local', [{ role: 'employee' }], { departmentId: fx.dept.ops._id });
  const u = { ...fx.u, fahad, yousef };
  const t = { ...fx.t, fahad: await loginAs(fahad.email), yousef: await loginAs(yousef.email) };
  return { ...fx, u, t };
}
export type OpsFx = Awaited<ReturnType<typeof opsSetup>>;

/** A Sales customer owned by the rep. */
export async function salesCustomer(fx: OpsFx, nameAr = 'شركة تجريبية للتغليف', phone = '0500000071') {
  const c = await opsApi(fx.t.sami).post('/crm/customers', { nameAr, source: 'field_visits', phone, region: 'الرياض', city: 'الرياض' });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  return c.body._id as string;
}
/** A container rental sent straight to Operations [SAL §5.5]. */
export async function rentalAtOps(fx: OpsFx, customerId?: string) {
  const cid = customerId ?? (await salesCustomer(fx));
  const r = await opsApi(fx.t.sami).post('/sales/requests', { type: 'containerRental', customerId: cid, details: { containerCount: 2, deliveryZone: 'inside_eastern', region: 'الرياض', address: 'حي تجريبي — موقع العمل', rentalDurationDays: 30, visitCount: 1, materialCodes: ['none'] } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const sent = await opsApi(fx.t.sami).post(`/sales/requests/${r.body._id}/transition`, { transition: 'send_to_operations' });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return { id: r.body._id as string, number: r.body.number as string, customerId: cid };
}
/** A scrap request with an assessment visit asked from Operations [SAL §5.6, OPS §2.2]. */
export async function scrapAtOps(fx: OpsFx, customerId?: string) {
  const cid = customerId ?? (await salesCustomer(fx, 'مصنع تجريبي', '0500000072'));
  const r = await opsApi(fx.t.sami).post('/sales/requests', { type: 'scrap', customerId: cid, details: { region: 'الرياض', materialType: 'حديد', estimatedQuantityKg: 3000, address: 'منطقة صناعية تجريبية', visitCount: 1, materialCodes: ['none'] } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  expect((await opsApi(fx.t.sami).post(`/sales/requests/${r.body._id}/transition`, { transition: 'request_visit' })).status).toBe(200);
  return { id: r.body._id as string, number: r.body.number as string, customerId: cid };
}
/** An initiative registered by Sustainability (it goes to Operations at once) [SUS §6.2]. */
export async function initiativeAtOps(fx: OpsFx) {
  const entity = await opsApi(fx.t.reem).post('/sustainability/entities', { legalNameAr: 'جمعية تجريبية للأسر', sector: 'غير ربحي', region: 'الرياض', city: 'الرياض', contacts: [{ name: 'مسؤول تجريبي', mobile: '0500000081' }] });
  expect(entity.status, JSON.stringify(entity.body)).toBe(201);
  const ini = await opsApi(fx.t.reem).post('/sustainability/initiatives', {
    nameAr: 'مبادرة جمع الملابس',
    entityId: entity.body._id,
    contact: { name: 'مسؤول تجريبي', mobile: '0500000081' },
    location: 'حي تجريبي — مقر الجهة',
    region: 'الرياض',
    materialCodes: ['clothes'],
    vehicleRequested: true,
    visitDate: '2026-12-20',
  });
  expect(ini.status, JSON.stringify(ini.body)).toBe(201);
  return { id: ini.body._id as string, number: ini.body.number as string, entityId: entity.body._id as string };
}
/** A Customer Service transfer to Operations [CS §6.7]. */
export async function transferToOps(fx: OpsFx, extra: Record<string, unknown> = {}) {
  const customer = (await opsApi(fx.t.arwa).post('/cs/customers', { kind: 'organization', nameAr: 'جهة تجريبية للعملاء', phone: '0500000091' })).body;
  const c = (await opsApi(fx.t.arwa).post('/cs/conversations', conversation({ customerId: customer._id, contact: undefined, type: 'complaint', subject: 'تأخر الجمع' }))).body;
  const t = await opsApi(fx.t.arwa).post(`/cs/conversations/${c._id}/transfers`, transfer(extra));
  expect(t.status, JSON.stringify(t.body)).toBe(201);
  return { id: t.body._id as string, number: t.body.number as string, customerId: customer._id as string };
}
