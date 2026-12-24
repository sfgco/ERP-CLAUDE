import { describe, expect, it } from 'vitest';
import { AuditLog } from './core/audit/model';
import {
  day,
  inboxAct,
  prcApi as api,
  prcSetup,
  sentRequest,
  ticketAtProcurement,
  upload,
  type PrcFx,
} from './test/prcFixtures';
import { FinCase, FinCaseEvent } from './modules/finance/cases.model';
import { rebuildCases, syncCases, upsertRows } from './modules/finance/cases.service';
import { FinPayment } from './modules/finance/payments.model';
import type { FinSourceRow } from './modules/finance/ports';
import { MktTicket } from './modules/marketing/model';
import { PrcRequest } from './modules/procurement/model';
import { salesFinancePort } from './modules/sales/financePort';
import { SalesRequest } from './modules/sales/requests.model';

/**
 * QA owner FLW-3 (DECISIONS §50 «قرارات المالك 2026-12-24»): Finance's «اعتماد فقط» file — a Sales request, a purchase
 * request, a Marketing procurement ticket — moves to «مغلق» by itself when its source is closed or completed. The move is
 * Finance's, read from the source's port: once per file, in Finance's own log with the reason and the source's event,
 * audited as the system; a payable file or one Finance has not approved keeps the source's state, and nothing else of
 * Finance's data changes.
 */
const finStep = (
  token: string,
  type: string,
  id: string,
  action: string,
  extra: Record<string, unknown> = {},
) => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, values: {}, ...extra });
const file = (token: string, type: string, id: string) => api(token).get(`/finance/cases/${type}/${id}`);
const queue = async (token: string, q: string, source: string) =>
  (await api(token).get(`/finance/inbox?queue=${q}&source=${source}`)).body.items as {
    sourceId: string;
    number: string;
    finState: string;
    finStateAr: string;
    stateAr: string;
  }[];
const inQueue = async (token: string, q: string, source: string, id: string) =>
  (await queue(token, q, source)).filter((i) => i.sourceId === id);
const caseOf = (sourceType: string, sourceId: string) => FinCase.findOne({ sourceType, sourceId }).lean();
const closings = async (caseId: unknown) => FinCaseEvent.find({ caseId, type: 'closed_with_source' }).lean();
const audits = (caseId: unknown) =>
  AuditLog.find({
    resource: 'finance.cases',
    resourceId: String(caseId),
    'meta.cause': 'source_closed',
  }).lean();
/** Finance's own data on the file: everything but the closing itself and the source's mirrored state. */
const ownData = (c: Record<string, unknown> | null) => {
  const {
    finState: _f,
    closedAt: _c,
    state: _s,
    stateAr: _sa,
    sourceUpdatedAt: _su,
    updatedAt: _u,
    ...rest
  } = (c ?? {}) as Record<string, unknown>;
  return JSON.parse(JSON.stringify(rest)) as Record<string, unknown>;
};

/** The move as every source shows it: the queue, the file's state and date, one log line by the system, one audit entry. */
async function expectClosed(
  fx: PrcFx,
  type: string,
  id: string,
  number: string,
  sourceStateAr: string,
  event: string,
) {
  expect(await inQueue(fx.t.aziz, 'approved', type, id)).toEqual([]);
  const done = await inQueue(fx.t.aziz, 'done', type, id);
  expect(done).toHaveLength(1);
  expect(done[0]).toMatchObject({ number, finState: 'closed', finStateAr: 'مغلق', stateAr: sourceStateAr });
  const opened = await file(fx.t.aziz, type, id);
  expect(opened.status, JSON.stringify(opened.body)).toBe(200);
  expect(opened.body).toMatchObject({
    number,
    kind: 'approval_only',
    finState: 'closed',
    finStateAr: 'مغلق',
    actions: [],
    can: { take: false, figures: false },
  });
  expect(opened.body.closedAt).toBeTruthy();
  expect(opened.body.events.filter((e: { type: string }) => e.type === 'closed_with_source')).toEqual([
    {
      type: 'closed_with_source',
      byName: 'النظام',
      at: expect.any(String),
      note: `أُغلق ملف المالية تلقائياً لانتهاء مصدره: «${sourceStateAr}»`,
    },
  ]);
  const c = await caseOf(type, id);
  const logged = await closings(c!._id);
  expect(logged).toHaveLength(1);
  expect(logged[0]).toMatchObject({ byName: 'النظام', data: { event, sourceStateAr } });
  expect(logged[0].byUserId).toBeUndefined();
  const audit = await audits(c!._id);
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({
    action: 'transition',
    system: true,
    actorRoles: ['system'],
    before: { finState: 'approved', closedAt: null },
    after: { finState: 'closed' },
    meta: { number, cause: 'source_closed', event, sourceType: type, sourceId: id },
  });
  expect(String(audit[0].meta?.reason)).toContain(sourceStateAr);
  return c!;
}

/** A cleaning contract recorded by reem and sent straight to Finance (no supply, no Operations step yet). */
async function salesAtFinance(fx: PrcFx, customerId: string) {
  const made = await api(fx.t.reem).post('/sales/requests', {
    type: 'cleaningContract',
    customerId,
    details: {
      mode: 'direct_collection',
      serviceLocation: 'حي تجريبي — مبنى الإدارة',
      wasteType: 'نفايات عامة',
      visitCount: 1,
      materialCodes: ['none'],
      contractDurationMonths: 12,
    },
    needsProcurement: false,
    needsOperations: true,
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const id = made.body._id as string;
  for (const transition of ['start_quote', 'send_quote', 'customer_approve', 'contract', 'send_to_finance']) {
    const res = await api(fx.t.reem).post(`/sales/requests/${id}/transition`, { transition });
    expect(res.status, `${transition} ${JSON.stringify(res.body)}`).toBe(200);
  }
  return { id, number: made.body.number as string };
}
const salesMove = (token: string, id: string, transition: string, extra: Record<string, unknown> = {}) =>
  api(token).post(`/sales/requests/${id}/transition`, { transition, ...extra });
async function salesCustomer(fx: PrcFx) {
  const c = await api(fx.t.reem).post('/crm/customers', {
    nameAr: 'شركة تجريبية للنظافة',
    source: 'field_visits',
    phone: '0500000093',
    crNumber: '2050000093',
    opportunity: { title: 'عقد نظافة' },
  });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  return c.body._id as string;
}

/** khalid's purchase request: talal takes it and quotes, nasser sends it, aziz approves 1,150 SAR. */
async function approvedPurchase(fx: PrcFx) {
  const r = await sentRequest(fx.t.khalid);
  expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
  const q = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/quotes`, {
    supplier: { partyId: String(fx.p.paper._id) },
    netHalalas: 100_000,
    vatRateBp: 1500,
    vatHalalas: 15_000,
    totalHalalas: 115_000,
    deliveryDays: 7,
    validUntil: day(30),
    attachmentId: await upload(fx.t.talal),
  });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  expect(
    (
      await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/recommendation`, {
        quoteId: q.body.quotes[0]._id,
        reason: 'الوحيد',
      })
    ).status,
  ).toBe(200);
  expect(
    (await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} })).status,
  ).toBe(200);
  const ok = await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve');
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  expect(ok.body).toMatchObject({ finState: 'approved', kind: 'approval_only' });
  return r;
}

describe('QA owner FLW-3 — an «اعتماد فقط» file in Finance closes with its source [FIN §5, §11; SAL §6.2; PRC §5; MKT §10.2; DECISIONS §50]', () => {
  it('FLW-3: a Sales request closed «تم الإغلاق بنجاح» moves its approval-only file from «معتمد» to «مغلق», in Finance’s log and the audit, and nothing else of Finance’s data changes [SAL §6.2; FIN §5]', async () => {
    const fx = await prcSetup();
    const s = await salesAtFinance(fx, await salesCustomer(fx));
    expect(
      (
        await finStep(fx.t.aziz, 'sales_request', s.id, 'finance_approve', {
          values: { notes: 'ضمن التسعيرة' },
        })
      ).status,
    ).toBe(200);
    // Approved and still open at Sales («التعاقد»): the file is in «المعتمدة».
    expect(await inQueue(fx.t.aziz, 'approved', 'sales_request', s.id)).toEqual([
      expect.objectContaining({ number: s.number, finState: 'approved', stateAr: 'التعاقد' }),
    ]);
    const before = await caseOf('sales_request', s.id);
    expect(before).toMatchObject({ kind: 'approval_only', finState: 'approved', closedAt: null });
    const eventsBefore = await FinCaseEvent.countDocuments({ caseId: before!._id });
    const metaBefore = (await api(fx.t.aziz).get('/finance/inbox/meta')).body.queues as {
      queue: string;
      count: number;
    }[];
    expect(metaBefore.find((q) => q.queue === 'approved')?.count).toBe(1);

    const closed = await salesMove(fx.t.reem, s.id, 'close_success');
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({ state: 'closed_success', stateAr: 'تم الإغلاق بنجاح' });
    const after = await expectClosed(
      fx,
      'sales_request',
      s.id,
      s.number,
      'تم الإغلاق بنجاح',
      'sales.request.closed_success',
    );
    // The queue cards count it under «المنتهية», no longer under «المعتمدة».
    const meta = Object.fromEntries(
      (
        (await api(fx.t.aziz).get('/finance/inbox/meta')).body.queues as { queue: string; count: number }[]
      ).map((q) => [q.queue, q.count]),
    );
    expect(meta).toMatchObject({ approved: 0, done: 1 });
    // Nothing else of Finance's: the decision, the approver, the steps, the figures, the reviewer — and one log line more.
    expect(ownData(after as unknown as Record<string, unknown>)).toEqual(
      ownData(before as unknown as Record<string, unknown>),
    );
    expect(after).toMatchObject({ approvedByUserId: fx.u.aziz._id, state: 'closed_success' });
    expect(await FinCaseEvent.countDocuments({ caseId: before!._id })).toBe(eventsBefore + 1);
    expect(await FinPayment.countDocuments({})).toBe(0);
    // Sales' own record is Sales': Finance's move wrote nothing on it.
    expect(await SalesRequest.findById(s.id).lean()).toMatchObject({
      state: 'closed_success',
      finance: { decision: 'approved' },
    });
  });

  it('FLW-3: repeating the close changes nothing — the index rebuilt, the file reopened, the source read again: one closing, one log line, one audit entry, the same date', async () => {
    const fx = await prcSetup();
    const s = await salesAtFinance(fx, await salesCustomer(fx));
    expect((await finStep(fx.t.aziz, 'sales_request', s.id, 'finance_approve')).status).toBe(200);
    expect((await salesMove(fx.t.reem, s.id, 'close_success')).status).toBe(200);
    const first = await expectClosed(
      fx,
      'sales_request',
      s.id,
      s.number,
      'تم الإغلاق بنجاح',
      'sales.request.closed_success',
    );
    await syncCases();
    await rebuildCases();
    expect((await file(fx.t.shahad, 'sales_request', s.id)).status).toBe(200);
    // The source's port read again and written into the index, as every reader of Finance does.
    await upsertRows(await salesFinancePort.rows({ ids: [s.id] }));
    const again = await expectClosed(
      fx,
      'sales_request',
      s.id,
      s.number,
      'تم الإغلاق بنجاح',
      'sales.request.closed_success',
    );
    expect(again.closedAt?.toISOString()).toBe(first.closedAt?.toISOString());
    expect(await FinCase.countDocuments({ sourceType: 'sales_request', sourceId: s.id })).toBe(1);
  });

  it('FLW-3: «تم الإغلاق دون استكمال» closes the file too; «تم إيقاف المشروع» does not (the Sales manager may resume it), and a cancelled request stays «ملغي» [SAL §6.2]', async () => {
    const fx = await prcSetup();
    const customerId = await salesCustomer(fx);
    const a = await salesAtFinance(fx, customerId);
    const b = await salesAtFinance(fx, customerId);
    for (const r of [a, b])
      expect((await finStep(fx.t.aziz, 'sales_request', r.id, 'finance_approve')).status).toBe(200);
    expect(
      (await salesMove(fx.t.reem, a.id, 'close_incomplete', { reason: 'انسحب العميل قبل التنفيذ' })).status,
    ).toBe(200);
    await expectClosed(fx, 'sales_request', a.id, a.number, 'تم الإغلاق دون استكمال', 'sales.request.closed');
    // Suspended: the request may resume, so Finance's approval stays as it was.
    const suspended = await salesMove(fx.t.sultan, b.id, 'suspend', { reason: 'توقف مؤقت بطلب العميل' });
    expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
    expect(await inQueue(fx.t.aziz, 'approved', 'sales_request', b.id)).toEqual([
      expect.objectContaining({ finState: 'approved', stateAr: 'تم إيقاف المشروع' }),
    ]);
    // Cancelled: Finance already reads «ملغي» — no closing of its own.
    expect((await salesMove(fx.t.sultan, b.id, 'cancel', { reason: 'ألغى العميل العقد' })).status).toBe(200);
    expect(await inQueue(fx.t.aziz, 'done', 'sales_request', b.id)).toEqual([
      expect.objectContaining({ finState: 'cancelled', finStateAr: 'ملغي' }),
    ]);
    const cb = await caseOf('sales_request', b.id);
    expect(cb).toMatchObject({ finState: 'cancelled', closedAt: null });
    expect(await closings(cb!._id)).toHaveLength(0);
    expect(await audits(cb!._id)).toHaveLength(0);
  });

  it('FLW-3: a file Finance has not approved is not touched — rejected, then closed by Sales, it stays «مرفوض» [FIN §5]', async () => {
    const fx = await prcSetup();
    const s = await salesAtFinance(fx, await salesCustomer(fx));
    expect(
      (await finStep(fx.t.aziz, 'sales_request', s.id, 'finance_reject', { reason: 'خارج الميزانية' }))
        .status,
    ).toBe(200);
    expect((await salesMove(fx.t.reem, s.id, 'close_incomplete', { reason: 'رفضت المالية' })).status).toBe(
      200,
    );
    expect((await SalesRequest.findById(s.id).lean())!.state).toBe('closed_incomplete');
    expect(await inQueue(fx.t.aziz, 'done', 'sales_request', s.id)).toEqual([
      expect.objectContaining({
        finState: 'rejected',
        finStateAr: 'مرفوض',
        stateAr: 'تم الإغلاق دون استكمال',
      }),
    ]);
    const c = await caseOf('sales_request', s.id);
    expect(c).toMatchObject({ finState: 'rejected', closedAt: null });
    expect(await closings(c!._id)).toHaveLength(0);
    expect(await audits(c!._id)).toHaveLength(0);
  });

  it('FLW-3: a file that is not approval-only is not touched — a payable file whose source says it closed keeps its own state [FIN §5, §6 ب]', async () => {
    await prcSetup();
    const now = new Date();
    const row = (
      sourceId: string,
      kind: 'payable' | 'approval_only',
      finState: 'approved' | 'under_review',
    ): FinSourceRow => ({
      sourceType: 'sales_request',
      sourceId,
      number: `SCR-2026-0${sourceId.slice(-4)}`,
      departmentCode: 'sales',
      title: 'سكراب — عميل تجريبي',
      state: 'closed_success',
      stateAr: 'تم الإغلاق بنجاح',
      finState,
      kind,
      receivedAt: now,
      amountHalalas: null,
      payee: { kind: 'supplier', name: 'عميل تجريبي' },
      creatorUserIds: [],
      figuresFrom: 'entered',
      decision:
        finState === 'approved'
          ? { decision: 'approved', byUserId: null, at: now, approvedHalalas: 50_000 }
          : null,
      closedEvent: 'sales.request.closed_success',
      updatedAt: now,
    });
    // Buying scrap is paid by Finance: approved and unpaid, it waits for its payment whatever the source says.
    const payable = row('64b000000000000000000001', 'payable', 'approved');
    await upsertRows([payable]);
    const p = await caseOf('sales_request', payable.sourceId);
    expect(p).toMatchObject({ kind: 'payable', finState: 'awaiting_payment', closedAt: null });
    expect(await closings(p!._id)).toHaveLength(0);
    // An approval-only file still at review is not closed either.
    const pending = row('64b000000000000000000002', 'approval_only', 'under_review');
    await upsertRows([pending]);
    const q = await caseOf('sales_request', pending.sourceId);
    expect(q).toMatchObject({ kind: 'approval_only', finState: 'under_review', closedAt: null });
    expect(await closings(q!._id)).toHaveLength(0);
    expect(await AuditLog.countDocuments({ 'meta.cause': 'source_closed' })).toBe(0);
  });

  it('FLW-3: a purchase request «تم الاستلام» closes its approval-only file; a partial receipt does not, and a return then the replacement change nothing more [PRC §5]', async () => {
    const fx = await prcSetup();
    const r = await approvedPurchase(fx);
    const o = await api(fx.t.nasser).post(`/procurement/inbox/prc_request/${r._id}/order`, {
      lines: [{ description: 'أوراق تغليف للحاويات', quantity: 20, unit: 'كرتون', unitPriceHalalas: 5_000 }],
      vatRatePercent: 15,
      expectedDeliveryDate: day(7),
      deliveryPlace: 'مستودع تجريبي',
    });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    const lineId = o.body.lines[0]._id as string;
    const receipt = async (received: number) =>
      api(fx.t.talal).post(`/procurement/orders/${o.body._id}/receipts`, {
        receivedAt: day(0),
        lines: [{ lineId, received, rejected: 0 }],
        documentAttachmentIds: [await upload(fx.t.talal)],
      });
    // A partial receipt: the purchase is not complete; the file stays «معتمد».
    expect((await receipt(12)).status).toBe(201);
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('partially_received');
    expect(await inQueue(fx.t.aziz, 'approved', 'prc_request', r._id)).toEqual([
      expect.objectContaining({ finState: 'approved', stateAr: 'استلام جزئي' }),
    ]);
    const before = await caseOf('prc_request', r._id);
    expect((await receipt(8)).status).toBe(201);
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('received');
    const after = await expectClosed(
      fx,
      'prc_request',
      r._id,
      r.number,
      'تم الاستلام',
      'procurement.request.updated',
    );
    expect(ownData(after as unknown as Record<string, unknown>)).toEqual(
      ownData(before as unknown as Record<string, unknown>),
    );
    // A return reopens the supply («استلام جزئي») and the replacement completes it again: nothing is left for Finance on
    // an approval-only file, so it stays closed — the same date, one log line, one audit entry.
    const ret = await api(fx.t.talal).post(`/procurement/orders/${o.body._id}/returns`, {
      returnedAt: day(0),
      reason: 'defective',
      lines: [{ lineId, quantity: 3 }],
      documentAttachmentIds: [await upload(fx.t.talal)],
    });
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('partially_received');
    expect(await inQueue(fx.t.aziz, 'done', 'prc_request', r._id)).toEqual([
      expect.objectContaining({ finState: 'closed', stateAr: 'استلام جزئي' }),
    ]);
    expect((await receipt(3)).status).toBe(201);
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('received');
    const again = await expectClosed(
      fx,
      'prc_request',
      r._id,
      r.number,
      'تم الاستلام',
      'procurement.request.updated',
    );
    expect(again.closedAt?.toISOString()).toBe(after.closedAt?.toISOString());
  });

  it('FLW-3: a Marketing procurement ticket «تم التسليم لقسم التسويق» closes its approval-only file; Marketing’s receipt confirmation changes nothing more [MKT §10.2]', async () => {
    const fx = await prcSetup();
    const ticket = await ticketAtProcurement(fx);
    const quoted = await api(fx.t.talal).post(`/marketing/procurement/${ticket.id}/quotes`, {
      supplierName: 'مطبعة تجريبية',
      amountHalalas: 300_000,
      attachmentId: await upload(fx.t.talal),
      deliveryDays: 10,
    });
    expect(quoted.status, JSON.stringify(quoted.body)).toBe(201);
    expect(
      (await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, { action: 'send_to_finance', values: {} })).status,
    ).toBe(200);
    const ok = await finStep(fx.t.aziz, 'mkt_ticket', ticket.id, 'finance_approve');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ kind: 'approval_only', finState: 'approved' });
    const started = await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, {
      action: 'start_execution',
      values: {},
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(await inQueue(fx.t.aziz, 'approved', 'mkt_ticket', ticket.id)).toEqual([
      expect.objectContaining({ finState: 'approved', stateAr: 'قيد التنفيذ' }),
    ]);
    const before = await caseOf('mkt_ticket', ticket.id);
    const delivered = await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, { action: 'deliver', values: {} });
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect((await MktTicket.findById(ticket.id).lean())!.state).toBe('delivered');
    const after = await expectClosed(
      fx,
      'mkt_ticket',
      ticket.id,
      ticket.number,
      'تم التسليم',
      'marketing.procurement.delivered',
    );
    expect(ownData(after as unknown as Record<string, unknown>)).toEqual(
      ownData(before as unknown as Record<string, unknown>),
    );
    expect(after.approvedHalalas).toBe(300_000);
    // Marketing confirms what arrived on its own ticket: the file is already closed — nothing is written again.
    expect(
      (await api(fx.t.hind).post(`/marketing/procurement/${ticket.id}/receipt`, { note: 'استلمنا' })).status,
    ).toBe(200);
    const again = await expectClosed(
      fx,
      'mkt_ticket',
      ticket.id,
      ticket.number,
      'تم التسليم',
      'marketing.procurement.delivered',
    );
    expect(again.closedAt?.toISOString()).toBe(after.closedAt?.toISOString());
  });
});
