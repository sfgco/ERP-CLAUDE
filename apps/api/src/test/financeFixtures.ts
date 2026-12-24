import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from './helpers';
import { setSetting } from '../core/settings/service';
import { SYSTEM_ACTOR } from '../core/http/context';
import { encrypt } from '../core/auth/crypto';
import { Party } from '../core/parties/model';
import { Employee } from '../modules/hr/model';
import { normalizeArabic } from '@eayni/shared';
import type { Id, FieldsOf } from '../db';

/**
 * Shared fixtures of the Finance tests. Every supplier, VAT number, commercial registration and IBAN here is invented
 * (public repo rule): VAT numbers are 3…3 patterns of repeated digits, IBANs are `SA` followed by repeated digits.
 */
export const finApi = (token: string) => ({
  get: (path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(testApp()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(testApp()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(testApp()).delete(`/api/v1${path}`).set(auth(token)),
});

/**
 * Operations (manager khalid, members turki and omar), Marketing (manager lama, member dana), Finance (manager aziz —
 * also the department manager of Finance —, employees shahad and jawaher with «موظف المالية»), an executive (ceo), a
 * system admin (admin) and an HR officer (huda). Two suppliers in the party master and one customer-only party.
 */
export async function finSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const [ops, marketing, finance, hr] = await Promise.all([makeDepartment('ops', 'التشغيل'), makeDepartment('marketing', 'التسويق'), makeDepartment('finance', 'المالية'), makeDepartment('hr', 'الموارد البشرية')]);
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const staff = [{ role: 'employee' }];
  const u = {
    khalid: await makeUser('khalid@eayni.local', mgr(ops), { departmentId: ops._id }),
    turki: await makeUser('turki@eayni.local', staff, { departmentId: ops._id }),
    omar: await makeUser('omar@eayni.local', staff, { departmentId: ops._id }),
    lama: await makeUser('lama@eayni.local', mgr(marketing), { departmentId: marketing._id }),
    dana: await makeUser('dana@eayni.local', staff, { departmentId: marketing._id }),
    aziz: await makeUser('aziz@eayni.local', [...mgr(finance), { role: 'finance_manager' }], { departmentId: finance._id }),
    shahad: await makeUser('shahad@eayni.local', [...staff, { role: 'finance_staff' }], { departmentId: finance._id }),
    jawaher: await makeUser('jawaher@eayni.local', [...staff, { role: 'finance_staff' }], { departmentId: finance._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    admin: await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]),
    huda: await makeUser('huda@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const party = (legalNameAr: string, roles: FieldsOf<typeof Party>['roles'], extra: Record<string, unknown> = {}) => Party.create({ legalNameAr, normalizedName: normalizeArabic(legalNameAr), roles, ...extra });
  const p = {
    paper: await party('مؤسسة ورق تجريبية', ['supplier'], { vatNumber: '311111111100003', crNumber: '1010000001' }),
    fuel: await party('شركة وقود تجريبية', ['supplier'], { crNumber: '1010000002' }),
    client: await party('عميل تجريبي للمبيعات', ['customer'], { crNumber: '1010000003' }),
  };
  return { u, t, dept: { ops, marketing, finance, hr }, p };
}
export type FinFx = Awaited<ReturnType<typeof finSetup>>;

/** A Riyadh day `offset` days from today. */
export const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

export async function upload(token: string, name = 'invoice.pdf', mimeType = 'application/pdf') {
  const pre = await request(testApp()).post('/api/v1/files/presign').set(auth(token)).send({ fileName: name, mimeType, size: 11 });
  const u = new URL(pre.body.upload.url);
  await request(testApp())
    .put(u.pathname + u.search)
    .set('Content-Type', mimeType)
    .send(Buffer.from('%PDF-1.4 ok'));
  await request(testApp()).post(`/api/v1/files/${pre.body.attachmentId}/complete`).set(auth(token));
  return pre.body.attachmentId as string;
}

/** A supplier invoice of 1,000.00 + 15% = 1,150.00 SAR, complete enough to send. */
export async function invoiceBody(fx: FinFx, token: string, extra: Record<string, unknown> = {}) {
  return {
    typeCode: 'supplier_invoice',
    supplier: { partyId: String(fx.p.paper._id) },
    supplierInvoiceNumber: 'INV-1001',
    invoiceDate: day(-3),
    dueDate: day(20),
    description: 'ورق طباعة وأحبار للمكتب',
    netHalalas: 100_000,
    vatRateBp: 1500,
    vatHalalas: 15_000,
    totalHalalas: 115_000,
    attachments: [{ attachmentId: await upload(token), kind: 'invoice' }],
    priority: 'normal',
    ...extra,
  };
}
export const send = (token: string, id: string, extra: Record<string, unknown> = {}) => finApi(token).post(`/finance/requests/${id}/actions`, { action: 'send', ...extra });
/** A sent supplier invoice raised by `token` (a department manager). */
export async function sentInvoice(fx: FinFx, token: string, extra: Record<string, unknown> = {}) {
  const made = await finApi(token).post('/finance/requests', await invoiceBody(fx, token, extra));
  if (made.status !== 201) throw new Error(`create failed: ${made.status} ${JSON.stringify(made.body)}`);
  const sent = await send(token, made.body._id);
  if (sent.status !== 200) throw new Error(`send failed: ${sent.status} ${JSON.stringify(sent.body)}`);
  return sent.body as { _id: string; number: string; state: string };
}

export async function makeEmployee(user: { _id: Id; email: string }, departmentId: Id, n: number, extra: Record<string, unknown> = {}) {
  return Employee.create({
    employeeNumber: `EMP-T-${n}`,
    userId: user._id,
    firstNameAr: 'موظف',
    lastNameAr: `تجريبي ${n}`,
    fullNameAr: `موظف تجريبي ${n}`,
    gender: 'male',
    nationality: 'سعودي',
    identity: { type: 'national_id', numberEnc: encrypt(`100000000${n}`) },
    workEmail: user.email,
    departmentId,
    hireDate: new Date('2024-01-01'),
    ...extra,
  });
}
