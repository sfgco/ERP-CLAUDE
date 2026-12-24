import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { LegalEvent, LegalInbound, LegalMessage, LegalRequest } from './model';
import { receiveInbound, requireDevMail } from './inbound';
import { REPRESENTATIVE, legalApi as api, legalFile, legalSetup, sendLegal, setRepresentative, type LegalFx } from '../../test/legalFixtures';
import type { Id } from '../../db';
import type { NotificationType } from '@eayni/shared';

/**
 * Legal Affairs l2 [LEG §1 «ربط ثنائي الاتجاه», §1.2, §1.3, §1.7, §3 «تاريخ الاستلام» «الرد القانوني» «حالة الطلب»;
 * DECISIONS §33 a, c, Q9–Q11, Q15, Q16, Q26, Q27]: the inbound port and its matching, «ردود غير مطابقة», the officer's
 * reply and the state moves. Every name and address here is invented; addresses use `example.com`.
 */
const notes = async (userId: Id, type: NotificationType) => Notification.countDocuments({ userId, type });
const tokenOf = async (id: string) => (await LegalRequest.findById(id).lean())!.replyToken as string;

/** The representative's reply through the dev simulator (what the officer types on «محاكاة رد»). */
async function simulate(fx: LegalFx, body: Record<string, unknown>) {
  const res = await api(fx.t.maha).post('/legal/inbound/simulate', { from: REPRESENTATIVE, body: 'نفيدكم بمراجعة العقد ولا ملاحظات جوهرية', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; match: string; reason: string | null; requestId: string | null };
}

describe('LEG l2 — a matched reply lands on its request [LEG §1.2, §1.7, §3; answer c]', () => {
  it('number and token from a configured address: kept with its files, «مرسل» → «قيد المراجعة», the department told, the token hidden from it', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const sent = await sendLegal(fx.t.ziad);
    const token = await tokenOf(sent._id);
    const file = await legalFile(fx.u.maha, 'رد-الممثل.pdf');
    const inbound = await simulate(fx, { subject: `رد: ${sent.number} · ${token} · مراجعة عقد تجريبي`, attachmentIds: [file] });
    expect(inbound).toMatchObject({ match: 'matched', reason: null, requestId: sent._id });
    const doc = (await LegalRequest.findById(sent._id).lean())!;
    expect(doc).toMatchObject({ state: 'under_review', replyCount: 1 });
    expect(doc.firstReplyAt).toBeTruthy();
    const view = (await api(fx.t.ziad).get(`/legal/requests/${sent._id}`)).body;
    const reply = view.messages.find((m: { kind: string }) => m.kind === 'representative_reply');
    expect(reply).toMatchObject({ direction: 'in', delivery: 'received', attachedManually: false, from: REPRESENTATIVE });
    expect(reply.attachments.map((f: { fileName: string }) => f.fileName)).toEqual(['رد-الممثل.pdf']);
    expect(reply.subject).not.toContain(token);
    expect(view.events.map((e: { type: string }) => e.type)).toContain('reply_received');
    for (const who of ['ziad', 'bassam'] as const) expect(await notes(fx.u[who]._id, 'legal.reply.received'), who).toBe(1);
    expect(await notes(fx.u.hamad._id, 'legal.reply.received')).toBe(0);
    // The reply's files: the request's circle reads them, nobody else.
    for (const [who, ok] of [['ziad', true], ['bassam', true], ['maha', true], ['hamad', false], ['raghad', false], ['ceo', false], ['admin', false]] as const)
      expect((await api(fx.t[who]).get(`/files/${file}/url`)).status === 200, who).toBe(ok);
  });

  it('the references may sit in the body when the subject lost them; upper or lower case', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const sent = await sendLegal(fx.t.raghad);
    const token = await tokenOf(sent._id);
    const inbound = await simulate(fx, { subject: 'بخصوص طلبكم', body: `مرفق الرد على الطلب ${sent.number.toLowerCase()} رمز ${token.toLowerCase()}` });
    expect(inbound.match).toBe('matched');
  });

  it('the same mail delivered twice is stored once and counted once', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const sent = await sendLegal(fx.t.ziad);
    const mail = { messageId: 'provider-msg-1', from: REPRESENTATIVE, subject: `${sent.number} · ${await tokenOf(sent._id)}`, bodyText: 'رد تجريبي', source: 'provider' as const };
    const a = await receiveInbound(mail);
    const b = await receiveInbound(mail);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(await LegalInbound.countDocuments()).toBe(1);
    expect(await LegalMessage.countDocuments({ requestId: sent._id, kind: 'representative_reply' })).toBe(1);
    expect((await LegalRequest.findById(sent._id).lean())!.replyCount).toBe(1);
  });
});

describe('LEG l2 — «ردود غير مطابقة»: never attached automatically [answer c; Q15]', () => {
  it('an unknown sender, a missing reference, an unknown number and a wrong token each wait with their reason; the request is untouched', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const sent = await sendLegal(fx.t.ziad);
    const token = await tokenOf(sent._id);
    const cases: [Record<string, unknown>, string][] = [
      [{ from: 'someone@example.com', subject: `${sent.number} · ${token}` }, 'unknown_sender'],
      [{ subject: `${sent.number} بدون رمز` }, 'no_reference'],
      [{ subject: `LEG-2026-99999 · ${token}` }, 'unknown_request'],
      [{ subject: `${sent.number} · R-AAAAAAAA` }, 'token_mismatch'],
    ];
    for (const [body, reason] of cases) expect(await simulate(fx, body), reason).toMatchObject({ match: 'unmatched', reason, requestId: null });
    expect((await LegalRequest.findById(sent._id).lean())).toMatchObject({ state: 'sent', replyCount: 0 });
    expect(await LegalMessage.countDocuments({ direction: 'in' })).toBe(0);
    expect(await notes(fx.u.maha._id, 'legal.reply.unmatched')).toBe(4);
    const queue = (await api(fx.t.maha).get('/legal/inbound')).body;
    expect(queue.waiting).toBe(4);
    expect(queue.items.map((i: { reasonAr: string }) => i.reasonAr)).toEqual(
      expect.arrayContaining(['المرسل ليس من عناوين الممثل القانوني', 'لا تحمل الرسالة رقم الطلب ورمز الرد', 'رقم الطلب غير موجود', 'رمز الرد لا يطابق الطلب']),
    );
  });

  it('with no representative set, every mail waits as an unknown sender', async () => {
    const fx = await legalSetup();
    const sent = await sendLegal(fx.t.ziad);
    expect(await simulate(fx, { subject: `${sent.number} · ${await tokenOf(sent._id)}` })).toMatchObject({ match: 'unmatched', reason: 'unknown_sender' });
  });

  it('Legal attaches by number or discards with a reason, once; the department never reaches the queue', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const sent = await sendLegal(fx.t.ziad);
    const a = await simulate(fx, { subject: 'رد بلا مرجع' });
    const b = await simulate(fx, { from: 'spam@example.com', subject: 'رسالة غير متعلقة' });
    for (const who of ['ziad', 'bassam'] as const) {
      const res = await api(fx.t[who]).get('/legal/inbound');
      expect(res.status).toBe(403);
      expect(res.body.error.message).toBe('«ردود غير مطابقة» للموظف القانوني');
      expect((await api(fx.t[who]).post(`/legal/inbound/${a._id}/attach`, {})).status).toBe(403);
    }
    expect((await api(fx.t.ceo).get('/legal/inbound')).status).toBe(403);
    const wrong = await api(fx.t.maha).post(`/legal/inbound/${a._id}/attach`, { requestNumber: 'LEG-2026-99999' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toBe('لا يوجد طلب قانوني بالرقم LEG-2026-99999');
    const ok = await api(fx.t.maha).post(`/legal/inbound/${a._id}/attach`, { requestNumber: sent.number.toLowerCase(), note: 'الرد يخص هذا الطلب بحسب المحتوى' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ match: 'attached', requestId: sent._id, decidedByNameAr: 'مها' });
    const again = await api(fx.t.maha).post(`/legal/inbound/${a._id}/attach`, { requestNumber: sent.number });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe('الرسالة «أُرفق بطلب» ولا تُقرَّر مرة أخرى');
    const view = (await api(fx.t.ziad).get(`/legal/requests/${sent._id}`)).body;
    expect(view.state).toBe('under_review');
    expect(view.messages.find((m: { kind: string }) => m.kind === 'representative_reply')).toMatchObject({ attachedManually: true, byNameAr: 'مها' });
    expect(view.events.map((e: { type: string }) => e.type)).toContain('reply_attached');
    const noReason = await api(fx.t.maha).post(`/legal/inbound/${b._id}/discard`, {});
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.message).toBe('اذكر سبب الاستبعاد');
    const discarded = await api(fx.t.maha).post(`/legal/inbound/${b._id}/discard`, { reason: 'رسالة لا تخص أي طلب' });
    expect(discarded.body).toMatchObject({ match: 'discarded', requestId: null, decisionNote: 'رسالة لا تخص أي طلب' });
    expect((await api(fx.t.maha).post(`/legal/inbound/${b._id}/attach`, { requestNumber: sent.number })).status).toBe(409);
    expect((await api(fx.t.maha).get('/legal/inbound')).body.waiting).toBe(0);
    expect((await api(fx.t.maha).get('/legal/inbound?match=all')).body.items).toHaveLength(2);
  });

  it('the simulator is refused in production with the reason', () => {
    expect(() => requireDevMail(true)).toThrow('محاكاة رد الممثل القانوني متاحة خارج بيئة الإنتاج فقط؛ تصل الردود الحقيقية من بريد الجمعية بعد ربطه');
    expect(() => requireDevMail(false)).not.toThrow();
  });
});

describe('LEG l2 — the officer\'s reply and the states [LEG §3; answer a; Q9–Q11, Q16]', () => {
  it('only Legal moves a state; «مكتمل» needs a legal reply; «يتطلب تعديلًا» carries the changes; «مكتمل» is final', async () => {
    const fx = await legalSetup();
    const sent = await sendLegal(fx.t.ziad);
    const path = `/legal/requests/${sent._id}`;
    for (const [who, step, msg] of [
      ['ziad', 'start-review', 'بدء المراجعة للموظف القانوني'],
      ['bassam', 'complete', 'إكمال الطلب للموظف القانوني'],
      ['ziad', 'reply', 'الرد القانوني داخل المنصة للموظف القانوني'],
    ] as const) {
      const res = await api(fx.t[who]).post(`${path}/${step}`, {});
      expect(res.status, `${who} ${step}`).toBe(403);
      expect(res.body.error.message).toBe(msg);
    }
    expect((await api(fx.t.ceo).post(`${path}/start-review`)).status).toBe(403);
    const early = await api(fx.t.maha).post(`${path}/complete`, {});
    expect(early.status).toBe(409);
    expect(early.body.error.message).toMatch(/^لا يكتمل الطلب قبل وجود رد قانوني/);
    const started = await api(fx.t.maha).post(`${path}/start-review`);
    expect(started.status).toBe(200);
    expect(started.body.state).toBe('under_review');
    expect((await api(fx.t.maha).post(`${path}/start-review`)).body.error.message).toBe('بدء المراجعة لطلب «مرسل» فقط؛ الطلب الآن «قيد المراجعة»');
    const empty = await api(fx.t.maha).post(`${path}/reply`, {});
    expect(empty.status).toBe(400);
    expect(empty.body.error.message).toBe('نص الرد مطلوب');
    const file = await legalFile(fx.u.maha, 'ملاحظات-قانونية.pdf');
    const changes = await api(fx.t.maha).post(`${path}/reply`, { body: 'يلزم تعديل بند المدة وإضافة بند فسخ', attachmentIds: [file], outcome: 'needs_changes' });
    expect(changes.status, JSON.stringify(changes.body)).toBe(200);
    expect(changes.body).toMatchObject({ state: 'needs_changes', replyCount: 1 });
    for (const who of ['ziad', 'bassam'] as const) expect(await notes(fx.u[who]._id, 'legal.request.changes_requested'), who).toBe(1);
    // The officer's documents are the request's: its circle reads them.
    expect((await api(fx.t.ziad).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.hamad).get(`/files/${file}/url`)).status).toBe(403);
    const done = await api(fx.t.maha).post(`${path}/complete`, { note: 'اكتملت المراجعة' });
    expect(done.status).toBe(200);
    expect(done.body.state).toBe('completed');
    expect(done.body.completedAt).toBeTruthy();
    expect(await notes(fx.u.ziad._id, 'legal.request.completed')).toBe(1);
    for (const step of ['complete', 'reply', 'send-again', 'start-review']) {
      const res = await api(fx.t.maha).post(`${path}/${step}`, step === 'reply' ? { body: 'رد بعد الاكتمال' } : {});
      expect(res.status, step).toBe(409);
      expect(res.body.error.message, step).toMatch(/«مكتمل»/);
    }
    expect((await LegalEvent.find({ requestId: sent._id }).lean()).map((e) => e.type)).toEqual(expect.arrayContaining(['created', 'review_started', 'changes_requested', 'completed']));
  });

  it('a reply with «مكتمل» closes in one step; a reply without an outcome moves «مرسل» to «قيد المراجعة»', async () => {
    const fx = await legalSetup();
    const a = await sendLegal(fx.t.haya);
    const closed = await api(fx.t.maha).post(`/legal/requests/${a._id}/reply`, { body: 'الرأي القانوني النهائي: لا مانع', outcome: 'completed' });
    expect(closed.body).toMatchObject({ state: 'completed', replyCount: 1 });
    const b = await sendLegal(fx.t.jawaher);
    const plain = await api(fx.t.maha).post(`/legal/requests/${b._id}/reply`, { body: 'استلمنا الطلب وجارٍ العمل عليه' });
    expect(plain.body).toMatchObject({ state: 'under_review', replyCount: 1 });
    expect(plain.body.can).toMatchObject({ reply: true, complete: true, startReview: false });
    expect(await notes(fx.u.jawaher._id, 'legal.reply.received')).toBe(1);
    const bad = await api(fx.t.maha).post(`/legal/requests/${b._id}/reply`, { body: 'رد قانوني', outcome: 'closed' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('اختر نتيجة الرد');
  });

  it('a representative\'s reply after «مكتمل» is kept and told; the state stays', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const sent = await sendLegal(fx.t.ziad);
    await api(fx.t.maha).post(`/legal/requests/${sent._id}/reply`, { body: 'الرد النهائي', outcome: 'completed' });
    const late = await simulate(fx, { subject: `${sent.number} · ${await tokenOf(sent._id)} · رد متأخر` });
    expect(late.match).toBe('matched');
    const doc = (await LegalRequest.findById(sent._id).lean())!;
    expect(doc).toMatchObject({ state: 'completed', replyCount: 2 });
    const ev = await LegalEvent.findOne({ requestId: sent._id, type: 'reply_received' }).lean();
    expect(ev!.note).toBe('وصل الرد بعد اكتمال الطلب؛ بقيت الحالة «مكتمل»');
  });
});
