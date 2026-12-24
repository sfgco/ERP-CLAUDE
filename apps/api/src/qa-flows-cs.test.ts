import { describe, expect, it } from 'vitest';
import { AuditLog } from './core/audit/model';
import { Outbox } from './core/outbox/model';
import { StageLog } from './core/workflow/model';
import { csApi as api, day } from './test/csFixtures';
import { initiativeAtOps, opsSetup, transferToOps, type OpsFx } from './test/opsFixtures';
import { makeUser, loginAs } from './test/helpers';
import { upload } from './test/salesFixtures';
import { SusInitiative } from './modules/sustainability/model';
import { WeightReceipt } from './modules/ops/weights/model';
import type { FieldsOf } from './db';

/**
 * QA-f [DECISIONS §50; the owner's queue item «السيناريوهات من أولها لآخرها بين الأقسام»]: two cross-department hand-offs
 * walked from their first step to their last as a tester would, every step through the HTTP API by the account of the role
 * that really does it. At each hand-off: the record's state, the receiving department's own list with the same number, the
 * receiver's notice in his own notification centre, the history that only grows, and the audit row of the write; at the key
 * steps an account that must not do the step is refused.
 */

type Note = { type: string; bodyAr: string; link: string };
/** The notices of a type in the reader's own notification centre (EP §15), read through the API. */
const notices = async (token: string, type: string): Promise<Note[]> => {
  const r = await api(token).get(`/notifications?types=${type}&limit=100`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.items as Note[];
};
const audited = (resource: string, resourceId: string, action: FieldsOf<typeof AuditLog>['action']) =>
  AuditLog.exists({ resource, resourceId, action });
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const here = { lat: 24.71, lng: 46.67, accuracyM: 10 };

describe('QA-f scenario 2 — a Customer Service transfer to another department, the result back, Customer Service closes [CS §6.5, §6.7, §6.12; OPS §2.1, §2.4, §7]', () => {
  it('CS agent → «التشغيل» (its intake, a field visit, the result) → the agent informs the customer, closes the transfer and the conversation [CS §6.7 steps 1–9]', async () => {
    const fx: OpsFx = await opsSetup();
    const { t, u } = fx;

    // ---- Step 0: the agent records the customer's conversation [CS §6.5] -------------------------------------------
    const customer = await api(t.arwa).post('/cs/customers', {
      kind: 'organization',
      nameAr: 'جهة تجريبية للسيناريو',
      phone: '0500000061',
    });
    expect(customer.status, JSON.stringify(customer.body)).toBe(201);
    const created = await api(t.arwa).post('/cs/conversations', {
      customerId: customer.body._id,
      channel: 'whatsapp',
      type: 'complaint',
      subject: 'تأخر الجمع',
      details: 'يشتكي العميل من تأخر الجمع منذ أسبوع',
      priority: 'high',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const conv = created.body;
    expect(conv).toMatchObject({ state: 'new', stateAr: 'جديد' });
    expect(await audited('cs.conversations', conv._id, 'create')).toBeTruthy();
    // The agent answers the customer first: the conversation is «قيد المعالجة».
    expect(
      (
        await api(t.arwa).post(`/cs/conversations/${conv._id}/messages`, {
          kind: 'outbound',
          body: 'نعتذر عن التأخير، نحيل طلبكم لقسم التشغيل',
        })
      ).status,
    ).toBe(201);
    await api(t.arwa).post(`/cs/conversations/${conv._id}/messages`, {
      kind: 'internal_note',
      body: 'ملاحظة داخلية لا يراها القسم المستلم',
    });
    expect((await api(t.arwa).get(`/cs/conversations/${conv._id}`)).body.state).toBe('in_progress');

    // ---- Steps 1–5: the transfer, with its description, importance, attachment and target date ---------------------
    // Refused: someone outside Customer Service, even the receiving desk, does not transfer a conversation.
    expect(
      (
        await api(t.turki).post(`/cs/conversations/${conv._id}/transfers`, {
          toDepartment: 'ops',
          topic: 'تأخر الجمع',
          priority: 'high',
          description: 'x',
        })
      ).status,
    ).toBe(403);
    const file = await upload(t.arwa);
    const sent = await api(t.arwa).post(`/cs/conversations/${conv._id}/transfers`, {
      toDepartment: 'ops',
      topic: 'تأخر الجمع',
      priority: 'high',
      description: 'لم يحضر المندوب في الموعد المتفق عليه؛ يطلب العميل موعداً جديداً للجمع',
      attachmentIds: [file],
      targetDate: day(2),
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const trf = sent.body;
    expect(trf).toMatchObject({
      number: expect.stringMatching(/^TRF-\d{4}-\d{5}$/),
      state: 'new',
      stateAr: 'جديد',
      toDepartmentAr: 'التشغيل',
      conversationNumber: conv.number,
      customerName: 'جهة تجريبية للسيناريو',
    });
    expect((await api(t.arwa).get(`/cs/conversations/${conv._id}`)).body).toMatchObject({
      state: 'transferred',
      stateAr: 'محال لقسم آخر',
      transferredToCode: 'ops',
    });
    expect(await audited('cs.transfers', trf._id, 'create')).toBeTruthy();
    expect(await Outbox.exists({ type: 'cs.transfer.created', aggregateId: trf._id })).toBeTruthy();

    // ---- Step 6: the receiving department is told, and sees it in ITS OWN queue with the same number ---------------
    for (const who of [t.turki, t.khalid])
      expect((await notices(who, 'cs.transfer.created')).map((n) => n.bodyAr)).toEqual([
        expect.stringContaining(trf.number),
      ]);
    // Field staff are not the desk (OPS §7; DECISIONS §28 Q11): no notice, nothing in their list until a visit is theirs.
    expect(await notices(t.fahad, 'cs.transfer.created')).toEqual([]);
    const intake = await api(t.turki).get('/ops/requests?source=cs_transfer');
    expect(intake.status, JSON.stringify(intake.body)).toBe(200);
    expect(intake.body.items).toEqual([
      expect.objectContaining({
        number: trf.number,
        sourceType: 'cs_transfer',
        departmentAr: 'خدمة العملاء',
        state: 'new',
        phase: 'new',
        beneficiaryName: 'جهة تجريبية للسيناريو',
      }),
    ]);
    expect((await api(t.fahad).get('/ops/requests')).body.total).toBe(0);
    // Operations reads the transfer, never the conversation, its messages or its internal note [CS §6.6, §6.12].
    const page = await api(t.turki).get(`/ops/requests/cs_transfer/${trf._id}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.number).toBe(trf.number);
    expect(page.body.source.facts).toEqual(
      expect.arrayContaining([expect.objectContaining({ labelAr: 'الوصف', value: trf.description })]),
    );
    expect(page.body.source.attachmentIds).toEqual([file]);
    expect(JSON.stringify(page.body)).not.toContain('ملاحظة داخلية');
    expect((await api(t.turki).get(`/cs/conversations/${conv._id}`)).status).toBe(403);

    // ---- Step 7: Operations works it — takes it, starts, schedules a field visit --------------------------------------
    const job = (token: string, body: Record<string, unknown>) =>
      api(token).post(`/ops/requests/cs_transfer/${trf._id}/actions`, body);
    expect((await job(t.fahad, { action: 'take', values: {} })).status).toBe(403); // field staff do not take requests
    expect((await job(t.turki, { action: 'take', values: {} })).body).toMatchObject({
      number: trf.number,
      assigneeName: u.turki.displayNameAr,
    });
    const started = await job(t.turki, { action: 'start', values: {} });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body).toMatchObject({
      state: 'in_progress',
      stateAr: 'قيد المعالجة',
      phase: 'in_progress',
    });
    // Customer Service follows the state from its side and is told [CS §6.7 step 7, §6.12].
    expect((await api(t.arwa).get(`/cs/transfers/${trf._id}`)).body).toMatchObject({
      state: 'in_progress',
      assigneeName: u.turki.displayNameAr,
    });
    expect((await notices(t.arwa, 'cs.transfer.updated')).map((n) => n.bodyAr)).toEqual([
      expect.stringContaining('قيد المعالجة'),
    ]);
    expect(await audited('cs.transfers', trf._id, 'transition')).toBeTruthy();

    const visit = await api(t.turki).post(`/ops/requests/cs_transfer/${trf._id}/visits`, {
      type: 'collect',
      scheduledStart: inHours(2),
      assigneeUserIds: [String(u.fahad._id)],
      final: true,
    });
    expect(visit.status, JSON.stringify(visit.body)).toBe(201);
    const v = visit.body;
    expect(v).toMatchObject({
      number: expect.stringMatching(/^VST-\d{4}-\d{5}$/),
      sourceNumber: trf.number,
      stateAr: 'مجدولة',
      departmentAr: 'خدمة العملاء',
    });
    expect(await audited('ops.visits', v._id, 'create')).toBeTruthy();
    expect((await notices(t.fahad, 'ops.visit.assigned')).map((n) => n.link)).toEqual([
      `/ops/visits/${v._id}`,
    ]);
    // Field staff: only their own work (OPS §7) — the assignee lists the visit, a colleague does not reach it; neither
    // opens the intake's request page (the desk's).
    expect(
      (await api(t.fahad).get('/ops/visits')).body.items.map(
        (x: { number: string; sourceNumber: string }) => [x.number, x.sourceNumber],
      ),
    ).toEqual([[v.number, trf.number]]);
    expect((await api(t.yousef).get('/ops/visits')).body.total).toBe(0);
    expect((await api(t.yousef).get(`/ops/visits/${v._id}`)).status).toBe(404);
    expect((await api(t.fahad).get(`/ops/requests/cs_transfer/${trf._id}`)).status).toBe(404);

    // The field employee executes the visit from his phone: confirm, start with the location, weights, finish.
    expect(
      (await api(t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'confirm' })).body.stateAr,
    ).toBe('تم تأكيدها');
    expect(
      (await api(t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'start', location: here })).body
        .stateAr,
    ).toBe('قيد التنفيذ');
    const weighed = { receivedAt: today(), lines: [{ materialCode: 'paper', weightKg: 120 }] };
    // Refused: Customer Service and another field employee never record Operations' weights.
    expect([403, 404]).toContain((await api(t.arwa).post(`/ops/visits/${v._id}/weights`, weighed)).status);
    expect((await api(t.yousef).post(`/ops/visits/${v._id}/weights`, weighed)).status).toBe(404);
    expect(
      (await api(t.arwa).post('/ops/weights', { ...weighed, sourceType: 'cs_transfer', sourceId: trf._id }))
        .status,
    ).toBe(403);
    expect((await api(t.fahad).post(`/ops/visits/${v._id}/weights`, weighed)).status).toBe(200);
    const finished = await api(t.fahad).post(`/ops/visits/${v._id}/actions`, {
      action: 'finish',
      location: here,
      notes: 'جُمعت المواد وأُبلغ مسؤول الجهة',
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    expect(finished.body.stateAr).toBe('تمت');
    // A transfer's result is the department's sentence, not the visit: the source is not completed behind its back (Q14).
    expect(finished.body.sourceNotice).toContain('تُسجل نتيجة المعالجة على الطلب المحال');
    expect((await api(t.arwa).get(`/cs/transfers/${trf._id}`)).body.state).toBe('in_progress');
    // «تحديث نتيجة الزيارة وإشعار القسم صاحب الطلب» [OPS §2.4]: the follow-up owner is told, on the transfer she may open.
    expect((await notices(t.arwa, 'ops.visit.completed')).map((n) => n.link)).toEqual([
      `/cs/transfers/${trf._id}`,
    ]);

    // ---- Step 8: the department records its result; Customer Service receives it -----------------------------------
    // Refused: Customer Service does not record the department's result; the department does not close.
    expect(
      (await api(t.arwa).post(`/cs/transfers/${trf._id}/actions`, { action: 'complete', result: 'x' }))
        .status,
    ).toBe(403);
    const draft = (await api(t.turki).get(`/ops/requests/cs_transfer/${trf._id}`)).body.source.extra
      .lastVisit;
    expect(draft).toMatchObject({ number: v.number, summary: expect.stringContaining('جُمعت المواد') });
    const done = await job(t.turki, {
      action: 'complete',
      values: { result: `${draft.summary} — جُمع ١٢٠ كجم ورق` },
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({
      number: trf.number,
      state: 'completed',
      stateAr: 'مكتمل',
      phase: 'completed',
    });
    expect((await api(t.turki).post(`/cs/transfers/${trf._id}/actions`, { action: 'close' })).status).toBe(
      403,
    );
    expect((await job(t.turki, { action: 'close', values: {} })).status).toBe(400);
    const back = await api(t.arwa).get(`/cs/transfers/${trf._id}`);
    expect(back.body).toMatchObject({
      state: 'completed',
      resultByName: u.turki.displayNameAr,
      result: expect.stringContaining('جُمع ١٢٠ كجم ورق'),
    });
    expect((await notices(t.arwa, 'cs.transfer.result')).map((n) => [n.link, n.bodyAr])).toEqual([
      [`/cs/transfers/${trf._id}`, expect.stringContaining('جُمع ١٢٠ كجم ورق')],
    ]);
    // The conversation comes back to the agent (step 8).
    expect((await api(t.arwa).get(`/cs/conversations/${conv._id}`)).body).toMatchObject({
      state: 'in_progress',
      transferredToCode: null,
    });

    // ---- Step 9: the agent informs the customer, closes the transfer, then the conversation with its rating ----------
    expect(
      (
        await api(t.arwa).post(`/cs/conversations/${conv._id}/messages`, {
          kind: 'outbound',
          body: 'تم الجمع اليوم، شكراً لصبركم',
        })
      ).status,
    ).toBe(201);
    // Refused: another agent does not close a transfer someone else follows.
    expect((await api(t.badr).post(`/cs/transfers/${trf._id}/actions`, { action: 'close' })).status).toBe(
      403,
    );
    const closed = await api(t.arwa).post(`/cs/transfers/${trf._id}/actions`, { action: 'close' });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({ state: 'closed', stateAr: 'مغلق', open: false, actions: [] });
    expect(closed.body.log.map((l: { type: string }) => l.type)).toEqual([
      'created',
      'taken',
      'start',
      'complete',
      'close',
    ]);
    // The department hears that its request was closed [CS §6.12 «إشعارات تلقائية عند … التحديث»].
    expect((await notices(t.turki, 'cs.transfer.updated')).map((n) => n.bodyAr)).toEqual([
      expect.stringContaining('مغلق'),
    ]);
    expect(await Outbox.exists({ type: 'cs.transfer.closed', aggregateId: trf._id })).toBeTruthy();
    // Operations' queue shows the record closed on the same number; it may not act any more.
    const after = (await api(t.turki).get('/ops/requests?source=cs_transfer')).body.items;
    expect(after).toEqual([
      expect.objectContaining({ number: trf.number, state: 'closed', stateAr: 'مغلق' }),
    ]);
    expect((await api(t.turki).get(`/ops/requests/cs_transfer/${trf._id}`)).body.actions).toEqual([]);

    // «نتيجة المعالجة» is required; the conversation is completed with it, then closed with the customer's rating.
    expect(
      (await api(t.arwa).post(`/cs/conversations/${conv._id}/actions`, { action: 'complete' })).status,
    ).toBe(400);
    const completed = await api(t.arwa).post(`/cs/conversations/${conv._id}/actions`, {
      action: 'complete',
      resolution: 'جُدول الجمع ونُفذ، وأُبلغ العميل بالنتيجة',
    });
    expect(completed.status, JSON.stringify(completed.body)).toBe(200);
    expect(completed.body).toMatchObject({
      state: 'completed',
      stateAr: 'مكتمل',
      resolution: 'جُدول الجمع ونُفذ، وأُبلغ العميل بالنتيجة',
    });
    const shut = await api(t.arwa).post(`/cs/conversations/${conv._id}/actions`, {
      action: 'close',
      rating: { score: 5, comment: 'خدمة سريعة' },
    });
    expect(shut.status, JSON.stringify(shut.body)).toBe(200);
    expect(shut.body).toMatchObject({
      state: 'closed',
      stateAr: 'مغلق',
      rating: { score: 5, comment: 'خدمة سريعة' },
    });
    expect(shut.body.transfers).toEqual([
      expect.objectContaining({ number: trf.number, stateAr: 'مغلق', toDepartmentAr: 'التشغيل' }),
    ]);
    // A closed conversation takes nothing more; a rating is the customer's word, recorded once.
    expect(
      (await api(t.arwa).post(`/cs/conversations/${conv._id}/messages`, { kind: 'outbound', body: 'x' }))
        .status,
    ).toBe(400);
    expect((await api(t.arwa).post(`/cs/conversations/${conv._id}/rating`, { score: 1 })).status).toBe(400);

    // ---- History: append-only logs on both sides, one audit row per write ----------------------------------------------
    const logTypes = shut.body.log.map((l: { type: string }) => l.type);
    expect(logTypes).toEqual([
      'created',
      'start',
      'message_outbound',
      'message_internal_note',
      'transfer',
      'transfer_result',
      'message_outbound',
      'complete',
      'close',
    ]);
    expect(await StageLog.countDocuments({ recordType: 'cs_transfer', recordId: trf._id })).toBe(3); // start, complete, close
    expect(await StageLog.countDocuments({ recordType: 'cs_conversation', recordId: conv._id })).toBe(5); // start, transfer, transfer_result, complete, close
    expect(await AuditLog.countDocuments({ resource: 'cs.transfers', resourceId: trf._id })).toBe(5); // create, take, start, complete, close
    const visitLog = (await api(t.turki).get(`/ops/visits/${v._id}`)).body.events.map(
      (e: { type: string }) => e.type,
    );
    expect(visitLog).toEqual(['created', 'confirm', 'start', 'weights', 'finish', 'source_notice']);
    // The weights the visit recorded stay in the one store on the transfer's number (OPS §2.4; DECISIONS §28 Q8).
    expect((await api(t.turki).get(`/ops/weights?sourceType=cs_transfer`)).body).toMatchObject({
      total: 1,
      totalKg: 120,
    });
    // FLW-14 [CS §6.3 «متابعة الكميات والأوزان المجمعة من كل جهة», §6.6; DECISIONS §27 Q3]: the agent answering the
    // customer reads the weights Operations collected for him in his file — they were missing (0 kg) before the fix.
    const custFile = await api(t.arwa).get(`/cs/customers/${customer.body._id}`);
    expect(custFile.status, JSON.stringify(custFile.body)).toBe(200);
    expect(custFile.body.data.weights).toMatchObject({
      totalKg: 120,
      rows: [
        expect.objectContaining({
          sourceLabel: trf.number,
          totalKg: 120,
          lines: [{ materialName: expect.any(String), weightKg: 120 }],
        }),
      ],
    });
  });

  it('a second target, «التسويق» (a department that receives by membership): its members hear and see it, a question goes back to CS and is answered, the result returns, CS closes [CS §6.7, §6.12]', async () => {
    const fx: OpsFx = await opsSetup();
    const { t } = fx;
    const hind = await makeUser('hind@eayni.local', [{ role: 'employee' }], {
      departmentId: fx.dept.marketing._id,
    });
    const th = await loginAs(hind.email);
    // A caller with no customer file yet: the transfer carries the name the caller gave.
    const conv = (
      await api(t.badr).post('/cs/conversations', {
        contact: { name: 'متصل تجريبي', phone: '0500000062' },
        channel: 'call',
        type: 'inquiry',
        subject: 'تعاون إعلامي',
        details: 'يسأل عن التعاون في حملة توعوية',
        priority: 'medium',
      })
    ).body;
    const sent = await api(t.badr).post(`/cs/conversations/${conv._id}/transfers`, {
      toDepartment: 'marketing',
      topic: 'التعاونات الإعلامية',
      priority: 'medium',
      description: 'جهة تطلب التعاون في حملة توعوية عن إعادة التدوير',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const trf = sent.body;
    expect(trf).toMatchObject({
      toDepartmentAr: 'التسويق',
      customerName: 'متصل تجريبي',
      customerNumber: null,
      state: 'new',
    });
    // Every member of Marketing hears of it and finds it in «الوارد من خدمة العملاء»; Operations' desk and Sales do not.
    for (const who of [t.lama, th]) {
      expect((await notices(who, 'cs.transfer.created')).map((n) => n.link)).toEqual([
        `/cs/transfers/${trf._id}`,
      ]);
      expect(
        (await api(who).get('/cs/transfers?view=incoming')).body.items.map(
          (i: { number: string }) => i.number,
        ),
      ).toEqual([trf.number]);
    }
    expect((await api(th).get('/cs/transfers/meta')).body).toMatchObject({
      receiving: 'marketing',
      receivingManager: false,
      routed: false,
    });
    expect(await notices(t.turki, 'cs.transfer.created')).toEqual([]);
    expect((await api(t.turki).get('/cs/transfers?view=incoming')).body.total).toBe(0);
    expect((await api(t.sami).get(`/cs/transfers/${trf._id}`)).status).toBe(404);
    // What the department reads: the transfer, never the caller's phone or the conversation (CS §6.6).
    const seen = (await api(th).get(`/cs/transfers/${trf._id}`)).body;
    expect(seen).toMatchObject({
      side: 'receiving',
      conversationId: null,
      customerId: null,
      can: { take: true, assign: false },
    });
    expect(JSON.stringify(seen)).not.toContain('0500000062');

    // A member takes it and needs information: the conversation comes back to the agent until she answers.
    expect(
      (await api(th).post(`/cs/transfers/${trf._id}/assign`, { assigneeUserId: String(hind._id) })).body
        .assigneeName,
    ).toBe(hind.displayNameAr);
    const asked = await api(th).post(`/cs/transfers/${trf._id}/actions`, {
      action: 'ask_cs',
      reason: 'ما اسم الجهة وموعد الحملة؟',
    });
    expect(asked.body).toMatchObject({
      state: 'awaiting_reply',
      stateAr: 'بانتظار رد',
      question: 'ما اسم الجهة وموعد الحملة؟',
    });
    expect((await api(t.badr).get(`/cs/conversations/${conv._id}`)).body.state).toBe('in_progress');
    expect((await notices(t.badr, 'cs.transfer.updated')).map((n) => n.bodyAr)).toEqual([
      expect.stringContaining('ما اسم الجهة'),
    ]);
    // Refused: the department does not answer for Customer Service; another agent does not answer for the follower.
    expect(
      (await api(th).post(`/cs/transfers/${trf._id}/actions`, { action: 'answer', reason: 'x' })).status,
    ).toBe(403);
    expect(
      (await api(t.arwa).post(`/cs/transfers/${trf._id}/actions`, { action: 'answer', reason: 'x' })).status,
    ).toBe(403);
    const answered = await api(t.badr).post(`/cs/transfers/${trf._id}/actions`, {
      action: 'answer',
      reason: 'جمعية تجريبية، الحملة الشهر القادم',
    });
    expect(answered.body).toMatchObject({
      state: 'in_progress',
      answer: 'جمعية تجريبية، الحملة الشهر القادم',
    });
    expect((await api(t.badr).get(`/cs/conversations/${conv._id}`)).body.state).toBe('transferred');
    expect((await notices(th, 'cs.transfer.updated')).map((n) => n.bodyAr)).toEqual([
      expect.stringContaining('جمعية تجريبية'),
    ]);

    // The result, then Customer Service closes (the manager may close for the follower) and finishes the conversation.
    const done = await api(th).post(`/cs/transfers/${trf._id}/actions`, {
      action: 'complete',
      result: 'سيتواصل فريق التسويق مع الجهة لترتيب الحملة',
    });
    expect(done.body).toMatchObject({ state: 'completed', resultByName: hind.displayNameAr });
    expect((await notices(t.badr, 'cs.transfer.result')).length).toBe(1);
    expect((await api(t.lama).post(`/cs/transfers/${trf._id}/actions`, { action: 'close' })).status).toBe(
      403,
    );
    const closed = await api(t.muneera).post(`/cs/transfers/${trf._id}/actions`, { action: 'close' });
    expect(closed.body).toMatchObject({ state: 'closed', stateAr: 'مغلق' });
    expect(closed.body.log.map((l: { type: string }) => l.type)).toEqual([
      'created',
      'taken',
      'ask_cs',
      'answer',
      'complete',
      'close',
    ]);
    expect((await api(th).get('/cs/transfers?view=incoming')).body.items).toEqual([
      expect.objectContaining({ number: trf.number, stateAr: 'مغلق', open: false }),
    ]);
    await api(t.badr).post(`/cs/conversations/${conv._id}/messages`, {
      kind: 'call',
      body: 'اتصلنا بالعميل وأبلغناه',
      call: { direction: 'outgoing', outcome: 'أُبلغ العميل' },
    });
    expect(
      (
        await api(t.badr).post(`/cs/conversations/${conv._id}/actions`, {
          action: 'complete',
          resolution: 'أُحيل إلى التسويق وأُبلغ العميل بالنتيجة',
        })
      ).body.state,
    ).toBe('completed');
    expect(
      (
        await api(t.badr).post(`/cs/conversations/${conv._id}/actions`, {
          action: 'close',
          rating: { score: 4 },
        })
      ).body,
    ).toMatchObject({ state: 'closed', rating: { score: 4 } });
    expect(await AuditLog.countDocuments({ resource: 'cs.transfers', resourceId: trf._id })).toBe(6); // create, take, ask_cs, answer, complete, close
  });

  it('FLW-14: the customer file lists the latest weights first and totals every row, not only the 50 it lists [CS §6.3, §6.6; DECISIONS §27 Q3]', async () => {
    const fx: OpsFx = await opsSetup();
    const { t, u } = fx;
    const trf = await transferToOps(fx);
    const v = (
      await api(t.turki).post(`/ops/requests/cs_transfer/${trf.id}/visits`, {
        type: 'collect',
        scheduledStart: inHours(1),
        assigneeUserIds: [String(u.fahad._id)],
      })
    ).body;
    await api(t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'start', location: here });
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${v._id}/weights`, {
          receivedAt: day(-3),
          lines: [{ materialCode: 'paper', weightKg: 20 }],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${v._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'paper', weightKg: 25 }],
        })
      ).status,
    ).toBe(200);
    // Fifty older rows of the same customer's transfers (a long-served customer), written straight to the store.
    await WeightReceipt.insertMany(
      Array.from({ length: 50 }, (_, i) => ({
        number: `WGT-2025-${String(90_000 + i)}`,
        receivedOn: `2025-01-${String((i % 28) + 1).padStart(2, '0')}`,
        period: '2025-01',
        sourceType: 'cs_transfer',
        sourceId: trf.id,
        sourceNumber: trf.number,
        customerId: trf.customerId,
        lines: [{ materialCode: 'paper', weightKg: 10 }],
        totalKg: 10,
        origin: 'ops_module',
        byUserId: u.fahad._id,
      })),
    );
    const weights = (await api(t.arwa).get(`/cs/customers/${trf.customerId}`)).body.data.weights;
    expect(weights.totalKg).toBe(20 + 25 + 50 * 10);
    expect(weights.rows).toHaveLength(50);
    expect(
      weights.rows.slice(0, 2).map((r: { receivedOn: string; totalKg: number }) => [r.receivedOn, r.totalKg]),
    ).toEqual([
      [today(), 25],
      [day(-3), 20],
    ]);
    const days = weights.rows.map((r: { receivedOn: string }) => r.receivedOn);
    expect(days).toEqual([...days].sort().reverse());
  });
});

describe('QA-f scenario 5 — a Sustainability initiative executed by Operations, its weights back to Sustainability [SUS §6.1, §6.2, §10, §11, §13; OPS §2.1, §2.4, §7]', () => {
  it('Sustainability staff register → the desk is told and schedules a visit → field staff upload photos and weights on the same record → «تم الإنجاز بنجاح», the weights in the store and the monthly totals, a certificate with no criterion set', async () => {
    const fx: OpsFx = await opsSetup();
    const { t, u } = fx;
    // A Sustainability employee (not the manager) registers the initiative [SUS §13 «قسم التنمية: إضافة المبادرات»].
    const nora = await makeUser('nora@eayni.local', [{ role: 'employee' }], {
      departmentId: fx.dept.sustainability._id,
    });
    const tn = await loginAs(nora.email);

    // ---- Step 1: registration [SUS §6.1, §6.2.1] -----------------------------------------------------------------------
    const entity = await api(tn).post('/sustainability/entities', {
      legalNameAr: 'جمعية تجريبية للسيناريو',
      sector: 'غير ربحي',
      region: 'الرياض',
      city: 'الرياض',
      contacts: [{ name: 'مسؤول تجريبي', mobile: '0500000083' }],
    });
    expect(entity.status, JSON.stringify(entity.body)).toBe(201);
    const doc = await upload(tn);
    // Refused: Operations does not register Sustainability's initiatives.
    const body = {
      nameAr: 'مبادرة جمع الملابس للسيناريو',
      entityId: entity.body._id,
      contact: { name: 'مسؤول تجريبي', mobile: '0500000083', altPhone: '0500000084' },
      location: 'حي تجريبي — مقر الجهة',
      locationUrl: 'https://maps.example.com/?q=24.7,46.7',
      region: 'الرياض',
      materialCodes: ['clothes'],
      vehicleRequested: true,
      visitDate: day(3),
      entityWorkingHours: '8 ص — 2 م',
      notes: 'المواد في المستودع الخلفي',
      attachmentIds: [doc],
    };
    expect((await api(t.turki).post('/sustainability/initiatives', body)).status).toBe(403);
    const created = await api(tn).post('/sustainability/initiatives', body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const ini = created.body;
    expect(ini).toMatchObject({
      number: expect.stringMatching(/^INI-\d{4}-\d{5}$/),
      state: 'ops_new',
      holder: 'ops',
      requesterName: nora.displayNameAr,
      entityName: 'جمعية تجريبية للسيناريو',
      receivedKg: 0,
    });
    expect(await audited('sustainability.initiatives', ini._id, 'create')).toBeTruthy();
    expect(
      await Outbox.exists({ type: 'sustainability.initiative.sent_to_operations', aggregateId: ini._id }),
    ).toBeTruthy();

    // ---- Step 2: Operations is told, and sees it in its intake on the same number [SUS §6.2.2; OPS §2.1] --------------
    for (const who of [t.turki, t.khalid])
      expect((await notices(who, 'sustainability.initiative.to_operations')).map((n) => n.bodyAr)).toEqual([
        expect.stringContaining(ini.number),
      ]);
    expect(await notices(t.fahad, 'sustainability.initiative.to_operations')).toEqual([]); // field staff are not the desk
    expect(await notices(tn, 'sustainability.initiative.to_operations')).toEqual([]); // the one who registered it
    const intake = await api(t.turki).get('/ops/requests?source=sus_initiative');
    expect(intake.body.items).toEqual([
      expect.objectContaining({
        number: ini.number,
        sourceType: 'sus_initiative',
        departmentAr: 'التنمية المستدامة والشراكات',
        state: 'ops_new',
        phase: 'new',
        beneficiaryName: 'جمعية تجريبية للسيناريو',
        region: 'الرياض',
      }),
    ]);
    expect(
      (await api(t.turki).get('/sustainability/initiatives?view=incoming')).body.items.map(
        (i: { number: string }) => i.number,
      ),
    ).toEqual([ini.number]);
    // The desk reads the request's data as Sustainability wrote it — no copy, no second number.
    const page = await api(t.turki).get(`/ops/requests/sus_initiative/${ini._id}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.number).toBe(ini.number);
    expect(page.body.source.attachmentIds).toEqual(expect.arrayContaining([doc]));
    expect((await api(t.turki).get(`/files/${doc}/url`)).status).toBe(200);

    // ---- Step 3: Operations sets the visit [SUS §6.2.3; OPS §2.4] ------------------------------------------------------
    // Refused: Sustainability never writes the visit date; field staff do not schedule.
    expect(
      (
        await api(tn).post(`/sustainability/initiatives/${ini._id}/actions`, {
          action: 'ops_schedule',
          scheduledAt: inHours(2),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(tn).post(`/ops/requests/sus_initiative/${ini._id}/visits`, {
          type: 'collect',
          scheduledStart: inHours(2),
          assigneeUserIds: [String(u.fahad._id)],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(t.fahad).post(`/ops/requests/sus_initiative/${ini._id}/visits`, {
          type: 'collect',
          scheduledStart: inHours(2),
          assigneeUserIds: [String(u.fahad._id)],
        })
      ).status,
    ).toBe(403);
    const start = inHours(2);
    const visit = await api(t.turki).post(`/ops/requests/sus_initiative/${ini._id}/visits`, {
      type: 'collect',
      scheduledStart: start,
      assigneeUserIds: [String(u.fahad._id)],
      final: true,
    });
    expect(visit.status, JSON.stringify(visit.body)).toBe(201);
    const v = visit.body;
    expect(v).toMatchObject({
      sourceNumber: ini.number,
      departmentAr: 'التنمية المستدامة والشراكات',
      stateAr: 'مجدولة',
    });
    expect(await audited('ops.visits', v._id, 'create')).toBeTruthy();
    // The initiative is «مجدول» on its own record, with the appointment, and Sustainability is told.
    const scheduled = (await api(tn).get(`/sustainability/initiatives/${ini._id}`)).body;
    expect(scheduled).toMatchObject({
      state: 'ops_scheduled',
      holder: 'ops',
      assigneeName: u.fahad.displayNameAr,
    });
    expect(new Date(scheduled.ops.scheduledAt).toISOString()).toBe(start);
    for (const who of [tn, t.reem])
      expect((await notices(who, 'sustainability.initiative.scheduled')).map((n) => n.link)).toEqual([
        `/sustainability/initiatives/${ini._id}`,
      ]);
    expect(await audited('sustainability.initiatives', ini._id, 'transition')).toBeTruthy();
    expect((await notices(t.fahad, 'ops.visit.assigned')).map((n) => n.link)).toEqual([
      `/ops/visits/${v._id}`,
    ]);
    // Field staff see only their own tasks (OPS §7).
    expect(
      (await api(t.fahad).get('/ops/visits')).body.items.map((x: { number: string }) => x.number),
    ).toEqual([v.number]);
    expect((await api(t.yousef).get('/ops/visits')).body.total).toBe(0);
    expect((await api(t.yousef).get(`/ops/visits/${v._id}`)).status).toBe(404);

    // ---- Step 4: after the pickup, Operations uploads the photos and the weights on the initiative itself -------------
    expect(
      (await api(t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'start', location: here })).body
        .stateAr,
    ).toBe('قيد التنفيذ');
    expect((await api(tn).get(`/sustainability/initiatives/${ini._id}`)).body.state).toBe('ops_in_progress');
    const before = await upload(t.fahad, 'before.jpg', 'image/jpeg');
    expect((await api(t.fahad).patch(`/ops/visits/${v._id}`, { photosBefore: [before] })).status).toBe(200);
    const bags = await upload(t.fahad, 'bags.jpg', 'image/jpeg');
    const weights = {
      receivedAt: today(),
      lines: [{ materialCode: 'clothes', weightKg: 340 }],
      photoAttachmentIds: [bags],
    };
    // Refused: Sustainability, Customer Service and another field employee never write Operations' weights [SUS §13].
    expect([403, 404]).toContain((await api(tn).post(`/ops/visits/${v._id}/weights`, weights)).status);
    expect(
      (
        await api(tn).post('/sustainability/receipts', {
          ...weights,
          sourceType: 'initiative',
          sourceId: ini._id,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(tn).post(`/sustainability/initiatives/${ini._id}/actions`, {
          action: 'ops_complete',
          receipt: weights,
        })
      ).status,
    ).toBe(403);
    expect(
      (await api(t.arwa).post('/ops/weights', { ...weights, sourceType: 'initiative', sourceId: ini._id }))
        .status,
    ).toBe(403);
    expect((await api(t.yousef).post(`/ops/visits/${v._id}/weights`, weights)).status).toBe(404);
    // A collection visit is not finished without its weights.
    expect(
      (await api(t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'finish', location: here })).status,
    ).toBe(400);
    expect((await api(t.fahad).post(`/ops/visits/${v._id}/weights`, weights)).status).toBe(200);
    const finished = await api(t.fahad).post(`/ops/visits/${v._id}/actions`, {
      action: 'finish',
      location: here,
      notes: 'استُلمت ٣٤ كيساً',
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    expect(finished.body).toMatchObject({ stateAr: 'تمت', sourceNotice: '' });

    // ---- Steps 5–6: the quantities reach Sustainability on its record; «تم الإنجاز بنجاح» -------------------------------
    const doneIni = (await api(tn).get(`/sustainability/initiatives/${ini._id}`)).body;
    expect(doneIni).toMatchObject({
      number: ini.number,
      state: 'done',
      stateAr: 'تم الإنجاز بنجاح',
      closed: true,
      receivedKg: 340,
    });
    expect(doneIni.receipts).toEqual([
      expect.objectContaining({
        totalKg: 340,
        lines: [expect.objectContaining({ materialCode: 'clothes', weightKg: 340 })],
      }),
    ]);
    expect(doneIni.ops.photoAttachmentIds).toEqual(expect.arrayContaining([bags]));
    expect(doneIni.log.map((l: { type: string }) => l.type)).toEqual(
      expect.arrayContaining(['created', 'ops_schedule', 'ops_start', 'ops_complete']),
    );
    expect(doneIni.log.map((l: { type: string }) => l.type)[0]).toBe('created');
    // Sustainability opens the documentation photo; another department does not.
    expect((await api(tn).get(`/files/${bags}/url`)).status).toBe(200);
    expect((await api(t.sami).get(`/files/${bags}/url`)).status).toBe(403);
    for (const who of [tn, t.reem])
      expect((await notices(who, 'sustainability.initiative.completed')).map((n) => n.bodyAr)).toEqual([
        expect.stringContaining('تم الإنجاز بنجاح'),
      ]);
    // The visit's photos and documents are read from the initiative's page (OPS-s).
    const visitsOf = await api(tn).get(`/ops/sources/sus_initiative/${ini._id}/visits`);
    expect(visitsOf.status, JSON.stringify(visitsOf.body)).toBe(200);
    expect(visitsOf.body.items).toEqual([expect.objectContaining({ number: v.number })]);

    // The one weights store [SUS §10; DECISIONS §28 Q8]: one row, read by Sustainability without re-entry, and the monthly
    // totals by material [SUS §11].
    const receipts = (await api(tn).get('/sustainability/receipts')).body;
    expect(receipts).toMatchObject({ total: 1, totalKg: 340 });
    const month = today().slice(0, 7);
    const byMonth = (await api(tn).get('/sustainability/weights/summary?groupBy=month')).body;
    expect(byMonth.items).toEqual([
      expect.objectContaining({
        key: month,
        kg: 340,
        byMaterial: [expect.objectContaining({ materialCode: 'clothes', kg: 340 })],
      }),
    ]);
    const byInitiative = (await api(tn).get('/sustainability/weights/summary?groupBy=initiative')).body;
    expect(byInitiative.items).toEqual([
      expect.objectContaining({ key: ini._id, kg: 340, label: expect.stringContaining(ini.number) }),
    ]);
    expect((await api(t.turki).get('/ops/weights?sourceType=initiative')).body).toMatchObject({
      total: 1,
      totalKg: 340,
    });
    // Impact = tons × factor [SUS §11]: no factor is shipped (DECISIONS §26 Q4), so the kilograms count and the value is empty.
    const impact = (await api(tn).get(`/sustainability/impact/summary?from=${month}&to=${month}`)).body;
    expect(impact.totalKg).toBe(340);
    for (const total of impact.totals)
      expect(total).toMatchObject({ value: null, missingMaterials: [expect.any(String)] });

    // «المالية: إشعارها بالعمليات المنفذة والأوزان» [OPS §4; DECISIONS §28 Q9]: told once, with the weight and no amount.
    expect((await notices(t.shahad, 'ops.finance.notice')).map((n) => n.bodyAr)).toEqual([
      expect.stringMatching(new RegExp(`${ini.number}.*340 كجم`)),
    ]);
    expect((await api(t.shahad).get(`/ops/finance/operations?number=${ini.number}`)).body.items).toEqual([
      expect.objectContaining({ number: ini.number }),
    ]);
    // «تظهر الكميات والإيرادات المرتبطة بالمبادرة لقسم التنمية» [SUS §6.2.5; DECISIONS §26 Q5]: Finance records the revenue,
    // its manager approves (never the one who entered it), Sustainability reads the approved figure and types none.
    const aziz = await makeUser('aziz@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], {
      departmentId: fx.dept.finance._id,
    });
    const ta = await loginAs(aziz.email);
    expect(
      (
        await api(tn).post(`/sustainability/initiatives/${ini._id}/revenue`, {
          amountHalalas: 51_000,
          basis: 'بيع الملابس المستلمة',
        })
      ).status,
    ).toBe(403);
    const entered = await api(t.shahad).post(`/sustainability/initiatives/${ini._id}/revenue`, {
      amountHalalas: 51_000,
      basis: 'بيع الملابس المستلمة وفق قائمة الأسعار',
    });
    expect(entered.status, JSON.stringify(entered.body)).toBe(201);
    expect((await api(tn).get(`/sustainability/initiatives/${ini._id}`)).body.revenue.current).toMatchObject({
      state: 'awaiting_approval',
      amountHalalas: null,
    });
    expect(
      (
        await api(t.shahad).post(`/sustainability/revenue/${entered.body._id}/decision`, {
          decision: 'approve',
        })
      ).status,
    ).toBe(403);
    expect(
      (await api(ta).post(`/sustainability/revenue/${entered.body._id}/decision`, { decision: 'approve' }))
        .body,
    ).toMatchObject({ state: 'approved' });
    expect((await api(tn).get(`/sustainability/initiatives/${ini._id}`)).body.revenue.current).toMatchObject({
      state: 'approved',
      amountHalalas: 51_000,
    });
    expect((await notices(tn, 'sustainability.revenue.approved')).length).toBe(1);

    // Operations' intake shows the same number completed; the executive reads it.
    expect((await api(t.turki).get('/ops/requests?source=sus_initiative')).body.items).toEqual([
      expect.objectContaining({ number: ini.number, state: 'done', phase: 'completed' }),
    ]);
    expect((await api(t.ceo).get(`/sustainability/initiatives/${ini._id}`)).body.state).toBe('done');

    // ---- Approved operational data is not edited by another department (OPS §7) -----------------------------------------
    expect(
      (await api(tn).patch(`/sustainability/initiatives/${ini._id}`, { region: 'الرياض', notes: 'x' }))
        .status,
    ).toBe(400);
    const row = receipts.items[0];
    expect(
      (
        await api(tn).post(`/sustainability/receipts/${row._id}/correct`, {
          receivedAt: today(),
          lines: [{ materialCode: 'clothes', weightKg: 300 }],
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(t.turki).post(`/ops/weights/${row._id}/correct`, {
          receivedAt: today(),
          lines: [{ materialCode: 'clothes', weightKg: 300 }],
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    expect((await api(t.fahad).post(`/ops/visits/${v._id}/weights`, weights)).status).toBe(400); // the visit is over
    expect([403, 404]).toContain((await api(tn).patch(`/ops/visits/${v._id}`, { notes: 'x' })).status);

    // ---- The certificate [SUS §6.2 متطلبات إضافية; DECISIONS §26 Q3]: no weight criterion is shipped -------------------
    const certs = (await api(t.reem).get('/sustainability/certificates')).body;
    expect(certs).toMatchObject({ criterionKg: null, can: { issue: true } });
    expect(certs.candidates).toEqual([
      expect.objectContaining({ initiativeId: ini._id, receivedKg: 340, meets: null }),
    ]);
    expect((await api(tn).get('/sustainability/certificates')).body.can.issue).toBe(false);
    expect((await api(tn).post('/sustainability/certificates', { initiativeId: ini._id })).status).toBe(403);
    const cert = await api(t.reem).post('/sustainability/certificates', { initiativeId: ini._id });
    expect(cert.status, JSON.stringify(cert.body)).toBe(201);
    expect(cert.body).toMatchObject({ initiativeNumber: ini.number, weightKg: 340, criterionKg: null });
    expect((await api(t.reem).post('/sustainability/certificates', { initiativeId: ini._id })).status).toBe(
      409,
    );
    const withCert = (await api(tn).get(`/sustainability/initiatives/${ini._id}`)).body;
    expect(withCert.certificate).toMatchObject({ _id: cert.body._id, weightKg: 340 });
    expect(withCert.log.find((l: { type: string }) => l.type === 'certificate_issued').note).toContain(
      'لم يُحدد شرط الوزن المعتمد',
    );
    expect((await notices(tn, 'sustainability.certificate.issued')).length).toBe(1);

    // ---- History and audit: every write left its row; the logs only grew -----------------------------------------------
    expect(
      await StageLog.countDocuments({ recordType: 'sustainability_initiative', recordId: ini._id }),
    ).toBe(3); // schedule, start, complete
    expect(
      await AuditLog.countDocuments({
        resource: 'sustainability.initiatives',
        resourceId: ini._id,
        action: 'transition',
      }),
    ).toBe(3);
    expect(
      await AuditLog.countDocuments({ resource: 'ops.visits', resourceId: v._id }),
    ).toBeGreaterThanOrEqual(3); // create, start, finish
    expect(
      await AuditLog.exists({ resource: 'ops.receipts', resourceId: row._id, action: 'create' }),
    ).toBeTruthy();
    expect(
      await AuditLog.exists({
        resource: 'sustainability.certificates',
        resourceId: cert.body._id,
        action: 'create',
      }),
    ).toBeTruthy();
    expect(withCert.log.length).toBeGreaterThan(doneIni.log.length);
    expect(withCert.log.slice(0, doneIni.log.length)).toEqual(doneIni.log);
  });

  it('FLW-11: the documentation photo taken on the visit completes the initiative; a last visit with no photo at all is refused at «إنهاء», never after — and the weights are entered once [SUS §6.2.4; DECISIONS §26 Q17, §28 Q8]', async () => {
    const fx: OpsFx = await opsSetup();
    const { t, u } = fx;
    const ini = await initiativeAtOps(fx);
    const v = (
      await api(t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
        type: 'collect',
        scheduledStart: inHours(1),
        assigneeUserIds: [String(u.fahad._id)],
        final: true,
      })
    ).body;
    expect(
      (await api(t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'start', location: here })).status,
    ).toBe(200);
    // The weights without a photo of their own.
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${v._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'clothes', weightKg: 100 }],
        })
      ).status,
    ).toBe(200);
    // No photo anywhere: refused while the employee is on site (before the fix the visit closed «تمت» and the initiative stayed «قيد التنفيذ»).
    const refused = await api(t.fahad).post(`/ops/visits/${v._id}/actions`, {
      action: 'finish',
      location: here,
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('صورة توثيقية');
    expect((await api(t.fahad).get(`/ops/visits/${v._id}`)).body.stateAr).toBe('قيد التنفيذ');
    // The photo goes in the visit's «بعد التنفيذ» field, as the phone screen offers — that is the documentation photo.
    const after = await upload(t.fahad, 'after.jpg', 'image/jpeg');
    expect((await api(t.fahad).patch(`/ops/visits/${v._id}`, { photosAfter: [after] })).status).toBe(200);
    const finished = await api(t.fahad).post(`/ops/visits/${v._id}/actions`, {
      action: 'finish',
      location: here,
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    // Before the fix: «لم يُستكمل الطلب تلقائياً: أرفق صورة توثيقية واحدة على الأقل», and the desk could only complete
    // it by typing the 100 kg again (200 kg counted).
    expect(finished.body).toMatchObject({ stateAr: 'تمت', sourceNotice: '' });
    const page = (await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body;
    expect(page).toMatchObject({ state: 'done', stateAr: 'تم الإنجاز بنجاح', receivedKg: 100 });
    expect(page.receipts).toHaveLength(1);
    expect((await api(t.reem).get('/sustainability/receipts')).body.totalKg).toBe(100);
    // The photo opens for Sustainability on the initiative's visits («صور الزيارة ومستنداتها»).
    const visits = (await api(t.reem).get(`/ops/sources/sus_initiative/${ini.id}/visits`)).body.items;
    expect(JSON.stringify(visits)).toContain(after);
    expect((await api(t.reem).get(`/files/${after}/url`)).status).toBe(200);
  });

  it('FLW-12: once Sustainability cancels the initiative (or Customer Service withdraws its transfer) the visit already scheduled records no weights on it [OPS §2.1, §7; SUS §10]', async () => {
    const fx: OpsFx = await opsSetup();
    const { t, u } = fx;
    const ini = await initiativeAtOps(fx);
    const v = (
      await api(t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
        type: 'collect',
        scheduledStart: inHours(3),
        assigneeUserIds: [String(u.fahad._id)],
        final: true,
      })
    ).body;
    const cancelled = await api(t.reem).post(`/sustainability/initiatives/${ini.id}/actions`, {
      action: 'cancel',
      reason: 'ألغت الجهة المبادرة',
    });
    expect(cancelled.body.state).toBe('cancelled');
    // The desk hears of it [SUS §13 «إشعارات تلقائية عند … تحديث حالتها»].
    expect((await notices(t.turki, 'sustainability.initiative.state_changed')).map((n) => n.bodyAr)).toEqual([
      expect.stringContaining('ألغت الجهة المبادرة'),
    ]);
    // The weights form already refused a cancelled initiative; the visit no longer records them either (before the fix:
    // 80 kg on a cancelled initiative, counted in Sustainability's totals).
    const lines = [{ materialCode: 'clothes', weightKg: 80 }];
    expect(
      (
        await api(t.turki).post('/ops/weights', {
          receivedAt: today(),
          lines,
          sourceType: 'initiative',
          sourceId: ini.id,
        })
      ).status,
    ).toBe(400);
    // QA owner FLW-13 (DECISIONS §50, `qa-owner-ops.test.ts`): the visit went with the initiative — it is not started and
    // takes no weights.
    expect(
      (await api(t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'start', location: here })).status,
    ).toBe(400);
    const w = await api(t.fahad).post(`/ops/visits/${v._id}/weights`, { receivedAt: today(), lines });
    expect(w.status).toBe(400);
    expect(w.body.error.message).toContain('الزيارة ملغاة');
    expect((await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body).toMatchObject({
      state: 'cancelled',
      receivedKg: 0,
    });
    expect((await api(t.reem).get('/sustainability/receipts')).body.totalKg).toBe(0);
    // The visit is cancelled with the initiative's reason, not left for the employee to close.
    expect((await api(t.fahad).get(`/ops/visits/${v._id}`)).body).toMatchObject({
      stateAr: 'ملغاة',
      reason: expect.stringContaining('ألغت الجهة المبادرة'),
    });

    // The same for a Customer Service transfer withdrawn after its visit started; a resend of the weights recorded before
    // the withdrawal is answered as a resend (no second row, no refusal), new weights are refused.
    const trf = await transferToOps(fx);
    const tv = (
      await api(t.turki).post(`/ops/requests/cs_transfer/${trf.id}/visits`, {
        type: 'collect',
        scheduledStart: inHours(4),
        assigneeUserIds: [String(u.fahad._id)],
      })
    ).body;
    const started = await api(t.fahad).post(`/ops/visits/${tv._id}/actions`, {
      action: 'start',
      location: here,
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const first = {
      receivedAt: today(),
      lines: [{ materialCode: 'paper', weightKg: 30 }],
      idempotencyKey: 'trf-weights-0001',
    };
    expect((await api(t.fahad).post(`/ops/visits/${tv._id}/weights`, first)).status).toBe(200);
    expect(
      (
        await api(t.arwa).post(`/cs/transfers/${trf.id}/actions`, {
          action: 'withdraw',
          reason: 'العميل ألغى الطلب',
        })
      ).body.state,
    ).toBe('closed');
    expect((await api(t.fahad).post(`/ops/visits/${tv._id}/weights`, first)).status).toBe(200);
    const refused = await api(t.fahad).post(`/ops/visits/${tv._id}/weights`, {
      receivedAt: today(),
      lines: [{ materialCode: 'paper', weightKg: 50 }],
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('الطلب مغلق');
    // QA owner FLW-13 (DECISIONS §50, «مؤقت»): a visit with weights on it is not cancelled with its transfer — its 30 kg stay
    // counted and the desk finishes it.
    expect((await api(t.turki).get(`/ops/visits/${tv._id}`)).body.state).toBe('in_progress');
    expect((await api(t.turki).get('/ops/weights?sourceType=cs_transfer')).body).toMatchObject({
      total: 1,
      totalKg: 30,
    });
  });

  it('FLW-12: a Sustainability request Operations rejected takes no visit and no weights until Sustainability sends it again [OPS §2.1; SUS §6.2]', async () => {
    const fx: OpsFx = await opsSetup();
    const { t, u } = fx;
    const ini = await initiativeAtOps(fx);
    const rejected = await api(t.turki).post(`/ops/requests/sus_initiative/${ini.id}/actions`, {
      action: 'ops_reject',
      reason: 'الموقع خارج نطاق الخدمة',
    });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body.state).toBe('ops_rejected');
    // Before the fix the visit was created, and the initiative was not scheduled by it (no «تحديد الموعد» from «مرفوض»).
    const visit = (token = t.turki) =>
      api(token).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
        type: 'collect',
        scheduledStart: inHours(2),
        assigneeUserIds: [String(u.fahad._id)],
        final: true,
      });
    const noVisit = await visit();
    expect(noVisit.status).toBe(400);
    expect(noVisit.body.error.message).toContain('الطلب مرفوض لدى التشغيل');
    // Sustainability sends it again: the desk schedules it as usual.
    expect(
      (await api(t.reem).post(`/sustainability/initiatives/${ini.id}/actions`, { action: 'resend' })).body
        .state,
    ).toBe('ops_new');
    const v = await visit();
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    expect((await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body.state).toBe('ops_scheduled');
    // A visit left on a rejected initiative (made before the fix) records no weights on it.
    expect(
      (await api(t.fahad).post(`/ops/visits/${v.body._id}/actions`, { action: 'start', location: here }))
        .status,
    ).toBe(200);
    await SusInitiative.updateOne({ _id: ini.id }, { $set: { state: 'ops_rejected' } });
    const w = await api(t.fahad).post(`/ops/visits/${v.body._id}/weights`, {
      receivedAt: today(),
      lines: [{ materialCode: 'clothes', weightKg: 40 }],
    });
    expect(w.status).toBe(400);
    expect(w.body.error.message).toContain('الطلب مرفوض لدى التشغيل');
    expect((await SusInitiative.findById(ini.id).lean())!.receivedKg ?? 0).toBe(0);
  });

  it('FLW-11: the card and the refusal name the photo; a refused send is recorded when corrected and resent with the same key [OPS §2.4; Q7; SUS §6.2.4]', async () => {
    const fx: OpsFx = await opsSetup();
    const { t, u } = fx;
    const ini = await initiativeAtOps(fx);
    const v = (
      await api(t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
        type: 'collect',
        scheduledStart: inHours(1),
        assigneeUserIds: [String(u.fahad._id)],
        final: true,
      })
    ).body;
    // The phone card and the finish dialog say what finishing needs, the photo included.
    expect(v.finishRuleAr).toBe('تسجيل الأوزان وصورة توثيقية واحدة على الأقل');
    expect((await api(t.fahad).get('/ops/visits')).body.items[0].finishRuleAr).toBe(
      'تسجيل الأوزان وصورة توثيقية واحدة على الأقل',
    );
    expect(
      (await api(t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'start', location: here })).status,
    ).toBe(200);
    // Weights refused, corrected and resent with the same key: recorded (before the fix the resend replayed the refusal's
    // key and answered 200 with nothing recorded).
    const wKey = 'ini-weights-0001';
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${v._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'unknown-material', weightKg: 70 }],
          idempotencyKey: wKey,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${v._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'clothes', weightKg: 70 }],
          idempotencyKey: wKey,
        })
      ).status,
    ).toBe(200);
    expect((await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body.receivedKg).toBe(70);
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${v._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'clothes', weightKg: 70 }],
          idempotencyKey: wKey,
        })
      ).status,
    ).toBe(200);
    expect((await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body.receivedKg).toBe(70); // the resend once
    // Finish refused for the photo, with where to add it; the photo added; the same key sent again really finishes.
    const fKey = 'ini-finish-0001';
    const refused = await api(t.fahad).post(`/ops/visits/${v._id}/actions`, {
      action: 'finish',
      location: here,
      idempotencyKey: fKey,
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe(
      'لإنهاء الزيارة: تسجيل الأوزان وصورة توثيقية واحدة على الأقل — أضف الصورة من «الصور والملاحظات» (صور قبل التنفيذ أو بعده) أو مع «تسجيل الأوزان»',
    );
    const before = await upload(t.fahad, 'before.jpg', 'image/jpeg');
    expect((await api(t.fahad).patch(`/ops/visits/${v._id}`, { photosBefore: [before] })).status).toBe(200);
    const finished = await api(t.fahad).post(`/ops/visits/${v._id}/actions`, {
      action: 'finish',
      location: here,
      idempotencyKey: fKey,
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    expect(finished.body).toMatchObject({ stateAr: 'تمت', sourceNotice: '', finishRuleAr: '' });
    expect((await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body).toMatchObject({
      state: 'done',
      receivedKg: 70,
    });
    // A resend of the finish after it was recorded answers with the visit as it is.
    const again = await api(t.fahad).post(`/ops/visits/${v._id}/actions`, {
      action: 'finish',
      location: here,
      idempotencyKey: fKey,
    });
    expect(again.status).toBe(200);
    expect(again.body.stateAr).toBe('تمت');
    expect(
      (await api(t.fahad).get(`/ops/visits/${v._id}`)).body.events.filter(
        (e: { type: string }) => e.type === 'finish',
      ),
    ).toHaveLength(1);
  });

  it('FLW-11: a photo taken on an earlier visit of the same initiative counts for its last visit and its completion [SUS §6.2.4; DECISIONS §26 Q17, §43 Q21]', async () => {
    const fx: OpsFx = await opsSetup();
    const { t, u } = fx;
    const ini = await initiativeAtOps(fx);
    const newVisit = (final: boolean, hours: number) =>
      api(t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
        type: 'collect',
        scheduledStart: inHours(hours),
        assigneeUserIds: [String(u.fahad._id)],
        final,
      });
    // The first pickup: the photo on the visit, the weights without one; not the last visit.
    const v1 = (await newVisit(false, 1)).body;
    expect(v1.finishRuleAr).toBe('تسجيل الأوزان');
    await api(t.fahad).post(`/ops/visits/${v1._id}/actions`, { action: 'start', location: here });
    const site = await upload(t.fahad, 'site.jpg', 'image/jpeg');
    expect((await api(t.fahad).patch(`/ops/visits/${v1._id}`, { photosBefore: [site] })).status).toBe(200);
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${v1._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'clothes', weightKg: 60 }],
        })
      ).status,
    ).toBe(200);
    expect(
      (await api(t.fahad).post(`/ops/visits/${v1._id}/actions`, { action: 'finish', location: here })).body
        .stateAr,
    ).toBe('تمت');
    // The last pickup has no photo of its own: the first visit's photo is the initiative's.
    const v2 = (await newVisit(true, 2)).body;
    await api(t.fahad).post(`/ops/visits/${v2._id}/actions`, { action: 'start', location: here });
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${v2._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'clothes', weightKg: 40 }],
        })
      ).status,
    ).toBe(200);
    const finished = await api(t.fahad).post(`/ops/visits/${v2._id}/actions`, {
      action: 'finish',
      location: here,
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    expect(finished.body).toMatchObject({ stateAr: 'تمت', sourceNotice: '' });
    expect((await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body).toMatchObject({
      state: 'done',
      receivedKg: 100,
    });
    expect((await api(t.reem).get('/sustainability/receipts')).body).toMatchObject({
      total: 2,
      totalKg: 100,
    });
  });
});
