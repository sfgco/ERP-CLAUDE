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
 * Shared fixtures of the Business Development tests [BD; DECISIONS §35]. Every name and text is invented (public repo rule).
 * People:
 *  - «تطوير الأعمال»: nawaf (department manager → «مدير تطوير الأعمال»), raghad and fahad (members → «موظف تطوير الأعمال»)
 *  - Sales: sultan (department manager), reem and majed (staff) · Operations: rashed (staff)
 *  - «الحوكمة والرقابة»: ziad (member) · Finance: hessa (department member, no Finance role needed for these tests)
 *  - ceo (executive); admin (system admin)
 */
export const bdApi = (token: string) => ({
  get: (path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(testApp()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(testApp()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(testApp()).delete(`/api/v1${path}`).set(auth(token)),
});

export async function bdSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  // The coding registry [POL-ADM-001; DECISIONS §47 C8]: the test setup empties it before each test, and the letters, the
  // circulars and the approved attachments issue their codes from it (DECISIONS §47 NUM2).
  await Promise.all([DocumentCode.init(), DocumentCodeEvent.init(), CodingClassification.init(), Counter.init()]);
  await ensureCodingRegistry();
  const [bd, sales, ops, governance, finance] = await Promise.all([
    makeDepartment('business_development', 'تطوير الأعمال'),
    makeDepartment('sales', 'المبيعات'),
    makeDepartment('ops', 'التشغيل'),
    makeDepartment('governance', 'الحوكمة والرقابة'),
    makeDepartment('finance', 'المالية'),
  ]);
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const staff = [{ role: 'employee' }];
  const u = {
    nawaf: await makeUser('nawaf@eayni.local', mgr(bd), { departmentId: bd._id, displayNameAr: 'نواف' }),
    raghad: await makeUser('raghad@eayni.local', staff, { departmentId: bd._id, displayNameAr: 'رغد' }),
    fahad: await makeUser('fahad@eayni.local', staff, { departmentId: bd._id, displayNameAr: 'فهد' }),
    sultan: await makeUser('sultan@eayni.local', mgr(sales), { departmentId: sales._id, displayNameAr: 'سلطان' }),
    reem: await makeUser('reem@eayni.local', staff, { departmentId: sales._id, displayNameAr: 'ريم' }),
    majed: await makeUser('majed@eayni.local', staff, { departmentId: sales._id, displayNameAr: 'ماجد' }),
    rashed: await makeUser('rashed@eayni.local', staff, { departmentId: ops._id, displayNameAr: 'راشد' }),
    ziad: await makeUser('ziad@eayni.local', staff, { departmentId: governance._id, displayNameAr: 'زياد' }),
    hessa: await makeUser('hessa@eayni.local', mgr(finance), { departmentId: finance._id, displayNameAr: 'حصة' }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }], { displayNameAr: 'الرئيس التنفيذي' }),
    admin: await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }], { displayNameAr: 'مدير النظام' }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  // «المنطقة» [BD §3; answer e]: an invented operating site.
  const branch = await Branch.create({ code: `BB${Date.now() % 100000}`, nameAr: 'فرع تجريبي', region: 'منطقة تجريبية' });
  const site = await Site.create({ branchId: branch._id, nameAr: 'موقع الجمع التجريبي' });
  return { u, t, dept: { bd, sales, ops, governance, finance }, site };
}
export type BdFx = Awaited<ReturnType<typeof bdSetup>>;

/** A file uploaded by `user` and not yet claimed by any record. */
export async function bdFile(user: { _id: Id }, name = 'دراسة-تجريبية.pdf'): Promise<string> {
  const a = await Attachment.create({ key: `test/bd/${Date.now()}-${Math.random()}`, originalName: name, mimeType: 'application/pdf', size: 1200, status: 'uploaded', uploadedBy: user._id, uploadedAt: new Date() });
  return String(a._id);
}

/** A Riyadh date `n` days from today. */
export const dayFromToday = (n: number) => riyadhDate(new Date(Date.now() + n * 86_400_000));

type ErrBody = { error?: { code?: string; message?: string; details?: { path: string; message: string }[] } };
export const messagesOf = (b: ErrBody) => [b.error?.message, ...(b.error?.details ?? []).map((d) => d.message)].filter((m): m is string => !!m);
/** zod's English, or a message with no Arabic in it at all. */
export const english = (m: string) => !/[؀-ۿ]/.test(m) || /\b(Required|Expected|Invalid|Unrecognized|received|must|String|Number|Array)\b/.test(m);

/** Every write of `paths` answered with an empty body: 400 or 403/404, never an English message. */
export async function expectArabicOnEmptyBodies(token: string, paths: string[]) {
  for (const path of paths) {
    const res = await bdApi(token).post(path, {});
    expect(res.status, path).toBeGreaterThanOrEqual(400);
    const msgs = messagesOf(res.body);
    expect(msgs.length, path).toBeGreaterThan(0);
    expect(msgs.filter(english), path).toEqual([]);
  }
}
