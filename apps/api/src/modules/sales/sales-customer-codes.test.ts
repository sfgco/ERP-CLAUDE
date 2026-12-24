import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import type { RoleAssignment } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR, type AuthedRequest } from '../../core/http/context';
import { effectivePermission, roleCodesOf } from '../../core/rbac/service';
import { AuditLog } from '../../core/audit/model';
import { EmailMessage } from '../../core/email/model';
import { issueCode } from '../../core/coding';
import type { User } from '../../core/auth/model';
import { Customer } from '../crm/model';
import { SusCertificate, SusEntity } from '../sustainability/model';
import { customerDocumentCodes, documentsAwaitingCode } from './coding';
import { SalesContract } from './contracts.model';
import { createContract } from './contracts.service';
import { Quote } from './quotes.model';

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
    u,
    t,
    sales,
    customerId: customer.body._id as string,
    otherId: other.body._id as string,
    visitId: visit.body._id as string,
  };
}
/** A request as the service sees it, for the one path with no route (a contract created as a draft). */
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
/** The only keys a row of «مستندات العميل» carries: the code, its state and the document's reference. */
const CODE_ROW_KEYS = [
  'amendedBy',
  'amendsCode',
  'cancelReason',
  'cancelledAt',
  'classification',
  'classificationAr',
  'code',
  'documentId',
  'issuedAt',
  'kind',
  'link',
  'recordNumber',
  'state',
  'stateAr',
  'typeAr',
];
const PENDING_ROW_KEYS = ['documentId', 'kind', 'link', 'recordNumber', 'state', 'stateAr', 'version'];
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
    // A reader Sustainability lets see its certificates, with no quote or contract scope: an entity with none is an
    // empty file («لا توجد مستندات برمز رسمي بعد»), not «لا تملك صلاحية»; without that access it stays null.
    expect(
      await customerDocumentCodes({ quotes: null, contracts: null, certificates: null, susCertificates: [] }),
    ).toEqual([]);
    for (const susCertificates of [null, undefined])
      expect(
        await customerDocumentCodes({ quotes: null, contracts: null, certificates: null, susCertificates }),
      ).toBeNull();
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
    expect(documentsAwaitingCode({ quotes: null, contracts: null })).toBeNull();
  });
});

describe('§52 ح — documents before their approval, the reader’s scope, no internal field', () => {
  it('a draft or waiting quote and a draft contract show their state and no code; approved, the code replaces it', async () => {
    const { u, t, customerId, visitId } = await setup();
    const draft = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: visitId, quantity: 1 }] });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const waiting = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({
        customerId,
        lines: [{ itemId: visitId, quantity: 3, discountPercentBp: 500 }],
        discountReason: 'سبب تجريبي',
      });
    const submitted = await request(app())
      .post(`/api/v1/sales/quotes/${waiting.body._id}/submit`)
      .set(auth(t.reem));
    expect(submitted.body.state).toBe('pending_approval');
    const contract = (await createContract(
      await reqOf(u.reem, 'sales.contracts', 'create'),
      { customerId, contractType: 'توريد حاويات', startDate: day(-1), endDate: day(100) },
      'draft',
    )) as { _id: unknown; number: string; state: string };
    expect(contract.state).toBe('draft');
    // A draft cancelled before its approval never takes a code: it is in neither list.
    const dropped = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: visitId, quantity: 2 }] });
    const cancelled = await request(app())
      .post(`/api/v1/sales/quotes/${dropped.body._id}/cancel`)
      .set(auth(t.reem))
      .send({ reason: 'لم يعد العميل مهتماً' });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);

    const before = await docsOf(t.reem, customerId);
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body.codes).toEqual([]);
    const pending = before.body.codesPending as Record<string, unknown>[];
    expect(pending.map((p) => p.documentId).sort()).toEqual(
      [draft.body._id, waiting.body._id, String(contract._id)].sort(),
    );
    for (const p of pending) {
      expect(Object.keys(p).sort()).toEqual(PENDING_ROW_KEYS);
      expect(p).not.toHaveProperty('code');
    }
    expect(pending.find((p) => p.documentId === draft.body._id)).toMatchObject({
      kind: 'quote',
      state: 'draft',
      stateAr: 'مسودة',
      recordNumber: draft.body.number,
      link: `/sales/quotes/${draft.body._id}`,
    });
    expect(pending.find((p) => p.documentId === waiting.body._id)).toMatchObject({
      kind: 'quote',
      state: 'pending_approval',
      stateAr: 'بانتظار الاعتماد',
    });
    expect(pending.find((p) => p.documentId === String(contract._id))).toMatchObject({
      kind: 'contract',
      state: 'draft',
      stateAr: 'مسودة',
      recordNumber: contract.number,
      link: `/sales/contracts/${String(contract._id)}`,
    });

    // The executive approves the waiting quote: it leaves «يصدر الرمز عند الاعتماد» and its code is listed.
    const ok = await request(app())
      .post(`/api/v1/sales/quotes/${waiting.body._id}/approve`)
      .set(auth(t.ceo))
      .send({});
    expect(ok.body).toMatchObject({ state: 'approved', code: `QTN-GEN-${YEAR}-001` });
    const after = await docsOf(t.reem, customerId);
    expect((after.body.codes as CodeRow[]).map((c) => c.code)).toEqual([`QTN-GEN-${YEAR}-001`]);
    expect((after.body.codesPending as { documentId: string }[]).map((p) => p.documentId).sort()).toEqual(
      [draft.body._id, String(contract._id)].sort(),
    );
  });

  it('a representative sees only the codes of the documents on his own lists; the manager sees them all; no row carries a price, a discount or a note', async () => {
    const { u, t, customerId, visitId } = await setup();
    const quote = async (body: Record<string, unknown>) => {
      const q = await request(app())
        .post('/api/v1/sales/quotes')
        .set(auth(t.reem))
        .send({ customerId, ...body });
      expect(q.status, JSON.stringify(q.body)).toBe(201);
      const s = await request(app()).post(`/api/v1/sales/quotes/${q.body._id}/submit`).set(auth(t.reem));
      if (s.body.state === 'pending_approval')
        await request(app()).post(`/api/v1/sales/quotes/${q.body._id}/approve`).set(auth(t.ceo)).send({});
      return q.body._id as string;
    };
    const mine = await quote({
      lines: [{ itemId: visitId, quantity: 2, discountPercentBp: 700 }],
      discountReason: 'سبب داخلي تجريبي للخصم',
      internalNotes: 'ملاحظة داخلية تجريبية',
      notesForCustomer: 'ملاحظة للعميل',
    });
    const colleagues = await quote({ lines: [{ itemId: visitId, quantity: 1 }] });
    // The second quote is a colleague's (the manager handed it over): out of the representative's own scope.
    await Quote.updateOne({ _id: colleagues }, { $set: { ownerUserId: u.nora._id } });
    const draftOfColleague = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: visitId, quantity: 5 }] });
    await Quote.updateOne({ _id: draftOfColleague.body._id }, { $set: { ownerUserId: u.nora._id } });

    const rep = await docsOf(t.reem, customerId);
    expect(rep.status, JSON.stringify(rep.body)).toBe(200);
    const repCodes = rep.body.codes as CodeRow[];
    expect(repCodes.map((c) => c.code)).toEqual([`QTN-GEN-${YEAR}-001`]);
    expect(repCodes[0]).toMatchObject({ documentId: mine, link: `/sales/quotes/${mine}` });
    expect(rep.body.codesPending).toEqual([]);
    const mgr = await docsOf(t.mgr, customerId);
    expect((mgr.body.codes as CodeRow[]).map((c) => c.code).sort()).toEqual(
      [`QTN-GEN-${YEAR}-001`, `QTN-GEN-${YEAR}-002`].sort(),
    );
    expect((mgr.body.codesPending as { documentId: string }[]).map((p) => p.documentId)).toEqual([
      draftOfColleague.body._id,
    ]);
    // Every row is the code, its state and the reference — nothing of the quote's internal fields or amounts.
    for (const body of [rep.body, mgr.body]) {
      for (const row of body.codes as Record<string, unknown>[])
        expect(Object.keys(row).sort()).toEqual(CODE_ROW_KEYS);
      const text = JSON.stringify({ codes: body.codes, pending: body.codesPending });
      for (const leak of [
        'سبب داخلي تجريبي للخصم',
        'ملاحظة داخلية تجريبية',
        'ملاحظة للعميل',
        'Halalas',
        'discount',
        'internalNotes',
        'listPrice',
        'previous',
      ])
        expect(text, leak).not.toContain(leak);
    }
  });

  it('a representative sees the codes of his own contracts and their certificates only; a colleague’s contract and its certificate are the manager’s to see', async () => {
    const { u, t, customerId } = await setup();
    const certified = async () => {
      const c = await newContract(t.reem, { customerId, contractType: 'عقد نظافة' });
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      const issued = await request(app())
        .post(`/api/v1/sales/contracts/${c.body._id}/certificates`)
        .set(auth(t.reem));
      expect(issued.status, JSON.stringify(issued.body)).toBe(201);
      return {
        id: c.body._id as string,
        code: c.body.code as string,
        certCode: issued.body.certificates[0].code as string,
      };
    };
    const mine = await certified();
    const colleagues = await certified();
    expect([mine.code, mine.certCode]).toEqual([`CTR-CLN-${YEAR}-001`, `CRT-CMP-${YEAR}-001`]);
    expect([colleagues.code, colleagues.certCode]).toEqual([`CTR-CLN-${YEAR}-002`, `CRT-CMP-${YEAR}-002`]);
    // The second contract is a colleague's (the manager handed it over): out of the representative's own scope.
    await SalesContract.updateOne({ _id: colleagues.id }, { $set: { ownerUserId: u.nora._id } });

    const rep = await docsOf(t.reem, customerId);
    expect(rep.status, JSON.stringify(rep.body)).toBe(200);
    expect((rep.body.codes as CodeRow[]).map((c) => c.code).sort()).toEqual(
      [mine.code, mine.certCode].sort(),
    );
    for (const c of rep.body.codes as CodeRow[]) expect(c.link, c.code).toBe(`/sales/contracts/${mine.id}`);
    expect(rep.body.contracts.map((c: { _id: string }) => c._id)).toEqual([mine.id]);
    const mgr = await docsOf(t.mgr, customerId);
    expect(mgr.status, JSON.stringify(mgr.body)).toBe(200);
    expect((mgr.body.codes as CodeRow[]).map((c) => c.code).sort()).toEqual(
      [mine.code, mine.certCode, colleagues.code, colleagues.certCode].sort(),
    );
    expect((mgr.body.codes as CodeRow[]).find((c) => c.code === colleagues.certCode)).toMatchObject({
      kind: 'certificate',
      link: `/sales/contracts/${colleagues.id}`,
    });
  });

  it('Sustainability’s certificates to the entity of the customer’s party: listed for a reader its module lets see them, never for a Sales representative', async () => {
    const { t, customerId } = await setup();
    const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
    const partyId = new Types.ObjectId();
    await Customer.updateOne({ _id: customerId }, { $set: { partyId } });
    const entity = await SusEntity.create({ partyId, sector: 'غير ربحي', region: 'الرياض' });
    const cert = await SusCertificate.create({
      number: 'CRT-2026-90001',
      initiativeId: new Types.ObjectId(),
      entityId: entity._id,
      weightKg: 120,
      attachmentId: new Types.ObjectId(),
      issuedByUserId: new Types.ObjectId(),
      issuedAt: new Date(),
    });
    const issued = await issueCode(
      {
        classification: 'CRT-CMP',
        documentType: 'sustainability.certificate',
        documentId: String(cert._id),
        title: 'شهادة للجهة — تجريبية',
        departmentId: String(sus._id),
        link: `/sustainability/initiatives/${String(cert.initiativeId)}`,
      },
      SYSTEM_ACTOR,
    );
    expect(issued.code).toBe(`CRT-CMP-${YEAR}-001`);
    // Another entity's certificate never shows in this file.
    const elsewhere = await SusEntity.create({
      partyId: new Types.ObjectId(),
      sector: 'تعليمي',
      region: 'جدة',
    });
    const foreign = await SusCertificate.create({
      number: 'CRT-2026-90002',
      initiativeId: new Types.ObjectId(),
      entityId: elsewhere._id,
      weightKg: 80,
      attachmentId: new Types.ObjectId(),
      issuedByUserId: new Types.ObjectId(),
      issuedAt: new Date(),
    });
    await issueCode(
      {
        classification: 'CRT-CMP',
        documentType: 'sustainability.certificate',
        documentId: String(foreign._id),
        title: 'شهادة لجهة أخرى — تجريبية',
        departmentId: String(sus._id),
        link: `/sustainability/initiatives/${String(foreign.initiativeId)}`,
      },
      SYSTEM_ACTOR,
    );

    const exec = await docsOf(t.ceo, customerId);
    expect(exec.status, JSON.stringify(exec.body)).toBe(200);
    expect(exec.body.codes as CodeRow[]).toEqual([
      expect.objectContaining({
        code: `CRT-CMP-${YEAR}-001`,
        kind: 'sus_certificate',
        state: 'approved',
        recordNumber: 'CRT-2026-90001',
        link: '/sustainability/certificates',
      }),
    ]);
    // The representative holds no `sustainability.certificates` view: Sustainability adds nothing to his file.
    const rep = await docsOf(t.reem, customerId);
    expect(rep.status, JSON.stringify(rep.body)).toBe(200);
    expect(rep.body.codes).toEqual([]);
  });

  it('a subject the employee wrote without the quote’s code gets it; one that names it is kept as written', async () => {
    const { t, customerId, visitId } = await setup();
    const send = async (subject: string) => {
      const q = await request(app())
        .post('/api/v1/sales/quotes')
        .set(auth(t.reem))
        .send({ customerId, lines: [{ itemId: visitId, quantity: 1 }] });
      const ok = await request(app()).post(`/api/v1/sales/quotes/${q.body._id}/submit`).set(auth(t.reem));
      const sent = await request(app())
        .post(`/api/v1/sales/quotes/${q.body._id}/send`)
        .set(auth(t.reem))
        .send({ to: ['buyer@customer.example'], subject, body: 'نص الرسالة كما كتبه الموظف' });
      expect(sent.status, JSON.stringify(sent.body)).toBe(200);
      const mail = await EmailMessage.findOne({ recordType: 'quote', recordId: String(q.body._id) }).lean();
      return { code: ok.body.code as string, mail };
    };
    const typed = await send('عرضنا لكم');
    expect(typed.code).toBe(`QTN-GEN-${YEAR}-001`);
    expect(typed.mail?.subject).toBe(`عرضنا لكم — QTN-GEN-${YEAR}-001`);
    expect(typed.mail?.bodyText).toBe('نص الرسالة كما كتبه الموظف');
    const named = await send(`عرض السعر QTN-GEN-${YEAR}-002`);
    expect(named.mail?.subject).toBe(`عرض السعر QTN-GEN-${YEAR}-002`);
  });
});
