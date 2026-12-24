import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { StageLog } from '../../core/workflow/model';
import { SalesRequestAction } from '../sales/requests.model';
import { day, deptAct, inboxAct, prcApi as api, prcSetup, requestBody, salesAtProcurement, sentRequest, ticketAtProcurement, upload } from '../../test/prcFixtures';
import { PrcCase, PrcEvent, PrcRequest } from './model';

const paths = (res: { body: { error?: { details?: { path: string }[] } } }) => (res.body.error?.details ?? []).map((d) => d.path).sort();

describe('Procurement P1 — roles and the department side of «طلب الشراء» [PRC §2, §9; EP §9.1; DECISIONS §31 Q2–Q4]', () => {
  it('the meta tells each person what he is: Procurement by membership, the department manager raises and sends, the delegate prepares, an employee nothing', async () => {
    const fx = await prcSetup();
    const meta = async (token: string) => (await api(token).get('/procurement/meta')).body;
    expect(await meta(fx.t.nasser)).toMatchObject({ staff: true, manager: true, reader: true, canRaise: true, canSend: true });
    expect(await meta(fx.t.talal)).toMatchObject({ staff: true, manager: false, reader: true, canRaise: false });
    expect(await meta(fx.t.khalid)).toMatchObject({ staff: false, reader: false, canRaise: true, canSend: true, departments: [{ nameAr: 'التشغيل', manager: true }] });
    expect(await meta(fx.t.turki)).toMatchObject({ staff: false, canRaise: true, canSend: false, departments: [{ nameAr: 'التشغيل', manager: false }] });
    expect(await meta(fx.t.omar)).toMatchObject({ staff: false, reader: false, canRaise: false, canSend: false, departments: [] });
    expect(await meta(fx.t.ceo)).toMatchObject({ staff: false, executive: true, reader: true, canRaise: false });
    expect(await meta(fx.t.admin)).toMatchObject({ staff: false, reader: false, canRaise: false });
    // «نوع الطلب»: the six of PRC §2; priorities the three of the spec.
    expect((await meta(fx.t.khalid)).types.map((x: { nameAr: string }) => x.nameAr)).toEqual(['أجهزة', 'أدوات', 'مواد تشغيلية', 'خدمات', 'صيانة', 'أخرى']);
    expect((await meta(fx.t.khalid)).priorities.map((x: { labelAr: string }) => x.labelAr)).toEqual(['عاجل', 'متوسط', 'منخفض']);
    // The people a buyer is chosen from: the department's members.
    expect((await meta(fx.t.nasser)).people.map((p: { fullNameAr: string }) => p.fullNameAr).sort()).toEqual(['nasser', 'salem', 'talal']);
  });

  it('every field is validated; a draft keeps what is missing and «إرسال» names it', async () => {
    const fx = await prcSetup();
    const post = (body: Record<string, unknown>) => api(fx.t.khalid).post('/procurement/requests', body);
    expect(paths(await post(requestBody({ items: [{ description: 'ورق', quantity: 0, unit: 'كرتون' }] })))).toEqual(['items.0.quantity']);
    expect(paths(await post(requestBody({ items: [{ description: 'و', quantity: 2, unit: '' }] })))).toEqual(['items.0.description', 'items.0.unit']);
    expect(paths(await post(requestBody({ items: [{ description: 'ورق تغليف', quantity: 'عشرة', unit: 'كرتون' }] })))).toEqual(['items.0.quantity']);
    expect(paths(await post(requestBody({ neededBy: '10/12/2026' })))).toEqual(['neededBy']);
    expect(paths(await post(requestBody({ priority: 'high' })))).toEqual(['priority']);
    expect(paths(await post(requestBody({ estimatedBudgetHalalas: -1 })))).toEqual(['estimatedBudgetHalalas']);
    expect(paths(await post(requestBody({ estimatedBudgetHalalas: 10.5 })))).toEqual(['estimatedBudgetHalalas']);
    expect(paths(await post(requestBody({ items: Array.from({ length: 51 }, () => ({ description: 'سطر', quantity: 1, unit: 'قطعة' })) })))).toEqual(['items']);
    expect((await post(requestBody({ supplierId: 'x' }))).status).toBe(400); // strict: no unknown field
    expect(paths(await post(requestBody({ typeCode: 'furniture' })))).toEqual(['typeCode']);
    // An empty draft is allowed; sending it names every missing field.
    const empty = await post({});
    expect(empty.status).toBe(201);
    expect(empty.body).toMatchObject({ state: 'draft', stateAr: 'مسودة', side: 'manager' });
    expect(empty.body.number).toMatch(/^PRQ-\d{4}-\d{5}$/);
    expect(empty.body.missing.map((m: { path: string }) => m.path).sort()).toEqual(['items', 'neededBy', 'priority', 'typeCode']);
    const refused = await deptAct(fx.t.khalid, empty.body._id, { action: 'send' });
    expect(refused.status).toBe(400);
    expect(paths(refused)).toEqual(['items', 'neededBy', 'priority', 'typeCode']);
    // A need date already past is refused at sending.
    const past = await post(requestBody({ neededBy: day(-1) }));
    expect(paths(await deptAct(fx.t.khalid, past.body._id, { action: 'send' }))).toEqual(['neededBy']);
    // A deactivated type cannot be chosen any more.
    await api(fx.t.nasser).put('/procurement/settings/procurement.requestTypes', { value: [{ code: 'supplies', nameAr: 'مواد تشغيلية', active: false }, { code: 'tools', nameAr: 'أدوات', active: true }] });
    expect(paths(await post(requestBody()))).toEqual(['typeCode']);
    expect(paths(await deptAct(fx.t.khalid, past.body._id, { action: 'send' }))).toEqual(['neededBy', 'typeCode']);
  });

  it('the department manager sends, the delegate only prepares, an employee raises nothing; one department never raises for another', async () => {
    const fx = await prcSetup();
    expect((await api(fx.t.omar).post('/procurement/requests', requestBody())).status).toBe(403);
    expect((await api(fx.t.talal).post('/procurement/requests', requestBody())).status).toBe(403);
    expect((await api(fx.t.khalid).post('/procurement/requests', requestBody({ departmentId: String(fx.dept.marketing._id) }))).status).toBe(403);
    // The delegate prepares a draft with a file; he has no «إرسال».
    const file = await upload(fx.t.turki, 'specs.pdf');
    const draft = await api(fx.t.turki).post('/procurement/requests', requestBody({ attachmentIds: [file], estimatedBudgetHalalas: 2_500_00 }));
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({ state: 'draft', side: 'delegate', requesterName: 'turki', departmentAr: 'التشغيل', estimatedBudgetHalalas: 2_500_00, actions: [] });
    expect((await deptAct(fx.t.turki, draft.body._id, { action: 'send' })).status).toBe(403);
    // The manager sees it, edits it and sends it: «جديد», the same number, Procurement is told.
    const edited = await api(fx.t.khalid).patch(`/procurement/requests/${draft.body._id}`, { priority: 'urgent' });
    expect(edited.body.priorityAr).toBe('عاجل');
    expect(edited.body.actions.map((a: { code: string }) => a.code)).toEqual(['send']);
    const sent = await deptAct(fx.t.khalid, draft.body._id, { action: 'send' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ number: draft.body.number, state: 'new', stateAr: 'جديد', sentByName: 'khalid', requesterName: 'turki' });
    for (const u of [fx.u.nasser, fx.u.talal, fx.u.salem]) expect(await Notification.exists({ userId: u._id, type: 'procurement.request.received' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.khalid._id, type: 'procurement.request.received' })).toBeFalsy();
    expect(await Outbox.exists({ type: 'procurement.request.sent', aggregateId: draft.body._id })).toBeTruthy();
    expect(await StageLog.exists({ recordType: 'prc_request', recordId: draft.body._id, transition: 'send', fromState: 'draft', toState: 'new' })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'procurement.requests', resourceId: draft.body._id, action: 'create' })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'procurement.requests', resourceId: draft.body._id, action: 'update' })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'procurement.requests', resourceId: draft.body._id, action: 'transition' })).toBeTruthy();
    // Sent: nobody edits it, and the draft's file stays on it.
    expect((await api(fx.t.khalid).patch(`/procurement/requests/${draft.body._id}`, { priority: 'low' })).status).toBe(400);
    expect(sent.body.attachmentIds).toEqual([file]);
    expect(sent.body.log.map((e: { type: string }) => e.type)).toEqual(['created', 'updated', 'send']);
  });

  it('a department sees only its own requests; Procurement and the executive read what was sent, never a draft; a delegate reads every request of his department, read only (FLW-4)', async () => {
    const fx = await prcSetup();
    const sent = await sentRequest(fx.t.khalid);
    const draft = await api(fx.t.khalid).post('/procurement/requests', requestBody());
    const marketing = await sentRequest(fx.t.hind, { items: [{ description: 'حامل لوحات', quantity: 2, unit: 'قطعة' }] });
    expect((await api(fx.t.hind).get(`/procurement/requests/${sent._id}`)).status).toBe(404);
    expect((await api(fx.t.lama).get(`/procurement/requests/${marketing._id}`)).status).toBe(404);
    expect((await api(fx.t.omar).get('/procurement/requests')).status).toBe(403);
    const numbers = async (token: string) => (await api(token).get('/procurement/requests')).body.items.map((x: { number: string }) => x.number).sort();
    expect(await numbers(fx.t.khalid)).toEqual([sent.number, draft.body.number].sort());
    expect(await numbers(fx.t.hind)).toEqual([marketing.number]);
    expect(await numbers(fx.t.talal)).toEqual([sent.number, marketing.number].sort());
    expect(await numbers(fx.t.ceo)).toEqual([sent.number, marketing.number].sort());
    expect((await api(fx.t.talal).get(`/procurement/requests/${draft.body._id}`)).status).toBe(404);
    // FLW-4 [DECISIONS §50]: khalid's delegate reads every request of Operations, khalid's draft too — never Marketing's.
    expect(await numbers(fx.t.turki)).toEqual([sent.number, draft.body.number].sort());
    expect((await api(fx.t.turki).get(`/procurement/requests/${draft.body._id}`)).body).toMatchObject({ side: null, departmentReader: true, can: { edit: false, delete: false }, actions: [] });
    expect((await api(fx.t.turki).get(`/procurement/requests/${marketing._id}`)).status).toBe(404);
    // Filters and search.
    expect((await api(fx.t.khalid).get('/procurement/requests?state=draft')).body.items.map((x: { number: string }) => x.number)).toEqual([draft.body.number]);
    expect((await api(fx.t.talal).get(`/procurement/requests?q=${encodeURIComponent('حامل')}`)).body.items.map((x: { number: string }) => x.number)).toEqual([marketing.number]);
    expect((await api(fx.t.talal).get(`/procurement/requests?q=${sent.number.toLowerCase()}`)).body.total).toBe(1);
    // A draft is deleted by its department only; a sent request is withdrawn instead.
    expect((await api(fx.t.talal).del(`/procurement/requests/${draft.body._id}`)).status).toBe(404);
    expect((await api(fx.t.turki).del(`/procurement/requests/${draft.body._id}`)).status).toBe(403); // FLW-4: he reads it only
    expect((await api(fx.t.khalid).del(`/procurement/requests/${sent._id}`)).status).toBe(400);
    expect((await api(fx.t.khalid).del(`/procurement/requests/${draft.body._id}`)).status).toBe(200);
    expect((await api(fx.t.khalid).get(`/procurement/requests/${draft.body._id}`)).status).toBe(404);
    expect(await PrcRequest.exists({ _id: draft.body._id, deletedAt: { $ne: null } })).toBeTruthy();
  });
});

describe('Procurement P1 — the workflow up to review, completion, refusal and withdrawal [PRC §3, §4; plan §4.1, §5.3]', () => {
  it('every transition allowed and forbidden per role: take, ask for completion, answer, refuse, withdraw', async () => {
    const fx = await prcSetup();
    const r = await sentRequest(fx.t.khalid);
    const prc = (token: string, action: string, extra: Record<string, unknown> = {}) => inboxAct(token, 'prc_request', r._id, { action, ...extra });
    // The department and outsiders have no Procurement door.
    for (const token of [fx.t.khalid, fx.t.turki, fx.t.omar, fx.t.ceo, fx.t.shahad]) expect((await prc(token, 'take')).status).toBe(403);
    expect((await deptAct(fx.t.khalid, r._id, { action: 'answer', note: 'x' })).status).toBe(400);
    // An employee of Procurement takes it: «قيد المراجعة», and he is its buyer.
    const taken = await prc(fx.t.talal, 'take');
    expect(taken.status, JSON.stringify(taken.body)).toBe(200);
    expect(taken.body).toMatchObject({ state: 'under_review', stateAr: 'قيد المراجعة', phase: 'review', buyerName: 'talal' });
    expect((await prc(fx.t.salem, 'take')).status).toBe(400);
    // Completion: a reason is required; the department (manager or delegate) answers and edits meanwhile.
    expect((await prc(fx.t.talal, 'ask_department')).status).toBe(400);
    const asked = await prc(fx.t.talal, 'ask_department', { reason: 'أرفقوا مواصفات الورق المطلوب' });
    expect(asked.body).toMatchObject({ state: 'needs_info', phase: 'needs_info' });
    expect(await Notification.exists({ userId: fx.u.khalid._id, type: 'procurement.request.returned' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.turki._id, type: 'procurement.request.returned' })).toBeTruthy();
    const seen = await api(fx.t.turki).get(`/procurement/requests/${r._id}`);
    expect(seen.body).toMatchObject({ side: 'delegate', completion: { askedBy: 'procurement', reason: 'أرفقوا مواصفات الورق المطلوب', askedByName: 'talal' }, can: { edit: true } });
    expect(seen.body.actions.map((a: { code: string }) => a.code)).toEqual(['answer']);
    expect((await api(fx.t.khalid).get(`/procurement/requests/${r._id}`)).body.actions.map((a: { code: string }) => a.code).sort()).toEqual(['answer', 'withdraw']);
    expect((await api(fx.t.turki).patch(`/procurement/requests/${r._id}`, { items: [{ description: 'أوراق تغليف مقاس 60×80', quantity: 20, unit: 'كرتون', specifications: 'وزن 80 جم' }] })).status).toBe(200);
    expect((await deptAct(fx.t.turki, r._id, { action: 'answer' })).status).toBe(400);
    const file = await upload(fx.t.turki, 'paper-specs.pdf');
    const answered = await deptAct(fx.t.turki, r._id, { action: 'answer', note: 'أُرفقت المواصفات', attachmentIds: [file] });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect(answered.body).toMatchObject({ state: 'under_review', completion: { answerNote: 'أُرفقت المواصفات' } });
    expect(answered.body.attachmentIds).toContain(file);
    expect(await Notification.exists({ userId: fx.u.talal._id, type: 'procurement.request.answered' })).toBeTruthy();
    expect((await api(fx.t.khalid).patch(`/procurement/requests/${r._id}`, { priority: 'low' })).status).toBe(400);
    // Refusal is the Procurement manager's, with a reason; an employee cannot.
    expect((await prc(fx.t.talal, 'procurement_reject', { reason: 'غير متوفر' })).status).toBe(403);
    expect((await prc(fx.t.nasser, 'procurement_reject')).status).toBe(400);
    const rejected = await prc(fx.t.nasser, 'procurement_reject', { reason: 'يتوفر في المخزون لدى التشغيل' });
    expect(rejected.body).toMatchObject({ state: 'rejected', phase: 'rejected' });
    expect(await Notification.exists({ userId: fx.u.khalid._id, type: 'procurement.request.rejected' })).toBeTruthy();
    expect((await api(fx.t.khalid).get(`/procurement/requests/${r._id}`)).body.rejection).toMatchObject({ reason: 'يتوفر في المخزون لدى التشغيل', byName: 'nasser' });
    // A finished request offers nothing.
    expect((await deptAct(fx.t.khalid, r._id, { action: 'withdraw', reason: 'x' })).status).toBe(400);
    expect((await prc(fx.t.talal, 'take')).status).toBe(400);
    expect(
      (await StageLog.find({ recordType: 'prc_request', recordId: r._id }).sort({ at: 1 }).lean()).map((s) => s.transition),
    ).toEqual(['send', 'take', 'ask_department', 'answer', 'procurement_reject']);
    expect(await Outbox.exists({ type: 'procurement.request.rejected', aggregateId: r._id })).toBeTruthy();
  });

  it('the department manager withdraws with a reason before Finance decides; the delegate cannot', async () => {
    const fx = await prcSetup();
    for (const at of ['new', 'under_review', 'needs_info']) {
      const r = await sentRequest(fx.t.khalid);
      if (at !== 'new') await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' });
      if (at === 'needs_info') await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'ask_department', reason: 'الكمية غير واضحة' });
      // FLW-4: the delegate reads the request in every state now, and withdrawing stays the manager's (403).
      expect((await deptAct(fx.t.turki, r._id, { action: 'withdraw', reason: 'لم نعد نحتاجه' })).status, at).toBe(403);
      expect((await deptAct(fx.t.khalid, r._id, { action: 'withdraw' })).status, at).toBe(400);
      const w = await deptAct(fx.t.khalid, r._id, { action: 'withdraw', reason: 'لم نعد نحتاجه' });
      expect(w.body, at).toMatchObject({ state: 'cancelled', stateAr: 'ملغي', withdrawal: { reason: 'لم نعد نحتاجه', byName: 'khalid' } });
    }
    // To the buyer once there is one, to every member of Procurement before.
    expect(await Notification.countDocuments({ userId: fx.u.talal._id, type: 'procurement.request.withdrawn' })).toBe(3);
    expect(await Notification.countDocuments({ userId: fx.u.salem._id, type: 'procurement.request.withdrawn' })).toBe(1);
  });

  it('whoever raised or sent a request takes no Procurement step on it — the Procurement department\'s own request is sourced by another member', async () => {
    const fx = await prcSetup();
    const own = await sentRequest(fx.t.nasser, { typeCode: 'devices', items: [{ description: 'طابعة ملصقات', quantity: 1, unit: 'قطعة' }] });
    expect((await inboxAct(fx.t.nasser, 'prc_request', own._id, { action: 'take' })).status).toBe(403);
    expect((await api(fx.t.nasser).patch(`/procurement/inbox/prc_request/${own._id}`, { buyerUserId: String(fx.u.nasser._id) })).status).toBe(403);
    const file = (await api(fx.t.nasser).get(`/procurement/inbox/prc_request/${own._id}`)).body;
    expect(file).toMatchObject({ actions: [], can: { edit: false, assign: false, takeOver: false } });
    // Another member takes it; the requester cannot be named its buyer.
    expect((await api(fx.t.talal).patch(`/procurement/inbox/prc_request/${own._id}`, { buyerUserId: String(fx.u.nasser._id) })).status).toBe(403);
    expect((await inboxAct(fx.t.talal, 'prc_request', own._id, { action: 'take' })).body).toMatchObject({ state: 'under_review', buyerName: 'talal' });
    // Its refusal would be the Procurement manager's — who raised it, so nobody refuses it from inside the department.
    expect((await inboxAct(fx.t.nasser, 'prc_request', own._id, { action: 'procurement_reject', reason: 'x' })).status).toBe(403);
  });
});

describe('Procurement P1 — one inbox over the three sources, each under its own number and state [PRC §10.1; SAL §6.1; MKT §10.2; DECISIONS §31 Q1]', () => {
  it('a Sales request and a Marketing ticket appear once; an inbox action is the source\'s own transition, with the source\'s stage log', async () => {
    const fx = await prcSetup();
    const own = await sentRequest(fx.t.khalid);
    const sales = await salesAtProcurement(fx);
    const ticket = await ticketAtProcurement(fx);
    const inbox = await api(fx.t.talal).get('/procurement/inbox');
    expect(inbox.status).toBe(200);
    expect(inbox.body.total).toBe(3);
    const byNumber = Object.fromEntries(inbox.body.items.map((x: { number: string }) => [x.number, x]));
    expect(byNumber[own.number]).toMatchObject({ sourceType: 'prc_request', sourceAr: 'طلب شراء من قسم', state: 'new', stateAr: 'جديد', phase: 'new', departmentAr: 'التشغيل', typeAr: 'مواد تشغيلية', priorityAr: 'متوسط' });
    expect(byNumber[sales.number]).toMatchObject({ sourceType: 'sales_request', state: 'at_procurement', stateAr: 'لدى المشتريات', phase: 'review', departmentAr: 'المبيعات', typeAr: 'بيع الحاويات' });
    expect(byNumber[ticket.number]).toMatchObject({ sourceType: 'mkt_ticket', state: 'under_review', stateAr: 'قيد المراجعة', phase: 'review', departmentAr: 'التسويق', typeAr: 'مطبوعات' });
    // Re-reading never duplicates a file; a rebuild keeps one per source.
    await api(fx.t.talal).get('/procurement/inbox');
    expect(await PrcCase.countDocuments({})).toBe(3);
    // The Sales request's file: its facts, its log and Procurement's steps of the Sales workflow.
    const sf = await api(fx.t.talal).get(`/procurement/inbox/sales_request/${sales.id}`);
    expect(sf.status, JSON.stringify(sf.body)).toBe(200);
    expect(sf.body.actions.map((a: { code: string }) => a.code)).toEqual(['procurement_to_finance']);
    expect(sf.body.source.link).toBe(`/sales/requests/${sales.id}`);
    expect(sf.body.source.items[0]).toMatchObject({ quantity: 30, unit: 'حاوية' });
    const quote = await upload(fx.t.talal, 'quote.pdf');
    const moved = await inboxAct(fx.t.talal, 'sales_request', sales.id, { action: 'procurement_to_finance', values: { supplierName: 'مصنع حاويات تجريبي', supplierQuoteAttachmentIds: [quote], notes: 'أقل الأسعار' } });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ number: sales.number, state: 'at_finance', stateAr: 'بانتظار اعتماد المالية', phase: 'at_finance' });
    expect(await StageLog.exists({ recordType: 'sales_request', recordId: sales.id, transition: 'procurement_to_finance' })).toBeTruthy();
    expect(await SalesRequestAction.exists({ requestId: sales.id, action: 'procurement_to_finance' })).toBeTruthy();
    const salesSide = await api(fx.t.reem).get(`/sales/requests/${sales.id}`);
    expect(salesSide.body).toMatchObject({ state: 'at_finance', procurement: { supplierName: 'مصنع حاويات تجريبي', notes: 'أقل الأسعار' } });
    expect(await PrcEvent.exists({ sourceType: 'sales_request', sourceId: sales.id, type: 'source_action', to: 'تحويل إلى المالية للاعتماد' })).toBeTruthy();
    // A Sales step is not Procurement's to take here.
    expect((await inboxAct(fx.t.talal, 'sales_request', sales.id, { action: 'close_success' })).status).toBe(403);
    // The Marketing ticket: quotes added on Marketing's page; the hand-over goes through the inbox.
    expect((await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, { action: 'send_to_finance' })).status).toBe(400);
    const q1 = await upload(fx.t.talal, 'q1.pdf');
    const q2 = await upload(fx.t.talal, 'q2.pdf');
    await api(fx.t.talal).post(`/marketing/procurement/${ticket.id}/quotes`, { supplierName: 'مطبعة تجريبية أولى', amountHalalas: 1_200_00, attachmentId: q1 });
    const quoted = await api(fx.t.talal).post(`/marketing/procurement/${ticket.id}/quotes`, { supplierName: 'مطبعة تجريبية ثانية', amountHalalas: 990_00, attachmentId: q2 });
    const tf = await api(fx.t.talal).get(`/procurement/inbox/mkt_ticket/${ticket.id}`);
    expect(tf.body.actions.map((a: { code: string }) => a.code).sort()).toEqual(['procurement_reject', 'send_to_finance']);
    // P2: the ticket's quotes live in Procurement's store (the same ids); the hand-over sends the recommendation or a named quote.
    expect((await api(fx.t.talal).get(`/procurement/inbox/mkt_ticket/${ticket.id}/quotes`)).body.quotes).toHaveLength(2);
    expect(tf.body.actions.find((a: { code: string }) => a.code === 'send_to_finance').fields.map((f: { key: string }) => f.key)).toEqual(['notes']);
    const tm = await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, { action: 'send_to_finance', values: { quoteId: quoted.body.quotes[1]._id, notes: 'الأقل سعراً' } });
    expect(tm.status, JSON.stringify(tm.body)).toBe(200);
    expect(tm.body).toMatchObject({ number: ticket.number, state: 'at_finance', phase: 'at_finance' });
    expect((await api(fx.t.hind).get(`/marketing/procurement/${ticket.id}`)).body).toMatchObject({ state: 'at_finance', procurement: { notes: 'الأقل سعراً' } });
    expect(await AuditLog.exists({ resource: 'procurement.cases', resourceId: `mkt_ticket:${ticket.id}` })).toBeTruthy();
    // Filters of the inbox.
    const total = async (q: string) => (await api(fx.t.talal).get(`/procurement/inbox${q}`)).body.total;
    expect(await total('?source=prc_request')).toBe(1);
    expect(await total('?phase=at_finance')).toBe(2);
    expect(await total('?department=sales')).toBe(1);
    expect(await total('?open=true')).toBe(3);
    expect(await total(`?q=${ticket.number}`)).toBe(1);
    expect(await total(`?q=${encodeURIComponent('لوحات')}`)).toBe(1);
  });

  it('the inbox is Procurement\'s and the executive\'s; a department manager, Finance and the admin have none; the executive reads but acts on nothing', async () => {
    const fx = await prcSetup();
    const own = await sentRequest(fx.t.khalid);
    const sales = await salesAtProcurement(fx);
    for (const token of [fx.t.khalid, fx.t.hind, fx.t.shahad, fx.t.admin, fx.t.omar]) expect((await api(token).get('/procurement/inbox')).status).toBe(403);
    expect((await api(fx.t.khalid).get(`/procurement/inbox/prc_request/${own._id}`)).status).toBe(403);
    expect((await api(fx.t.ceo).get('/procurement/inbox')).body.total).toBe(2);
    const read = await api(fx.t.ceo).get(`/procurement/inbox/prc_request/${own._id}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ actions: [], can: { edit: false, assign: false, act: false } });
    expect((await api(fx.t.ceo).get(`/procurement/inbox/sales_request/${sales.id}`)).body.actions).toEqual([]);
    expect((await inboxAct(fx.t.ceo, 'prc_request', own._id, { action: 'take' })).status).toBe(403);
    expect((await api(fx.t.ceo).patch(`/procurement/inbox/prc_request/${own._id}`, { notes: 'x' })).status).toBe(403);
    // Unknown source type or id: 404.
    expect((await api(fx.t.talal).get(`/procurement/inbox/hr_request/${own._id}`)).status).toBe(404);
    expect((await api(fx.t.talal).get('/procurement/inbox/prc_request/not-an-id')).status).toBe(404);
  });

  it('assignment: the Procurement manager names a buyer, an employee takes what nobody holds, a change needs a reason, only Procurement people are named', async () => {
    const fx = await prcSetup();
    const sales = await salesAtProcurement(fx);
    const path = `/procurement/inbox/sales_request/${sales.id}`;
    expect((await api(fx.t.talal).patch(path, { buyerUserId: String(fx.u.salem._id) })).status).toBe(403);
    expect((await api(fx.t.nasser).patch(path, { buyerUserId: String(fx.u.reem._id) })).status).toBe(400);
    const assigned = await api(fx.t.nasser).patch(path, { buyerUserId: String(fx.u.salem._id) });
    expect(assigned.body).toMatchObject({ buyerName: 'salem', buyerUserId: String(fx.u.salem._id) });
    expect(await Notification.exists({ userId: fx.u.salem._id, type: 'procurement.case.assigned' })).toBeTruthy();
    expect((await api(fx.t.talal).patch(path, { buyerUserId: String(fx.u.talal._id) })).status).toBe(403);
    expect((await api(fx.t.nasser).patch(path, { buyerUserId: String(fx.u.talal._id) })).status).toBe(400);
    expect((await api(fx.t.nasser).patch(path, { buyerUserId: String(fx.u.talal._id), reason: 'إجازة' })).body.buyerName).toBe('talal');
    // Notes are Procurement's own; the inbox filters by buyer.
    expect((await api(fx.t.talal).patch(path, { notes: 'بانتظار عرض ثانٍ' })).body.notes).toBe('بانتظار عرض ثانٍ');
    expect((await api(fx.t.talal).get('/procurement/inbox?mine=true')).body.total).toBe(1);
    expect((await api(fx.t.salem).get('/procurement/inbox?mine=true')).body.total).toBe(0);
    expect((await api(fx.t.nasser).get('/procurement/inbox?unassigned=true')).body.total).toBe(0);
    const types = (await PrcEvent.find({ sourceType: 'sales_request', sourceId: sales.id }).sort({ at: 1 }).lean()).map((e) => e.type);
    expect(types).toEqual(['assigned', 'reassigned', 'notes']);
    // An employee takes an unassigned file for himself.
    const own = await sentRequest(fx.t.khalid);
    expect((await api(fx.t.salem).patch(`/procurement/inbox/prc_request/${own._id}`, { buyerUserId: String(fx.u.salem._id) })).body.buyerName).toBe('salem');
  });

  it('«متأخر» before an order: the need date passed (and nothing is late on an empty stage target)', async () => {
    const fx = await prcSetup();
    const a = await sentRequest(fx.t.khalid);
    await sentRequest(fx.t.khalid);
    await PrcRequest.updateOne({ _id: a._id }, { $set: { neededBy: day(-2) } });
    const late = await api(fx.t.talal).get('/procurement/inbox?late=true');
    expect(late.body.items.map((x: { number: string }) => x.number)).toEqual([a.number]);
    expect(late.body.items[0]).toMatchObject({ late: true, lateReasons: ['تجاوز تاريخ الحاجة'] });
    // A stage target, once the owner gives one, makes files late after it — none while empty.
    expect((await api(fx.t.nasser).get('/procurement/settings')).body.items.find((i: { key: string }) => i.key === 'procurement.stageTargetDays')).toMatchObject({ value: {}, provisional: true });
    await PrcCase.updateMany({}, { $set: { arrivedAt: new Date(Date.now() - 20 * 86_400_000) } });
    expect((await api(fx.t.talal).get('/procurement/inbox?late=true')).body.total).toBe(1);
  });
});

describe('Procurement P1 — the portal target, numbering and settings [EP §9.1; DECISIONS §8, §31 Q3]', () => {
  it('a ticket to «المشتريات» is refused and points to «طلب شراء جديد»; department managers see the form target', async () => {
    const fx = await prcSetup();
    const targets = await api(fx.t.khalid).get('/tickets/targets');
    expect(targets.body.forms).toEqual(expect.arrayContaining([{ code: 'procurement', nameAr: 'المشتريات', path: '/purchase-requests/new' }]));
    expect(targets.body.items.some((x: { code: string }) => x.code === 'procurement')).toBe(false);
    expect((await api(fx.t.omar).get('/tickets/targets')).body.forms).toEqual([]);
    const ticket = await api(fx.t.khalid).post('/tickets', { departmentCode: 'procurement', type: 'request', subject: 'شراء ورق', body: 'نحتاج ورق تغليف', priority: 'medium' });
    expect(ticket.status).toBe(400);
    expect(ticket.body.error.message).toContain('طلب شراء جديد');
    const fin = await api(fx.t.khalid).post('/tickets', { departmentCode: 'finance', type: 'request', subject: 'فاتورة', body: 'فاتورة مورد', priority: 'medium' });
    expect(fin.body.error.message).toContain('طلب مالي جديد');
  });

  it('«PRQ-…» numbers come from one series shared with Marketing tickets and never collide', async () => {
    const fx = await prcSetup();
    const a = await api(fx.t.khalid).post('/procurement/requests', requestBody());
    const t = await ticketAtProcurement(fx);
    const b = await api(fx.t.khalid).post('/procurement/requests', requestBody());
    const seq = (n: string) => Number(n.slice(-5));
    expect(new Set([a.body.number, t.number, b.body.number]).size).toBe(3);
    expect(seq(t.number)).toBe(seq(a.body.number) + 1);
    expect(seq(b.body.number)).toBe(seq(t.number) + 1);
  });

  it('«إعدادات المشتريات»: the Procurement manager edits the lists; a used type is deactivated, never removed; others read or nothing', async () => {
    const fx = await prcSetup();
    const list = await api(fx.t.talal).get('/procurement/settings');
    expect(list.body.canEdit).toBe(false);
    expect(list.body.items.map((i: { key: string }) => i.key)).toEqual(['procurement.requestTypes', 'procurement.units', 'procurement.stageTargetDays', 'procurement.quoteRules', 'procurement.directPurchaseCeilingHalalas', 'procurement.deliveryAlertDays', 'procurement.quoteExpiryAlertDays', 'procurement.receiptTolerancePercent', 'procurement.buyerMayReceive', 'procurement.matchToleranceHalalas', 'procurement.orderRequiredAboveHalalas', 'procurement.evaluationCriteria']);
    expect((await api(fx.t.khalid).get('/procurement/settings')).status).toBe(403);
    expect((await api(fx.t.ceo).get('/procurement/settings')).body.canEdit).toBe(false);
    expect((await api(fx.t.talal).put('/procurement/settings/procurement.units', { value: ['قطعة'] })).status).toBe(403);
    expect((await api(fx.t.admin).put('/procurement/settings/procurement.units', { value: ['قطعة'] })).status).toBe(403);
    expect((await api(fx.t.nasser).put('/procurement/settings/finance.requestTypes', { value: [] })).status).toBe(404);
    expect((await api(fx.t.nasser).put('/procurement/settings/procurement.stageTargetDays', { value: { review: 0 } })).status).toBe(400);
    expect((await api(fx.t.nasser).put('/procurement/settings/procurement.stageTargetDays', { value: { review: 3 } })).body.items[2].value).toEqual({ review: 3 });
    await sentRequest(fx.t.khalid);
    const types = (await api(fx.t.nasser).get('/procurement/meta')).body.types as { code: string; nameAr: string; active: boolean }[];
    const dropped = await api(fx.t.nasser).put('/procurement/settings/procurement.requestTypes', { value: types.filter((x) => x.code !== 'supplies') });
    expect(dropped.status).toBe(400);
    const off = await api(fx.t.nasser).put('/procurement/settings/procurement.requestTypes', { value: [...types.map((x) => (x.code === 'supplies' ? { ...x, active: false } : x)), { code: 'furniture', nameAr: 'أثاث', active: true }] });
    expect(off.status).toBe(200);
    expect((await api(fx.t.khalid).get('/procurement/meta')).body.types.map((x: { code: string }) => x.code)).toContain('furniture');
    expect(await AuditLog.exists({ resource: 'settings', resourceId: 'procurement.requestTypes' })).toBeTruthy();
  });
});
