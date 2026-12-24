import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { BRAND_LOCKUP } from '../../core/templates/brandLogo';
import { SalesContract } from './contracts.model';
import { Quote, SalesOrder } from './quotes.model';
import { planRoute } from './route';
import { SALES_WORKFLOW_BY_TYPE } from './workflows';

/**
 * Sales review, slice R3 — the customer file, the quote's document, the direct sale and «مسار الطلب» [SAL §4, §5.1,
 * §6.1, §6.3, §7.2, §7.3; FIN §7; DECISIONS §42 Q13–Q17, Q48, Q51]. Every customer, number and amount here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
  patch: (p: string, b: object) => request(app()).patch(`/api/v1${p}`).set(auth(token)).send(b),
});
const strip = (route: { stages: { holder: string; status: string }[] }) =>
  route.stages.map((s) => `${s.holder}:${s.status}`).join(' ');

describe('Sales R3 — «مسار الطلب» and its two answers [SAL §6.1; DECISIONS §42 Q16, Q51]', () => {
  const plan = (type: keyof typeof SALES_WORKFLOW_BY_TYPE, r: object, log: string[] = ['sales']) =>
    strip(planRoute(SALES_WORKFLOW_BY_TYPE[type], { type, state: 'new', holder: 'sales', ...r }, log));

  it('is computed from the workflow and the answers: Procurement first when it needs supply, else Finance, then Operations for a visit', () => {
    expect(plan('containerSale', { needsProcurement: true, needsOperations: true })).toBe(
      'procurement:next finance:next procurement:next ops:next',
    );
    expect(plan('containerSale', { needsProcurement: true, needsOperations: false })).toBe(
      'procurement:next finance:next procurement:next',
    );
    // FLW-1b [DECISIONS §50]: a contract passes Finance when «تحويل للمالية» is chosen, or through Procurement's purchase.
    expect(
      plan('sortingContract', {
        needsProcurement: false,
        needsFinanceApproval: true,
        needsOperations: false,
      }),
    ).toBe('finance:next');
    expect(
      plan('sortingContract', { needsProcurement: false, needsFinanceApproval: true, needsOperations: true }),
    ).toBe('finance:next ops:next');
    expect(plan('sortingContract', { needsProcurement: false, needsOperations: false })).toBe('');
    expect(
      plan('sortingContract', {
        needsProcurement: false,
        needsFinanceApproval: false,
        needsOperations: true,
      }),
    ).toBe('ops:next');
    expect(plan('cleaningContract', { needsProcurement: true, needsOperations: true })).toBe(
      'procurement:next finance:next ops:next',
    );
    expect(
      plan('cleaningContract', { needsProcurement: true, needsFinanceApproval: true, needsOperations: true }),
    ).toBe('procurement:next finance:next ops:next');
    // Chosen and approved, Finance is behind; a return to Sales cleared the approval, so it is ahead again (FLW-1).
    expect(
      plan(
        'sortingContract',
        {
          state: 'contracting',
          needsFinanceApproval: true,
          needsOperations: true,
          finance: { decision: 'approved' },
        },
        ['sales', 'finance', 'sales'],
      ),
    ).toBe('finance:done ops:next');
    expect(
      plan('sortingContract', { state: 'contracting', needsFinanceApproval: true, needsOperations: true }, [
        'sales',
        'finance',
        'sales',
      ]),
    ).toBe('finance:next ops:next');
    // Rental goes straight to Operations; destruction passes Operations' estimate first; asset return stays in Sales.
    expect(plan('containerRental', { needsOperations: true })).toBe('ops:next');
    expect(plan('destruction', { needsOperations: true })).toBe('ops:next finance:next ops:next');
    expect(plan('assetReturn', { state: 'under_study', needsOperations: false })).toBe('');
    // What already happened is read from the log; the department holding it now is marked.
    expect(
      plan(
        'containerSale',
        { state: 'at_finance', holder: 'finance', needsProcurement: true, needsOperations: true },
        ['sales', 'procurement', 'finance'],
      ),
    ).toBe('procurement:done finance:current procurement:next ops:next');
    // Sent back by Finance for completion: Finance is ahead again.
    expect(
      plan('containerSale', { state: 'finance_needs_info', needsProcurement: true, needsOperations: true }, [
        'sales',
        'procurement',
        'finance',
        'sales',
      ]),
    ).toBe('procurement:done finance:next procurement:next ops:next');
    // Closed: everything it passed is done, nothing is ahead.
    const closed = planRoute(
      SALES_WORKFLOW_BY_TYPE.containerSale,
      { type: 'containerSale', state: 'closed_success', holder: 'sales', needsProcurement: true },
      ['sales', 'procurement', 'finance', 'procurement', 'ops', 'sales'],
    );
    expect(closed.closed).toBe(true);
    expect(strip(closed)).toBe('procurement:done finance:done procurement:done ops:done');
  });

  it('the request page sends the route and the questions; a container sale refuses "no supply", others may answer it', async () => {
    const { t, customerId } = await setup();
    const bad = await as(t.reem).post('/sales/requests', {
      type: 'containerSale',
      customerId,
      details: { count: 5 },
      needsProcurement: false,
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details?.[0]?.path ?? JSON.stringify(bad.body)).toContain('needsProcurement');
    const sale = await as(t.reem).post('/sales/requests', {
      type: 'containerSale',
      customerId,
      details: { count: 5 },
      needsOperations: true,
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(
      (await as(t.reem).patch(`/sales/requests/${sale.body._id}`, { needsProcurement: false })).status,
    ).toBe(400);
    const page = await as(t.reem).get(`/sales/requests/${sale.body._id}`);
    expect(page.status).toBe(200);
    expect(page.body.routeQuestions).toEqual({ procurement: 'always', operations: 'ask' });
    expect(page.body.route.atSales).toBe(true);
    expect(strip(page.body.route)).toBe('procurement:next finance:next procurement:next ops:next');

    const sorting = await as(t.reem).post('/sales/requests', {
      type: 'sortingContract',
      customerId,
      details: {},
      needsProcurement: false,
      needsFinanceApproval: true,
      needsOperations: false,
    });
    expect(sorting.status, JSON.stringify(sorting.body)).toBe(201);
    const sp = await as(t.reem).get(`/sales/requests/${sorting.body._id}`);
    expect(sp.body.needsProcurement).toBe(false);
    expect(strip(sp.body.route)).toBe('finance:next');
    // The answer is edited while Sales holds the request, and the route follows it.
    expect(
      (await as(t.reem).patch(`/sales/requests/${sorting.body._id}`, { needsOperations: true })).status,
    ).toBe(200);
    expect(strip((await as(t.reem).get(`/sales/requests/${sorting.body._id}`)).body.route)).toBe(
      'finance:next ops:next',
    );
    // Another representative still does not open it.
    expect((await as(t.majed).get(`/sales/requests/${sorting.body._id}`)).status).toBe(404);
  });
});

describe('Sales R3 — «العقود والمستندات» and «حالة العقد» [SAL §4, §6.3; DECISIONS §42 Q13]', () => {
  it("the file lists the contracts, quotes, orders, requests and invoices under each list's own scope; nothing to edit an invoice", async () => {
    const ctx = await setup();
    const { t, customerId } = ctx;
    const sale = await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'R3-INV-1' });
    const contract = await as(t.reem).post('/sales/contracts', {
      customerId,
      contractType: 'عقد فرز',
      startDate: '2026-01-01',
      endDate: '2027-06-30',
    });
    expect(contract.status, JSON.stringify(contract.body)).toBe(201);
    const docs = await as(t.reem).get(`/sales/customers/${customerId}/documents`);
    expect(docs.status, JSON.stringify(docs.body)).toBe(200);
    expect(docs.body.contracts).toHaveLength(1);
    expect(docs.body.contracts[0]).toMatchObject({
      number: contract.body.number,
      state: 'active',
      stateAr: 'ساري',
    });
    expect(typeof docs.body.contracts[0].daysLeft).toBe('number');
    expect(docs.body.contractState).toBe('active');
    expect(docs.body.quotes.map((q: { _id: string }) => q._id)).toContain(sale.quote._id);
    expect(docs.body.orders).toHaveLength(1);
    expect(docs.body.invoices).toHaveLength(1);
    expect(docs.body.invoices[0]).toMatchObject({
      externalNumber: 'R3-INV-1',
      totalHalalas: sale.invoice.totalHalalas,
      collectionState: 'due',
    });
    // The same quote is one record, listed by its number in «عروض الأسعار» too.
    expect(
      (await as(t.reem).get(`/sales/quotes?customerId=${customerId}`)).body.items.map(
        (q: { _id: string }) => q._id,
      ),
    ).toContain(sale.quote._id);
    // Another representative does not open the file; Finance staff have no customer file to open here.
    expect((await as(t.majed).get(`/sales/customers/${customerId}/documents`)).status).toBe(404);
    expect((await as(t.lama).get(`/sales/customers/${customerId}/documents`)).status).toBe(403);
    // The manager sees the same file.
    expect((await as(t.mgr).get(`/sales/customers/${customerId}/documents`)).body.invoices).toHaveLength(1);
  });

  it('the customers list carries «حالة العقد» and filters by it; a customer with no contract shows none', async () => {
    const { t, customerId } = await setup();
    const other = await as(t.reem).post('/crm/customers', {
      nameAr: 'مؤسسة الواحة للتجارة',
      source: 'field_visits',
      phone: '0559876543',
    });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    const c1 = await as(t.reem).post('/sales/contracts', {
      customerId,
      startDate: '2026-01-01',
      endDate: '2027-01-31',
    });
    const c2 = await as(t.reem).post('/sales/contracts', {
      customerId,
      startDate: '2025-01-01',
      endDate: '2025-12-31',
    });
    expect(c1.status).toBe(201);
    expect(c2.status).toBe(201);
    // The alert job's state, set here directly — the test's own shortcut: one near its end, one expired.
    await SalesContract.updateOne({ _id: c1.body._id }, { $set: { state: 'expiring' } });
    await SalesContract.updateOne({ _id: c2.body._id }, { $set: { state: 'expired' } });
    const list = await as(t.reem).get('/crm/customers?limit=50');
    const row = (id: string) => list.body.items.find((c: { _id: string }) => c._id === id);
    // Near its end stands for the customer — what the system alerted about.
    expect(row(customerId).contractState).toBe('expiring');
    expect(row(other.body._id).contractState).toBeNull();
    const expiring = await as(t.reem).get('/crm/customers?contractState=expiring');
    expect(expiring.body.items.map((c: { _id: string }) => c._id)).toEqual([customerId]);
    // «منتهي» is not the customer's standing state while another contract is near its end.
    expect((await as(t.reem).get('/crm/customers?contractState=expired')).body.total).toBe(0);
    const none = await as(t.reem).get('/crm/customers?contractState=none');
    expect(none.body.items.map((c: { _id: string }) => c._id)).toEqual([other.body._id]);
    // Majed sees neither customer nor contract: the filter stays inside his own scope.
    expect((await as(t.majed).get('/crm/customers?contractState=expiring')).body.total).toBe(0);
    expect((await as(t.reem).get('/crm/customers?contractState=bogus')).status).toBe(400);
  });
});

describe('Sales R3 — the quote document and the direct sale [SAL §7.2, §7.3; FIN §7; DECISIONS §42 Q14, Q17, Q48]', () => {
  it("the customer's copy follows the previous program's order, carries the logo, and shows no discount", async () => {
    const { t, customerId, cardboardId } = await setup();
    await setSetting('sales.discountLimitBp', { rep: 500, manager: 1500 }, SYSTEM_ACTOR);
    const q = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 10, discountPercentBp: 300, descriptionAr: 'كرتون مضغوط' }],
      notesForCustomer: 'التسليم خلال أسبوع',
      discountReason: 'سبب تجريبي داخلي',
    });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    // The item's name is kept on the new line beside its text.
    expect(q.body.lines[0]).toMatchObject({ itemNameAr: 'كرتون', descriptionAr: 'كرتون مضغوط' });
    const doc = await as(t.reem).get(`/sales/quotes/${q.body._id}/document`);
    expect(doc.status).toBe(200);
    const html = doc.text;
    const order = [
      'عرض سعر',
      'Quotation',
      'تفاصيل بيانات العميل',
      'المرجع',
      'تاريخ الإصدار',
      'تاريخ الانتهاء',
      'المنتج',
      'Products',
      'الكمية',
      'سعر الوحدة',
      'الإجمالي قبل الضريبة',
      'الضريبة %',
      'VAT%',
      'Amount',
      'إجمالي الضريبة',
      'المجموع',
      'الوصف',
      'التسليم خلال أسبوع',
    ];
    let at = -1;
    for (const word of order) {
      const i = html.indexOf(word, at + 1);
      expect(i, word).toBeGreaterThan(at);
      at = i;
    }
    expect(html).toContain('كرتون مضغوط');
    expect(html).toContain(BRAND_LOCKUP.dataUri);
    // Net unit price only (60,000 − 3% = 58,200 a ton): no discount column, no list price.
    expect(html).toContain('58,200');
    expect(html).not.toMatch(/خصم|Discount|60,000/);
    expect(html).not.toContain('سبب تجريبي داخلي'); // the reason is internal (DECISIONS §52 أ)
  });

  it("the logo in the documents is the web app's committed lockup, byte for byte", () => {
    const file = readFileSync(new URL('../../../../web/public/brand/eayni-lockup.png', import.meta.url));
    expect(BRAND_LOCKUP.dataUri).toBe(`data:image/png;base64,${file.toString('base64')}`);
  });

  it('«طلب فوترة» with nothing ready: the direct sale records the quote, the acceptance and the order in one step, and Finance is told', async () => {
    const { t, u, customerId, cardboardId } = await setup();
    await setSetting('sales.discountLimitBp', { rep: 500, manager: 1500 }, SYSTEM_ACTOR);
    const r = await as(t.reem).post(`/sales/customers/${customerId}/direct-sale`, {
      lines: [{ itemId: cardboardId, quantity: 3 }],
      note: 'استلم العميل من المستودع',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.completed).toBe(true);
    expect(r.body.quote.state).toBe('accepted');
    const quote = await Quote.findById(r.body.quote._id).lean();
    expect(quote!.directSale).toBe(true);
    // Nothing went to the customer: no document, no send date — the conversion of quotes does not count it.
    expect(quote!.sentAt ?? null).toBeNull();
    expect(quote!.documentAttachmentId ?? null).toBeNull();
    const order = await SalesOrder.findById(r.body.salesOrderId).lean();
    expect(order!.totalHalalas).toBe(quote!.totalHalalas);
    expect(order!.billingRequest?.note).toBe('استلم العميل من المستودع');
    expect(
      await Notification.exists({ userId: u.shahad._id, type: 'finance.invoice.billing_requested' }),
    ).toBeTruthy();
    // It is in Finance's «جاهز للفوترة» queue with its billing request.
    const ready = await as(t.shahad).get('/finance/invoices/ready');
    expect(JSON.stringify(ready.body)).toContain(order!.number);
    // Sales issues nothing: the file lists the order and no invoice yet.
    const docs = await as(t.reem).get(`/sales/customers/${customerId}/documents`);
    expect(docs.body.orders.map((o: { _id: string }) => o._id)).toContain(r.body.salesOrderId);
    expect(docs.body.invoices).toHaveLength(0);
  });

  it('a direct sale with a discount waits for its approver, then its owner completes it; no one else does', async () => {
    const { t, customerId, cardboardId } = await setup();
    await setSetting('sales.discountLimitBp', { rep: 500, manager: 1500 }, SYSTEM_ACTOR);
    const r = await as(t.reem).post(`/sales/customers/${customerId}/direct-sale`, {
      lines: [{ itemId: cardboardId, quantity: 1, discountPercentBp: 1000 }],
      discountReason: 'سبب تجريبي',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.completed).toBe(false);
    expect(r.body.quote.state).toBe('pending_approval');
    const id = r.body.quote._id as string;
    expect((await as(t.reem).post(`/sales/quotes/${id}/direct-sale/complete`)).status).toBe(409);
    // Every discount is the executive's (DECISIONS §52 أ): the Sales manager may not approve it, even within his old limit.
    expect((await as(t.mgr).post(`/sales/quotes/${id}/approve`, { note: 'عميل منتظم' })).status).toBe(403);
    expect((await as(t.ceo).post(`/sales/quotes/${id}/approve`, { note: 'عميل منتظم' })).status).toBe(200);
    const page = await as(t.reem).get(`/sales/quotes/${id}`);
    expect(page.body.canCompleteDirectSale).toBe(true);
    // Sent to nobody: there is no «إرسال» on a direct sale.
    expect(page.body.canSend).toBe(false);
    expect((await as(t.majed).post(`/sales/quotes/${id}/direct-sale/complete`)).status).toBe(404);
    expect((await as(t.shahad).post(`/sales/quotes/${id}/direct-sale/complete`)).status).toBe(403);
    const done = await as(t.reem).post(`/sales/quotes/${id}/direct-sale/complete`, { note: 'بعد الاعتماد' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.quote.state).toBe('accepted');
    // A second press finds nothing left to do.
    expect((await as(t.reem).post(`/sales/quotes/${id}/direct-sale/complete`)).status).toBe(409);
    // Another representative may not sell on reem's customer; a Finance user may not sell at all.
    expect(
      (
        await as(t.majed).post(`/sales/customers/${customerId}/direct-sale`, {
          lines: [{ itemId: cardboardId, quantity: 1 }],
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await as(t.shahad).post(`/sales/customers/${customerId}/direct-sale`, {
          lines: [{ itemId: cardboardId, quantity: 1 }],
        })
      ).status,
    ).toBe(403);
    // Nothing typed: a line is an item of the price list.
    expect(
      (
        await as(t.reem).post(`/sales/customers/${customerId}/direct-sale`, {
          lines: [{ quantity: 1, priceHalalas: 5 }],
        })
      ).status,
    ).toBe(400);
  });
});
