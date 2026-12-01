import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { Outbox as OutboxEvent } from '../../core/outbox/model';
import { StageLog } from '../../core/workflow/model';
import { Customer } from '../crm/model';
import { Opportunity } from '../sales/model';
import { addWorkingMinutes, workingMinutesBetween } from './clock';
import { channelStatus, registerChannelAdapter, unregisterChannelAdapter } from './channels';
import { ingest, runOverdueJob } from './conversations.service';
import { CsConversation, CsEvent, CsMessage } from './model';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(app()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(app()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(app()).delete(`/api/v1${path}`).set(auth(token)),
});

/**
 * Fixtures: Customer Service (manager muneera, agents arwa and badr), a Sales rep, a member of Operations and an
 * executive. Customer names and phone numbers are invented (05000000xx is not an assigned range).
 */
export async function csSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const cs = await makeDepartment('cs', 'خدمة العملاء');
  const sales = await makeDepartment('sales', 'المبيعات');
  const ops = await makeDepartment('ops', 'التشغيل');
  const u = {
    muneera: await makeUser('muneera@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(cs._id) }], { departmentId: cs._id }),
    arwa: await makeUser('arwa@eayni.local', [{ role: 'employee' }], { departmentId: cs._id }),
    badr: await makeUser('badr@eayni.local', [{ role: 'employee' }], { departmentId: cs._id }),
    sami: await makeUser('sami@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    turki: await makeUser('turki@eayni.local', [{ role: 'employee' }], { departmentId: ops._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  return { u, t, dept: { cs, sales, ops } };
}
export const conversation = (extra: Record<string, unknown> = {}) => ({
  contact: { name: 'عميل تجريبي ١', phone: '0500000011' },
  channel: 'whatsapp',
  type: 'inquiry',
  subject: 'استفسار عن موعد الجمع',
  details: 'يسأل العميل عن موعد الجمع القادم',
  priority: 'medium',
  ...extra,
});
const act = (token: string, id: string, body: Record<string, unknown>) => api(token).post(`/cs/conversations/${id}/actions`, body);
const say = (token: string, id: string, body: Record<string, unknown>) => api(token).post(`/cs/conversations/${id}/messages`, body);

describe('Customer Service C1 — roles and the department inbox [CS §6.12; DECISIONS §27 Q11]', () => {
  it('members of the department carry the implied roles; every agent sees the inbox; other departments get nothing; the executive reads only', async () => {
    const fx = await csSetup();
    const me = await api(fx.t.arwa).get('/auth/me');
    expect(me.body.user.roles.map((r: { role: string }) => r.role)).toContain('cs_agent');
    expect((await api(fx.t.muneera).get('/auth/me')).body.user.roles.map((r: { role: string }) => r.role)).toContain('cs_manager');
    const made = await api(fx.t.arwa).post('/cs/conversations', conversation());
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ state: 'new', stateAr: 'جديد', channelAr: 'واتساب', typeAr: 'استفسار', priorityAr: 'متوسطة', assigneeName: fx.u.arwa.displayNameAr, customerName: 'عميل تجريبي ١', linked: false });
    expect(made.body.number).toMatch(/^CNV-\d{4}-\d{5}$/);
    // Another agent and the manager see it in the inbox.
    for (const who of [fx.t.badr, fx.t.muneera, fx.t.ceo]) expect((await api(who).get('/cs/conversations')).body.total).toBe(1);
    // Sales and Operations hold no Customer Service grant.
    for (const who of [fx.t.sami, fx.t.turki]) {
      expect((await api(who).get('/cs/conversations')).status).toBe(403);
      expect((await api(who).get(`/cs/conversations/${made.body._id}`)).status).toBe(403);
      expect((await api(who).post('/cs/conversations', conversation())).status).toBe(403);
      expect((await api(who).get('/cs/meta')).body).toMatchObject({ member: false, can: { viewConversations: false } });
    }
    // The executive reads and cannot write.
    expect((await api(fx.t.ceo).get(`/cs/conversations/${made.body._id}`)).status).toBe(200);
    expect((await api(fx.t.ceo).post('/cs/conversations', conversation())).status).toBe(403);
    expect((await say(fx.t.ceo, made.body._id, { kind: 'outbound', body: 'رد' })).status).toBe(403);
    expect(await AuditLog.exists({ resource: 'cs.conversations', action: 'create', resourceId: made.body._id })).toBeTruthy();
    expect(await OutboxEvent.exists({ type: 'cs.conversation.created' })).toBeTruthy();
  });

  it('validation: a file or a caller name is needed; the platform belongs to «منصة اجتماعية» and to the list; the arrival time is not in the future', async () => {
    const fx = await csSetup();
    const post = (body: Record<string, unknown>) => api(fx.t.arwa).post('/cs/conversations', body);
    expect((await post(conversation({ contact: undefined }))).status).toBe(400);
    expect((await post(conversation({ channel: 'fax' }))).status).toBe(400);
    expect((await post(conversation({ type: 'other' }))).status).toBe(400);
    expect((await post(conversation({ priority: 'urgent' }))).status).toBe(400);
    expect((await post(conversation({ platform: 'Instagram' }))).status).toBe(400);
    expect((await post(conversation({ channel: 'social', platform: 'منصة غير معروفة' }))).status).toBe(400);
    expect((await post(conversation({ channel: 'social', platform: 'Instagram' }))).status).toBe(201);
    expect((await post(conversation({ receivedAt: new Date(Date.now() + 3600_000).toISOString() }))).status).toBe(400);
    expect((await post(conversation({ customerId: '0123456789abcdef01234567', contact: undefined }))).status).toBe(400);
    // A phone call is answered when it is received: the first response is the call itself.
    const call = await post(conversation({ channel: 'call', receivedAt: '2026-11-30T08:00:00.000Z' }));
    expect(call.body.firstResponseAt).toBe('2026-11-30T08:00:00.000Z');
    expect(call.body.messages).toEqual([expect.objectContaining({ kind: 'call', call: expect.objectContaining({ direction: 'incoming' }) })]);
  });
});

describe('Customer Service C1 — messages, replies and calls [CS §6.4, §6.9]', () => {
  it('a reply starts the handling and stamps the first response; a note does not; messages are append-only; the customer\'s answer resumes a waiting conversation', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation())).body;
    expect(c.firstResponseAt).toBeNull();
    const note = await say(fx.t.arwa, c._id, { kind: 'internal_note', body: 'ملاحظة داخلية' });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    expect(note.body).toMatchObject({ state: 'new', firstResponseAt: null });
    const file = await upload(fx.t.arwa);
    const reply = await say(fx.t.arwa, c._id, { kind: 'outbound', body: 'موعد الجمع يوم الأحد', attachmentIds: [file], occurredAt: new Date(Date.now() - 60_000).toISOString() });
    expect(reply.body).toMatchObject({ state: 'in_progress', stateAr: 'قيد المعالجة' });
    expect(reply.body.firstResponseAt).toBeTruthy();
    expect(reply.body.messages.map((m: { kind: string }) => m.kind).sort()).toEqual(['inbound', 'internal_note', 'outbound']);
    expect(reply.body.messages.find((m: { kind: string }) => m.kind === 'outbound')).toMatchObject({ delivery: 'recorded', attachmentIds: [file], authorName: fx.u.arwa.displayNameAr });
    // The attachment opens through the conversation: a Sales rep cannot read it.
    expect((await api(fx.t.badr).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.sami).get(`/files/${file}/url`)).status).toBe(403);
    // No route updates or deletes a message (golden rule 3).
    const mid = reply.body.messages[0]._id;
    for (const res of [await api(fx.t.muneera).patch(`/cs/conversations/${c._id}/messages/${mid}`, { body: 'x' }), await api(fx.t.muneera).del(`/cs/conversations/${c._id}/messages/${mid}`), await api(fx.t.muneera).put(`/cs/conversations/${c._id}/messages/${mid}`, { body: 'x' })]) expect(res.status).toBe(404);
    // Waiting for the customer, then the customer answers.
    expect((await act(fx.t.arwa, c._id, { action: 'await_reply' })).body.stateAr).toBe('بانتظار رد');
    expect((await say(fx.t.badr, c._id, { kind: 'inbound', body: 'شكراً، وماذا عن الكرتون؟' })).body.state).toBe('in_progress');
    expect(await StageLog.countDocuments({ recordType: 'cs_conversation', recordId: c._id })).toBe(3);
    expect((await CsEvent.find({ recordType: 'conversation', recordId: c._id }).sort({ at: 1 }).lean()).map((e) => e.type)).toEqual(['created', 'message_internal_note', 'start', 'message_outbound', 'await_reply', 'resume', 'message_inbound']);
    // Validation of a call entry.
    expect((await say(fx.t.arwa, c._id, { kind: 'call', body: 'ملخص' })).status).toBe(400);
    expect((await say(fx.t.arwa, c._id, { kind: 'outbound', body: 'نص', call: { direction: 'outgoing' } })).status).toBe(400);
    expect((await say(fx.t.arwa, c._id, { kind: 'outbound', body: '' })).status).toBe(400);
  });

  it('a call is logged with its summary and outcome, and a follow-up becomes a task linked to the conversation [CS §6.9]', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ channel: 'call', type: 'complaint', subject: 'تأخر الجمع' }))).body;
    const followUp = { title: 'معاودة الاتصال بالعميل', dueAt: new Date(Date.now() + 24 * 3600_000).toISOString() };
    // Without an employee file the tasks store refuses, and nothing is written.
    const refused = await say(fx.t.arwa, c._id, { kind: 'call', body: 'اتصلنا بالعميل', call: { direction: 'outgoing', outcome: 'لم يرد', followUp } });
    expect(refused.status).toBe(400);
    expect(await CsMessage.countDocuments({ conversationId: c._id })).toBe(1);
    const { Employee } = await import('../hr/model');
    await Employee.create({ employeeNumber: 'EMP-T-1', userId: fx.u.arwa._id, firstNameAr: 'أروى', lastNameAr: 'اختبار', fullNameAr: 'أروى اختبار', gender: 'female', nationality: 'سعودي', identity: { type: 'national_id', numberEnc: 'x', last4: '0001' }, workEmail: 'arwa@eayni.local', departmentId: fx.u.arwa.departmentId, hireDate: new Date('2024-01-01'), status: 'active' });
    const logged = await say(fx.t.arwa, c._id, { kind: 'call', body: 'اتصلنا بالعميل وأُبلغ بالموعد الجديد', call: { direction: 'outgoing', outcome: 'وافق على الموعد', followUp } });
    expect(logged.status, JSON.stringify(logged.body)).toBe(201);
    const call = logged.body.messages.at(-1);
    expect(call).toMatchObject({ kind: 'call', channel: 'call', call: { direction: 'outgoing', outcome: 'وافق على الموعد' } });
    expect(call.call.followUpTaskNumber).toMatch(/^TSK-/);
    const tasks = await api(fx.t.arwa).get('/tasks');
    expect(JSON.stringify(tasks.body)).toContain('معاودة الاتصال بالعميل');
    expect(JSON.stringify(tasks.body)).toContain(c.number);
  });
});

describe('Customer Service C1 — states, resolution and rating [CS §6.5; DECISIONS §27 Q7]', () => {
  it('«مكتمل» needs the result; «مغلق» takes the rating once; a closed conversation is read-only; only «غير مصنف» is closed directly', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ type: 'complaint' }))).body;
    expect(c.actions.map((a: { code: string }) => a.code)).toEqual(['start']);
    expect((await act(fx.t.arwa, c._id, { action: 'dismiss', reason: 'خطأ' })).status).toBe(400);
    expect((await act(fx.t.arwa, c._id, { action: 'complete', resolution: 'x' })).status).toBe(400); // not from «جديد»
    expect((await act(fx.t.arwa, c._id, { action: 'start' })).body.state).toBe('in_progress');
    expect((await act(fx.t.arwa, c._id, { action: 'complete' })).status).toBe(400);
    expect((await act(fx.t.arwa, c._id, { action: 'complete', resolution: '   ' })).status).toBe(400);
    expect((await act(fx.t.arwa, c._id, { action: 'transfer' })).status).toBe(400);
    const done = await act(fx.t.arwa, c._id, { action: 'complete', resolution: 'أُعيدت جدولة الجمع وأُبلغ العميل' });
    expect(done.body).toMatchObject({ state: 'completed', stateAr: 'مكتمل', resolution: 'أُعيدت جدولة الجمع وأُبلغ العميل' });
    expect(done.body.completedAt).toBeTruthy();
    // The customer says it is not solved: back to work with a reason.
    expect((await act(fx.t.arwa, c._id, { action: 'return_to_work' })).status).toBe(400);
    expect((await act(fx.t.arwa, c._id, { action: 'return_to_work', reason: 'العميل أفاد بأن المشكلة قائمة' })).body).toMatchObject({ state: 'in_progress', completedAt: null });
    await act(fx.t.arwa, c._id, { action: 'complete', resolution: 'تم الجمع' });
    expect((await act(fx.t.arwa, c._id, { action: 'close', rating: { score: 6 } })).status).toBe(400);
    const closed = await act(fx.t.arwa, c._id, { action: 'close', rating: { score: 4, comment: 'خدمة جيدة' } });
    expect(closed.body).toMatchObject({ state: 'closed', stateAr: 'مغلق', open: false, rating: { score: 4, source: 'recorded_by_agent' }, actions: [], can: { message: false, edit: false } });
    expect(closed.body.closedAt).toBeTruthy();
    // Read-only afterwards, and the rating is never rewritten.
    expect((await say(fx.t.arwa, c._id, { kind: 'outbound', body: 'x' })).status).toBe(400);
    expect((await api(fx.t.muneera).patch(`/cs/conversations/${c._id}`, { subject: 'عنوان آخر' })).status).toBe(400);
    expect((await api(fx.t.muneera).post(`/cs/conversations/${c._id}/rating`, { score: 1 })).status).toBe(400);
    expect(await OutboxEvent.exists({ type: 'cs.conversation.closed' })).toBeTruthy();
    // «عميل غير مصنف أو تواصل عشوائي» closes with a note; a rating may also come after closing without one.
    const noise = (await api(fx.t.badr).post('/cs/conversations', conversation({ type: 'unclassified', subject: 'رسالة عشوائية' }))).body;
    expect((await act(fx.t.badr, noise._id, { action: 'dismiss' })).status).toBe(400);
    expect((await act(fx.t.badr, noise._id, { action: 'dismiss', reason: 'رسالة دعائية' })).body).toMatchObject({ state: 'closed', resolution: 'رسالة دعائية' });
    const other = (await api(fx.t.badr).post('/cs/conversations', conversation())).body;
    await act(fx.t.badr, other._id, { action: 'start' });
    await act(fx.t.badr, other._id, { action: 'complete', resolution: 'أُجيب عن الاستفسار' });
    expect((await api(fx.t.badr).post(`/cs/conversations/${other._id}/rating`, { score: 5 })).body.rating).toMatchObject({ score: 5 });
    expect((await api(fx.t.badr).post(`/cs/conversations/${other._id}/rating`, { score: 2 })).status).toBe(400);
    expect((await api(fx.t.muneera).get('/cs/conversations?rated=true')).body.total).toBe(2);
  });

  it('a repeated complaint is a complaint linked to an earlier complaint of the same customer [CS §6.11; Q14]', async () => {
    const fx = await csSetup();
    const customer = (await api(fx.t.arwa).post('/cs/customers', { kind: 'individual', nameAr: 'عميل تجريبي ٢', phone: '0500000012' })).body;
    const first = (await api(fx.t.arwa).post('/cs/conversations', conversation({ customerId: customer._id, contact: undefined, type: 'complaint' }))).body;
    const inquiry = (await api(fx.t.arwa).post('/cs/conversations', conversation({ customerId: customer._id, contact: undefined, type: 'follow_up', previousConversationId: first._id }))).body;
    expect(inquiry).toMatchObject({ repeatedComplaint: false, previous: { number: first.number, typeAr: 'شكوى' } });
    const again = (await api(fx.t.arwa).post('/cs/conversations', conversation({ customerId: customer._id, contact: undefined, type: 'complaint', previousConversationId: first._id }))).body;
    expect(again.repeatedComplaint).toBe(true);
    expect(again.earlier.map((e: { number: string }) => e.number).sort()).toEqual([first.number, inquiry.number].sort());
    expect((await api(fx.t.arwa).get('/cs/conversations?repeated=true')).body.items.map((i: { number: string }) => i.number)).toEqual([again.number]);
    // Changing the type away from a complaint clears the mark; an unknown or self reference is refused.
    expect((await api(fx.t.arwa).patch(`/cs/conversations/${again._id}`, { type: 'inquiry' })).body.repeatedComplaint).toBe(false);
    expect((await api(fx.t.arwa).patch(`/cs/conversations/${again._id}`, { previousConversationId: again._id })).status).toBe(400);
  });
});

describe('Customer Service C1 — distribution [CS §6.4 «توزيع المحادثات»]', () => {
  it('the holder or the manager changes a conversation; any agent may add to it; only the manager reassigns, with a reason', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation())).body;
    // badr sees it and may add a message, but the state and the data are arwa's.
    expect((await api(fx.t.badr).get(`/cs/conversations/${c._id}`)).body.can).toMatchObject({ message: true, edit: false, take: false, assign: false });
    expect((await act(fx.t.badr, c._id, { action: 'start' })).status).toBe(403);
    expect((await api(fx.t.badr).patch(`/cs/conversations/${c._id}`, { priority: 'high' })).status).toBe(403);
    expect((await say(fx.t.badr, c._id, { kind: 'internal_note', body: 'اتصل العميل مرة أخرى' })).status).toBe(201);
    expect((await api(fx.t.badr).post(`/cs/conversations/${c._id}/assign`, { assigneeUserId: String(fx.u.badr._id) })).status).toBe(403);
    // The manager reassigns: a reason is required, the target is a member of the department, both are told.
    const assign = (body: Record<string, unknown>) => api(fx.t.muneera).post(`/cs/conversations/${c._id}/assign`, body);
    expect((await assign({ assigneeUserId: String(fx.u.badr._id) })).status).toBe(400);
    expect((await assign({ assigneeUserId: String(fx.u.sami._id), reason: 'x' })).status).toBe(400);
    const moved = await assign({ assigneeUserId: String(fx.u.badr._id), reason: 'أروى في إجازة' });
    expect(moved.body.assigneeName).toBe(fx.u.badr.displayNameAr);
    expect(moved.body.log.at(-1)).toMatchObject({ type: 'reassigned', from: fx.u.arwa.displayNameAr, to: fx.u.badr.displayNameAr, note: 'أروى في إجازة' });
    for (const who of [fx.u.badr, fx.u.arwa]) expect(await Notification.exists({ userId: who._id, type: 'cs.conversation.assigned' })).toBeTruthy();
    expect((await act(fx.t.arwa, c._id, { action: 'start' })).status).toBe(403);
    expect((await act(fx.t.badr, c._id, { action: 'start' })).status).toBe(200);
    // The manager acts on any conversation.
    expect((await api(fx.t.muneera).patch(`/cs/conversations/${c._id}`, { priority: 'high' })).body.priorityAr).toBe('عالية');
    expect((await api(fx.t.muneera).get('/cs/conversations?assignee=me')).body.total).toBe(0);
    expect((await api(fx.t.badr).get('/cs/conversations?assignee=me&open=true&priority=high')).body.total).toBe(1);
  });
});

describe('Customer Service C1 — the customer file [CS §6.4, §6.6, §6.13.3; DECISIONS §27 Q9]', () => {
  it('search by phone, number or name; a file created by the agent belongs to Customer Service; a possible match is shown; the conversation is linked to the file', async () => {
    const fx = await csSetup();
    const made = await api(fx.t.arwa).post('/cs/customers', { kind: 'individual', nameAr: 'عميل تجريبي ٣', phone: '0500000013', region: 'الرياض' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^CUS-/);
    const stored = await Customer.findById(made.body._id).lean();
    expect(stored).toMatchObject({ kind: 'individual', source: 'customer_service', status: 'potential' });
    expect(String(stored!.departmentId)).toBe(String(fx.dept.cs._id));
    expect(String(stored!.ownerUserId)).toBe(String(fx.u.arwa._id));
    // No Sales hook ran: no opportunity was opened for a caller.
    expect(await Opportunity.countDocuments({})).toBe(0);
    // The same phone or the same name: the agent is shown the existing file, and may confirm a different person.
    const dup = await api(fx.t.badr).post('/cs/customers', { kind: 'individual', nameAr: 'اسم آخر', phone: '+966500000013' });
    expect(dup.status).toBe(409);
    const details = dup.body.details ?? dup.body.error?.details;
    expect(details?.matches).toEqual([expect.objectContaining({ number: made.body.number, nameAr: 'عميل تجريبي ٣' })]);
    expect((await api(fx.t.badr).post('/cs/customers', { kind: 'individual', nameAr: 'اسم آخر', phone: '+966500000013', confirmDuplicate: true })).status).toBe(201);
    for (const q of ['0500000013', made.body.number, 'تجريبي ٣', 'عميل تجريبى']) {
      const found = await api(fx.t.badr).get(`/cs/customers/search?q=${encodeURIComponent(q)}`);
      expect(found.body.items.map((i: { number: string }) => i.number), q).toContain(made.body.number);
    }
    expect((await api(fx.t.sami).get('/cs/customers/search?q=0500000013')).status).toBe(403);
    // A Sales rep's reach is unchanged: the file of another department is not his.
    expect((await api(fx.t.sami).get(`/crm/customers/${made.body._id}`)).status).toBe(404);
    // A conversation typed with the same phone suggests the file; linking moves name and phone to the file's.
    const c = (await api(fx.t.badr).post('/cs/conversations', conversation({ contact: { name: 'متصل', phone: '0500000013' } }))).body;
    expect(c.suggestedCustomers.map((s: { number: string }) => s.number)).toContain(made.body.number);
    const linked = await api(fx.t.badr).post(`/cs/conversations/${c._id}/customer`, { customerId: made.body._id });
    expect(linked.body).toMatchObject({ linked: true, customerNumber: made.body.number, customerName: 'عميل تجريبي ٣', contact: null, suggestedCustomers: [] });
    expect((await api(fx.t.badr).post(`/cs/conversations/${c._id}/customer`, { customerId: '0123456789abcdef01234567' })).status).toBe(400);
    // The inbox finds the conversation through the file; the file lists its conversations.
    expect((await api(fx.t.arwa).get(`/cs/conversations?q=${encodeURIComponent(made.body.number)}`)).body.total).toBe(1);
    const file = await api(fx.t.arwa).get(`/cs/customers/${made.body._id}`);
    expect(file.body).toMatchObject({ customer: { number: made.body.number, phone: '0500000013', contacts: [] }, counts: { conversations: 1, open: 1, complaints: 0 } });
    expect(file.body.conversations[0].number).toBe(c.number);
    expect(JSON.stringify(file.body)).not.toMatch(/vatNumber|iban|bank|discount/i);
    expect((await api(fx.t.sami).get(`/cs/customers/${made.body._id}`)).status).toBe(403);
    expect((await api(fx.t.ceo).get(`/cs/customers/${made.body._id}`)).status).toBe(200);
    expect((await api(fx.t.ceo).post('/cs/customers', { kind: 'individual', nameAr: 'عميل تجريبي ٩' })).status).toBe(403);
  });
});

describe('Customer Service C1 — target times [CS §6.10, §6.11; DECISIONS §27 Q6]', () => {
  const HOURS = { days: [0, 1, 2, 3, 4], from: '08:00', to: '16:00' };
  it('the clock: calendar time without working hours; inside working hours in Riyadh time, skipping the weekend', () => {
    const thu = new Date('2026-11-26T12:00:00.000Z'); // Thursday 15:00 Riyadh
    expect(addWorkingMinutes(thu, 90, null).toISOString()).toBe('2026-11-26T13:30:00.000Z');
    // 60 minutes left on Thursday, the remaining 30 on Sunday from 08:00 Riyadh (05:00 UTC).
    expect(addWorkingMinutes(thu, 90, HOURS).toISOString()).toBe('2026-11-29T05:30:00.000Z');
    // Received on Friday: the clock starts on Sunday morning.
    expect(addWorkingMinutes(new Date('2026-11-27T09:00:00.000Z'), 30, HOURS).toISOString()).toBe('2026-11-29T05:30:00.000Z');
    expect(workingMinutesBetween(thu, new Date('2026-11-29T05:30:00.000Z'), HOURS)).toBe(90);
    expect(workingMinutesBetween(thu, new Date('2026-11-26T13:30:00.000Z'), null)).toBe(90);
    expect(workingMinutesBetween(thu, thu, HOURS)).toBe(0);
  });

  it('nothing is late while the owner has not set the targets; once set, a late first reply and a late resolution are each told once; waiting on the customer stops the clock', async () => {
    const fx = await csSetup();
    const received = new Date(Date.now() - 3 * 3600_000).toISOString();
    const before = (await api(fx.t.arwa).post('/cs/conversations', conversation({ receivedAt: received, priority: 'high' }))).body;
    expect(before).toMatchObject({ responseDueAt: null, resolveDueAt: null, responseOverdue: false, resolutionOverdue: false, targetsSet: { response: false, resolution: false } });
    expect(await runOverdueJob()).toEqual({ response: 0, resolution: 0 });
    expect((await api(fx.t.muneera).get('/cs/conversations?overdue=any')).body.total).toBe(0);
    // The manager sets the targets from the department's own screen; an agent cannot.
    expect((await api(fx.t.arwa).get('/cs/settings')).status).toBe(403);
    expect((await api(fx.t.arwa).put('/cs/settings/cs.responseTargetMinutes', { value: { high: 30, medium: null, low: null } })).status).toBe(403);
    const listed = await api(fx.t.muneera).get('/cs/settings');
    expect(listed.body.items.find((i: { key: string }) => i.key === 'cs.responseTargetMinutes').value).toEqual({ high: null, medium: null, low: null });
    expect(listed.body.items.find((i: { key: string }) => i.key === 'cs.satisfiedFromScore')).toMatchObject({ value: 4, provisional: true });
    expect((await api(fx.t.muneera).put('/cs/settings/cs.responseTargetMinutes', { value: { high: 0 } })).status).toBe(400);
    expect((await api(fx.t.muneera).put('/cs/settings/auth.sessionIdleMinutes', { value: 5 })).status).toBe(404);
    expect((await api(fx.t.muneera).put('/cs/settings/cs.responseTargetMinutes', { value: { high: 30, medium: null, low: null } })).status).toBe(200);
    expect((await api(fx.t.muneera).put('/cs/settings/cs.resolutionTargetMinutes', { value: { high: 120, medium: null, low: null } })).status).toBe(200);
    const late = (await api(fx.t.arwa).post('/cs/conversations', conversation({ receivedAt: received, priority: 'high', subject: 'طلب متأخر' }))).body;
    expect(late).toMatchObject({ responseOverdue: true, resolutionOverdue: true, targetsSet: { response: true, resolution: true } });
    // The medium priority has no target yet: still never late.
    const medium = (await api(fx.t.arwa).post('/cs/conversations', conversation({ receivedAt: received }))).body;
    expect(medium).toMatchObject({ responseDueAt: null, responseOverdue: false });
    expect((await api(fx.t.muneera).get('/cs/conversations?overdue=any')).body.items.map((i: { number: string }) => i.number)).toEqual([late.number]);
    expect((await api(fx.t.muneera).get('/cs/home')).body.counts).toMatchObject({ overdue: 1, new: 3, myOpen: 0 });
    expect(await runOverdueJob()).toEqual({ response: 1, resolution: 1 });
    expect(await runOverdueJob()).toEqual({ response: 0, resolution: 0 });
    for (const type of ['cs.conversation.response_overdue', 'cs.conversation.resolution_overdue']) {
      expect(await Notification.countDocuments({ userId: fx.u.arwa._id, type })).toBe(1);
      expect(await Notification.countDocuments({ userId: fx.u.muneera._id, type })).toBe(1);
    }
    // A reply ends the response delay; waiting on the customer takes the resolution deadline away until he answers.
    const replied = await say(fx.t.arwa, late._id, { kind: 'outbound', body: 'نعتذر عن التأخير' });
    expect(replied.body).toMatchObject({ responseOverdue: false, resolutionOverdue: true });
    const waiting = await act(fx.t.arwa, late._id, { action: 'await_reply' });
    expect(waiting.body).toMatchObject({ resolveDueAt: null, resolutionOverdue: false });
    const resumed = await act(fx.t.arwa, late._id, { action: 'resume' });
    expect(resumed.body.resolveDueAt).toBeTruthy();
    // Raising the priority of the untargeted one gives it the targets of the new priority, from its arrival time.
    expect((await api(fx.t.arwa).patch(`/cs/conversations/${medium._id}`, { priority: 'high' })).body).toMatchObject({ responseOverdue: true, resolutionOverdue: true });
  });
});

describe('Customer Service C1 — channel adapters fill the same record [CS §6.4, §6.12; DECISIONS §27 Q1]', () => {
  it('nothing is connected; an adapter\'s message opens an unassigned conversation, the same message twice adds nothing, an agent takes it', async () => {
    const fx = await csSetup();
    expect(channelStatus().map((c) => [c.labelAr, c.connected])).toEqual([['واتساب', false], ['اتصال', false], ['بريد', false], ['منصة اجتماعية', false], ['تطبيق', false], ['الموقع الإلكتروني', false]]);
    expect((await api(fx.t.arwa).get('/cs/meta')).body.channels.every((c: { connected: boolean }) => !c.connected)).toBe(true);
    registerChannelAdapter({ name: 'test', channel: 'whatsapp', labelAr: 'اختبار', verify: () => true, parseInbound: () => [], send: async () => ({ messageId: 'x' }) });
    try {
      expect(channelStatus()[0]).toMatchObject({ connected: true, adapters: ['اختبار'] });
      const msg = { adapter: 'test', channel: 'whatsapp' as const, threadId: 't-1', messageId: 'm-1', from: { name: 'عميل تجريبي ٤', phone: '0500000014' }, body: 'السلام عليكم، أريد حاوية', at: new Date(Date.now() - 60_000) };
      const first = await ingest(msg);
      expect(first).toMatchObject({ created: true, duplicate: false });
      expect(await ingest(msg)).toMatchObject({ conversationId: first.conversationId, created: false, duplicate: true });
      expect(await ingest({ ...msg, messageId: 'm-2', body: 'هل من رد؟' })).toMatchObject({ conversationId: first.conversationId, created: false, duplicate: false });
      expect(await CsConversation.countDocuments({})).toBe(1);
      expect(await CsMessage.countDocuments({ conversationId: first.conversationId })).toBe(2);
      const c = (await api(fx.t.arwa).get(`/cs/conversations/${first.conversationId}`)).body;
      expect(c).toMatchObject({ state: 'new', typeAr: 'غير مصنف', assigneeUserId: null, firstResponseAt: null, can: { take: true } });
      expect((await api(fx.t.muneera).get('/cs/conversations?assignee=none')).body.total).toBe(1);
      // An agent takes it; then it is his.
      expect((await api(fx.t.badr).post(`/cs/conversations/${c._id}/assign`, { assigneeUserId: String(fx.u.arwa._id) })).status).toBe(403);
      expect((await api(fx.t.badr).post(`/cs/conversations/${c._id}/assign`, { assigneeUserId: String(fx.u.badr._id) })).body.assigneeName).toBe(fx.u.badr.displayNameAr);
      expect((await api(fx.t.arwa).post(`/cs/conversations/${c._id}/assign`, { assigneeUserId: String(fx.u.arwa._id) })).status).toBe(403);
      // After it is closed, a new message on the same thread opens a new conversation.
      await api(fx.t.badr).patch(`/cs/conversations/${c._id}`, { type: 'inquiry' });
      await act(fx.t.badr, c._id, { action: 'start' });
      await act(fx.t.badr, c._id, { action: 'complete', resolution: 'أُحيل للمبيعات' });
      await act(fx.t.badr, c._id, { action: 'close' });
      expect(await ingest({ ...msg, messageId: 'm-3', body: 'سؤال جديد' })).toMatchObject({ created: true });
    } finally {
      unregisterChannelAdapter('test');
    }
  });
});
