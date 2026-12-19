import { expect } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from './helpers';
import { setSetting } from '../core/settings/service';
import { SYSTEM_ACTOR } from '../core/http/context';
import { ensureDefaultTags } from '../core/tags/service';
import { DEFAULT_SALES_TAGS, normalizeArabic } from '@eayni/shared';
import { Party } from '../core/parties/model';
import { FinDelegate } from '../modules/finance/requests.model';

/**
 * Shared fixtures of the Procurement tests [PRC; DECISIONS §31]. Every supplier, customer, registration and VAT number
 * here is invented (public repo rule). People:
 *  - Operations: khalid (department manager), turki (named by khalid as «الموظف المفوض»), omar (employee)
 *  - Marketing: hind (department manager), lama (employee)
 *  - Sales: sultan (department manager), reem (rep)
 *  - Procurement: nasser (department manager → «مدير المشتريات»), talal and salem (members → «موظف المشتريات»)
 *  - Finance: aziz (finance_manager), shahad (finance_staff); ceo (executive); admin (system_admin)
 */
export const prcApi = (token: string) => ({
  get: (path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(testApp()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(testApp()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(testApp()).delete(`/api/v1${path}`).set(auth(token)),
});

export async function prcSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  await ensureDefaultTags('sales', DEFAULT_SALES_TAGS);
  const [ops, marketing, sales, procurement, finance] = await Promise.all([
    makeDepartment('ops', 'التشغيل'),
    makeDepartment('marketing', 'التسويق'),
    makeDepartment('sales', 'المبيعات'),
    makeDepartment('procurement', 'المشتريات'),
    makeDepartment('finance', 'المالية'),
  ]);
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const staff = [{ role: 'employee' }];
  const u = {
    khalid: await makeUser('khalid@eayni.local', mgr(ops), { departmentId: ops._id }),
    turki: await makeUser('turki@eayni.local', staff, { departmentId: ops._id }),
    omar: await makeUser('omar@eayni.local', staff, { departmentId: ops._id }),
    hind: await makeUser('hind@eayni.local', mgr(marketing), { departmentId: marketing._id }),
    lama: await makeUser('lama@eayni.local', staff, { departmentId: marketing._id }),
    sultan: await makeUser('sultan@eayni.local', mgr(sales), { departmentId: sales._id }),
    reem: await makeUser('reem@eayni.local', staff, { departmentId: sales._id }),
    nasser: await makeUser('nasser@eayni.local', mgr(procurement), { departmentId: procurement._id }),
    talal: await makeUser('talal@eayni.local', staff, { departmentId: procurement._id }),
    salem: await makeUser('salem@eayni.local', staff, { departmentId: procurement._id }),
    aziz: await makeUser('aziz@eayni.local', [...staff, { role: 'finance_manager' }], { departmentId: finance._id }),
    shahad: await makeUser('shahad@eayni.local', [...staff, { role: 'finance_staff' }], { departmentId: finance._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    admin: await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]),
  };
  // khalid named turki «الموظف المفوض» of Operations (FIN §12) — the same list serves purchase requests (Q2).
  await FinDelegate.create({ departmentId: ops._id, userId: u.turki._id, byUserId: u.khalid._id, from: new Date() });
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const party = (legalNameAr: string, extra: Record<string, unknown> = {}) => Party.create({ legalNameAr, normalizedName: normalizeArabic(legalNameAr), roles: ['supplier'], ...extra });
  const p = {
    paper: await party('مؤسسة ورق تجريبية', { crNumber: '1010000011' }),
    tools: await party('شركة عدد تجريبية', { crNumber: '1010000012' }),
  };
  return { u, t, dept: { ops, marketing, sales, procurement, finance }, p };
}
export type PrcFx = Awaited<ReturnType<typeof prcSetup>>;

/** A Riyadh day `offset` days from today. */
export const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

export async function upload(token: string, name = 'doc.pdf', mimeType = 'application/pdf') {
  const pre = await request(testApp()).post('/api/v1/files/presign').set(auth(token)).send({ fileName: name, mimeType, size: 11 });
  const url = new URL(pre.body.upload.url);
  await request(testApp())
    .put(url.pathname + url.search)
    .set('Content-Type', mimeType)
    .send(Buffer.from('%PDF-1.4 ok'));
  await request(testApp()).post(`/api/v1/files/${pre.body.attachmentId}/complete`).set(auth(token));
  return pre.body.attachmentId as string;
}

/** A purchase request complete enough to send: twenty cartons of packing paper, needed in ten days. */
export const requestBody = (extra: Record<string, unknown> = {}) => ({
  typeCode: 'supplies',
  items: [{ description: 'أوراق تغليف للحاويات', quantity: 20, unit: 'كرتون' }],
  neededBy: day(10),
  priority: 'medium',
  ...extra,
});
/** A request raised and sent by `token` (a department manager): state «جديد». */
export async function sentRequest(token: string, extra: Record<string, unknown> = {}) {
  const made = await prcApi(token).post('/procurement/requests', requestBody(extra));
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const sent = await prcApi(token).post(`/procurement/requests/${made.body._id}/actions`, { action: 'send' });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return sent.body as { _id: string; number: string; state: string };
}
export const inboxAct = (token: string, type: string, id: string, body: Record<string, unknown>) => prcApi(token).post(`/procurement/inbox/${type}/${id}/actions`, body);
export const deptAct = (token: string, id: string, body: Record<string, unknown>) => prcApi(token).post(`/procurement/requests/${id}/actions`, body);

/** A Sales container sale sent to Procurement by its rep (state «لدى المشتريات»). */
export async function salesAtProcurement(fx: PrcFx) {
  const customer = await prcApi(fx.t.reem).post('/crm/customers', { nameAr: 'شركة تجريبية للحاويات', source: 'field_visits', phone: '0500000091', crNumber: '2050000091', opportunity: { title: 'توريد حاويات' } });
  expect(customer.status, JSON.stringify(customer.body)).toBe(201);
  const made = await prcApi(fx.t.reem).post('/sales/requests', { type: 'containerSale', customerId: customer.body._id, details: { count: 30, containerType: 'حاوية 1100 لتر', visitCount: 1, materialCodes: ['none'], requestedDeliveryDate: '2026-12-30T09:00:00+03:00' } });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  for (const transition of ['start_quote', 'send_quote', 'customer_approve', 'send_to_procurement']) {
    const res = await prcApi(fx.t.reem).post(`/sales/requests/${made.body._id}/transition`, { transition });
    expect(res.status, `${transition} ${JSON.stringify(res.body)}`).toBe(200);
  }
  return { id: made.body._id as string, number: made.body.number as string };
}

/** A Marketing procurement ticket raised by lama and submitted by hind (state «قيد المراجعة»). */
export async function ticketAtProcurement(fx: PrcFx) {
  const project = await prcApi(fx.t.hind).post('/marketing/projects', { nameAr: 'مشروع تجريبي', platforms: ['Instagram'], segments: ['families'], ownerUserId: String(fx.u.lama._id), startDate: '2026-01-01' });
  expect(project.status, JSON.stringify(project.body)).toBe(201);
  const made = await prcApi(fx.t.hind).post('/marketing/procurement', { projectId: project.body._id, requestType: 'مطبوعات', description: 'لوحات إعلانية للمعرض', quantity: 4, unit: 'لوحة', neededBy: day(20) });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const submitted = await prcApi(fx.t.hind).post(`/marketing/procurement/${made.body._id}/actions`, { action: 'submit' });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  return { id: made.body._id as string, number: made.body.number as string };
}
