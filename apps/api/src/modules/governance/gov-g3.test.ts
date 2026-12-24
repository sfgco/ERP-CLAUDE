import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { GovEvent, GovNote } from './model';
import { runActionReminders } from './jobs';
import { dayFromToday, english, govApi as api, govFile, govSetup, messagesOf, type GovFx } from '../../test/govFixtures';
import type { Id } from '../../db';
import type { NotificationType } from '@eayni/shared';

/**
 * Governance g3 [GOV §1.10, §2 «تسجيل الملاحظات» «طلب إجراء تصحيحي»; DECISIONS §34 Q14, Q15]: a note on a department,
 * corrective actions with their responsible and deadline, the reply with proof, closing and returning, closing the
 * note, reminders on working days, who reads what. Every name and text here is invented.
 */
const notes = async (userId: Id, type: NotificationType) => Notification.countDocuments({ userId, type });
async function registerNote(fx: GovFx, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.ziad).post('/governance/notes', {
    departmentId: String(fx.dept.sales._id),
    kind: 'violation',
    title: 'تأخر تحديث سجل العملاء',
    description: 'لم تُحدَّث بيانات عدد من العملاء منذ ثلاثة أشهر',
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; state: string };
}
async function requestAction(fx: GovFx, noteId: string, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.ziad).post(`/governance/notes/${noteId}/actions`, { responsibleUserId: String(fx.u.reem._id), required: 'تحديث بيانات العملاء المتأخرة', deadline: dayFromToday(7), ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { actions: { seq: number; state: string }[] };
}

describe('GOV g3 — registering a note [GOV §1.10, §2 «تسجيل الملاحظات»]', () => {
  it('a Governance member registers; the department manager is told; others are refused before the body is read', async () => {
    const fx = await govSetup();
    const n = await registerNote(fx, { employeeUserId: String(fx.u.majed._id), attachmentIds: [await govFile(fx.u.ziad)] });
    expect(n.number).toMatch(/^GON-\d{4}-\d{5}$/);
    expect(n).toMatchObject({ state: 'open', stateAr: 'مفتوحة', kindAr: 'مخالفة', employeeName: 'ماجد', departmentNameAr: 'المبيعات' });
    expect(await notes(fx.u.sultan._id, 'gov.note.registered')).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'governance.notes', action: 'create' })).toBe(1);
    for (const who of ['reem', 'sultan', 'ceo', 'admin'] as const) expect((await api(fx.t[who]).post('/governance/notes', {})).status, who).toBe(403);
  });

  it('every missing field is named in Arabic; the employee concerned belongs to the department', async () => {
    const fx = await govSetup();
    const empty = await api(fx.t.ziad).post('/governance/notes', {});
    const msgs = messagesOf(empty.body);
    for (const m of ['اختر الإدارة', 'اختر نوع الملاحظة: مخالفة أو ملاحظة إدارية', 'عنوان الملاحظة مطلوب', 'وصف الملاحظة مطلوب']) expect(msgs).toContain(m);
    expect(msgs.filter(english)).toEqual([]);
    const wrong = await api(fx.t.ziad).post('/governance/notes', { departmentId: String(fx.dept.sales._id), kind: 'administrative', title: 'ملاحظة', description: 'وصف الملاحظة', employeeUserId: String(fx.u.rashed._id) });
    expect(wrong.body.error.message).toBe('راشد ليس من موظفي المبيعات');
  });
});

describe('GOV g3 — «طلب إجراء تصحيحي — تحديد المسؤول والمدة المطلوبة للمعالجة» [GOV §2]', () => {
  it('the full cycle: request, reply with proof, close; Governance closes the note by hand once every action is closed (owner 2026-12-09)', async () => {
    const fx = await govSetup();
    const n = await registerNote(fx);
    const withAction = await requestAction(fx, n._id);
    expect(withAction.actions[0]).toMatchObject({ seq: 1, state: 'requested', stateAr: 'مطلوب', responsibleName: 'ريم' });
    expect(await notes(fx.u.reem._id, 'gov.action.requested')).toBe(1);
    // The note cannot close while an action is open.
    const early = await api(fx.t.ziad).post(`/governance/notes/${n._id}/close`, {});
    expect(early.status).toBe(409);
    expect(early.body.error.message).toBe('تُغلق الملاحظة بعد إغلاق كل إجراءاتها التصحيحية');
    // Closing before the reply is refused.
    expect((await api(fx.t.bassam).post(`/governance/notes/${n._id}/actions/1/close`)).body.error.message).toBe('لا يُغلق الإجراء قبل رد المسؤول عنه');
    const noProof = await api(fx.t.reem).post(`/governance/notes/${n._id}/actions/1/reply`, { text: 'تم التحديث' });
    expect(noProof.body.error.message).toBe('أرفق ما يثبت المعالجة');
    const reply = await api(fx.t.reem).post(`/governance/notes/${n._id}/actions/1/reply`, { text: 'حدّثنا بيانات العملاء كلها', attachmentIds: [await govFile(fx.u.reem)] });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body.actions[0].state).toBe('replied');
    expect(await notes(fx.u.ziad._id, 'gov.action.replied')).toBe(1);
    const closed = await api(fx.t.bassam).post(`/governance/notes/${n._id}/actions/1/close`);
    expect(closed.body.actions[0]).toMatchObject({ state: 'closed', stateAr: 'مغلق', closedByName: 'بسام' });
    expect(closed.body.can.close).toBe(true);
    // The last action closed: the note stays open until Governance closes it by hand.
    expect(closed.body).toMatchObject({ state: 'open' });
    expect((await GovNote.findById(n._id).lean())?.state).toBe('open');
    const done = await api(fx.t.ziad).post(`/governance/notes/${n._id}/close`, {});
    expect(done.body).toMatchObject({ state: 'closed', stateAr: 'مغلقة' });
    expect((await GovEvent.find({ recordId: n._id }).sort({ at: 1 }).lean()).map((e) => e.type)).toEqual(['registered', 'action_requested', 'action_replied', 'action_closed', 'closed']);
    // A closed note takes no new action.
    expect((await api(fx.t.ziad).post(`/governance/notes/${n._id}/actions`, { responsibleUserId: String(fx.u.reem._id), required: 'إجراء آخر', deadline: dayFromToday(3) })).status).toBe(409);
  });

  it('return with a reason; the responsible replies again; a note without actions closes only with a closing note', async () => {
    const fx = await govSetup();
    const n = await registerNote(fx);
    await requestAction(fx, n._id);
    await api(fx.t.reem).post(`/governance/notes/${n._id}/actions/1/reply`, { text: 'تمت المعالجة', attachmentIds: [await govFile(fx.u.reem)] });
    expect((await api(fx.t.ziad).post(`/governance/notes/${n._id}/actions/1/return`, {})).body.error.message).toBe('اذكر سبب الإعادة');
    const back = await api(fx.t.ziad).post(`/governance/notes/${n._id}/actions/1/return`, { reason: 'التحديث لم يشمل كل العملاء' });
    expect(back.body.actions[0]).toMatchObject({ state: 'returned', returnReason: 'التحديث لم يشمل كل العملاء' });
    expect(await notes(fx.u.reem._id, 'gov.action.returned')).toBe(1);
    expect((await api(fx.t.reem).post(`/governance/notes/${n._id}/actions/1/reply`, { text: 'أكملنا البقية', attachmentIds: [await govFile(fx.u.reem)] })).status).toBe(200);
    const other = await registerNote(fx, { kind: 'administrative', title: 'ملاحظة إدارية للمتابعة' });
    const bare = await api(fx.t.ziad).post(`/governance/notes/${other._id}/close`, {});
    expect(bare.status).toBe(400);
    expect(bare.body.error.message).toMatch(/اكتب ملاحظة الإغلاق/);
    expect((await api(fx.t.ziad).post(`/governance/notes/${other._id}/close`, { note: 'عولجت في اجتماع الإدارة' })).body.state).toBe('closed');
  });

  it('the responsible belongs to the department (or manages it); the deadline never precedes today; missing fields in Arabic', async () => {
    const fx = await govSetup();
    const n = await registerNote(fx);
    const empty = await api(fx.t.ziad).post(`/governance/notes/${n._id}/actions`, {});
    for (const m of ['اختر المسؤول عن الإجراء', 'اكتب الإجراء المطلوب', 'موعد المعالجة مطلوب']) expect(messagesOf(empty.body)).toContain(m);
    expect(messagesOf(empty.body).filter(english)).toEqual([]);
    const wrong = await api(fx.t.ziad).post(`/governance/notes/${n._id}/actions`, { responsibleUserId: String(fx.u.rashed._id), required: 'إجراء', deadline: dayFromToday(-1) });
    expect(messagesOf(wrong.body)).toEqual(expect.arrayContaining(['راشد ليس من موظفي المبيعات', 'موعد المعالجة لا يسبق اليوم']));
    await requestAction(fx, n._id, { responsibleUserId: String(fx.u.sultan._id) });
  });

  it('who answers, who closes: 403 with the reason before the body is read; a responsible never closes his own action', async () => {
    const fx = await govSetup();
    const n = await registerNote(fx);
    await requestAction(fx, n._id);
    const gov = await api(fx.t.ziad).post(`/governance/notes/${n._id}/actions/1/reply`, {});
    expect(gov.status).toBe(403);
    expect(gov.body.error.message).toBe('الرد على الإجراء التصحيحي للمسؤول عنه فقط');
    for (const who of ['reem', 'sultan', 'ceo'] as const) expect((await api(fx.t[who]).post(`/governance/notes/${n._id}/actions/1/close`)).status, who).toBe(403);
    // An action on a Governance note whose responsible is a Governance member: another member closes it.
    const own = await registerNote(fx, { departmentId: String(fx.dept.governance._id) });
    await api(fx.t.bassam).post(`/governance/notes/${own._id}/actions`, { responsibleUserId: String(fx.u.ziad._id), required: 'توثيق الإجراءات', deadline: dayFromToday(5) });
    await api(fx.t.ziad).post(`/governance/notes/${own._id}/actions/1/reply`, { text: 'تمت المعالجة', attachmentIds: [await govFile(fx.u.ziad)] });
    expect((await api(fx.t.ziad).post(`/governance/notes/${own._id}/actions/1/close`)).status).toBe(403);
    expect((await api(fx.t.hamad).post(`/governance/notes/${own._id}/actions/1/close`)).status).toBe(200);
  });
});

describe('GOV g3 — who reads a note [GOV §1.10; answer b]', () => {
  it('Governance and the executive read all; the department manager his department\'s; a responsible his note; others 404', async () => {
    const fx = await govSetup();
    const sales = await registerNote(fx);
    const ops = await registerNote(fx, { departmentId: String(fx.dept.ops._id), title: 'ملاحظة على التشغيل' });
    await requestAction(fx, sales._id);
    expect((await api(fx.t.ceo).get('/governance/notes')).body.total).toBe(2);
    expect((await api(fx.t.sultan).get('/governance/notes')).body.items.map((n: { _id: string }) => n._id)).toEqual([sales._id]);
    expect((await api(fx.t.sultan).get(`/governance/notes/${ops._id}`)).status).toBe(404);
    expect((await api(fx.t.reem).get(`/governance/notes/${sales._id}`)).status).toBe(200);
    expect((await api(fx.t.majed).get(`/governance/notes/${sales._id}`)).status).toBe(404);
    expect((await api(fx.t.majed).get('/governance/notes')).body.total).toBe(0);
    expect((await api(fx.t.ziad).get('/governance/notes?kind=violation&state=open')).body.total).toBe(2);
    expect((await api(fx.t.ziad).get(`/governance/notes?q=${encodeURIComponent('التشغيل')}`)).body.total).toBe(1);
  });

  it('the corrective action shows in the responsible\'s «مهامي»', async () => {
    const fx = await govSetup();
    const n = await registerNote(fx);
    await requestAction(fx, n._id);
    const items = (await api(fx.t.reem).get('/tasks/related')).body.items as { source: string; number: string; link: string }[];
    expect(items.find((i) => i.source === 'gov_action')).toMatchObject({ number: n.number, link: `/governance/notes/${n._id}` });
  });
});

describe('GOV g3 — reminders on working days [GOV §1.9, §1.10; Q15]', () => {
  it('a reminder before the deadline, one overdue alert to the responsible, his manager and the note\'s author; late filter', async () => {
    const fx = await govSetup();
    const n = await registerNote(fx);
    await requestAction(fx, n._id, { deadline: dayFromToday(1) });
    expect((await runActionReminders()).reminded).toBe(1);
    expect((await runActionReminders()).reminded).toBe(0);
    await GovNote.updateOne({ _id: n._id }, { $set: { 'actions.0.deadline': dayFromToday(-1) } });
    expect((await runActionReminders()).overdue).toBe(1);
    for (const who of ['reem', 'sultan', 'ziad'] as const) expect(await notes(fx.u[who]._id, 'gov.action.overdue'), who).toBe(1);
    expect((await runActionReminders()).overdue).toBe(0);
    expect((await api(fx.t.ziad).get('/governance/notes?overdue=true')).body.total).toBe(1);
  });
});

describe('GOV g3 — every write answers an empty body in Arabic', () => {
  it('no English message on any note write', async () => {
    const fx = await govSetup();
    const n = await registerNote(fx);
    await requestAction(fx, n._id);
    await api(fx.t.reem).post(`/governance/notes/${n._id}/actions/1/reply`, { text: 'تمت المعالجة', attachmentIds: [await govFile(fx.u.reem)] });
    const writes: [keyof GovFx['t'], string][] = [
      ['ziad', '/governance/notes'],
      ['ziad', `/governance/notes/${n._id}/actions`],
      ['ziad', `/governance/notes/${n._id}/actions/1/return`],
    ];
    for (const [who, path] of writes) {
      const res = await api(fx.t[who]).post(path, {});
      expect(res.status, path).toBe(400);
      expect(messagesOf(res.body).filter(english), path).toEqual([]);
    }
    const other = await registerNote(fx);
    const close = await api(fx.t.ziad).post(`/governance/notes/${other._id}/close`, {});
    expect(close.status).toBe(400);
    expect(messagesOf(close.body).filter(english)).toEqual([]);
    const reply = await api(fx.t.sultan).post(`/governance/notes/${n._id}/actions/1/reply`, {});
    expect(reply.status).toBe(403);
  });
});
