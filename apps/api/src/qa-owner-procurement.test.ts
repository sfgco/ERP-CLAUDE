import { describe, expect, it } from 'vitest';
import { AuditLog } from './core/audit/model';
import { Notification } from './core/notifications/model';
import { StageLog } from './core/workflow/model';
import { FinDelegate } from './modules/finance/requests.model';
import { PrcRequest } from './modules/procurement/model';
import {
  day,
  deptAct,
  inboxAct,
  prcApi as api,
  prcSetup,
  requestBody,
  upload,
  type PrcFx,
} from './test/prcFixtures';
import type { Id } from './db';
import type { NotificationType } from '@eayni/shared';

/**
 * QA owner FLW-4 (2026-12-24) [PRC §2, §4, §9; FIN §3; EP §9.1; DECISIONS §50, widening §29 Q5 and §31 Q2]: «مفوَّض القسم
 * يقرأ كل طلبات الشراء حقت قسمه، قراءة فقط بدون تعديل، ويوصله إشعار FLW-2 عليها». Before, the delegate opened the purchase
 * order and confirmed its receipt (200) while the request itself answered 404 when the manager raised it himself.
 * People (`prcSetup`): khalid manages Operations and named turki; here he also names omar, and hind names lama for
 * Marketing — another department's delegate.
 */

/** khalid names `userId` his delegate for Operations, or hind for Marketing — through Finance's own door (FIN §12). */
async function name(fx: PrcFx, manager: 'khalid' | 'hind', who: 'omar' | 'lama') {
  const res = await api(fx.t[manager]).post('/finance/delegates', { userId: String(fx.u[who]._id) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}
/** A request khalid raises and sends himself (state «جديد»), optionally with a file. */
async function khalidSends(fx: PrcFx, extra: Record<string, unknown> = {}) {
  const made = await api(fx.t.khalid).post('/procurement/requests', requestBody(extra));
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const sent = await deptAct(fx.t.khalid, made.body._id, { action: 'send' });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return sent.body as { _id: string; number: string };
}
/** Procurement prices it and its manager hands it to Finance (state «بانتظار اعتماد المالية»). */
async function toFinance(fx: PrcFx, id: string) {
  const q = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${id}/quotes`, {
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
      await api(fx.t.talal).post(`/procurement/inbox/prc_request/${id}/recommendation`, {
        quoteId: q.body.quotes[0]._id,
        reason: 'الوحيد',
      })
    ).status,
  ).toBe(200);
  expect(
    (await inboxAct(fx.t.nasser, 'prc_request', id, { action: 'send_to_finance', values: {} })).status,
  ).toBe(200);
}
const told = (type: NotificationType, user: { _id: Id }, requestId: string) =>
  Notification.countDocuments({ type, userId: user._id, 'data.requestId': requestId });
/** The department-side page without what depends on who reads it: the same record, field for field. */
const shared = (b: Record<string, unknown>) => {
  const { side: _side, departmentReader: _reader, actions: _actions, can: _can, ...rest } = b;
  return rest;
};

describe('QA owner FLW-4 — the department’s delegate reads every purchase request of his department, read only [PRC §2, §9; EP §9.1; DECISIONS §50]', () => {
  it('FLW-4: a request the manager raised himself is read by every delegate of the department — the list, the page, its files — and by no other department’s delegate', async () => {
    const fx = await prcSetup();
    const { t } = fx;
    await name(fx, 'khalid', 'omar');
    await name(fx, 'hind', 'lama');
    const file = await upload(t.khalid, 'specs.pdf');
    const a = await khalidSends(fx, { attachmentIds: [file] });
    const draft = (await api(t.khalid).post('/procurement/requests', requestBody())).body as {
      _id: string;
      number: string;
    };
    const own = (await api(t.turki).post('/procurement/requests', requestBody())).body as {
      _id: string;
      number: string;
    };
    const numbers = async (token: string) =>
      (await api(token).get('/procurement/requests')).body.items
        .map((x: { number: string }) => x.number)
        .sort();

    // The list: every request of the department, as the manager's — «كل طلبات الشراء», the drafts too.
    const all = [a.number, draft.number, own.number].sort();
    for (const token of [t.khalid, t.turki, t.omar]) expect(await numbers(token)).toEqual(all);
    // Another department's delegate: an empty list (his department has none) and 404 on each of Operations' requests.
    expect(await numbers(t.lama)).toEqual([]);
    for (const id of [a._id, draft._id, own._id])
      expect((await api(t.lama).get(`/procurement/requests/${id}`)).status).toBe(404);
    // A draft another prepared: read only, nothing to send, edit or delete.
    for (const [token, id] of [
      [t.turki, draft._id],
      [t.omar, draft._id],
      [t.omar, own._id],
    ])
      expect((await api(token).get(`/procurement/requests/${id}`)).body).toMatchObject({
        state: 'draft',
        side: null,
        departmentReader: true,
        actions: [],
        can: { edit: false, delete: false },
      });
    // His own draft stays his to edit and delete, as before.
    expect((await api(t.turki).get(`/procurement/requests/${own._id}`)).body).toMatchObject({
      side: 'delegate',
      departmentReader: false,
      can: { edit: true, delete: true },
    });

    // The page: the department's own view, field for field what the manager reads, with no step and no edit.
    const manager = (await api(t.khalid).get(`/procurement/requests/${a._id}`)).body;
    for (const token of [t.turki, t.omar]) {
      const res = await api(token).get(`/procurement/requests/${a._id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        number: a.number,
        state: 'new',
        side: null,
        departmentReader: true,
        actions: [],
        can: { edit: false, delete: false },
      });
      expect(shared(res.body)).toEqual(shared(manager));
      expect(res.body.attachmentIds).toEqual([file]);
      expect(res.body.log.map((e: { type: string }) => e.type)).toEqual(['created', 'send']);
    }
    expect(manager).toMatchObject({ side: 'manager', departmentReader: false });
    // Its file opens for the delegate, not for another department's.
    expect((await api(t.turki).get(`/files/${file}`)).status).toBe(200);
    expect((await api(t.lama).get(`/files/${file}`)).status).toBe(403);
    // Procurement's own file and its quotes stay Procurement's; the department dashboard stays the manager's.
    expect((await api(t.turki).get(`/procurement/inbox/prc_request/${a._id}`)).status).toBe(403);
    expect((await api(t.turki).get(`/procurement/inbox/prc_request/${a._id}/quotes`)).status).toBe(403);
    expect((await api(t.turki).get('/procurement/dashboard')).status).toBe(403);
  });

  it('FLW-4: the reading delegate writes nothing — edit, delete, send, withdraw and answer are refused (403), nothing is written; the completion request is still his to answer', async () => {
    const fx = await prcSetup();
    const { t } = fx;
    await name(fx, 'khalid', 'omar');
    const a = await khalidSends(fx);
    const draft = (await api(t.khalid).post('/procurement/requests', requestBody())).body as { _id: string };
    const written = async () => [
      await AuditLog.countDocuments({ resourceId: { $in: [a._id, draft._id] } }),
      await StageLog.countDocuments({ recordId: { $in: [a._id, draft._id] } }),
    ];
    const before = await written();
    expect((await api(t.turki).patch(`/procurement/requests/${a._id}`, { priority: 'low' })).status).toBe(
      403,
    );
    expect((await api(t.turki).del(`/procurement/requests/${a._id}`)).status).toBe(403);
    expect((await deptAct(t.turki, a._id, { action: 'send' })).status).toBe(403);
    expect((await deptAct(t.turki, a._id, { action: 'withdraw', reason: 'لم نعد نحتاجه' })).status).toBe(403);
    expect((await deptAct(t.turki, a._id, { action: 'answer', note: 'رد' })).status).toBe(403);
    // The manager's draft: he reads it and does nothing on it either.
    expect((await api(t.turki).patch(`/procurement/requests/${draft._id}`, { priority: 'low' })).status).toBe(
      403,
    );
    expect((await api(t.turki).del(`/procurement/requests/${draft._id}`)).status).toBe(403);
    expect((await deptAct(t.turki, draft._id, { action: 'send' })).status).toBe(403);
    // Procurement's door stays closed to him too.
    expect((await inboxAct(t.turki, 'prc_request', a._id, { action: 'take' })).status).toBe(403);
    expect(await written()).toEqual(before);
    const kept = (await PrcRequest.findById(a._id).lean())!;
    expect(kept).toMatchObject({ state: 'new', priority: 'medium' });
    expect(kept.deletedAt ?? null).toBeNull();
    // The manager still deletes only a draft (400 on a sent request, as before).
    expect((await api(t.khalid).del(`/procurement/requests/${a._id}`)).status).toBe(400);

    // Procurement's completion request: every named delegate is told and may answer — unchanged (§31 Q2, FLW-2).
    expect((await inboxAct(t.talal, 'prc_request', a._id, { action: 'take' })).status).toBe(200);
    expect(
      (
        await inboxAct(t.talal, 'prc_request', a._id, {
          action: 'ask_department',
          reason: 'أرفقوا المواصفات',
        })
      ).status,
    ).toBe(200);
    for (const u of [fx.u.turki, fx.u.omar, fx.u.khalid])
      expect(await told('procurement.request.returned', u, a._id)).toBe(1);
    const asked = (await api(t.omar).get(`/procurement/requests/${a._id}`)).body;
    expect(asked).toMatchObject({ side: 'delegate', departmentReader: false, can: { edit: true } });
    expect(asked.actions.map((x: { code: string }) => x.code)).toEqual(['answer']);
    // Withdrawing stays the manager's, even while the delegate may answer.
    expect((await deptAct(t.omar, a._id, { action: 'withdraw', reason: 'لم نعد نحتاجه' })).status).toBe(403);
    const answered = await deptAct(t.omar, a._id, {
      action: 'answer',
      note: 'أُرفقت المواصفات',
      attachmentIds: [await upload(t.omar, 'specs.pdf')],
    });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect(answered.body).toMatchObject({ state: 'under_review', side: 'delegate' });
    // Once answered, turki (who did not answer) reads it again read only; omar keeps his side as the one who answered.
    expect((await api(t.turki).get(`/procurement/requests/${a._id}`)).body).toMatchObject({
      state: 'under_review',
      side: null,
      departmentReader: true,
      actions: [],
      can: { edit: false },
    });
    expect((await api(t.turki).patch(`/procurement/requests/${a._id}`, { priority: 'low' })).status).toBe(
      403,
    );
  });

  it('FLW-4: Finance’s decision, Procurement’s refusal and a cancellation reach every delegate of the department at the moment of the step, once each — never another department’s', async () => {
    const fx = await prcSetup();
    const { t, u } = fx;
    await name(fx, 'hind', 'lama');

    // A refusal on a request turki prepared and khalid sent: turki is both requester and delegate — told once.
    const prepared = (await api(t.turki).post('/procurement/requests', requestBody())).body as {
      _id: string;
    };
    expect((await deptAct(t.khalid, prepared._id, { action: 'send' })).status).toBe(200);
    const a = await khalidSends(fx);
    // omar is named after both were sent: the delegates of the moment of the step are told.
    await name(fx, 'khalid', 'omar');
    expect(
      (
        await inboxAct(t.nasser, 'prc_request', prepared._id, {
          action: 'procurement_reject',
          reason: 'يتوفر في المخزون',
        })
      ).status,
    ).toBe(200);
    for (const p of [u.turki, u.omar, u.khalid])
      expect(await told('procurement.request.rejected', p, prepared._id)).toBe(1);
    expect(await told('procurement.request.rejected', u.lama, prepared._id)).toBe(0);
    expect(await told('procurement.request.rejected', u.nasser, prepared._id)).toBe(0); // who took the step is not told

    // turki answers Procurement's completion request on it, so he is among those who answered.
    expect((await inboxAct(t.talal, 'prc_request', a._id, { action: 'take' })).status).toBe(200);
    expect(
      (
        await inboxAct(t.talal, 'prc_request', a._id, {
          action: 'ask_department',
          reason: 'أرفقوا المواصفات',
        })
      ).status,
    ).toBe(200);
    expect((await deptAct(t.turki, a._id, { action: 'answer', note: 'أُرفقت المواصفات' })).status).toBe(200);
    // A second request turki prepared and khalid sent, still «جديد».
    const later = (await api(t.turki).post('/procurement/requests', requestBody())).body as { _id: string };
    expect((await deptAct(t.khalid, later._id, { action: 'send' })).status).toBe(200);
    // Finance's decision on the request khalid raised himself: every delegate is told, and its link opens for each.
    await toFinance(fx, a._id);
    expect(
      (await api(t.aziz).post(`/finance/cases/prc_request/${a._id}/actions`, { action: 'finance_approve' }))
        .status,
    ).toBe(200);
    for (const p of [u.turki, u.omar, u.khalid])
      expect(await told('procurement.request.finance_decided', p, a._id)).toBe(1);
    expect(await told('procurement.request.finance_decided', u.lama, a._id)).toBe(0);
    const notice = await Notification.findOne({
      type: 'procurement.request.finance_decided',
      userId: u.omar._id,
    }).lean();
    expect(notice!.link).toBe(`/purchase-requests/${a._id}`);
    // turki answered it (his side as before); omar only reads it.
    expect((await api(t.turki).get(`/procurement/requests/${a._id}`)).body).toMatchObject({
      state: 'approved',
      finance: { decision: 'approved' },
      side: 'delegate',
    });
    expect((await api(t.omar).get(`/procurement/requests/${a._id}`)).body).toMatchObject({
      state: 'approved',
      finance: { decision: 'approved' },
      departmentReader: true,
    });

    // khalid ends turki's delegation; the cancellation reaches the delegates of that moment only — not turki, though he
    // answered this request (review note 3), nor on the refusal of the one he prepared: he opens neither any more.
    const row = await FinDelegate.findOne({ userId: u.turki._id, revokedAt: null }).lean();
    expect((await api(t.khalid).del(`/finance/delegates/${row!._id}`)).status).toBe(200);
    expect(
      (
        await inboxAct(t.nasser, 'prc_request', a._id, {
          action: 'cancel',
          reason: 'ألغى القسم الحاجة قبل التوريد',
        })
      ).status,
    ).toBe(200);
    for (const p of [u.omar, u.khalid]) expect(await told('procurement.request.cancelled', p, a._id)).toBe(1);
    expect(await told('procurement.request.cancelled', u.turki, a._id)).toBe(0);
    expect(await told('procurement.request.cancelled', u.lama, a._id)).toBe(0);
    expect((await api(t.turki).get(`/procurement/requests/${a._id}`)).status).toBe(404);
    expect((await api(t.omar).get(`/procurement/requests/${a._id}`)).body).toMatchObject({
      state: 'cancelled',
      departmentReader: true,
    });
    expect(
      (
        await inboxAct(t.nasser, 'prc_request', later._id, {
          action: 'procurement_reject',
          reason: 'غير متوفر',
        })
      ).status,
    ).toBe(200);
    for (const p of [u.omar, u.khalid])
      expect(await told('procurement.request.rejected', p, later._id)).toBe(1);
    expect(await told('procurement.request.rejected', u.turki, later._id)).toBe(0);
    expect((await api(t.turki).get(`/procurement/requests/${later._id}`)).status).toBe(404);
  });

  it('FLW-4 review: Procurement’s own events — the buyer and his change, «ملاحظات المشتريات», quotes, the recommendation, its words to Finance — never reach the department’s log; Procurement and Finance keep theirs', async () => {
    const fx = await prcSetup();
    const { t } = fx;
    const a = await khalidSends(fx);
    expect(
      (await inboxAct(t.talal, 'prc_request', a._id, { action: 'take', note: 'كلمة الاستلام الداخلية' }))
        .status,
    ).toBe(200);
    const file = `/procurement/inbox/prc_request/${a._id}`;
    expect(
      (
        await api(t.nasser).patch(file, {
          buyerUserId: String(fx.u.salem._id),
          reason: 'سبب الإسناد الداخلي',
        })
      ).status,
    ).toBe(200);
    expect((await api(t.salem).patch(file, { notes: 'ملاحظة المشتريات الداخلية' })).status).toBe(200);
    const q = await api(t.salem).post(`${file}/quotes`, {
      supplier: { partyId: String(fx.p.paper._id) },
      netHalalas: 100_000,
      vatRateBp: 1500,
      vatHalalas: 15_000,
      totalHalalas: 115_000,
      deliveryDays: 7,
      validUntil: day(30),
      attachmentId: await upload(t.salem),
    });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    expect(
      (
        await api(t.salem).post(`${file}/recommendation`, {
          quoteId: q.body.quotes[0]._id,
          reason: 'سبب التوصية الداخلي',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await inboxAct(t.nasser, 'prc_request', a._id, {
          action: 'send_to_finance',
          values: { notes: 'ملاحظة المشتريات للمالية' },
        })
      ).status,
    ).toBe(200);
    const secrets = [
      'كلمة الاستلام الداخلية',
      'سبب الإسناد الداخلي',
      'ملاحظة المشتريات الداخلية',
      'سبب التوصية الداخلي',
      'ملاحظة المشتريات للمالية',
    ];

    // The manager and the delegate: the request's own steps only, without Procurement's words.
    for (const token of [t.khalid, t.turki]) {
      const view = (await api(token).get(`/procurement/requests/${a._id}`)).body;
      expect(view.log.map((e: { type: string }) => e.type)).toEqual([
        'created',
        'send',
        'take',
        'send_to_finance',
      ]);
      const text = JSON.stringify(view);
      for (const words of secrets) expect(text, words).not.toContain(words);
    }
    // Procurement's file keeps every event, and Finance still reads what Procurement wrote to it.
    const prcFile = (await api(t.talal).get(file)).body;
    expect(prcFile.events.map((e: { type: string }) => e.type)).toEqual(
      expect.arrayContaining(['assigned', 'reassigned', 'notes', 'quote_added', 'recommended']),
    );
    expect(JSON.stringify(prcFile.source.log)).toContain('ملاحظة المشتريات الداخلية');
    expect(JSON.stringify((await api(t.shahad).get(`/finance/cases/prc_request/${a._id}`)).body)).toContain(
      'ملاحظة المشتريات للمالية',
    );
  });

  it('FLW-4 review («مؤقت حتى اعتماد المالك»): the reading delegate may comment on the request — a discussion, not an edit; another department may not', async () => {
    const fx = await prcSetup();
    const { t } = fx;
    await name(fx, 'hind', 'lama');
    const a = await khalidSends(fx);
    const comment = (token: string) =>
      api(token).post('/comments', { recordType: 'prc_request', recordId: a._id, body: 'متى يصل الطلب؟' });
    expect((await comment(t.turki)).status).toBe(201);
    expect((await comment(t.lama)).status).toBe(403);
    expect((await PrcRequest.findById(a._id).lean())!.state).toBe('new');
  });
});
