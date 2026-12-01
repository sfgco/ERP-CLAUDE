import { describe, expect, it } from 'vitest';
import { upload } from '../../test/salesFixtures';
import { act, conversation, csApi as api, csSetup, day, say, transfer } from '../../test/csFixtures';
import { Notification } from '../../core/notifications/model';
import { Outbox as OutboxEvent } from '../../core/outbox/model';
import { StageLog } from '../../core/workflow/model';
import { Customer, Lead } from '../crm/model';
import { CsTransfer } from './model';
import { runTransferOverdueJob } from './transfers.service';

const move = (token: string, id: string, body: Record<string, unknown>) => api(token).post(`/cs/transfers/${id}/actions`, body);
const send = (token: string, conversationId: string, body: Record<string, unknown> = transfer()) => api(token).post(`/cs/conversations/${conversationId}/transfers`, body);

describe('Customer Service C2 — transfers to the departments [CS §6.7; DECISIONS §27 Q2, Q12]', () => {
  it('a transfer carries the thirteen data items, tells the receiving department, and the conversation becomes «محال لقسم آخر»', async () => {
    const fx = await csSetup();
    const customer = (await api(fx.t.arwa).post('/cs/customers', { kind: 'organization', nameAr: 'جهة تجريبية ١', phone: '0500000031' })).body;
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ customerId: customer._id, contact: undefined, type: 'complaint', subject: 'تأخر الجمع' }))).body;
    await say(fx.t.arwa, c._id, { kind: 'internal_note', body: 'ملاحظة داخلية لا يراها القسم المستلم' });
    const file = await upload(fx.t.arwa);
    // Validation: the department is one of the six, the topic is from its list, the target date is not in the past.
    expect((await send(fx.t.arwa, c._id, transfer({ toDepartment: 'hr' }))).status).toBe(400);
    expect((await send(fx.t.arwa, c._id, transfer({ topic: 'موضوع غير معروف' }))).status).toBe(400);
    expect((await send(fx.t.arwa, c._id, transfer({ targetDate: day(-1) }))).status).toBe(400);
    expect((await send(fx.t.arwa, c._id, transfer({ priority: 'urgent' }))).status).toBe(400);
    expect((await send(fx.t.arwa, c._id, transfer({ description: '' }))).status).toBe(400);
    expect((await send(fx.t.arwa, c._id, transfer({ followUpUserId: String(fx.u.badr._id) }))).status).toBe(403);
    const made = await send(fx.t.arwa, c._id, transfer({ targetDate: day(2), attachmentIds: [file] }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const t = made.body;
    expect(t.number).toMatch(/^TRF-\d{4}-\d{5}$/);
    expect(t).toMatchObject({
      customerName: 'جهة تجريبية ١',
      customerNumber: customer.number,
      fromDepartmentAr: 'خدمة العملاء',
      toDepartmentCode: 'ops',
      toDepartmentAr: 'التشغيل',
      topic: 'تأخر الجمع',
      importanceAr: 'عالٍ',
      followUpName: fx.u.arwa.displayNameAr,
      targetDate: day(2),
      state: 'new',
      stateAr: 'جديد',
      result: '',
      conversationNumber: c.number,
      side: 'cs',
    });
    expect(t.transferredAt).toBeTruthy();
    const after = (await api(fx.t.arwa).get(`/cs/conversations/${c._id}`)).body;
    expect(after).toMatchObject({ state: 'transferred', stateAr: 'محال لقسم آخر', transferredToCode: 'ops' });
    expect(after.transfers).toEqual([expect.objectContaining({ number: t.number, toDepartmentAr: 'التشغيل', stateAr: 'جديد' })]);
    // One transfer at a time is with a department.
    expect((await send(fx.t.arwa, c._id)).status).toBe(400);
    // «إشعار القسم المستلم بوجود طلب جديد»: every member of Operations, nobody else.
    for (const who of [fx.u.khalid, fx.u.turki]) expect(await Notification.exists({ userId: who._id, type: 'cs.transfer.created' })).toBeTruthy();
    for (const who of [fx.u.saleh, fx.u.arwa]) expect(await Notification.exists({ userId: who._id, type: 'cs.transfer.created' })).toBeFalsy();
    expect(await OutboxEvent.exists({ type: 'cs.transfer.created', 'payload.toDepartment': 'ops' })).toBeTruthy();
  });

  it('the receiving department sees only its own transfers and nothing of the conversation; it may not close; Customer Service may not record the result', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ type: 'complaint' }))).body;
    await say(fx.t.arwa, c._id, { kind: 'internal_note', body: 'ملاحظة داخلية سرية' });
    const t = (await send(fx.t.arwa, c._id)).body;
    // Operations: its queue, the transfer, and a DTO without the conversation.
    const queue = await api(fx.t.turki).get('/cs/transfers?view=incoming');
    expect(queue.body.items.map((i: { number: string }) => i.number)).toEqual([t.number]);
    const seen = await api(fx.t.turki).get(`/cs/transfers/${t._id}`);
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({ side: 'receiving', conversationId: null, conversationNumber: null, customerId: null, customerName: 'عميل تجريبي ١', can: { take: true, assign: false, follow: false } });
    expect(JSON.stringify(seen.body)).not.toContain('ملاحظة داخلية سرية');
    expect(JSON.stringify(seen.body)).not.toContain('0500000011');
    expect((await api(fx.t.turki).get(`/cs/conversations/${c._id}`)).status).toBe(403);
    expect((await api(fx.t.turki).get('/cs/transfers')).status).toBe(403); // the Customer Service list
    // Other departments: nothing. HR is not a receiving department at all.
    expect((await api(fx.t.sami).get('/cs/transfers?view=incoming')).body.total).toBe(0);
    expect((await api(fx.t.sami).get(`/cs/transfers/${t._id}`)).status).toBe(404);
    expect((await api(fx.t.omar).get('/cs/transfers?view=incoming')).status).toBe(403);
    expect((await api(fx.t.omar).get(`/cs/transfers/${t._id}`)).status).toBe(404);
    expect((await api(fx.t.turki).get('/cs/transfers/meta')).body).toMatchObject({ cs: false, receiving: 'ops', canTransfer: false });
    // §6.12: the department updates the state and adds the result — it never closes, withdraws or transfers.
    for (const action of ['close', 'withdraw', 'send_back', 'answer']) expect((await move(fx.t.turki, t._id, { action, reason: 'x' })).status, action).toBe(403);
    expect((await send(fx.t.turki, c._id)).status).toBe(403);
    // Customer Service never records the department's result or its state.
    for (const action of ['start', 'complete', 'return_misrouted', 'ask_cs']) expect((await move(fx.t.arwa, t._id, { action, reason: 'x', ...(action === 'complete' ? { result: 'x' } : {}) })).status, action).toBe(403);
    // Another agent sees the transfer but the follow-up is arwa's; the manager may act; the executive only reads.
    expect((await api(fx.t.badr).get(`/cs/transfers/${t._id}`)).body.can.follow).toBe(false);
    expect((await move(fx.t.badr, t._id, { action: 'withdraw', reason: 'x' })).status).toBe(403);
    expect((await api(fx.t.ceo).get(`/cs/transfers/${t._id}`)).status).toBe(200);
    expect((await move(fx.t.ceo, t._id, { action: 'withdraw', reason: 'x' })).status).toBe(403);
  });

  it('the whole route: take, ask Customer Service, answer, result, send back, result again, close — each step in the logs and told to the other side', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ type: 'complaint' }))).body;
    const t = (await send(fx.t.arwa, c._id)).body;
    const conv = async () => (await api(fx.t.arwa).get(`/cs/conversations/${c._id}`)).body.state;
    // A member takes it; the manager reassigns; a member cannot take what a colleague holds.
    expect((await api(fx.t.turki).post(`/cs/transfers/${t._id}/assign`, { assigneeUserId: String(fx.u.khalid._id) })).status).toBe(403);
    expect((await api(fx.t.turki).post(`/cs/transfers/${t._id}/assign`, { assigneeUserId: String(fx.u.turki._id) })).body.assigneeName).toBe(fx.u.turki.displayNameAr);
    expect((await api(fx.t.khalid).post(`/cs/transfers/${t._id}/assign`, { assigneeUserId: String(fx.u.sami._id) })).status).toBe(400);
    expect((await api(fx.t.arwa).post(`/cs/transfers/${t._id}/assign`, { assigneeUserId: String(fx.u.turki._id) })).status).toBe(403);
    expect((await api(fx.t.khalid).get('/cs/transfers/staff')).body.items.map((s: { fullNameAr: string }) => s.fullNameAr).sort()).toEqual([fx.u.khalid.displayNameAr, fx.u.turki.displayNameAr].sort());
    expect((await move(fx.t.turki, t._id, { action: 'start' })).body.stateAr).toBe('قيد المعالجة');
    // The department needs information: the conversation comes back to the agent until she answers.
    expect((await move(fx.t.turki, t._id, { action: 'ask_cs' })).status).toBe(400);
    expect((await move(fx.t.turki, t._id, { action: 'ask_cs', reason: 'ما عنوان الموقع بالتحديد؟' })).body).toMatchObject({ stateAr: 'بانتظار رد', question: 'ما عنوان الموقع بالتحديد؟' });
    expect(await conv()).toBe('in_progress');
    expect(await Notification.exists({ userId: fx.u.arwa._id, type: 'cs.transfer.updated' })).toBeTruthy();
    expect((await move(fx.t.arwa, t._id, { action: 'answer' })).status).toBe(400);
    expect((await move(fx.t.arwa, t._id, { action: 'answer', reason: 'حي تجريبي، شارع ٥' })).body).toMatchObject({ state: 'in_progress', answer: 'حي تجريبي، شارع ٥' });
    expect(await conv()).toBe('transferred');
    // «نتيجة المعالجة» is required.
    expect((await move(fx.t.turki, t._id, { action: 'complete' })).status).toBe(400);
    const file = await upload(fx.t.turki);
    const done = await move(fx.t.turki, t._id, { action: 'complete', result: 'جُدول الجمع ليوم الأحد', attachmentIds: [file] });
    expect(done.body).toMatchObject({ state: 'completed', stateAr: 'مكتمل', result: 'جُدول الجمع ليوم الأحد', resultByName: fx.u.turki.displayNameAr, resultAttachmentIds: [file], actions: [] });
    expect(await conv()).toBe('in_progress');
    expect(await Notification.exists({ userId: fx.u.arwa._id, type: 'cs.transfer.result' })).toBeTruthy();
    // The file of the result opens for both sides and for nobody else.
    expect((await api(fx.t.arwa).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.sami).get(`/files/${file}/url`)).status).toBe(403);
    // The result does not answer the customer: back to the department with a reason.
    expect((await move(fx.t.arwa, t._id, { action: 'send_back' })).status).toBe(400);
    expect((await move(fx.t.arwa, t._id, { action: 'send_back', reason: 'العميل يطلب موعداً قبل الأحد' })).body).toMatchObject({ state: 'in_progress', result: '' });
    expect(await conv()).toBe('transferred');
    expect(await Notification.exists({ userId: fx.u.turki._id, type: 'cs.transfer.sent_back' })).toBeTruthy();
    await move(fx.t.turki, t._id, { action: 'complete', result: 'قُدّم الموعد إلى الخميس' });
    // Only Customer Service closes (step 9); a closed transfer is final.
    expect((await move(fx.t.turki, t._id, { action: 'close' })).status).toBe(403);
    const closed = await move(fx.t.muneera, t._id, { action: 'close' });
    expect(closed.body).toMatchObject({ state: 'closed', stateAr: 'مغلق', open: false, actions: [] });
    expect((await move(fx.t.arwa, t._id, { action: 'send_back', reason: 'x' })).status).toBe(400);
    expect(await StageLog.countDocuments({ recordType: 'cs_transfer', recordId: t._id })).toBe(7);
    expect(closed.body.log.map((l: { type: string }) => l.type)).toEqual(['created', 'taken', 'start', 'ask_cs', 'answer', 'complete', 'send_back', 'complete', 'close']);
    for (const type of ['cs.transfer.result_recorded', 'cs.transfer.updated', 'cs.transfer.closed']) expect(await OutboxEvent.exists({ type })).toBeTruthy();
    // The agent informs the customer and finishes the conversation; a new transfer is possible on a later one only while open.
    await act(fx.t.arwa, c._id, { action: 'complete', resolution: 'أُبلغ العميل بالموعد الجديد' });
    expect((await send(fx.t.arwa, c._id)).status).toBe(400);
  });

  it('a wrong department returns the transfer; it counts against «من أول مرة» and Customer Service sends a new one to the right department [CS §6.11; Q15]', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ subject: 'استفسار عن فاتورة' }))).body;
    const first = (await send(fx.t.arwa, c._id)).body;
    expect((await move(fx.t.khalid, first._id, { action: 'return_misrouted' })).status).toBe(400);
    const back = await move(fx.t.khalid, first._id, { action: 'return_misrouted', reason: 'الطلب يخص المالية' });
    expect(back.body).toMatchObject({ state: 'returned', stateAr: 'معاد إلى خدمة العملاء', misrouted: true, misroutedInfo: { reason: 'الطلب يخص المالية', by: 'department' } });
    for (const who of [fx.u.arwa, fx.u.muneera]) expect(await Notification.exists({ userId: who._id, type: 'cs.transfer.returned' })).toBeTruthy();
    expect((await api(fx.t.arwa).get(`/cs/conversations/${c._id}`)).body.state).toBe('in_progress');
    // The returned one no longer blocks a new transfer; the agent closes it by withdrawing.
    const second = await send(fx.t.arwa, c._id, transfer({ toDepartment: 'finance', topic: 'الفواتير', priority: 'medium' }));
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect((await move(fx.t.arwa, first._id, { action: 'withdraw', reason: 'أُحيل إلى المالية' })).body).toMatchObject({ state: 'closed', withdrawn: true, misrouted: true });
    expect((await api(fx.t.arwa).get(`/cs/conversations/${c._id}`)).body).toMatchObject({ state: 'transferred', transferredToCode: 'finance' });
    expect((await api(fx.t.shahad).get('/cs/transfers?view=incoming')).body.total).toBe(1);
    // Customer Service notices the mistake itself: withdrawn as misrouted counts too.
    expect((await move(fx.t.arwa, second.body._id, { action: 'withdraw', reason: 'يخص المبيعات', misrouted: true })).body).toMatchObject({ state: 'closed', misrouted: true, misroutedInfo: { by: 'cs' } });
    expect((await api(fx.t.muneera).get('/cs/transfers?misrouted=true')).body.total).toBe(2);
    expect((await api(fx.t.muneera).get('/cs/transfers?open=true')).body.total).toBe(0);
    expect(await OutboxEvent.exists({ type: 'cs.transfer.returned' })).toBeTruthy();
    // Sales members now have an empty queue but may open it; the list of departments and topics is the spec's.
    const meta = (await api(fx.t.arwa).get('/cs/transfers/meta')).body;
    expect(meta.departments.map((d: { nameAr: string }) => d.nameAr)).toEqual(['المبيعات', 'التنمية المستدامة والشراكات', 'التشغيل', 'المالية', 'التقنية', 'التسويق']);
    expect(meta.departments[3].topics).toEqual(['الفواتير', 'المدفوعات', 'المبالغ المستحقة']);
  });

  it('past its target date a transfer is told once to the follow-up owner and both managers; without a target date nothing is ever late', async () => {
    const fx = await csSetup();
    const a = (await api(fx.t.arwa).post('/cs/conversations', conversation())).body;
    const b = (await api(fx.t.arwa).post('/cs/conversations', conversation({ subject: 'طلب آخر' }))).body;
    const dated = (await send(fx.t.arwa, a._id, transfer({ targetDate: day(1) }))).body;
    const open = (await send(fx.t.arwa, b._id)).body;
    expect(open.targetDate).toBeNull();
    expect(await runTransferOverdueJob()).toEqual({ overdue: 0 });
    // Three days later.
    const later = new Date(Date.now() + 3 * 86_400_000);
    expect(await runTransferOverdueJob(later)).toEqual({ overdue: 1 });
    expect(await runTransferOverdueJob(later)).toEqual({ overdue: 0 });
    for (const who of [fx.u.arwa, fx.u.muneera, fx.u.khalid]) expect(await Notification.countDocuments({ userId: who._id, type: 'cs.transfer.overdue' })).toBe(1);
    expect(await Notification.exists({ userId: fx.u.turki._id, type: 'cs.transfer.overdue' })).toBeFalsy();
    expect((await CsTransfer.findById(open._id).lean())!.overdueNotifiedAt).toBeFalsy();
    await CsTransfer.updateOne({ _id: dated._id }, { $set: { targetDate: day(-2) } });
    expect((await api(fx.t.muneera).get('/cs/transfers?overdue=true')).body.items.map((i: { number: string; overdue: boolean }) => [i.number, i.overdue])).toEqual([[dated.number, true]]);
    expect((await api(fx.t.khalid).get('/cs/transfers?view=incoming&overdue=true')).body.total).toBe(1);
  });
});

describe('Customer Service C2 — leads from a conversation [CS §6.8; DECISIONS §27 Q9, Q10]', () => {
  const lead = (extra: Record<string, unknown> = {}) => ({ targetDepartment: 'sales', customerName: 'شركة تجريبية ٢', contactName: 'مسؤول تجريبي', phone: '0500000032', region: 'الرياض', city: 'الرياض', entityType: 'شركة', interest: 'عقد فرز دوري', notes: 'يطلب عرض سعر', ...extra });

  it('the lead is the CRM record with the §6.8 fields and the conversation on it; Sales is told; Customer Service follows state and outcome', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ channel: 'social', platform: 'Instagram', type: 'lead', subject: 'استفسار عن عقد فرز' }))).body;
    const post = (token: string, body: Record<string, unknown>) => api(token).post(`/cs/conversations/${c._id}/lead`, body);
    expect((await post(fx.t.arwa, lead({ entityType: 'نوع غير معروف' }))).status).toBe(400);
    expect((await post(fx.t.arwa, lead({ targetDepartment: 'ops' }))).status).toBe(400);
    expect((await post(fx.t.badr, lead())).status).toBe(403); // arwa holds the conversation
    expect((await post(fx.t.sami, lead())).status).toBe(403);
    const made = await post(fx.t.arwa, lead());
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ customerName: 'شركة تجريبية ٢', entityType: 'شركة', region: 'الرياض', city: 'الرياض', interest: 'عقد فرز دوري', channel: 'منصة اجتماعية — Instagram', targetDepartment: 'sales', state: 'new', conversationNumber: c.number, converted: false });
    expect(made.body.number).toMatch(/^LED-/);
    expect((await post(fx.t.arwa, lead())).status).toBe(409);
    const stored = await Lead.findById(made.body._id).lean();
    expect(stored).toMatchObject({ entityType: 'شركة', region: 'الرياض', conversationNumber: c.number });
    expect(String(stored!.referredByDepartmentId)).toBe(String(fx.dept.cs._id));
    expect(await Notification.exists({ userId: fx.u.saleh._id, type: 'crm.lead.referred' })).toBeTruthy();
    const page = (await api(fx.t.arwa).get(`/cs/conversations/${c._id}`)).body;
    expect(page.lead).toMatchObject({ number: made.body.number, state: 'new' });
    expect(page.log.map((l: { type: string }) => l.type)).toContain('lead_referred');
    // Sales assigns and records the outcome with its own screens; Customer Service sees it.
    expect((await api(fx.t.saleh).post(`/crm/leads/${made.body._id}/assign`, { assigneeUserId: String(fx.u.sami._id) })).status).toBe(200);
    expect((await api(fx.t.sami).post(`/crm/leads/${made.body._id}/state`, { state: 'opportunity', outcome: 'طُلب عرض سعر' })).status).toBe(200);
    const mine = await api(fx.t.arwa).get('/cs/leads');
    expect(mine.body.items).toEqual([expect.objectContaining({ number: made.body.number, state: 'opportunity', outcome: 'طُلب عرض سعر', assigneeName: fx.u.sami.displayNameAr, converted: true })]);
    // An agent sees his own referrals; the manager and the executive the department's.
    expect((await api(fx.t.badr).get('/cs/leads')).body.total).toBe(0);
    expect((await api(fx.t.muneera).get('/cs/leads')).body.total).toBe(1);
    expect((await api(fx.t.muneera).get('/cs/leads?converted=true&target=sales')).body.total).toBe(1);
    expect((await api(fx.t.muneera).get('/cs/leads?target=sustainability')).body.total).toBe(0);
    expect((await api(fx.t.ceo).get('/cs/leads')).body.total).toBe(1);
    expect((await api(fx.t.sami).get('/cs/leads')).status).toBe(403);
  });

  it('a lead for «التنمية» reaches its manager; a lead on a file Customer Service opened hands the file to Sales when it is converted (Q9)', async () => {
    const fx = await csSetup();
    const c1 = (await api(fx.t.arwa).post('/cs/conversations', conversation({ type: 'lead', subject: 'جمعية تطلب شراكة' }))).body;
    const partner = await api(fx.t.arwa).post(`/cs/conversations/${c1._id}/lead`, lead({ targetDepartment: 'sustainability', customerName: 'جمعية تجريبية ٣', entityType: 'جمعية', interest: 'مبادرة جمع ملابس' }));
    expect(partner.status, JSON.stringify(partner.body)).toBe(201);
    expect(await Notification.exists({ userId: fx.u.reem._id, type: 'crm.lead.referred' })).toBeTruthy();
    expect((await api(fx.t.reem).get('/sustainability/leads')).body.items.map((l: { number: string }) => l.number)).toEqual([partner.body.number]);
    // A file opened by Customer Service, then a lead about it.
    const file = (await api(fx.t.arwa).post('/cs/customers', { kind: 'organization', nameAr: 'مؤسسة تجريبية ٤', phone: '0500000034' })).body;
    const c2 = (await api(fx.t.arwa).post('/cs/conversations', conversation({ customerId: file._id, contact: undefined, type: 'lead', subject: 'طلب تأجير حاويات' }))).body;
    const made = (await api(fx.t.arwa).post(`/cs/conversations/${c2._id}/lead`, lead({ customerName: 'مؤسسة تجريبية ٤', phone: '0500000034', entityType: 'مؤسسة', interest: 'تأجير حاويات' }))).body;
    expect((await api(fx.t.sami).get(`/crm/customers/${file._id}`)).status).toBe(404); // still a Customer Service file
    await api(fx.t.saleh).post(`/crm/leads/${made._id}/assign`, { assigneeUserId: String(fx.u.sami._id) });
    const converted = await api(fx.t.sami).post(`/crm/leads/${made._id}/convert`, { createOpportunity: false });
    expect(converted.status, JSON.stringify(converted.body)).toBe(200);
    expect(converted.body.customerId).toBe(file._id);
    // No second file: the one Customer Service opened now belongs to Sales, with its history.
    expect(await Customer.countDocuments({ nameAr: 'مؤسسة تجريبية ٤' })).toBe(1);
    const moved = await Customer.findById(file._id).lean();
    expect(String(moved!.departmentId)).toBe(String(fx.dept.sales._id));
    expect(String(moved!.ownerUserId)).toBe(String(fx.u.sami._id));
    expect((await api(fx.t.sami).get(`/crm/customers/${file._id}`)).status).toBe(200);
    expect((await api(fx.t.arwa).get('/cs/leads?converted=true')).body.items[0]).toMatchObject({ number: made.number, state: 'converted' });
    // Customer Service still opens the file and its conversations.
    expect((await api(fx.t.arwa).get(`/cs/customers/${file._id}`)).body.counts.conversations).toBe(1);
  });
});
