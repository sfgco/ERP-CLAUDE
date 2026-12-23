import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { RoleAssignment } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR, type AuthedRequest } from '../../core/http/context';
import { effectivePermission, roleCodesOf } from '../../core/rbac/service';
import { AuditLog } from '../../core/audit/model';
import type { User } from '../../core/auth/model';
import { getCode, liveCodeOf } from '../../core/coding';
import { CodingClassification } from '../../core/coding/model';
import { createContract } from './contracts.service';

/**
 * NUM2 — Sales' documents take the policy's codes at their final approval [POL-ADM-001; SAL §6.3, §7.2–§7.4;
 * DECISIONS §47 «NUM2: المبيعات»]: a contract when it becomes «ساري» (`CTR-*`, chosen or by default), a quote at its
 * approval (`QTN-GEN`, a new version as «إصدار معدّل»), a cooperation certificate at its issue (`CRT-CMP`); a draft has
 * none; an early end or a cancellation keeps the code «ملغي». Every name is invented (public repo rule).
 */
const app = () => testApp();
const YEAR = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(
  new Date(),
);
const DAY = 86_400_000;
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + offset * DAY));

async function reqOf(u: InstanceType<typeof User>, resource: string, action: 'create' | 'edit' | 'view') {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, resource, action, String(u._id));
  const roleCodes = await roleCodesOf(u.roles as RoleAssignment[], deptId);
  return {
    auth: { user: u, roleCodes, ip: '', userAgent: 'test', requestId: 'test', session: {} as never },
    authz: { resource, action, scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sales = await makeDepartment('sales', 'المبيعات');
  const ops = await makeDepartment('ops', 'التشغيل');
  const u = {
    mgr: await makeUser(
      'sultan@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sales._id) }],
      { departmentId: sales._id },
    ),
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    ceo: await makeUser('abdullah@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    rashed: await makeUser('rashed@eayni.local', [{ role: 'employee' }], { departmentId: ops._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const customer = await request(app())
    .post('/api/v1/crm/customers')
    .set(auth(t.reem))
    .send({ nameAr: 'شركة تجريبية للتغليف', source: 'field_visits', phone: '0500000001' });
  expect(customer.status, JSON.stringify(customer.body)).toBe(201);
  const visit = await request(app())
    .post('/api/v1/sales/pricelist/items')
    .set(auth(t.mgr))
    .send({ kind: 'service', nameAr: 'زيارة جمع تجريبية', unit: 'visit', priceHalalas: 350_00 });
  expect(visit.status, JSON.stringify(visit.body)).toBe(201);
  return { sales, u, t, customerId: customer.body._id as string, visitId: visit.body._id as string };
}
async function upload(token: string) {
  const pre = await request(app())
    .post('/api/v1/files/presign')
    .set(auth(token))
    .send({ fileName: 'signed.pdf', mimeType: 'application/pdf', size: 11 });
  const url = new URL(pre.body.upload.url);
  await request(app())
    .put(url.pathname + url.search)
    .set('Content-Type', 'application/pdf')
    .send(Buffer.from('%PDF-1.4 ok'));
  await request(app()).post(`/api/v1/files/${pre.body.attachmentId}/complete`).set(auth(token));
  return pre.body.attachmentId as string;
}
const newContract = (token: string, body: Record<string, unknown>) =>
  request(app())
    .post('/api/v1/sales/contracts')
    .set(auth(token))
    .send({ startDate: day(-10), endDate: day(200), ...body });

describe('NUM2 Sales — contracts [POL-ADM-001; SAL §7.4; DECISIONS §47]', () => {
  it('a contract created «ساري» takes its code at once: the default by the type, or the author’s choice; never a number from the form', async () => {
    const { t, customerId, sales } = await setup();
    const cleaning = await newContract(t.reem, { customerId, contractType: 'عقد نظافة سنوي' });
    expect(cleaning.status, JSON.stringify(cleaning.body)).toBe(201);
    expect(cleaning.body).toMatchObject({
      state: 'active',
      codeClassification: 'CTR-CLN',
      codeClassificationAr: 'نظافة',
      code: `CTR-CLN-${YEAR}-001`,
    });
    expect(cleaning.body.number).toMatch(/^CNT-/); // the record's number stays, as the internal reference
    expect(cleaning.body.events.map((e: { type: string }) => e.type)).toEqual(['created', 'code_issued']);
    expect(await liveCodeOf('sales.contract', cleaning.body._id)).toMatchObject({
      code: `CTR-CLN-${YEAR}-001`,
      departmentId: String(sales._id),
      link: `/sales/contracts/${cleaning.body._id}`,
    });
    expect(await AuditLog.countDocuments({ resource: 'coding.code', resourceId: cleaning.body.code })).toBe(
      1,
    );

    const chosen = await newContract(t.reem, {
      customerId,
      contractType: 'صيانة',
      codeClassification: 'ctr-mnt',
    });
    expect(chosen.body.code).toBe(`CTR-MNT-${YEAR}-001`);
    const services = await newContract(t.reem, { customerId, contractType: 'عقد فرز' });
    expect(services.body.code).toBe(`CTR-SRV-${YEAR}-001`);
    // A number typed in the form is never taken; an unknown or another type's classification is refused.
    const typed = await newContract(t.reem, { customerId, code: 'CTR-SRV-2026-777' });
    expect(typed.body.code).toBe(`CTR-SRV-${YEAR}-002`);
    for (const bad of ['CTR-ZZZ', 'QTN-GEN', 'CTR-SRV-2026-001'])
      expect((await newContract(t.reem, { customerId, codeClassification: bad })).status, bad).toBe(400);
    // A classification stopped in «الترميز» takes no new contract.
    await CodingClassification.updateOne({ code: 'CTR-DST' }, { $set: { active: false } });
    const stopped = await newContract(t.reem, { customerId, codeClassification: 'CTR-DST' });
    expect(stopped.status).toBe(400);
    expect(stopped.body.error.message).toContain('موقوف');
    // The classification is fixed once the code is out; a typed code is ignored on edit too.
    const id = cleaning.body._id as string;
    const change = await request(app())
      .patch(`/api/v1/sales/contracts/${id}`)
      .set(auth(t.reem))
      .send({ codeClassification: 'CTR-SRV' });
    expect(change.status).toBe(409);
    const retype = await request(app())
      .patch(`/api/v1/sales/contracts/${id}`)
      .set(auth(t.reem))
      .send({ notes: 'ملاحظة', code: 'CTR-CLN-2026-500' });
    expect(retype.status, JSON.stringify(retype.body)).toBe(200);
    expect(retype.body.code).toBe(`CTR-CLN-${YEAR}-001`);
    // The list finds a contract by its code as by its record number.
    const found = await request(app())
      .get(`/api/v1/sales/contracts?q=${encodeURIComponent(cleaning.body.code)}`)
      .set(auth(t.reem));
    expect(found.body.items.map((c: { _id: string }) => c._id)).toEqual([id]);
  });

  it('a draft has no code; it takes one when it becomes «ساري» with the signed file; its classification changes until then', async () => {
    const { u, t, customerId } = await setup();
    const draft = (await createContract(
      await reqOf(u.reem, 'sales.contracts', 'create'),
      { customerId, contractType: 'توريد حاويات', startDate: day(-1), endDate: day(100) },
      'draft',
    )) as { _id: unknown; state: string; code?: string; codeClassification: string };
    expect(draft).toMatchObject({ state: 'draft', codeClassification: 'CTR-SUP' });
    expect(draft.code).toBeUndefined();
    const id = String(draft._id);
    expect(await liveCodeOf('sales.contract', id)).toBeNull();
    const reclassified = await request(app())
      .patch(`/api/v1/sales/contracts/${id}`)
      .set(auth(t.reem))
      .send({ codeClassification: 'CTR-TRN' });
    expect(reclassified.status, JSON.stringify(reclassified.body)).toBe(200);
    expect(reclassified.body).toMatchObject({ state: 'draft', codeClassification: 'CTR-TRN' });
    expect(reclassified.body.code).toBeUndefined();
    const signed = await request(app())
      .patch(`/api/v1/sales/contracts/${id}`)
      .set(auth(t.reem))
      .send({ signedFileAttachmentId: await upload(t.reem) });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body).toMatchObject({ state: 'active', code: `CTR-TRN-${YEAR}-001` });
  });

  it('an early end keeps the code «ملغي» with the reason; a renewal is a new contract with a new code', async () => {
    const { t, customerId } = await setup();
    const a = await newContract(t.reem, { customerId, contractType: 'عقد فرز' });
    const renewed = await request(app())
      .post(`/api/v1/sales/contracts/${a.body._id}/renew`)
      .set(auth(t.reem))
      .send({ startDate: day(201), endDate: day(400) });
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(201);
    expect(renewed.body.code).toBe(`CTR-SRV-${YEAR}-002`);
    expect(await getCode(a.body.code)).toMatchObject({ state: 'approved' }); // the renewed one keeps it
    const ended = await request(app())
      .post(`/api/v1/sales/contracts/${renewed.body._id}/terminate`)
      .set(auth(t.reem))
      .send({ reason: 'طلب العميل إنهاء العقد' });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    expect(ended.body).toMatchObject({ state: 'terminated', code: renewed.body.code });
    expect(await getCode(renewed.body.code)).toMatchObject({
      state: 'cancelled',
      cancelReason: 'طلب العميل إنهاء العقد',
    });
    // The number is never given again.
    expect((await newContract(t.reem, { customerId, contractType: 'عقد فرز' })).body.code).toBe(
      `CTR-SRV-${YEAR}-003`,
    );
  });

  it('the classification list: active CTR-* of the registry for whoever reads contracts; anyone else is refused', async () => {
    const { t } = await setup();
    const list = await request(app()).get('/api/v1/sales/contracts/classifications').set(auth(t.reem));
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(11);
    expect(list.body.items.every((c: { code: string }) => c.code.startsWith('CTR-'))).toBe(true);
    expect(list.body.items.find((c: { code: string }) => c.code === 'CTR-CLN')).toMatchObject({
      nameAr: 'نظافة',
      active: true,
    });
    expect(
      (await request(app()).get('/api/v1/sales/contracts/classifications').set(auth(t.rashed))).status,
    ).toBe(403);
    expect((await request(app()).get('/api/v1/sales/contracts/classifications')).status).toBe(401);
  });
});

describe('NUM2 Sales — quotes and certificates [POL-ADM-001; SAL §6.3, §7.2–§7.3; DECISIONS §47]', () => {
  it('a quote takes QTN-GEN at its approval only; a new version is «إصدار معدّل»; a cancellation keeps the code; the customer’s copy prints it', async () => {
    const { t, customerId, visitId } = await setup();
    const made = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: visitId, quantity: 4, discountPercentBp: 500 }] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.code).toBeUndefined();
    const id = made.body._id as string;
    const submitted = await request(app()).post(`/api/v1/sales/quotes/${id}/submit`).set(auth(t.reem));
    expect(submitted.body.state).toBe('pending_approval');
    expect(submitted.body.code).toBeUndefined(); // under review: no official number
    const approved = await request(app())
      .post(`/api/v1/sales/quotes/${id}/approve`)
      .set(auth(t.ceo))
      .send({});
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ state: 'approved', code: `QTN-GEN-${YEAR}-001` });
    const doc = await request(app()).get(`/api/v1/sales/quotes/${id}/document`).set(auth(t.reem));
    expect(doc.text).toContain('رقم العرض');
    expect(doc.text).toContain(`QTN-GEN-${YEAR}-001`);
    // Sent, then a new version: approved, it takes a new number linked to the first, which is superseded.
    const sent = await request(app())
      .post(`/api/v1/sales/quotes/${id}/send`)
      .set(auth(t.reem))
      .send({ to: ['buyer@customer.example'] });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const v2 = await request(app()).post(`/api/v1/sales/quotes/${id}/revise`).set(auth(t.reem));
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    const v2id = v2.body._id as string;
    await request(app()).post(`/api/v1/sales/quotes/${v2id}/submit`).set(auth(t.reem));
    const v2ok = await request(app()).post(`/api/v1/sales/quotes/${v2id}/approve`).set(auth(t.ceo)).send({});
    expect(v2ok.body.code).toBe(`QTN-GEN-${YEAR}-002`);
    expect(await getCode(`QTN-GEN-${YEAR}-002`)).toMatchObject({ amendsCode: `QTN-GEN-${YEAR}-001` });
    expect(await getCode(`QTN-GEN-${YEAR}-001`)).toMatchObject({
      state: 'superseded',
      amendedBy: `QTN-GEN-${YEAR}-002`,
    });
    // The new version cancelled: its code stays, «ملغي» with the reason.
    const cancelled = await request(app())
      .post(`/api/v1/sales/quotes/${v2id}/cancel`)
      .set(auth(t.reem))
      .send({ reason: 'ألغى العميل الطلب' });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(await getCode(`QTN-GEN-${YEAR}-002`)).toMatchObject({ state: 'cancelled' });
    // A quote with no discount is approved at submit: its code too.
    const plain = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: visitId, quantity: 1 }] });
    const auto = await request(app()).post(`/api/v1/sales/quotes/${plain.body._id}/submit`).set(auth(t.reem));
    expect(auto.body).toMatchObject({ state: 'approved', code: `QTN-GEN-${YEAR}-003` });
  });

  it('a cooperation certificate takes CRT-CMP at its issue; the code is the number printed on it', async () => {
    const { t, customerId } = await setup();
    const c = await newContract(t.reem, {
      customerId,
      contractType: 'عقد نظافة',
      startDate: day(-340),
      endDate: day(30),
    });
    expect(c.body.canCertify, JSON.stringify(c.body)).toBe(true);
    const issued = await request(app())
      .post(`/api/v1/sales/contracts/${c.body._id}/certificates`)
      .set(auth(t.reem));
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const cert = issued.body.certificates[0];
    expect(cert.number).toMatch(/^CRT-/);
    expect(cert.code).toBe(`CRT-CMP-${YEAR}-001`);
    expect(await liveCodeOf('sales.certificate', cert._id)).toMatchObject({
      link: `/sales/contracts/${c.body._id}`,
    });
    const file = issued.body.files.find((f: { _id: string }) => f._id === cert.attachmentId);
    expect(file.originalName).toBe(`CRT-CMP-${YEAR}-001.html`);
    expect(await AuditLog.countDocuments({ resource: 'sales.certificates', 'after.code': cert.code })).toBe(
      1,
    );
  });
});
