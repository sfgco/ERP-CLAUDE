import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuditLog } from './core/audit/model';
import type { FieldsOf, Id } from './db';
import { SYSTEM_ACTOR } from './core/http/context';
import { setSetting } from './core/settings/service';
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
import { FinCase, FinCaseEvent, FinSyncState } from './modules/finance/cases.model';
import {
  catchUpClosedSources,
  rebuildCases,
  runReviewLateAlerts,
  syncCases,
  upsertRows,
} from './modules/finance/cases.service';
import { FinPayment } from './modules/finance/payments.model';
import type { FinSourceRow } from './modules/finance/ports';
import { spentFacts } from './modules/finance/share';
import { MktTicket } from './modules/marketing/model';
import { PrcRequest } from './modules/procurement/model';
import { salesFinancePort } from './modules/sales/financePort';
import { SalesRequest, SalesRequestAction } from './modules/sales/requests.model';

/**
 * QA owner FLW-3 (DECISIONS §50 «قرارات المالك 2026-12-24»): Finance's «اعتماد فقط» file — a Sales request, a purchase
 * request, a Marketing procurement ticket — moves to «مغلق» by itself when its source is closed or completed, whether
 * Finance had approved it or still had it open. The move is Finance's, read from the source's port: once per file, at the
 * time the source closed, in Finance's own log with the reason and the source's transition and event, audited as the
 * system with the state Finance read before. A payable file, or one Finance rejected, keeps the source's state; nothing
 * else of Finance's data changes; a read never fails because of it; files closed before the rule are caught up once.
 */
const finStep = (
  token: string,
  type: string,
  id: string,
  action: string,
  extra: Record<string, unknown> = {},
) => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, values: {}, ...extra });
const file = (token: string, type: string, id: string) => api(token).get(`/finance/cases/${type}/${id}`);
type Item = { sourceId: string; number: string; finState: string; finStateAr: string; stateAr: string };
const queue = async (token: string, q: string, source: string) =>
  (await api(token).get(`/finance/inbox?queue=${q}&source=${source}`)).body.items as Item[];
const inQueue = async (token: string, q: string, source: string, id: string) =>
  (await queue(token, q, source)).filter((i) => i.sourceId === id);
// The tests name the source type as text; the schema's enum is the filter's type.
const caseOf = (sourceType: string, sourceId: string) =>
  FinCase.findOne({ sourceType: sourceType as FieldsOf<typeof FinCase>['sourceType'], sourceId }).lean();
const closings = async (caseId: Id) => FinCaseEvent.find({ caseId, type: 'closed_with_source' }).lean();
const audits = (caseId: unknown) =>
  AuditLog.find({
    resource: 'finance.cases',
    resourceId: String(caseId),
    'meta.cause': 'source_closed',
  }).lean();
const queueCounts = async (token: string) =>
  Object.fromEntries(
    ((await api(token).get('/finance/inbox/meta')).body.queues as { queue: string; count: number }[]).map(
      (q) => [q.queue, q.count],
    ),
  );
/** Finance's own data on the file: everything but the closing itself and the source's mirrored state. */
const ownData = (c: unknown) => {
  const {
    finState: _f,
    closedAt: _c,
    state: _s,
    stateAr: _sa,
    sourceUpdatedAt: _su,
    sourceClosed: _sc,
    updatedAt: _u,
    ...rest
  } = (c ?? {}) as Record<string, unknown>;
  return JSON.parse(JSON.stringify(rest)) as Record<string, unknown>;
};

interface Closing {
  number: string;
  /** The source's state when it closed, as the log and the page keep it. */
  stateAr: string;
  event: string;
  transition: string;
  /** When the source entered its closed state: the file's closing date. */
  at: Date;
  /** What Finance read the file as before the move. */
  before?: string;
}
/** The move as every source shows it: the queue, the file's state and date, one log line by the system, one audit entry. */
async function expectClosed(fx: PrcFx, type: string, id: string, x: Closing) {
  expect(await inQueue(fx.t.aziz, 'approved', type, id)).toEqual([]);
  expect(await inQueue(fx.t.aziz, 'review', type, id)).toEqual([]);
  expect(await inQueue(fx.t.aziz, 'completion', type, id)).toEqual([]);
  const done = await inQueue(fx.t.aziz, 'done', type, id);
  expect(done).toHaveLength(1);
  expect(done[0]).toMatchObject({ number: x.number, finState: 'closed', finStateAr: 'مغلق' });
  const opened = await file(fx.t.aziz, type, id);
  expect(opened.status, JSON.stringify(opened.body)).toBe(200);
  expect(opened.body).toMatchObject({
    number: x.number,
    kind: 'approval_only',
    finState: 'closed',
    finStateAr: 'مغلق',
    actions: [],
    can: { take: false, figures: false },
    closedWithSource: { sourceStateAr: x.stateAr, event: x.event, transition: x.transition },
  });
  expect(new Date(opened.body.closedAt).toISOString()).toBe(x.at.toISOString());
  const note = `أُغلق ملف المالية تلقائياً لانتهاء مصدره: «${x.stateAr}»`;
  expect(opened.body.events.filter((e: { type: string }) => e.type === 'closed_with_source')).toEqual([
    { type: 'closed_with_source', byName: 'النظام', at: x.at.toISOString(), note },
  ]);
  const c = await caseOf(type, id);
  expect(c).toMatchObject({ finState: 'closed', reviewDueAt: null });
  expect(c!.flags).not.toContain('authority_unset');
  const logged = await closings(c!._id);
  expect(logged).toHaveLength(1);
  expect(logged[0]).toMatchObject({
    byName: 'النظام',
    data: {
      event: x.event,
      transition: x.transition,
      sourceType: type,
      sourceId: id,
      sourceStateAr: x.stateAr,
    },
  });
  expect(logged[0].byUserId).toBeUndefined();
  const audit = await audits(c!._id);
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({
    action: 'transition',
    system: true,
    actorRoles: ['system'],
    before: { finState: x.before ?? 'approved', closedAt: null },
    after: { finState: 'closed' },
    meta: {
      number: x.number,
      cause: 'source_closed',
      reason: note,
      event: x.event,
      transition: x.transition,
      sourceType: type,
      sourceId: id,
    },
  });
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
const salesClosedAt = async (id: string) => (await SalesRequest.findById(id).lean())!.stateEnteredAt;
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
/** A Sales request at Finance, approved by aziz. */
async function approvedSales(fx: PrcFx) {
  const s = await salesAtFinance(fx, await salesCustomer(fx));
  const ok = await finStep(fx.t.aziz, 'sales_request', s.id, 'finance_approve', {
    values: { notes: 'ضمن التسعيرة' },
  });
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  return s;
}
const salesClosing = async (
  s: { id: string; number: string },
  extra: Partial<Closing> = {},
): Promise<Closing> => ({
  number: s.number,
  stateAr: 'تم الإغلاق بنجاح',
  event: 'sales.request.closed_success',
  transition: 'close_success',
  at: await salesClosedAt(s.id),
  ...extra,
});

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
  const rec = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/recommendation`, {
    quoteId: q.body.quotes[0]._id,
    reason: 'الوحيد',
  });
  expect(rec.status).toBe(200);
  expect(
    (await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} })).status,
  ).toBe(200);
  const ok = await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve');
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  expect(ok.body).toMatchObject({ finState: 'approved', kind: 'approval_only' });
  return r;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('QA owner FLW-3 — an «اعتماد فقط» file in Finance closes with its source [FIN §5, §11; SAL §6.2; PRC §5; MKT §10.2; DECISIONS §50]', () => {
  it('FLW-3: a Sales request closed «تم الإغلاق بنجاح» moves its approval-only file from «معتمد» to «مغلق», in Finance’s log and the audit, and nothing else of Finance’s data changes [SAL §6.2; FIN §5]', async () => {
    const fx = await prcSetup();
    const s = await approvedSales(fx);
    // Approved and still open at Sales («التعاقد»): the file is in «المعتمدة».
    expect(await inQueue(fx.t.aziz, 'approved', 'sales_request', s.id)).toEqual([
      expect.objectContaining({ number: s.number, finState: 'approved', stateAr: 'التعاقد' }),
    ]);
    const before = await caseOf('sales_request', s.id);
    expect(before).toMatchObject({
      kind: 'approval_only',
      finState: 'approved',
      closedAt: null,
      sourceClosed: null,
    });
    const eventsBefore = await FinCaseEvent.countDocuments({ caseId: before!._id });
    expect((await queueCounts(fx.t.aziz)).approved).toBe(1);

    const closed = await salesMove(fx.t.reem, s.id, 'close_success');
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({ state: 'closed_success', stateAr: 'تم الإغلاق بنجاح' });
    const after = await expectClosed(fx, 'sales_request', s.id, await salesClosing(s));
    // The queue cards count it under «المنتهية», no longer under «المعتمدة».
    expect(await queueCounts(fx.t.aziz)).toMatchObject({ approved: 0, done: 1 });
    // Nothing else of Finance's: the decision, the approver, the steps, the figures, the reviewer — and one log line more.
    expect(ownData(after)).toEqual(ownData(before));
    expect(after).toMatchObject({ approvedByUserId: fx.u.aziz._id, state: 'closed_success' });
    expect(await FinCaseEvent.countDocuments({ caseId: before!._id })).toBe(eventsBefore + 1);
    expect(await FinPayment.countDocuments({})).toBe(0);
    // Sales' own record is Sales': Finance's move wrote nothing on it.
    expect(await SalesRequest.findById(s.id).lean()).toMatchObject({
      state: 'closed_success',
      finance: { decision: 'approved' },
    });
  });

  it('FLW-3: a Sales request closed while Finance still reviews it closes the file too — it leaves «بانتظار المراجعة», is no longer late, and refuses every Finance step [SAL §6.2; FIN §5, §12; DECISIONS §29 Q17]', async () => {
    const fx = await prcSetup();
    const s = await salesAtFinance(fx, await salesCustomer(fx));
    // The review target set and the file received ten days ago: it is late.
    await setSetting('finance.reviewSlaBusinessDays', 1, SYSTEM_ACTOR);
    await SalesRequestAction.updateMany(
      { requestId: s.id, holderTo: 'finance' },
      { $set: { at: new Date(Date.now() - 10 * 86_400_000) } },
    );
    expect((await file(fx.t.shahad, 'sales_request', s.id)).body).toMatchObject({
      finState: 'under_review',
      can: { take: true, figures: true },
    });
    expect(await inQueue(fx.t.aziz, 'review', 'sales_request', s.id)).toHaveLength(1);
    expect((await api(fx.t.aziz).get('/finance/inbox?late=true')).body.total).toBe(1);
    // The rep closes it while it is still with Finance.
    expect((await salesMove(fx.t.reem, s.id, 'close_incomplete', { reason: 'انسحب العميل' })).status).toBe(
      200,
    );
    await expectClosed(
      fx,
      'sales_request',
      s.id,
      await salesClosing(s, {
        stateAr: 'تم الإغلاق دون استكمال',
        event: 'sales.request.closed',
        transition: 'close_incomplete',
        before: 'under_review',
      }),
    );
    expect((await api(fx.t.aziz).get('/finance/inbox?late=true')).body.total).toBe(0);
    expect(await runReviewLateAlerts()).toEqual({ notified: 0 });
    expect(await queueCounts(fx.t.aziz)).toMatchObject({ review: 0, done: 1 });
    // No Finance step on a closed file, on any door: no take, no figures, no decision, no completion request.
    expect((await api(fx.t.shahad).post(`/finance/cases/sales_request/${s.id}/take`, {})).status).toBe(400);
    const figures = await api(fx.t.shahad).put(`/finance/cases/sales_request/${s.id}/figures`, {
      lines: [
        { expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 100_000, vatHalalas: 15_000 },
      ],
    });
    expect(figures.status).toBe(400);
    expect((await finStep(fx.t.aziz, 'sales_request', s.id, 'finance_approve')).status).toBe(403);
    expect(
      (await finStep(fx.t.shahad, 'sales_request', s.id, 'finance_request_info', { reason: 'ناقص' })).status,
    ).toBe(403);
    expect((await caseOf('sales_request', s.id))!.finState).toBe('closed');
  });

  it('FLW-3: a Sales request closed while Finance’s completion request is open closes the file too — it leaves «الفواتير الناقصة» [SAL §6.2; FIN §5]', async () => {
    const fx = await prcSetup();
    const s = await salesAtFinance(fx, await salesCustomer(fx));
    expect(
      (
        await finStep(fx.t.shahad, 'sales_request', s.id, 'finance_request_info', {
          reason: 'أرفقوا العقد الموقّع',
        })
      ).status,
    ).toBe(200);
    expect(await inQueue(fx.t.aziz, 'completion', 'sales_request', s.id)).toEqual([
      expect.objectContaining({ finState: 'needs_completion' }),
    ]);
    expect((await salesMove(fx.t.reem, s.id, 'close_incomplete', { reason: 'لم يوقع العميل' })).status).toBe(
      200,
    );
    await expectClosed(
      fx,
      'sales_request',
      s.id,
      await salesClosing(s, {
        stateAr: 'تم الإغلاق دون استكمال',
        event: 'sales.request.closed',
        transition: 'close_incomplete',
        before: 'needs_completion',
      }),
    );
    expect(await queueCounts(fx.t.aziz)).toMatchObject({ completion: 0, done: 1 });
  });

  it('FLW-3: an approved file closed with its source refuses every Finance step [FIN §5, §12]', async () => {
    const fx = await prcSetup();
    const s = await approvedSales(fx);
    expect((await salesMove(fx.t.reem, s.id, 'close_success')).status).toBe(200);
    expect((await file(fx.t.aziz, 'sales_request', s.id)).body.finState).toBe('closed');
    expect((await api(fx.t.shahad).post(`/finance/cases/sales_request/${s.id}/take`, {})).status).toBe(400);
    expect((await finStep(fx.t.aziz, 'sales_request', s.id, 'finance_approve')).status).toBe(403);
    expect(
      (await finStep(fx.t.aziz, 'sales_request', s.id, 'finance_reject', { reason: 'متأخر' })).status,
    ).toBe(403);
    // Approval-only: nothing is ever paid on it.
    const pay = await api(fx.t.shahad).post(`/finance/cases/sales_request/${s.id}/payments`, {
      amountHalalas: 1_000,
      paidAt: day(0),
      method: 'bank_transfer',
      reference: 'TRF-QA-3',
      proofAttachmentId: await upload(fx.t.shahad, 'transfer.pdf'),
    });
    expect(pay.status).toBe(400);
    expect(await FinPayment.countDocuments({})).toBe(0);
    await expectClosed(fx, 'sales_request', s.id, await salesClosing(s));
  });

  it('FLW-3: repeating the close changes nothing — the index rebuilt, the file reopened, the source read again: one closing, one log line, one audit entry, the same date', async () => {
    const fx = await prcSetup();
    const s = await approvedSales(fx);
    expect((await salesMove(fx.t.reem, s.id, 'close_success')).status).toBe(200);
    const closing = await salesClosing(s);
    await expectClosed(fx, 'sales_request', s.id, closing);
    await syncCases();
    await rebuildCases();
    expect((await file(fx.t.shahad, 'sales_request', s.id)).status).toBe(200);
    // The source's port read again and written into the index, as every reader of Finance does.
    await upsertRows(await salesFinancePort.rows({ ids: [s.id] }));
    expect(await catchUpClosedSources()).toBe(0);
    await expectClosed(fx, 'sales_request', s.id, closing);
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
    await expectClosed(
      fx,
      'sales_request',
      a.id,
      await salesClosing(a, {
        stateAr: 'تم الإغلاق دون استكمال',
        event: 'sales.request.closed',
        transition: 'close_incomplete',
      }),
    );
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

  it('FLW-3: a file Finance rejected is not touched — closed by Sales afterwards, it stays «مرفوض» [FIN §5]', async () => {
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
    const at = new Date(now.getTime() - 3 * 86_400_000);
    const row = (
      sourceId: string,
      kind: 'payable' | 'approval_only',
      finState: 'approved' | 'under_review' | 'rejected',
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
      receivedAt: at,
      amountHalalas: null,
      payee: { kind: 'supplier', name: 'عميل تجريبي' },
      creatorUserIds: [],
      figuresFrom: 'entered',
      decision:
        finState === 'approved'
          ? { decision: 'approved', byUserId: null, at, approvedHalalas: 50_000 }
          : finState === 'rejected'
            ? { decision: 'rejected', byUserId: null, at, approvedHalalas: null }
            : null,
      sourceClosed: { event: 'sales.request.closed_success', transition: 'close_success', at },
      updatedAt: now,
    });
    // Buying scrap is paid by Finance: approved and unpaid, it waits for its payment whatever the source says.
    const payable = row('64b000000000000000000001', 'payable', 'approved');
    await upsertRows([payable]);
    const p = await caseOf('sales_request', payable.sourceId);
    expect(p).toMatchObject({ kind: 'payable', finState: 'awaiting_payment', closedAt: null });
    expect(await closings(p!._id)).toHaveLength(0);
    // Rejected by Finance: «مرفوض» stands.
    const rejected = row('64b000000000000000000002', 'approval_only', 'rejected');
    await upsertRows([rejected]);
    expect(await caseOf('sales_request', rejected.sourceId)).toMatchObject({
      finState: 'rejected',
      closedAt: null,
    });
    expect(await AuditLog.countDocuments({ 'meta.cause': 'source_closed' })).toBe(0);
    // The same row approval-only and open closes, at the source's own closing time.
    const open = row('64b000000000000000000003', 'approval_only', 'under_review');
    await upsertRows([open]);
    expect(await caseOf('sales_request', open.sourceId)).toMatchObject({ finState: 'closed', closedAt: at });
    expect(await AuditLog.countDocuments({ 'meta.cause': 'source_closed' })).toBe(1);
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
    const received = (await PrcRequest.findById(r._id).lean())!;
    expect(received.state).toBe('received');
    const closing: Closing = {
      number: r.number,
      stateAr: 'تم الاستلام',
      event: 'procurement.request.updated',
      transition: 'receive_full',
      at: received.stateEnteredAt!,
    };
    const after = await expectClosed(fx, 'prc_request', r._id, closing);
    expect(ownData(after)).toEqual(ownData(before));
    // A return reopens the supply («استلام جزئي») and the replacement completes it again: nothing is left for Finance on
    // an approval-only file, so it stays closed — the same date, one log line, one audit entry. The page keeps the state
    // the source had when the file closed.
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
    expect((await file(fx.t.aziz, 'prc_request', r._id)).body).toMatchObject({
      stateAr: 'استلام جزئي',
      closedWithSource: { sourceStateAr: 'تم الاستلام' },
    });
    expect((await receipt(3)).status).toBe(201);
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('received');
    await expectClosed(fx, 'prc_request', r._id, closing);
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
    const t = (await MktTicket.findById(ticket.id).lean())!;
    expect(t.state).toBe('delivered');
    const closing: Closing = {
      number: ticket.number,
      stateAr: 'تم التسليم',
      event: 'marketing.procurement.delivered',
      transition: 'deliver',
      at: t.stateEnteredAt,
    };
    const after = await expectClosed(fx, 'mkt_ticket', ticket.id, closing);
    expect(ownData(after)).toEqual(ownData(before));
    expect(after.approvedHalalas).toBe(300_000);
    // Marketing confirms what arrived on its own ticket: the file is already closed — nothing is written again.
    expect(
      (await api(fx.t.hind).post(`/marketing/procurement/${ticket.id}/receipt`, { note: 'استلمنا' })).status,
    ).toBe(200);
    await expectClosed(fx, 'mkt_ticket', ticket.id, closing);
  });

  it('FLW-3: a file whose source closed before this rule existed is caught up once, on the first read after it — at the source’s own closing time [DECISIONS §50]', async () => {
    const fx = await prcSetup();
    const s = await approvedSales(fx);
    // The index as it stood before the rule: the source's closing already behind the watermark, nothing mirrored — and
    // nothing reads it again (the catch-up held back until the «deploy» below).
    await FinSyncState.updateOne(
      { sourceType: 'sales_request' },
      { $set: { since: new Date(Date.now() + 86_400_000) } },
      { upsert: true },
    );
    await FinSyncState.updateOne(
      { sourceType: 'catch-up:flw3' },
      { $set: { at: new Date() } },
      { upsert: true },
    );
    expect((await salesMove(fx.t.reem, s.id, 'close_success')).status).toBe(200);
    expect(await inQueue(fx.t.aziz, 'approved', 'sales_request', s.id)).toHaveLength(1);
    expect(await caseOf('sales_request', s.id)).toMatchObject({
      finState: 'approved',
      closedAt: null,
      sourceClosed: null,
    });
    // The first read after the deploy: the catch-up has not run on this database yet.
    await FinSyncState.deleteOne({ sourceType: 'catch-up:flw3' });
    expect(await inQueue(fx.t.aziz, 'approved', 'sales_request', s.id)).toEqual([]);
    const closing = await salesClosing(s);
    await expectClosed(fx, 'sales_request', s.id, closing);
    // Once: the marker is kept, and running it again writes nothing.
    expect(await FinSyncState.exists({ sourceType: 'catch-up:flw3' })).toBeTruthy();
    expect(await catchUpClosedSources()).toBe(0);
    await expectClosed(fx, 'sales_request', s.id, closing);
  });

  it('FLW-3: a failed closing never fails a read — Finance’s inbox and another department’s spent figures answer, and the next read closes the file', async () => {
    const fx = await prcSetup();
    const s = await approvedSales(fx);
    expect((await salesMove(fx.t.reem, s.id, 'close_success')).status).toBe(200);
    // The closing's log line cannot be written during this read: each try is rolled back, nothing is half-done.
    const failing = vi.spyOn(FinCaseEvent, 'create').mockRejectedValue(new Error('تعذرت الكتابة') as never);
    await expect(spentFacts({ departmentId: String(fx.dept.sales._id) })).resolves.toBeNull();
    expect(failing).toHaveBeenCalled();
    failing.mockRestore();
    const c = await caseOf('sales_request', s.id);
    expect(c).toMatchObject({ finState: 'approved', closedAt: null });
    expect(c!.sourceClosed).toMatchObject({
      event: 'sales.request.closed_success',
      transition: 'close_success',
    });
    expect(await closings(c!._id)).toHaveLength(0);
    expect(await audits(c!._id)).toHaveLength(0);
    // The next read retries it (the source is not read again: its watermark already passed).
    const inbox = await api(fx.t.aziz).get('/finance/inbox?queue=done&source=sales_request');
    expect(inbox.status).toBe(200);
    expect(inbox.body.items.map((i: Item) => i.number)).toEqual([s.number]);
    await expectClosed(fx, 'sales_request', s.id, await salesClosing(s));
  });
});
