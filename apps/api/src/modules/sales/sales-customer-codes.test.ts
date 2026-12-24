import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { EmailMessage } from '../../core/email/model';
import { customerDocumentCodes } from './coding';

/**
 * «الترميز للعملاء» [POL-ADM-001; SAL §4, §6.3, §7.3; DECISIONS §47, §52 ح]: the documents that go to the customer
 * carry their official code on the copy and in the email, and the customer file lists «مستندات العميل» — every code
 * the customer's quotes, contracts and cooperation certificates had, with its state, read from «سجل الترميز» under the
 * caller's own scope on each list. Every name is invented (public repo rule).
 */
const app = () => testApp();
const YEAR = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(
  new Date(),
);
const DAY = 86_400_000;
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + offset * DAY));

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sales = await makeDepartment('sales', 'المبيعات');
  const ops = await makeDepartment('ops', 'التشغيل');
  const u = {
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    nora: await makeUser('nora@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    ceo: await makeUser('abdullah@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    rashed: await makeUser('rashed@eayni.local', [{ role: 'employee' }], { departmentId: ops._id }),
    mgr: await makeUser(
      'sultan@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sales._id) }],
      { departmentId: sales._id },
    ),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const customer = await request(app())
    .post('/api/v1/crm/customers')
    .set(auth(t.reem))
    .send({ nameAr: 'شركة تجريبية للتدوير', source: 'field_visits', phone: '0500000002' });
  expect(customer.status, JSON.stringify(customer.body)).toBe(201);
  const other = await request(app())
    .post('/api/v1/crm/customers')
    .set(auth(t.reem))
    .send({ nameAr: 'مؤسسة تجريبية أخرى', source: 'field_visits', phone: '0500000003' });
  const visit = await request(app())
    .post('/api/v1/sales/pricelist/items')
    .set(auth(t.mgr))
    .send({ kind: 'service', nameAr: 'زيارة جمع تجريبية', unit: 'visit', priceHalalas: 350_00 });
  expect(visit.status, JSON.stringify(visit.body)).toBe(201);
  return {
    t,
    customerId: customer.body._id as string,
    otherId: other.body._id as string,
    visitId: visit.body._id as string,
  };
}
const newContract = (token: string, body: Record<string, unknown>) =>
  request(app())
    .post('/api/v1/sales/contracts')
    .set(auth(token))
    .send({ startDate: day(-340), endDate: day(30), ...body });
const docsOf = (token: string, customerId: string) =>
  request(app()).get(`/api/v1/sales/customers/${customerId}/documents`).set(auth(token));
type CodeRow = {
  code: string;
  kind: string;
  state: string;
  stateAr: string;
  link: string;
  recordNumber: string;
  typeAr: string;
  classificationAr: string;
  amendsCode: string | null;
  amendedBy: string | null;
  cancelReason: string;
};

describe('§52 ح — the customer’s documents carry their codes [POL-ADM-001; DECISIONS §52 ح]', () => {
  it('«مستندات العميل»: every code of the quotes, contracts and certificates, live, superseded and cancelled, each opening its page', async () => {
    const { t, customerId, otherId, visitId } = await setup();
    // A contract in force (CTR-CLN) with its certificate (CRT-CMP); a second one ended early keeps its code «ملغي».
    const cleaning = await newContract(t.reem, { customerId, contractType: 'عقد نظافة' });
    expect(cleaning.status, JSON.stringify(cleaning.body)).toBe(201);
    const issued = await request(app())
      .post(`/api/v1/sales/contracts/${cleaning.body._id}/certificates`)
      .set(auth(t.reem));
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const cert = issued.body.certificates[0] as { _id: string; number: string; code: string };
    const ended = await newContract(t.reem, { customerId, contractType: 'عقد فرز', endDate: day(200) });
    await request(app())
      .post(`/api/v1/sales/contracts/${ended.body._id}/terminate`)
      .set(auth(t.reem))
      .send({ reason: 'طلب العميل إنهاء العقد' });
    // A quote approved, sent, then a new version approved (the first superseded) and cancelled.
    const q = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: visitId, quantity: 2 }] });
    const approved = await request(app()).post(`/api/v1/sales/quotes/${q.body._id}/submit`).set(auth(t.reem));
    expect(approved.body).toMatchObject({ state: 'approved', code: `QTN-GEN-${YEAR}-001` });
    const sent = await request(app())
      .post(`/api/v1/sales/quotes/${q.body._id}/send`)
      .set(auth(t.reem))
      .send({ to: ['buyer@customer.example'] });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const v2 = await request(app()).post(`/api/v1/sales/quotes/${q.body._id}/revise`).set(auth(t.reem));
    const v2ok = await request(app()).post(`/api/v1/sales/quotes/${v2.body._id}/submit`).set(auth(t.reem));
    expect(v2ok.body.code).toBe(`QTN-GEN-${YEAR}-002`);
    await request(app())
      .post(`/api/v1/sales/quotes/${v2.body._id}/cancel`)
      .set(auth(t.reem))
      .send({ reason: 'ألغى العميل الطلب' });
    // Another customer's quote never shows in this file.
    const foreign = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId: otherId, lines: [{ itemId: visitId, quantity: 1 }] });
    await request(app()).post(`/api/v1/sales/quotes/${foreign.body._id}/submit`).set(auth(t.reem));

    const res = await docsOf(t.reem, customerId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const codes = res.body.codes as CodeRow[];
    const by = (code: string) => codes.find((c) => c.code === code);
    expect(codes.map((c) => c.code).sort()).toEqual(
      [
        `CRT-CMP-${YEAR}-001`,
        `CTR-CLN-${YEAR}-001`,
        `CTR-SRV-${YEAR}-001`,
        `QTN-GEN-${YEAR}-001`,
        `QTN-GEN-${YEAR}-002`,
      ].sort(),
    );
    expect(codes.some((c) => c.code === `QTN-GEN-${YEAR}-003`)).toBe(false); // the other customer's
    expect(by(`CTR-CLN-${YEAR}-001`)).toMatchObject({
      kind: 'contract',
      state: 'approved',
      stateAr: 'معتمد',
      typeAr: 'العقود',
      classificationAr: 'نظافة',
      recordNumber: cleaning.body.number,
      link: `/sales/contracts/${cleaning.body._id}`,
    });
    expect(by(`CTR-SRV-${YEAR}-001`)).toMatchObject({
      kind: 'contract',
      state: 'cancelled',
      cancelReason: 'طلب العميل إنهاء العقد',
    });
    expect(by(cert.code)).toMatchObject({
      kind: 'certificate',
      state: 'approved',
      recordNumber: cert.number,
      link: `/sales/contracts/${cleaning.body._id}`,
    });
    expect(by(`QTN-GEN-${YEAR}-001`)).toMatchObject({
      kind: 'quote',
      state: 'superseded',
      amendedBy: `QTN-GEN-${YEAR}-002`,
      link: `/sales/quotes/${q.body._id}`,
    });
    expect(by(`QTN-GEN-${YEAR}-002`)).toMatchObject({
      kind: 'quote',
      state: 'cancelled',
      amendsCode: `QTN-GEN-${YEAR}-001`,
      cancelReason: 'ألغى العميل الطلب',
      link: `/sales/quotes/${v2.body._id}`,
    });
    // The newest first.
    const issuedAt = codes.map((c) => new Date((c as unknown as { issuedAt: string }).issuedAt).getTime());
    expect([...issuedAt].sort((a, b) => b - a)).toEqual(issuedAt);
    // The file's view is audited once, as before.
    expect(
      await AuditLog.countDocuments({
        action: 'view',
        resource: 'crm.customers',
        resourceId: customerId,
        'meta.customerDocuments': true,
      }),
    ).toBe(1);
    // The executive reads the same codes; a representative who does not own the customer, and another department,
    // never see the file at all.
    const exec = await docsOf(t.ceo, customerId);
    expect((exec.body.codes as CodeRow[]).map((c) => c.code).sort()).toEqual(codes.map((c) => c.code).sort());
    expect((await docsOf(t.nora, customerId)).status).toBe(404);
    expect([403, 404]).toContain((await docsOf(t.rashed, customerId)).status);
  });

  it('the quote and the certificate go to the customer with their official code, in the copy and the email', async () => {
    const { t, customerId, visitId } = await setup();
    const q = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: visitId, quantity: 1 }] });
    await request(app()).post(`/api/v1/sales/quotes/${q.body._id}/submit`).set(auth(t.reem));
    const code = `QTN-GEN-${YEAR}-001`;
    const doc = await request(app()).get(`/api/v1/sales/quotes/${q.body._id}/document`).set(auth(t.reem));
    expect(doc.text).toContain(code);
    await request(app())
      .post(`/api/v1/sales/quotes/${q.body._id}/send`)
      .set(auth(t.reem))
      .send({ to: ['buyer@customer.example'] });
    const quoteMail = await EmailMessage.findOne({
      recordType: 'quote',
      recordId: String(q.body._id),
    }).lean();
    expect(quoteMail?.subject).toContain(code);
    expect(quoteMail?.bodyText).toContain(code);

    const c = await newContract(t.reem, { customerId, contractType: 'عقد نظافة' });
    const issued = await request(app())
      .post(`/api/v1/sales/contracts/${c.body._id}/certificates`)
      .set(auth(t.reem));
    const cert = issued.body.certificates[0] as { _id: string; code: string };
    expect(cert.code).toBe(`CRT-CMP-${YEAR}-001`);
    const send = await request(app())
      .post(`/api/v1/sales/contracts/${c.body._id}/certificates/${cert._id}/send`)
      .set(auth(t.reem))
      .send({ to: ['buyer@customer.example'] });
    expect(send.status, JSON.stringify(send.body)).toBeLessThan(300);
    const certMail = await EmailMessage.findOne({
      recordType: 'sales_contract',
      recordId: String(c.body._id),
    }).lean();
    expect(certMail?.subject).toContain(cert.code);
    expect(certMail?.bodyText).toContain(cert.code);
  });

  it('a list the caller may not see adds no code; neither list: null', async () => {
    expect(await customerDocumentCodes({ quotes: null, contracts: null, certificates: null })).toBeNull();
    expect(await customerDocumentCodes({ quotes: [], contracts: null, certificates: null })).toEqual([]);
    const { t, customerId, visitId } = await setup();
    const c = await newContract(t.reem, { customerId, contractType: 'عقد نظافة' });
    const q = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: visitId, quantity: 1 }] });
    await request(app()).post(`/api/v1/sales/quotes/${q.body._id}/submit`).set(auth(t.reem));
    // Only the quotes visible (no contract scope): the contract's code stays out.
    const onlyQuotes = await customerDocumentCodes({
      quotes: [{ id: String(q.body._id), number: q.body.number }],
      contracts: null,
      certificates: null,
    });
    expect(onlyQuotes!.map((r) => r.code)).toEqual([`QTN-GEN-${YEAR}-001`]);
    const onlyContracts = await customerDocumentCodes({
      quotes: null,
      contracts: [{ id: String(c.body._id), number: c.body.number }],
      certificates: [],
    });
    expect(onlyContracts!.map((r) => r.code)).toEqual([`CTR-CLN-${YEAR}-001`]);
  });
});
