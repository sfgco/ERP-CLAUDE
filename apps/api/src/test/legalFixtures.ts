import { expect } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from './helpers';
import { setSetting } from '../core/settings/service';
import { SYSTEM_ACTOR } from '../core/http/context';
import { Attachment } from '../core/files/model';
import type { Id } from '../db';

/**
 * Shared fixtures of the Legal tests [LEG; DECISIONS §33]. Every name, address and subject here is invented (public repo
 * rule); the representative's address uses the reserved `example.com` domain. People:
 *  - Legal: layan (department manager → «مدير الشؤون القانونية»), maha (member → «الموظف القانوني»)
 *  - «الحوكمة والرقابة»: bassam (department manager), ziad and hamad (members)
 *  - «تطوير الأعمال»: raghad · «المالية»: jawaher · «الموارد البشرية»: haya — the four sending departments
 *  - Sales: reem (another department); ceo (executive); admin (system admin)
 */
export const legalApi = (token: string) => ({
  get: (path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(testApp()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(testApp()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(testApp()).delete(`/api/v1${path}`).set(auth(token)),
});

export const REPRESENTATIVE = 'lawyer@example.com';

export async function legalSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const [legal, governance, bizdev, finance, hr, sales] = await Promise.all([
    makeDepartment('legal', 'الشؤون القانونية'),
    makeDepartment('governance', 'الحوكمة والرقابة'),
    makeDepartment('business_development', 'تطوير الأعمال'),
    makeDepartment('finance', 'المالية'),
    makeDepartment('hr', 'الموارد البشرية'),
    makeDepartment('sales', 'المبيعات'),
  ]);
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const staff = [{ role: 'employee' }];
  const u = {
    layan: await makeUser('layan@eayni.local', mgr(legal), { departmentId: legal._id, displayNameAr: 'ليان' }),
    maha: await makeUser('maha@eayni.local', staff, { departmentId: legal._id, displayNameAr: 'مها' }),
    bassam: await makeUser('bassam@eayni.local', mgr(governance), { departmentId: governance._id, displayNameAr: 'بسام' }),
    ziad: await makeUser('ziad@eayni.local', staff, { departmentId: governance._id, displayNameAr: 'زياد' }),
    hamad: await makeUser('hamad@eayni.local', staff, { departmentId: governance._id, displayNameAr: 'حمد' }),
    raghad: await makeUser('raghad@eayni.local', staff, { departmentId: bizdev._id, displayNameAr: 'رغد' }),
    jawaher: await makeUser('jawaher@eayni.local', staff, { departmentId: finance._id, displayNameAr: 'جواهر' }),
    haya: await makeUser('haya@eayni.local', staff, { departmentId: hr._id, displayNameAr: 'هيا' }),
    reem: await makeUser('reem@eayni.local', staff, { departmentId: sales._id, displayNameAr: 'ريم' }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }], { displayNameAr: 'الرئيس التنفيذي' }),
    admin: await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }], { displayNameAr: 'مدير النظام' }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  return { u, t, dept: { legal, governance, bizdev, finance, hr, sales } };
}
export type LegalFx = Awaited<ReturnType<typeof legalSetup>>;

/** A file uploaded by `user` and not yet claimed by any record (what the browser leaves before the form is sent). */
export async function legalFile(user: { _id: Id }, name = 'مستند-تجريبي.pdf', size = 1200): Promise<string> {
  const a = await Attachment.create({ key: `test/legal/${Date.now()}-${Math.random()}`, originalName: name, mimeType: 'application/pdf', size, status: 'uploaded', uploadedBy: user._id, uploadedAt: new Date() });
  return String(a._id);
}

/** The representative's address set by the legal manager (an owner value: empty until the walk sets it). */
export async function setRepresentative(fx: LegalFx, emails: string[] = [REPRESENTATIVE]) {
  const res = await legalApi(fx.t.layan).put('/legal/settings/legal.representativeEmails', { value: emails });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

/** A request sent by `token` («مرسل»). */
export async function sendLegal(token: string, extra: Record<string, unknown> = {}) {
  const res = await legalApi(token).post('/legal/requests', {
    type: 'contract_review',
    title: 'مراجعة عقد تجريبي',
    details: 'نرجو مراجعة البنود الأساسية في العقد التجريبي',
    priority: 'normal',
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; state: string; replyToken: string | null; version: number; mail: { delivery: string } };
}

type ErrBody = { error?: { code?: string; message?: string; details?: { path: string; message: string }[] } };
export const messagesOf = (b: ErrBody) => [b.error?.message, ...(b.error?.details ?? []).map((d) => d.message)].filter((m): m is string => !!m);
/** zod's English, or a message with no Arabic in it at all. */
export const english = (m: string) => !/[؀-ۿ]/.test(m) || /\b(Required|Expected|Invalid|Unrecognized|received|must|String|Number|Array)\b/.test(m);
