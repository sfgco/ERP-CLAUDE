import { expect } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from './helpers';
import { setSetting } from '../core/settings/service';
import { SYSTEM_ACTOR } from '../core/http/context';
import { Attachment } from '../core/files/model';
import { riyadhDate } from '../core/dates/businessDays';
import { Branch, Site } from '../core/org/model';
import { Counter } from '../core/numbering/model';
import { ensureCodingRegistry } from '../core/coding';
import { CodingClassification, DocumentCode, DocumentCodeEvent } from '../core/coding/model';
import type { Id } from '../db';

/**
 * Shared fixtures of the Governance tests [GOV; DECISIONS §34]. Every name and text is invented (public repo rule).
 * People:
 *  - «الحوكمة والرقابة»: bassam (department manager → «مدير الحوكمة والرقابة»), ziad and hamad (members → «موظف الحوكمة
 *    والرقابة»)
 *  - Sales: sultan (department manager), reem and majed (staff) · Operations: rashed (staff)
 *  - ceo (executive); admin (system admin)
 */
export const govApi = (token: string) => ({
  get: (path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(testApp()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(testApp()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(testApp()).delete(`/api/v1${path}`).set(auth(token)),
});

export async function govSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  // The coding registry [POL-ADM-001; DECISIONS §47 C8]: the test setup empties it before each test, and the letters, the
  // circulars and the approved attachments issue their codes from it (DECISIONS §47 NUM2).
  await Promise.all([DocumentCode.init(), DocumentCodeEvent.init(), CodingClassification.init(), Counter.init()]);
  await ensureCodingRegistry();
  const [governance, sales, ops] = await Promise.all([makeDepartment('governance', 'الحوكمة والرقابة'), makeDepartment('sales', 'المبيعات'), makeDepartment('ops', 'التشغيل')]);
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const staff = [{ role: 'employee' }];
  const u = {
    bassam: await makeUser('bassam@eayni.local', mgr(governance), { departmentId: governance._id, displayNameAr: 'بسام' }),
    ziad: await makeUser('ziad@eayni.local', staff, { departmentId: governance._id, displayNameAr: 'زياد' }),
    hamad: await makeUser('hamad@eayni.local', staff, { departmentId: governance._id, displayNameAr: 'حمد' }),
    sultan: await makeUser('sultan@eayni.local', mgr(sales), { departmentId: sales._id, displayNameAr: 'سلطان' }),
    reem: await makeUser('reem@eayni.local', staff, { departmentId: sales._id, displayNameAr: 'ريم' }),
    majed: await makeUser('majed@eayni.local', staff, { departmentId: sales._id, displayNameAr: 'ماجد' }),
    rashed: await makeUser('rashed@eayni.local', staff, { departmentId: ops._id, displayNameAr: 'راشد' }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }], { displayNameAr: 'الرئيس التنفيذي' }),
    admin: await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }], { displayNameAr: 'مدير النظام' }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  // «المناطق» [GOV §1.4; answer c]: an invented operating site.
  const branch = await Branch.create({ code: `GB${Date.now() % 100000}`, nameAr: 'فرع تجريبي', region: 'منطقة تجريبية' });
  const site = await Site.create({ branchId: branch._id, nameAr: 'موقع الجمع التجريبي' });
  return { u, t, dept: { governance, sales, ops }, site };
}
export type GovFx = Awaited<ReturnType<typeof govSetup>>;

/** A file uploaded by `user` and not yet claimed by any record. */
export async function govFile(user: { _id: Id }, name = 'إثبات-تجريبي.pdf'): Promise<string> {
  const a = await Attachment.create({ key: `test/gov/${Date.now()}-${Math.random()}`, originalName: name, mimeType: 'application/pdf', size: 1200, status: 'uploaded', uploadedBy: user._id, uploadedAt: new Date() });
  return String(a._id);
}

/** A Riyadh date `n` days from today. */
export const dayFromToday = (n: number) => riyadhDate(new Date(Date.now() + n * 86_400_000));

/** A task sent by `token` to Sales (reem by default). */
export async function sendTask(fx: GovFx, token = fx.t.ziad, extra: Record<string, unknown> = {}) {
  const res = await govApi(token).post('/governance/tasks', {
    title: 'تحديث سجل العملاء',
    departmentId: String(fx.dept.sales._id),
    assigneeUserIds: [String(fx.u.reem._id)],
    details: 'مراجعة سجل العملاء وتحديث البيانات الناقصة',
    priority: 'normal',
    dueDate: dayFromToday(7),
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; status: string; statusAr: string; assignees: { userId: string; state: string }[] };
}

type ErrBody = { error?: { code?: string; message?: string; details?: { path: string; message: string }[] } };
export const messagesOf = (b: ErrBody) => [b.error?.message, ...(b.error?.details ?? []).map((d) => d.message)].filter((m): m is string => !!m);
/** zod's English, or a message with no Arabic in it at all. */
export const english = (m: string) => !/[؀-ۿ]/.test(m) || /\b(Required|Expected|Invalid|Unrecognized|received|must|String|Number|Array)\b/.test(m);
