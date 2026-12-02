import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from './helpers';
import { setSetting } from '../core/settings/service';
import { SYSTEM_ACTOR } from '../core/http/context';

/** Shared fixtures of the Customer Service tests. Customer names and phone numbers are invented (05000000xx is not an assigned range). */
export const csApi = (token: string) => ({
  get: (path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(testApp()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(testApp()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(testApp()).delete(`/api/v1${path}`).set(auth(token)),
});

/**
 * Customer Service (manager muneera, agents arwa and badr), Sales (manager saleh, rep sami), Operations (manager khalid,
 * member turki), Finance (shahad, «موظف المالية»), «التنمية» (manager reem), Marketing (manager lama), HR (member omar — a
 * department Customer Service does not transfer to) and an executive.
 */
export async function csSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const [cs, sales, ops, finance, sustainability, marketing, hr, it] = await Promise.all([
    makeDepartment('cs', 'خدمة العملاء'),
    makeDepartment('sales', 'المبيعات'),
    makeDepartment('ops', 'التشغيل'),
    makeDepartment('finance', 'المالية'),
    makeDepartment('sustainability', 'التنمية المستدامة والشراكات'),
    makeDepartment('marketing', 'التسويق'),
    makeDepartment('hr', 'الموارد البشرية'),
    makeDepartment('it', 'التقنية'),
  ]);
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const staff = [{ role: 'employee' }];
  const u = {
    muneera: await makeUser('muneera@eayni.local', mgr(cs), { departmentId: cs._id }),
    arwa: await makeUser('arwa@eayni.local', staff, { departmentId: cs._id }),
    badr: await makeUser('badr@eayni.local', staff, { departmentId: cs._id }),
    saleh: await makeUser('saleh@eayni.local', mgr(sales), { departmentId: sales._id }),
    sami: await makeUser('sami@eayni.local', staff, { departmentId: sales._id }),
    khalid: await makeUser('khalid@eayni.local', mgr(ops), { departmentId: ops._id }),
    turki: await makeUser('turki@eayni.local', [...staff, { role: 'ops_staff' }], { departmentId: ops._id }), // «موظف التشغيل» receives transfers (DECISIONS §28 Q11)
    // Transfers to «المالية» are received by the Finance roles, not by membership of the department (DECISIONS §29).
    shahad: await makeUser('shahad@eayni.local', [...staff, { role: 'finance_staff' }], { departmentId: finance._id }),
    reem: await makeUser('reem@eayni.local', mgr(sustainability), { departmentId: sustainability._id }),
    lama: await makeUser('lama@eayni.local', mgr(marketing), { departmentId: marketing._id }),
    omar: await makeUser('omar@eayni.local', staff, { departmentId: hr._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  return { u, t, dept: { cs, sales, ops, finance, sustainability, marketing, hr, it } };
}
export type CsFx = Awaited<ReturnType<typeof csSetup>>;

export const conversation = (extra: Record<string, unknown> = {}) => ({
  contact: { name: 'عميل تجريبي ١', phone: '0500000011' },
  channel: 'whatsapp',
  type: 'inquiry',
  subject: 'استفسار عن موعد الجمع',
  details: 'يسأل العميل عن موعد الجمع القادم',
  priority: 'medium',
  ...extra,
});
export const act = (token: string, id: string, body: Record<string, unknown>) => csApi(token).post(`/cs/conversations/${id}/actions`, body);
export const say = (token: string, id: string, body: Record<string, unknown>) => csApi(token).post(`/cs/conversations/${id}/messages`, body);
export const transfer = (extra: Record<string, unknown> = {}) => ({ toDepartment: 'ops', topic: 'تأخر الجمع', priority: 'high', description: 'لم يحضر المندوب في الموعد المتفق عليه؛ يطلب العميل موعداً جديداً.', ...extra });
/** A Riyadh day `offset` days from today. */
export const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
