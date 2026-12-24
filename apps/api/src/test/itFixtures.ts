import { expect } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from './helpers';
import { setSetting } from '../core/settings/service';
import { SYSTEM_ACTOR } from '../core/http/context';
import { makeEmployee } from './financeFixtures';
import { Offboarding } from '../modules/hr/offboarding.model';
import { Employee } from '../modules/hr/model';
import type { Id } from '../db';

/**
 * Shared fixtures of the IT tests [IT; DECISIONS §32]. Every name, number and customer here is invented (public repo
 * rule). People:
 *  - IT: faisal (department manager → «مدير التقنية»), mohammed and turki (members → «موظف التقنية»)
 *  - Operations: khalid (department manager — another department's manager), omar (employee), salem (leaving)
 *  - Customer Service: muneera (department manager), arwa (agent)
 *  - Finance: shahad (finance_staff), aziz (finance_manager); ceo (executive); admin (system_admin)
 */
export const itApi = (token: string) => ({
  get: (path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(testApp()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(testApp()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
});

export async function itSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const [it, ops, cs, finance, hr] = await Promise.all([
    makeDepartment('it', 'التقنية'),
    makeDepartment('ops', 'التشغيل'),
    makeDepartment('cs', 'خدمة العملاء'),
    makeDepartment('finance', 'المالية'),
    makeDepartment('hr', 'الموارد البشرية'),
  ]);
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const staff = [{ role: 'employee' }];
  const u = {
    faisal: await makeUser('faisal@eayni.local', mgr(it), { departmentId: it._id }),
    mohammed: await makeUser('mohammed@eayni.local', staff, { departmentId: it._id }),
    turki: await makeUser('turki@eayni.local', staff, { departmentId: it._id }),
    khalid: await makeUser('khalid@eayni.local', mgr(ops), { departmentId: ops._id }),
    omar: await makeUser('omar@eayni.local', staff, { departmentId: ops._id }),
    salem: await makeUser('salem@eayni.local', staff, { departmentId: ops._id }),
    muneera: await makeUser('muneera@eayni.local', mgr(cs), { departmentId: cs._id }),
    arwa: await makeUser('arwa@eayni.local', staff, { departmentId: cs._id }),
    shahad: await makeUser('shahad@eayni.local', [...staff, { role: 'finance_staff' }], { departmentId: finance._id }),
    // it3: Finance's manager approves the request linked to an IT contract (its spend shows on the contract).
    aziz: await makeUser('aziz@eayni.local', [...staff, { role: 'finance_manager' }], { departmentId: finance._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    admin: await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  // IT's people are employees on duty (a ticket is assigned only to one — EP §9).
  for (const [i, who] of [u.faisal, u.mohammed, u.turki].entries()) await makeEmployee(who, it._id, 800 + i);
  return { u, t, dept: { it, ops, cs, finance, hr } };
}
export type ItFx = Awaited<ReturnType<typeof itSetup>>;

/** A Riyadh day `offset` days from today. */
export const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

/** An employee's ticket to «التقنية» (EP §9; IT §7.1): the IT request itself. */
export async function itTicket(token: string, extra: Record<string, unknown> = {}) {
  const res = await itApi(token).post('/tickets', {
    departmentCode: 'it',
    type: 'support',
    subject: 'الطابعة لا تطبع',
    body: 'طابعة المكتب تعرض رسالة خطأ منذ الصباح',
    priority: 'high',
    fields: { itType: 'device' },
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; state: string };
}

/** A Customer Service transfer to «التقنية» (CS §6.7): «الحسابات», high importance. */
export async function itTransfer(fx: ItFx, extra: Record<string, unknown> = {}) {
  const customer = (await itApi(fx.t.arwa).post('/cs/customers', { kind: 'organization', nameAr: 'جهة تجريبية للتقنية', phone: '0500000071' })).body;
  const c = await itApi(fx.t.arwa).post('/cs/conversations', {
    customerId: customer._id,
    channel: 'whatsapp',
    type: 'inquiry',
    subject: 'لا يستطيع الدخول إلى التطبيق',
    details: 'يقول العميل إن رمز التحقق لا يصل',
    priority: 'high',
  });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const made = await itApi(fx.t.arwa).post(`/cs/conversations/${c.body._id}/transfers`, {
    toDepartment: 'it',
    topic: 'الحسابات',
    priority: 'high',
    description: 'رمز التحقق لا يصل إلى جوال العميل عند تسجيل الدخول.',
    ...extra,
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return made.body as { _id: string; number: string; state: string };
}

let eos = 0;
/** An approved end of service whose IT step is open (HR §3.10.6) — the record HR's approval leaves. */
export async function itOffboarding(fx: ItFx, who: { _id: Id; email: string } = fx.u.salem, lastWorkingDay = day(-1)) {
  eos += 1;
  const emp = (await Employee.findOne({ userId: who._id })) ?? (await makeEmployee(who, fx.dept.ops._id, 900 + eos));
  const o = await Offboarding.create({
    number: `EOS-2026-${String(eos).padStart(5, '0')}`,
    employeeId: emp._id,
    departmentId: fx.dept.ops._id,
    reason: 'resignation',
    initiatedBy: 'employee',
    requestedBy: who._id,
    lastWorkingDay,
    state: 'approved',
    stateEnteredAt: new Date(),
    it: { requestedAt: new Date() },
    steps: { it_closure: { done: false } },
  });
  return { _id: String(o._id), number: o.number, employeeId: String(emp._id) };
}
export const support = (token: string, type: string, id: string) => itApi(token).get(`/it/support/${type}/${id}`);
export const itAct = (token: string, type: string, id: string, body: Record<string, unknown>) => itApi(token).post(`/it/support/${type}/${id}/actions`, body);
