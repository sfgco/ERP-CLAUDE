import { afterEach, describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { setMailboxProvider } from '../../core/email/service';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { LegalMessage, LegalRequest, LegalVersion } from './model';
import { loginAs, makeUser } from '../../test/helpers';
import { REPRESENTATIVE, legalApi as api, legalFile, legalSetup, sendLegal, setRepresentative } from '../../test/legalFixtures';
import type { Id } from '../../db';
import type { NotificationType } from '@eayni/shared';

/**
 * Legal Affairs l1 [LEG §1, §1.1, §1.3, §1.4, §2; DECISIONS §33 a, b, c, d, Q5–Q8, Q13, Q14, Q21, Q23]: who may send, the
 * automatic fields, the email to the representative and the dev outbox, each department's own box, Legal's view of all
 * four, the executive and the system admin refused, files locked and read only by the circle, settings by the legal
 * manager only. Every name and address here is invented.
 */
const notes = async (userId: Id, type: NotificationType) => Notification.countDocuments({ userId, type });
afterEach(() => setMailboxProvider(undefined));

describe('LEG l1 — who may send [LEG §1.4; Q5, Q6; answer d]', () => {
  it('a member of each of the four departments sends; Sales, Legal, the executive and the system admin are refused with the reason, before the body is read', async () => {
    const fx = await legalSetup();
    for (const who of ['ziad', 'raghad', 'jawaher', 'haya', 'bassam'] as const) await sendLegal(fx.t[who]);
    const cases: [keyof typeof fx.t, RegExp][] = [
      ['reem', /إدارات الحوكمة والرقابة وتطوير الأعمال والمالية والموارد البشرية فقط/],
      ['maha', /الشؤون القانونية تستقبل الطلبات القانونية/],
      ['ceo', /لا تطّلع عليها الإدارة التنفيذية/],
      ['admin', /لا يطّلع عليها مدير النظام/],
    ];
    for (const [who, msg] of cases) {
      // An empty body still answers 403: the right is checked before validation.
      const res = await api(fx.t[who]).post('/legal/requests', {});
      expect(res.status, who).toBe(403);
      expect(res.body.error.message, who).toMatch(msg);
    }
    expect(await LegalRequest.countDocuments()).toBe(5);
  });

  it('a manager of another department (Sales) has no place: no menu, no list', async () => {
    const fx = await legalSetup();
    await makeUser('salesmgr@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(fx.dept.sales._id) }], { departmentId: fx.dept.sales._id, displayNameAr: 'مدير مبيعات تجريبي' });
    const token = await loginAs('salesmgr@eayni.local');
    expect((await api(token).get('/legal/meta')).body).toMatchObject({ place: false, canSend: false, officer: false });
    expect((await api(token).get('/legal/requests')).status).toBe(403);
  });

  it('the four departments are a setting: a code taken out stops its members from sending (Q5)', async () => {
    const fx = await legalSetup();
    await setSetting('legal.senderDepartmentCodes', ['governance', 'finance', 'hr'], SYSTEM_ACTOR);
    expect((await api(fx.t.raghad).post('/legal/requests', {})).status).toBe(403);
    await sendLegal(fx.t.ziad);
  });
});

describe('LEG l1 — «خانات إرسال الطلب القانوني» [LEG §2]', () => {
  it('number, department, name and date are the system\'s; the body cannot choose them', async () => {
    const fx = await legalSetup();
    const sent = await sendLegal(fx.t.ziad, { departmentId: String(fx.dept.finance._id), requesterNameAr: 'شخص آخر', number: 'LEG-1999-99999', state: 'completed' });
    expect(sent.number).toMatch(/^LEG-\d{4}-\d{5}$/);
    const doc = (await LegalRequest.findById(sent._id).lean())!;
    expect(String(doc.departmentId)).toBe(String(fx.dept.governance._id));
    expect(doc.requesterNameAr).toBe('زياد');
    expect(doc.state).toBe('sent');
    expect(doc.version).toBe(1);
    expect(Date.now() - doc.sentAt.getTime()).toBeLessThan(60_000);
    // Version 1 is the original, with its files.
    const v = await LegalVersion.find({ requestId: sent._id }).lean();
    expect(v.map((x) => [x.version, x.kind, x.byNameAr])).toEqual([[1, 'original', 'زياد']]);
    const second = await sendLegal(fx.t.raghad);
    expect(Number(second.number.slice(-5))).toBe(Number(sent.number.slice(-5)) + 1);
  });

  it('every missing field answers in Arabic; «أخرى» needs its words; the types and priorities are the spec\'s', async () => {
    const fx = await legalSetup();
    const empty = await api(fx.t.ziad).post('/legal/requests', {});
    expect(empty.status).toBe(400);
    expect(empty.body.error.message).toBe('اختر نوع الطلب');
    const msgs = (empty.body.error.details as { path: string; message: string }[]).map((d) => `${d.path}:${d.message}`);
    expect(msgs).toEqual(expect.arrayContaining(['type:اختر نوع الطلب', 'title:عنوان الطلب مطلوب', 'details:تفاصيل الطلب مطلوبة', 'priority:اختر الأولوية: عادي أو عاجل']));
    const other = await api(fx.t.ziad).post('/legal/requests', { type: 'other', title: 'طلب من نوع آخر', details: 'تفاصيل طلب من نوع آخر', priority: 'normal' });
    expect(other.status).toBe(400);
    expect(other.body.error.message).toBe('اذكر نوع الطلب عند اختيار «أخرى»');
    const meta = (await api(fx.t.ziad).get('/legal/meta')).body;
    expect(meta.types.map((x: { labelAr: string }) => x.labelAr)).toEqual(['مراجعة عقد', 'استشارة قانونية', 'صياغة عقد', 'مراجعة خطاب', 'أخرى']);
    expect(meta.priorities.map((x: { labelAr: string }) => x.labelAr)).toEqual(['عادي', 'عاجل']);
    expect(meta.states.map((x: { labelAr: string }) => x.labelAr)).toEqual(['مرسل', 'قيد المراجعة', 'يتطلب تعديلًا', 'مكتمل']);
    expect(meta).toMatchObject({ canSend: true, officer: false, senderDepartmentNameAr: 'الحوكمة والرقابة' });
    await sendLegal(fx.t.ziad, { type: 'other', typeOther: 'مراجعة لائحة داخلية' });
  });

  it('attachments: only one\'s own unclaimed files; the size limit applies only once Legal sets it (Q21)', async () => {
    const fx = await legalSetup();
    const notMine = await legalFile(fx.u.raghad);
    const res = await api(fx.t.ziad).post('/legal/requests', { type: 'contract_review', title: 'عقد تجريبي', details: 'تفاصيل العقد التجريبي', priority: 'normal', attachmentIds: [notMine] });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('أحد المرفقات غير صالح أو لا يخصك');
    const big = await legalFile(fx.u.ziad, 'ملف-كبير.pdf', 3 * 1024 * 1024);
    await sendLegal(fx.t.ziad, { attachmentIds: [big] });
    await setSetting('legal.maxAttachmentMb', 2, SYSTEM_ACTOR);
    const big2 = await legalFile(fx.u.ziad, 'ملف-كبير-2.pdf', 3 * 1024 * 1024);
    const refused = await api(fx.t.ziad).post('/legal/requests', { type: 'contract_review', title: 'عقد تجريبي', details: 'تفاصيل العقد التجريبي', priority: 'normal', attachmentIds: [big2] });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/أكبر من الحد المسموح للمرفقات القانونية \(2 ميغابايت\)/);
  });
});

describe('LEG l1 — the email to the representative and «البريد الصادر» [LEG §1.1, §1.3; answer c; Q13, Q14]', () => {
  it('with no address nothing is emailed and Legal is told; once the legal manager sets it, «إرسال مرة أخرى» goes through the dev outbox with the number and the token', async () => {
    const fx = await legalSetup();
    const sent = await sendLegal(fx.t.ziad);
    expect(sent.mail.delivery).toBe('no_recipient');
    expect(await notes(fx.u.maha._id, 'legal.request.received')).toBe(1);
    expect(await notes(fx.u.layan._id, 'legal.mail.not_sent')).toBe(1);
    expect(await notes(fx.u.ziad._id, 'legal.request.received')).toBe(0);
    await setRepresentative(fx);
    expect(await notes(fx.u.maha._id, 'legal.settings.changed')).toBe(1);
    const again = await api(fx.t.maha).post(`/legal/requests/${sent._id}/send-again`);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.mail.delivery).toBe('sent');
    const out = await api(fx.t.maha).get('/legal/outbox');
    expect(out.status).toBe(200);
    expect(out.body.devMail).toBe(true);
    const [last, first] = out.body.items;
    expect(first).toMatchObject({ number: sent.number, delivery: 'no_recipient', kind: 'request' });
    expect(last).toMatchObject({ number: sent.number, delivery: 'sent', provider: 'dev-outbox', kind: 'send_again', to: [REPRESENTATIVE] });
    const full = (await api(fx.t.maha).get(`/legal/outbox/${last._id}`)).body;
    const token = (await LegalRequest.findById(sent._id).lean())!.replyToken;
    expect(token).toMatch(/^R-[A-Z0-9]{8}$/);
    expect(full.subject).toContain(sent.number);
    expect(full.subject).toContain(token);
    expect(full.bodyText).toContain('الإدارة المرسلة: الحوكمة والرقابة');
    expect(full.bodyText).toContain('اسم مقدم الطلب: زياد');
    // A sender neither re-sends nor opens the outbox.
    const refused = await api(fx.t.ziad).post(`/legal/requests/${sent._id}/send-again`);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toBe('إعادة إرسال البريد إلى الممثل القانوني للموظف القانوني');
    expect((await api(fx.t.ziad).get('/legal/outbox')).status).toBe(403);
  });

  it('through a real provider when one is enabled; a provider failure is kept and told', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx, [REPRESENTATIVE, 'firm@example.com']);
    const sent: unknown[] = [];
    setMailboxProvider({ name: 'test-provider', enabled: true, send: async (m) => (sent.push(m), { providerMessageId: 'msg-1' }) });
    const a = await sendLegal(fx.t.raghad, { attachmentIds: [await legalFile(fx.u.raghad)] });
    expect(a.mail.delivery).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: [REPRESENTATIVE, 'firm@example.com'], from: { mailbox: 'department' } });
    expect((sent[0] as { attachmentIds: string[] }).attachmentIds).toHaveLength(1);
    setMailboxProvider({ name: 'test-provider', enabled: true, send: async () => { throw new Error('mailbox unreachable'); } });
    const b = await sendLegal(fx.t.raghad);
    expect(b.mail.delivery).toBe('failed');
    const m = await LegalMessage.findOne({ requestId: b._id }).lean();
    expect(m).toMatchObject({ delivery: 'failed', provider: 'test-provider', error: 'mailbox unreachable' });
    expect(await notes(fx.u.maha._id, 'legal.mail.not_sent')).toBe(1);
  });
});

describe('LEG l1 — «كل قسم فقط يظهر له خانته» and Legal sees the four [LEG §1; answer d; Q7]', () => {
  it('each sender sees his own, the department manager his department, Legal everything; the executive and the admin nothing', async () => {
    const fx = await legalSetup();
    const a = await sendLegal(fx.t.ziad, { attachmentIds: [await legalFile(fx.u.ziad)] });
    const b = await sendLegal(fx.t.hamad);
    const c = await sendLegal(fx.t.bassam);
    const d = await sendLegal(fx.t.raghad);
    const numbers = async (who: keyof typeof fx.t) => ((await api(fx.t[who]).get('/legal/requests')).body.items as { number: string }[]).map((x) => x.number).sort();
    expect(await numbers('ziad')).toEqual([a.number]);
    expect(await numbers('hamad')).toEqual([b.number]);
    expect(await numbers('bassam')).toEqual([a.number, b.number, c.number].sort());
    expect(await numbers('raghad')).toEqual([d.number]);
    expect(await numbers('maha')).toEqual([a.number, b.number, c.number, d.number].sort());
    expect((await api(fx.t.ziad).get(`/legal/requests/${b._id}`)).status).toBe(404);
    expect((await api(fx.t.raghad).get(`/legal/requests/${a._id}`)).status).toBe(404);
    expect((await api(fx.t.bassam).get(`/legal/requests/${a._id}`)).status).toBe(200);
    // The token is Legal's only.
    expect((await api(fx.t.ziad).get(`/legal/requests/${a._id}`)).body.replyToken).toBeNull();
    expect((await api(fx.t.maha).get(`/legal/requests/${a._id}`)).body.replyToken).toMatch(/^R-/);
    for (const who of ['ceo', 'admin', 'reem'] as const) {
      expect((await api(fx.t[who]).get('/legal/requests')).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/legal/requests/${a._id}`)).status, who).toBe(403);
      expect((await api(fx.t[who]).get('/legal/meta')).body.place, who).toBe(false);
    }
    // The files of a request: its circle only; never deleted.
    const fileId = (await LegalRequest.findById(a._id).lean())!.attachmentIds[0];
    for (const [who, ok] of [['maha', true], ['bassam', true], ['ziad', true], ['hamad', false], ['ceo', false], ['admin', false]] as const)
      expect((await api(fx.t[who]).get(`/files/${fileId}/url`)).status === 200, who).toBe(ok);
    // Nobody deletes it: a plain employee holds no delete right at all, and even a holder of `files:delete` with scope
    // «الكل» (the system admin) meets the lock.
    expect((await api(fx.t.ziad).del(`/files/${fileId}`)).status).toBe(403);
    const del = await api(fx.t.admin).del(`/files/${fileId}`);
    expect(del.status).toBe(409);
    expect(del.body.error.message).toBe('الملف جزء من سجل مؤرشف ولا يُحذف');
  });

  it('counts by status cover the caller\'s circle; filters by number, department, type, priority and text (Arabic normalised)', async () => {
    const fx = await legalSetup();
    await sendLegal(fx.t.ziad, { title: 'مراجعة اتفاقية الشراكة', priority: 'urgent' });
    await sendLegal(fx.t.raghad, { type: 'consultation', title: 'استشارة حول التعاقد' });
    const all = (await api(fx.t.maha).get('/legal/requests')).body;
    expect(all.counts).toEqual({ sent: 2, under_review: 0, needs_changes: 0, completed: 0 });
    const q = async (s: string) => ((await api(fx.t.maha).get(`/legal/requests?${s}`)).body.items as { title: string }[]).map((x) => x.title);
    expect(await q('q=اتفاقيه')).toEqual(['مراجعة اتفاقية الشراكة']);
    expect(await q(`departmentId=${fx.dept.bizdev._id}`)).toEqual(['استشارة حول التعاقد']);
    expect(await q('type=consultation')).toEqual(['استشارة حول التعاقد']);
    expect(await q('priority=urgent')).toEqual(['مراجعة اتفاقية الشراكة']);
    const bad = await api(fx.t.maha).get('/legal/requests?state=closed');
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('حالة الطلب غير معروفة');
  });
});

describe('LEG l1 — audit without content and Legal\'s settings [answer d; Q14, Q23]', () => {
  it('the audit rows carry the number, state and version, never the title or the details', async () => {
    const fx = await legalSetup();
    await sendLegal(fx.t.ziad, { title: 'عنوان سري تجريبي', details: 'تفاصيل سرية تجريبية' });
    const rows = await AuditLog.find({ resource: 'legal.requests' }).lean();
    expect(rows.length).toBeGreaterThan(0);
    const text = JSON.stringify(rows);
    expect(text).not.toContain('عنوان سري');
    expect(text).not.toContain('تفاصيل سرية');
    expect(text).toMatch(/LEG-\d{4}-\d{5}/);
  });

  it('only the legal manager edits Legal\'s settings; the admin settings page refuses them; every owner value ships empty', async () => {
    const fx = await legalSetup();
    const list = await api(fx.t.maha).get('/legal/settings');
    expect(list.status).toBe(200);
    expect(list.body.canEdit).toBe(false);
    const values = Object.fromEntries((list.body.items as { key: string; value: unknown }[]).map((i) => [i.key, i.value]));
    expect(values).toEqual({
      'legal.representativeEmails': [],
      'legal.mailboxAddress': '',
      'legal.senderDepartmentCodes': ['governance', 'business_development', 'finance', 'hr'],
      'legal.noReplyAlertDays': {},
      'legal.maxAttachmentMb': null,
    });
    const maha = await api(fx.t.maha).put('/legal/settings/legal.representativeEmails', {});
    expect(maha.status).toBe(403);
    expect(maha.body.error.message).toBe('إعدادات الشؤون القانونية لمدير الشؤون القانونية');
    expect((await api(fx.t.ziad).get('/legal/settings')).status).toBe(403);
    const bad = await api(fx.t.layan).put('/legal/settings/legal.representativeEmails', { value: ['ليس بريدا'] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('عنوان بريد إلكتروني غير صحيح');
    const admin = await api(fx.t.admin).put('/settings/legal.representativeEmails', { value: [REPRESENTATIVE] });
    expect(admin.status).toBe(403);
    expect(admin.body.error.message).toMatch(/إعدادات الشؤون القانونية تُعدَّل من صفحة/);
    await setRepresentative(fx);
    expect((await api(fx.t.layan).get('/legal/settings')).body.canEdit).toBe(true);
  });
});
