import { readFileSync } from 'node:fs';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CODE_STATE_AR, QUOTE_STATE_AR } from '@eayni/shared';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { setup } from '../../test/salesFixtures';
import { AuditLog } from '../../core/audit/model';
import { Role } from '../../core/rbac/model';
import { clearRoleCache } from '../../core/rbac/service';
import { Quote } from './quotes.model';

/**
 * «تنزيل PDF» for «مستندات العميل» [SAL §7.3; POL-ADM-001; DECISIONS §52 ط, ح]: the card of the customer file as a
 * printable page, read through the card's own function, so it opens for exactly the card's readers — the customer's
 * representative, the Sales manager, the executive — with the rows each of them sees there, and the card's refusal for
 * everyone else (another representative 404, a department without the grant its own status). One «download» audit
 * entry per print, not sensitive. Every name and number is invented (public repo rule).
 */
const app = () => testApp();
const get = (token: string, path: string) => request(app()).get(`/api/v1${path}`).set(auth(token));
const printOf = (token: string, customerId: string) =>
  get(token, `/print/sales.customer-documents/${customerId}`);
const cardOf = (token: string, customerId: string) => get(token, `/sales/customers/${customerId}/documents`);
const DAY = 86_400_000;
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + offset * DAY));
type Row = { code: string; recordNumber: string; stateAr: string };
/** The card's own words, from the web's locale file: the print says what the card says. */
const words = (
  JSON.parse(
    readFileSync(new URL('../../../../web/src/locales/ar/common.json', import.meta.url), 'utf8'),
  ) as { sales: { customers: { docs: Record<string, string> & { codeKinds: Record<string, string> } } } }
).sales.customers.docs;
const downloads = (customerId: string) =>
  AuditLog.find({
    action: 'download',
    resource: 'crm.customers',
    resourceId: customerId,
    'meta.print': 'sales.customer-documents',
  }).lean();

/** The customer's documents: a contract in force with its certificate, a quote superseded by a cancelled new version,
 * a draft quote waiting for its code, and a colleague's quote (out of the representative's own scope). */
async function documents(ctx: Awaited<ReturnType<typeof setup>>) {
  const { t, u, customerId, cardboardId } = ctx;
  const contract = await request(app())
    .post('/api/v1/sales/contracts')
    .set(auth(t.reem))
    .send({ customerId, contractType: 'عقد نظافة تجريبي', startDate: day(-340), endDate: day(30) });
  expect(contract.status, JSON.stringify(contract.body)).toBe(201);
  const cert = await request(app())
    .post(`/api/v1/sales/contracts/${contract.body._id}/certificates`)
    .set(auth(t.reem));
  expect(cert.status, JSON.stringify(cert.body)).toBe(201);
  const quote = async () => {
    const q = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: cardboardId, quantity: 1 }] });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    return q.body as { _id: string; number: string };
  };
  const first = await quote();
  const ok = await request(app()).post(`/api/v1/sales/quotes/${first._id}/submit`).set(auth(t.reem));
  expect(ok.body.state, JSON.stringify(ok.body)).toBe('approved');
  const sent = await request(app())
    .post(`/api/v1/sales/quotes/${first._id}/send`)
    .set(auth(t.reem))
    .send({ to: ['buyer@customer.example'] });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  const v2 = await request(app()).post(`/api/v1/sales/quotes/${first._id}/revise`).set(auth(t.reem));
  expect(v2.status, JSON.stringify(v2.body)).toBeLessThan(300);
  const v2ok = await request(app()).post(`/api/v1/sales/quotes/${v2.body._id}/submit`).set(auth(t.reem));
  expect(v2ok.body.state, JSON.stringify(v2ok.body)).toBe('approved');
  const cancelled = await request(app())
    .post(`/api/v1/sales/quotes/${v2.body._id}/cancel`)
    .set(auth(t.reem))
    .send({ reason: 'سبب إلغاء تجريبي' });
  expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
  const draft = await quote();
  const colleagues = await quote();
  const colleaguesOk = await request(app())
    .post(`/api/v1/sales/quotes/${colleagues._id}/submit`)
    .set(auth(t.reem));
  expect(colleaguesOk.body.state).toBe('approved');
  await Quote.updateOne({ _id: colleagues._id }, { $set: { ownerUserId: u.majed._id } });
  return {
    contractCode: contract.body.code as string,
    certCode: cert.body.certificates[0].code as string,
    firstCode: ok.body.code as string,
    secondCode: v2ok.body.code as string,
    draft,
    colleagueCode: colleaguesOk.body.code as string,
  };
}

describe('«مستندات العميل» as a PDF [SAL §7.3; POL-ADM-001; DECISIONS §52 ط, ح]', () => {
  it('the representative prints his customer’s codes, as his card shows them; one «download» entry, not sensitive', async () => {
    const ctx = await setup();
    const { t, customerId } = ctx;
    const docs = await documents(ctx);
    const customer = await get(t.reem, `/crm/customers/${customerId}`);
    expect(customer.status, JSON.stringify(customer.body)).toBe(200);

    const card = await cardOf(t.reem, customerId);
    expect(card.status, JSON.stringify(card.body)).toBe(200);
    const codes = card.body.codes as Row[];
    expect(codes.map((c) => c.code).sort()).toEqual(
      [docs.contractCode, docs.certCode, docs.firstCode, docs.secondCode].sort(),
    );
    const res = await printOf(t.reem, customerId);
    expect(res.status, res.text).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.text).toContain('<h1>مستندات العميل</h1>');
    expect(res.text).toContain(customer.body.nameAr as string);
    expect(res.text).toContain(customer.body.number as string);
    // The card's columns, and every row it shows: the code, its record, its state and its one note.
    for (const h of ['الرمز', 'نوع المستند', 'التصنيف', 'المرجع الداخلي', 'تاريخ الإصدار', 'الحالة'])
      expect(res.text, h).toContain(`<th>${h}</th>`);
    for (const c of codes) {
      expect(res.text, c.code).toContain(`<td>${c.code}</td>`);
      expect(res.text, c.code).toContain(`<td>${c.recordNumber}</td>`);
      expect(res.text, c.code).toContain(`<td>${c.stateAr}</td>`);
    }
    expect(res.text).toContain(`<td>${CODE_STATE_AR.superseded}</td>`);
    expect(res.text).toContain(`${words.codeAmendedBy} ${docs.secondCode}`);
    expect(res.text).toContain(`<td>${CODE_STATE_AR.cancelled}</td>`);
    expect(res.text).toContain(`${words.codeCancelReason} سبب إلغاء تجريبي`);
    for (const k of ['quote', 'contract', 'certificate'])
      expect(res.text, k).toContain(`<td>${words.codeKinds[k]}</td>`);
    // The draft before its approval: «يصدر الرمز عند الاعتماد» and its own state, as on the card.
    expect((card.body.codesPending as { recordNumber: string }[]).map((p) => p.recordNumber)).toEqual([
      docs.draft.number,
    ]);
    expect(res.text).toContain(`<td>${words.codeAwaiting}</td>`);
    expect(res.text).toContain(`<td>${docs.draft.number}</td>`);
    expect(res.text).toContain(`<td>${QUOTE_STATE_AR.draft}</td>`);
    // Nothing the card does not show him: the colleague's quote, an amount, a ribbon or signature lines.
    expect(res.text).not.toContain(docs.colleagueCode);
    expect(res.text).not.toContain('ر.س');
    expect(res.text).not.toContain('class="ribbon"');
    expect(res.text).not.toContain('class="sign"');

    const audits = await downloads(customerId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ sensitive: false });
    // The card's own read is audited as a view, as on the screen: one for the card above, one for the print.
    expect(
      await AuditLog.countDocuments({
        action: 'view',
        resource: 'crm.customers',
        resourceId: customerId,
        'meta.customerDocuments': true,
      }),
    ).toBe(2);
  });

  it('the Sales manager and the executive print what their card shows; another representative and another department get the card’s refusal', async () => {
    const ctx = await setup();
    const { t, customerId, cardboardId } = ctx;
    const docs = await documents(ctx);
    // Another representative's customer, with a code of its own that never shows in this file.
    const other = await request(app())
      .post('/api/v1/crm/customers')
      .set(auth(t.majed))
      .send({ nameAr: 'مؤسسة تجريبية أخرى', source: 'field_visits', phone: '0500000013' });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    const foreign = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.majed))
      .send({ customerId: other.body._id, lines: [{ itemId: cardboardId, quantity: 1 }] });
    expect(foreign.status, JSON.stringify(foreign.body)).toBe(201);
    const foreignOk = await request(app())
      .post(`/api/v1/sales/quotes/${foreign.body._id}/submit`)
      .set(auth(t.majed));
    expect(foreignOk.body.state, JSON.stringify(foreignOk.body)).toBe('approved');
    const foreignCode = foreignOk.body.code as string;

    for (const who of ['mgr', 'ceo'] as const) {
      const card = await cardOf(t[who], customerId);
      expect(card.status, `${who}: ${JSON.stringify(card.body)}`).toBe(200);
      const codes = (card.body.codes as Row[]).map((c) => c.code);
      expect(codes, who).toContain(docs.colleagueCode);
      const res = await printOf(t[who], customerId);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      for (const c of codes) expect(res.text, `${who}: ${c}`).toContain(`<td>${c}</td>`);
      expect(res.text, who).not.toContain(foreignCode);
    }
    // The other representative: the card is 404 for him, and so is its print; his own customer prints his own code.
    expect((await cardOf(t.majed, customerId)).status).toBe(404);
    const refused = await printOf(t.majed, customerId);
    expect(refused.status).toBe(404);
    expect(refused.text).not.toContain(docs.firstCode);
    const own = await printOf(t.majed, other.body._id as string);
    expect(own.status, own.text).toBe(200);
    expect(own.text).toContain(`<td>${foreignCode}</td>`);
    for (const c of [docs.contractCode, docs.certCode, docs.firstCode, docs.secondCode])
      expect(own.text, c).not.toContain(c);
    // Marketing holds no `crm.customers` (only Sales' roles and the executive do): 403 on the card and on its print.
    expect((await cardOf(t.lama, customerId)).status).toBe(403);
    const marketing = await printOf(t.lama, customerId);
    expect(marketing.status).toBe(403);
    expect(marketing.text).not.toContain(docs.firstCode);
    // A refused print writes no «download» entry; each one printed writes one.
    expect(await downloads(customerId)).toHaveLength(2);
    expect(await downloads(other.body._id as string)).toHaveLength(1);
  });

  it('a customer with no document prints the card’s empty sentence', async () => {
    const { t, customerId } = await setup();
    const card = await cardOf(t.reem, customerId);
    expect(card.body).toMatchObject({ codes: [], codesPending: [] });
    const res = await printOf(t.reem, customerId);
    expect(res.status, res.text).toBe(200);
    expect(res.text).toContain(words.codesEmpty);
    expect(res.text).not.toContain('<table class="grid">');
    expect(res.text).not.toContain(words.noAccess);
    // An address that is not a customer's id is the card's 404 too.
    expect((await printOf(t.reem, 'not-an-id')).status).toBe(404);
    // The id written in capitals is the same customer: his name and number, and the audit names the stored id.
    const customer = await get(t.reem, `/crm/customers/${customerId}`);
    const upper = await printOf(t.reem, customerId.toUpperCase());
    expect(upper.status, upper.text).toBe(200);
    expect(upper.text).toContain(customer.body.nameAr as string);
    expect(upper.text).toContain(customer.body.number as string);
    expect(await downloads(customerId)).toHaveLength(2);
  });

  it('a reader of the customer file who may see none of its lists prints the card’s «لا تملك صلاحية» sentence, and no code', async () => {
    const { t, customerId, cardboardId } = await setup();
    const q = await request(app())
      .post('/api/v1/sales/quotes')
      .set(auth(t.reem))
      .send({ customerId, lines: [{ itemId: cardboardId, quantity: 1 }] });
    const ok = await request(app()).post(`/api/v1/sales/quotes/${q.body._id}/submit`).set(auth(t.reem));
    expect(ok.body.state, JSON.stringify(ok.body)).toBe('approved');
    // The customer file's view and nothing else: no quote, contract or Sustainability certificate list. Roles survive
    // the per-test wipe (test/setup.ts): upsert the probe role, and remove it at the end.
    await Role.updateOne(
      { code: 'crm_file_probe' },
      {
        $set: {
          nameAr: 'مطلع على ملف العميل — تجريبي',
          system: false,
          departmentScoped: false,
          grants: [{ resource: 'crm.customers', actions: ['view'], scope: 'all' }],
          fieldRules: [],
        },
      },
      { upsert: true },
    );
    clearRoleCache();
    try {
      await makeUser('fileprobe@eayni.local', [{ role: 'employee' }, { role: 'crm_file_probe' }]);
      const probe = await loginAs('fileprobe@eayni.local');
      const card = await cardOf(probe, customerId);
      expect(card.status, JSON.stringify(card.body)).toBe(200);
      expect(card.body.codes).toBeNull();
      const res = await printOf(probe, customerId);
      expect(res.status, res.text).toBe(200);
      expect(res.text).toContain(words.noAccess);
      expect(res.text).not.toContain(words.codesEmpty);
      expect(res.text).not.toContain(ok.body.code as string);
      expect(res.text).not.toContain('<table class="grid">');
    } finally {
      await Role.deleteOne({ code: 'crm_file_probe' });
      clearRoleCache();
    }
  });
});
