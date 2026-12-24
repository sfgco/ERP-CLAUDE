import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { DISCOUNT_EXECUTIVE_ONLY_AR, DISCOUNT_REASON_REQUIRED_AR } from '@eayni/shared';
import { auth, testApp } from '../../test/helpers';
import { setup } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Quote, QuoteEvent } from './quotes.model';
import { toCustomerQuoteDto } from './quotes.service';
import { raiseDiscountApprovalLevels } from './repairs';

/**
 * «كل الخصومات تمر على الإدارة التنفيذية» [SAL §7.2, §7.3, §15; DECISIONS §52 أ — قرار المالك]: any discount, whatever
 * its size, needs the executive (the role, not a person) — the limits of `sales.discountLimitBp` no longer lower the
 * level (amends DECISIONS §20 Q1, Q2, «change 7»); a discount carries its reason; who approved it and when are kept and
 * audited; the customer's copy never shows a discount or its reason. Every customer, amount and reason is invented.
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
const REASON = 'سبب تجريبي: كمية كبيرة';
/** The limits set as they were before the owner's rule: 5% the representative's, 15% the Sales manager's. */
const withLimits = () => setSetting('sales.discountLimitBp', { rep: 500, manager: 1500 }, SYSTEM_ACTOR);

describe('every discount goes to the executive, whatever the limits [DECISIONS §52 أ]', () => {
  it('a 1% discount, inside the old representative limit, needs the executive: preview, draft and submit say so', async () => {
    const { t, u, customerId, cardboardId } = await setup();
    await withLimits();
    const lines = [{ itemId: cardboardId, quantity: 2, discountPercentBp: 100 }];
    const preview = await as(t.reem).post('/sales/quotes/preview', { lines });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.approval).toMatchObject({ level: 'executive', limitsUnset: false });
    const q = await as(t.reem).post('/sales/quotes', { customerId, lines, discountReason: REASON });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    expect(q.body.approval.requiredLevel).toBe('executive');
    expect(q.body.discountReason).toBe(REASON);
    expect(q.body.discountApproval).toMatchObject({ hasDiscount: true, state: 'draft', reason: REASON });
    await Notification.deleteMany({});
    const submitted = await as(t.reem).post(`/sales/quotes/${q.body._id}/submit`);
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body.state).toBe('pending_approval');
    expect(submitted.body.approval.requiredLevel).toBe('executive');
    expect(submitted.body.discountApproval).toMatchObject({
      state: 'awaiting_executive',
      approvedByName: null,
    });
    // The executive is asked, with the reason; the Sales manager is not.
    const notice = await Notification.findOne({
      userId: u.ceo._id,
      type: 'sales.quote.approval_requested',
    }).lean();
    expect(notice?.bodyAr).toContain(REASON);
    expect(
      await Notification.exists({ userId: u.mgr._id, type: 'sales.quote.approval_requested' }),
    ).toBeFalsy();
    // Even the smallest discount by amount counts: one halala off 60,000 SAR is 1 bp, the executive's at the preview and
    // the draft already, and the notice names the amount rather than «0.0%».
    const tiny = [{ itemId: cardboardId, quantity: 1, discountHalalas: 1 }];
    const tinyPreview = await as(t.reem).post('/sales/quotes/preview', { lines: tiny });
    expect(tinyPreview.body).toMatchObject({ maxDiscountBp: 1, approval: { level: 'executive' } });
    const byAmount = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: tiny,
      discountReason: REASON,
    });
    expect(byAmount.status, JSON.stringify(byAmount.body)).toBe(201);
    expect(byAmount.body.approval.requiredLevel).toBe('executive');
    expect(byAmount.body.lines[0]).toMatchObject({ discountHalalas: 1, discountPercentBp: 1 });
    await Notification.deleteMany({});
    const sub2 = await as(t.reem).post(`/sales/quotes/${byAmount.body._id}/submit`);
    expect(sub2.body).toMatchObject({ state: 'pending_approval', approval: { requiredLevel: 'executive' } });
    const tinyNotice = await Notification.findOne({ userId: u.ceo._id }).lean();
    expect(tinyNotice?.bodyAr).toContain('بقيمة 0.01 ر.س');
    expect(tinyNotice?.bodyAr).not.toContain('0.0%');
  });

  it('the Sales manager may neither approve nor refuse a discount (403), nor sees the button; the representative neither', async () => {
    const { t, u, customerId, cardboardId } = await setup();
    await withLimits();
    const q = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 1, discountPercentBp: 1000 }],
      discountReason: REASON,
    });
    const id = q.body._id as string;
    await as(t.reem).post(`/sales/quotes/${id}/submit`);
    const byManager = await as(t.mgr).post(`/sales/quotes/${id}/approve`, { note: 'ضمن حدي' });
    expect(byManager.status).toBe(403);
    expect(byManager.body.error.message).toBe(DISCOUNT_EXECUTIVE_ONLY_AR);
    expect((await as(t.mgr).post(`/sales/quotes/${id}/reject-approval`, { note: 'لا' })).status).toBe(403);
    expect((await as(t.reem).post(`/sales/quotes/${id}/approve`)).status).toBe(403);
    expect((await as(t.mgr).get(`/sales/quotes/${id}`)).body.canApprove).toBe(false);
    expect((await as(t.ceo).get(`/sales/quotes/${id}`)).body.canApprove).toBe(true);
    expect((await Quote.findById(id).lean())!.state).toBe('pending_approval');
    // A quote sent at the manager's level before the rule is the executive's too …
    await Quote.updateOne({ _id: id }, { $set: { 'approval.requiredLevel': 'manager' } });
    expect((await as(t.mgr).post(`/sales/quotes/${id}/approve`)).status).toBe(403);
    expect((await as(t.mgr).get(`/sales/quotes/${id}`)).body.canApprove).toBe(false);
    // … and the baseline's repair sends it there, once: the executive's queue, not the manager's; notified; logged.
    await Notification.deleteMany({});
    expect(await raiseDiscountApprovalLevels()).toBe(1);
    const queue = async (token: string) =>
      (await as(token).get('/sales/quotes?awaitingMyApproval=true')).body.items.map(
        (x: { _id: string }) => x._id,
      );
    expect(await queue(t.ceo)).toContain(id);
    expect(await queue(t.mgr)).not.toContain(id);
    expect((await as(t.ceo).get(`/sales/quotes/${id}`)).body.approval.requiredLevel).toBe('executive');
    expect(
      await Notification.exists({ userId: u.ceo._id, type: 'sales.quote.approval_requested' }),
    ).toBeTruthy();
    expect(
      await QuoteEvent.exists({ quoteId: id, type: 'approval_requested', 'data.raisedFrom': 'manager' }),
    ).toBeTruthy();
    expect(
      await AuditLog.exists({ resource: 'sales.quotes', resourceId: id, 'meta.repair': 'DECISIONS §52 أ' }),
    ).toBeTruthy();
    expect(await raiseDiscountApprovalLevels()).toBe(0);
  });

  it('the executive approves: the approver and the time are kept on the quote, its event and the audit, and shown in «الخصم والاعتماد»', async () => {
    const { t, u, customerId, cardboardId } = await setup();
    await withLimits();
    const q = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 1, discountPercentBp: 250 }],
      discountReason: REASON,
    });
    const id = q.body._id as string;
    await as(t.reem).post(`/sales/quotes/${id}/submit`);
    const before = Date.now();
    const ok = await as(t.ceo).post(`/sales/quotes/${id}/approve`, { note: 'موافق' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.state).toBe('approved');
    expect(ok.body.approval).toMatchObject({ approvedByName: 'abdullah', approvedLevel: 'executive' });
    expect(String(ok.body.approval.approvedByUserId)).toBe(String(u.ceo._id));
    expect(new Date(ok.body.approval.approvedAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(ok.body.discountApproval).toMatchObject({
      hasDiscount: true,
      state: 'approved',
      maxDiscountBp: 250,
      reason: REASON,
      approvedByName: 'abdullah',
      approvedLevel: 'executive',
      note: 'موافق',
    });
    expect(ok.body.discountApproval.approvedAt).toBe(ok.body.approval.approvedAt);
    const event = await QuoteEvent.findOne({ quoteId: id, type: 'approved' }).lean();
    expect(String(event!.byUserId)).toBe(String(u.ceo._id));
    expect(event!.data).toMatchObject({
      approvedLevel: 'executive',
      maxDiscountBp: 250,
      discountReason: REASON,
    });
    const audit = await AuditLog.findOne({
      resource: 'sales.quotes',
      resourceId: id,
      action: 'transition',
      'meta.type': 'approved',
    }).lean();
    expect(audit).toMatchObject({ actorUserId: String(u.ceo._id), after: { state: 'approved' } });
    expect(audit!.meta).toMatchObject({ discountReason: REASON, approvedLevel: 'executive' });
    // The approvals log names the reason beside the decision [SAL §7.2, §18 (8)].
    const log = await as(t.mgr).get('/sales/quotes/approvals-log');
    expect(log.body.items.find((e: { type: string }) => e.type === 'approved')).toMatchObject({
      discountReason: REASON,
      approvedLevel: 'executive',
      byName: 'abdullah',
    });
    // Sent, then revised: the new version keeps the reason and goes to the executive again.
    expect(
      (await as(t.reem).post(`/sales/quotes/${id}/send`, { to: ['buyer@customer.example'] })).status,
    ).toBe(200);
    const v2 = await as(t.reem).post(`/sales/quotes/${id}/revise`);
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body).toMatchObject({ discountReason: REASON, approval: { requiredLevel: 'executive' } });
  });

  it('a discount without its reason is refused (400) — on create, the direct sale, an edit and the submit of an old draft', async () => {
    const { t, customerId, cardboardId } = await setup();
    const lines = [{ itemId: cardboardId, quantity: 1, discountPercentBp: 100 }];
    const none = await as(t.reem).post('/sales/quotes', { customerId, lines });
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body)).toContain('discountReason');
    expect(
      (await as(t.reem).post('/sales/quotes', { customerId, lines, discountReason: '   ' })).status,
    ).toBe(400);
    expect((await as(t.reem).post(`/sales/customers/${customerId}/direct-sale`, { lines })).status).toBe(400);
    expect(await Quote.countDocuments({})).toBe(0);
    // A draft without a discount, then given one: the edit needs the reason.
    const plain = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 1 }],
    });
    const id = plain.body._id as string;
    const edit = await as(t.reem).patch(`/sales/quotes/${id}`, { lines });
    expect(edit.status).toBe(400);
    expect(edit.body.error.message).toBe(DISCOUNT_REASON_REQUIRED_AR);
    const edited = await as(t.reem).patch(`/sales/quotes/${id}`, { lines, discountReason: REASON });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.discountReason).toBe(REASON);
    // Its reason may not be emptied while the discount stays.
    expect((await as(t.reem).patch(`/sales/quotes/${id}`, { discountReason: '' })).status).toBe(400);
    // A draft priced before the rule, with its discount and no reason, is refused at the submit.
    await Quote.updateOne({ _id: id }, { $unset: { discountReason: 1 } });
    const late = await as(t.reem).post(`/sales/quotes/${id}/submit`);
    expect(late.status).toBe(400);
    expect((await Quote.findById(id).lean())!.state).toBe('draft');
    // The discount taken off, the reason goes with it.
    const cleared = await as(t.reem).patch(`/sales/quotes/${id}`, {
      lines: [{ itemId: cardboardId, quantity: 1 }],
      discountReason: REASON,
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body.discountReason ?? null).toBeNull();
    expect(cleared.body.discountApproval.state).toBe('none');
  });

  it('a quote priced before the rule takes its reason at «إرسال للاعتماد» and at «نسخة جديدة» — never stuck', async () => {
    const { t, customerId, cardboardId } = await setup();
    const lines = [{ itemId: cardboardId, quantity: 1, discountPercentBp: 100 }];
    const make = async () => {
      const r = await as(t.reem).post('/sales/quotes', { customerId, lines, discountReason: REASON });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      // As it was before the owner's rule: the discount without a reason.
      await Quote.updateOne({ _id: r.body._id }, { $unset: { discountReason: 1 } });
      return r.body._id as string;
    };
    // The draft: refused with no reason, sent to the executive with the reason given at the submit.
    const draft = await make();
    expect((await as(t.reem).post(`/sales/quotes/${draft}/submit`)).status).toBe(400);
    expect((await as(t.reem).post(`/sales/quotes/${draft}/submit`, { discountReason: '  ' })).status).toBe(
      400,
    );
    const sent = await as(t.reem).post(`/sales/quotes/${draft}/submit`, {
      discountReason: 'سبب تجريبي متأخر',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.state).toBe('pending_approval');
    expect(sent.body.discountReason).toBe('سبب تجريبي متأخر');
    expect(sent.body.discountApproval).toMatchObject({
      state: 'awaiting_executive',
      reason: 'سبب تجريبي متأخر',
    });
    const requested = await QuoteEvent.findOne({ quoteId: draft, type: 'approval_requested' }).lean();
    expect(requested!.data).toMatchObject({ level: 'executive', discountReason: 'سبب تجريبي متأخر' });
    // A reason sent with a quote that has no discount is not kept.
    const plain = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 1 }],
    });
    const auto = await as(t.reem).post(`/sales/quotes/${plain.body._id}/submit`, { discountReason: REASON });
    expect(auto.status, JSON.stringify(auto.body)).toBe(200);
    expect((await Quote.findById(plain.body._id).lean())!.discountReason ?? null).toBeNull();

    // A rejected quote from before the rule: «نسخة جديدة» asks the reason, then makes v2 with it.
    const old = await make();
    await Quote.updateOne({ _id: old }, { $set: { state: 'rejected' } });
    const stuck = await as(t.reem).post(`/sales/quotes/${old}/revise`);
    expect(stuck.status).toBe(400);
    expect(stuck.body.error.message).toBe(DISCOUNT_REASON_REQUIRED_AR);
    const v2 = await as(t.reem).post(`/sales/quotes/${old}/revise`, { discountReason: REASON });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body).toMatchObject({ version: 2, state: 'draft', discountReason: REASON });
    expect((await Quote.findById(old).lean())!.supersededById).toBeTruthy();
    // Too long a reason is refused by the schema.
    const other = await make();
    expect(
      (await as(t.reem).post(`/sales/quotes/${other}/submit`, { discountReason: 'س'.repeat(501) })).status,
    ).toBe(400);
  });

  it('a quote with no discount keeps today’s behaviour: auto-approved, or the Sales manager in «always» mode', async () => {
    const { t, customerId, cardboardId } = await setup();
    await withLimits();
    const plain = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 1 }],
    });
    expect(plain.body.approval.requiredLevel).toBe('none');
    const auto = await as(t.reem).post(`/sales/quotes/${plain.body._id}/submit`);
    expect(auto.body).toMatchObject({
      state: 'approved',
      discountApproval: { hasDiscount: false, state: 'none' },
    });
    await setSetting('sales.quoteApprovalMode', 'always', SYSTEM_ACTOR);
    const q = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 1 }],
    });
    const sub = await as(t.reem).post(`/sales/quotes/${q.body._id}/submit`);
    expect(sub.body).toMatchObject({ state: 'pending_approval', approval: { requiredLevel: 'manager' } });
    const byManager = await as(t.mgr).post(`/sales/quotes/${q.body._id}/approve`);
    expect(byManager.status, JSON.stringify(byManager.body)).toBe(200);
    expect(byManager.body.approval).toMatchObject({ approvedLevel: 'manager', approvedByName: 'sultan' });
  });

  it('the submit moves the quote as it was read: an edit landing meanwhile answers 409, never an approval below the executive', async () => {
    const { t, customerId, cardboardId } = await setup();
    const real = Quote.updateOne.bind(Quote);
    // A PATCH that adds a discount lands between the submit's read and its move.
    const editLandsDuringSubmit = (id: string) =>
      vi.spyOn(Quote, 'updateOne').mockImplementationOnce((async (...args: unknown[]) => {
        await Quote.collection.updateOne(
          { _id: new Types.ObjectId(id) },
          {
            $set: {
              'lines.0.discountPercentBp': 500,
              maxDiscountBp: 500,
              discountTotalHalalas: 3_000_00,
              discountReason: REASON,
              updatedAt: new Date(Date.now() + 1000),
            },
          },
        );
        return (real as (...a: unknown[]) => unknown)(...args);
      }) as never);
    const plain = () =>
      as(t.reem).post('/sales/quotes', { customerId, lines: [{ itemId: cardboardId, quantity: 1 }] });
    // No discount when read: the auto-approval refuses to move it.
    const a = (await plain()).body._id as string;
    editLandsDuringSubmit(a);
    const auto = await as(t.reem).post(`/sales/quotes/${a}/submit`);
    vi.restoreAllMocks();
    expect(auto.status, JSON.stringify(auto.body)).toBe(409);
    expect((await Quote.findById(a).lean())!.state).toBe('draft');
    // «always» mode: the move to the manager's level refuses too.
    await setSetting('sales.quoteApprovalMode', 'always', SYSTEM_ACTOR);
    const b = (await plain()).body._id as string;
    editLandsDuringSubmit(b);
    const toManager = await as(t.reem).post(`/sales/quotes/${b}/submit`);
    vi.restoreAllMocks();
    expect(toManager.status, JSON.stringify(toManager.body)).toBe(409);
    expect((await Quote.findById(b).lean())!.state).toBe('draft');
    // Read again, it goes to the executive.
    const again = await as(t.reem).post(`/sales/quotes/${b}/submit`);
    expect(again.body).toMatchObject({ state: 'pending_approval', approval: { requiredLevel: 'executive' } });
  });

  it('a refusal note is not shown as the next approver’s note; the approvals log keeps each event’s own reason', async () => {
    const { t, customerId, cardboardId } = await setup();
    const first = 'سبب تجريبي أول';
    const second = 'سبب تجريبي ثانٍ';
    const q = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 1, discountPercentBp: 300 }],
      discountReason: first,
    });
    const id = q.body._id as string;
    await as(t.reem).post(`/sales/quotes/${id}/submit`);
    const refused = await as(t.ceo).post(`/sales/quotes/${id}/reject-approval`, { note: 'خصم مرتفع' });
    expect(refused.body.state).toBe('draft');
    expect(refused.body.discountApproval.refused).toMatchObject({ byName: 'abdullah', note: 'خصم مرتفع' });
    expect((await as(t.reem).patch(`/sales/quotes/${id}`, { discountReason: second })).status).toBe(200);
    const resubmitted = await as(t.reem).post(`/sales/quotes/${id}/submit`);
    expect(resubmitted.body.approval.note ?? null).toBeNull();
    expect(resubmitted.body.discountApproval).toMatchObject({ note: null, refused: null, reason: second });
    const ok = await as(t.ceo).post(`/sales/quotes/${id}/approve`, {});
    expect(ok.body.state).toBe('approved');
    expect(ok.body.approval.note ?? null).toBeNull();
    expect(ok.body.discountApproval.note).toBeNull();
    const log = (await as(t.mgr).get('/sales/quotes/approvals-log')).body.items as {
      type: string;
      discountReason: string;
    }[];
    const reasons = (type: string) => log.filter((e) => e.type === type).map((e) => e.discountReason);
    expect(reasons('approval_rejected')).toEqual([first]);
    expect(reasons('approved')).toEqual([second]);
    expect(reasons('approval_requested').sort()).toEqual([first, second].sort());
  });

  it('the request page reads the summary from its quotes; the customer’s copy and DTO carry no discount and no reason', async () => {
    const { t, customerId, cardboardId } = await setup();
    const r = await as(t.reem).post('/sales/requests', {
      type: 'sortingContract',
      customerId,
      details: {},
      needsProcurement: false,
      needsOperations: false,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const q = await as(t.reem).post('/sales/quotes', {
      customerId,
      requestId: r.body._id,
      lines: [{ itemId: cardboardId, quantity: 3, discountPercentBp: 300 }],
      discountReason: REASON,
    });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    await as(t.reem).post(`/sales/quotes/${q.body._id}/submit`);
    const list = await as(t.reem).get(`/sales/quotes?requestId=${r.body._id}`);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].discountApproval).toMatchObject({
      state: 'awaiting_executive',
      reason: REASON,
      maxDiscountBp: 300,
    });
    // Nothing is copied onto the request.
    expect(JSON.stringify((await as(t.reem).get(`/sales/requests/${r.body._id}`)).body)).not.toContain(
      REASON,
    );
    // The customer's copy: net prices only — no discount, no reason, no list price.
    const doc = await as(t.reem).get(`/sales/quotes/${q.body._id}/document`);
    expect(doc.status).toBe(200);
    expect(doc.text).not.toContain(REASON);
    expect(doc.text).not.toMatch(/خصم|discount|60,000/i);
    const dto = toCustomerQuoteDto((await Quote.findById(q.body._id))!, { nameAr: 'عميل تجريبي' });
    const json = JSON.stringify(dto);
    expect(json).not.toContain(REASON);
    expect(json).not.toMatch(/discount|listPrice|approval/i);
    expect(Object.keys(dto.lines[0]!)).not.toContain('discountPercentBp');
  });
});
