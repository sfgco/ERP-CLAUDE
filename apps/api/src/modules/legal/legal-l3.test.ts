import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { LegalMessage, LegalRequest, LegalVersion } from './model';
import { REPRESENTATIVE, legalApi as api, legalFile, legalSetup, sendLegal, setRepresentative } from '../../test/legalFixtures';

/**
 * Legal Affairs l3 [LEG §1.5, §1.6, §3 «التعديلات» «إعادة الإرسال» «سجل التعديلات»; DECISIONS §33 Q8, Q22]: edit and
 * resend with the version history. Every name and address here is invented.
 */
const resendBody = (extra: Record<string, unknown> = {}) => ({
  type: 'contract_review',
  title: 'مراجعة عقد تجريبي (معدل)',
  details: 'عدّلنا بند المدة كما طُلب وأضفنا بند الفسخ',
  priority: 'urgent',
  changeNote: 'تعديل بند المدة وإضافة بند الفسخ',
  ...extra,
});

describe('LEG l3 — who may edit and resend [LEG §1.5; Q8]', () => {
  it('the sender and his department manager only; Legal, another member, another department and the executive are refused before the body is read', async () => {
    const fx = await legalSetup();
    const sent = await sendLegal(fx.t.ziad);
    const path = `/legal/requests/${sent._id}/resend`;
    const maha = await api(fx.t.maha).post(path, {});
    expect(maha.status).toBe(403);
    expect(maha.body.error.message).toBe('تعديل الطلب وإعادة إرساله للإدارة المرسلة: مقدم الطلب أو مدير إدارته');
    // Outside the circle the request does not exist.
    for (const who of ['hamad', 'raghad'] as const) expect((await api(fx.t[who]).post(path, {})).status, who).toBe(404);
    expect((await api(fx.t.ceo).post(path, {})).status).toBe(403);
    const empty = await api(fx.t.ziad).post(path, {});
    expect(empty.status).toBe(400);
    expect(empty.body.error.message).toBe('اختر نوع الطلب');
    expect(empty.body.error.details.map((d: { path: string; message: string }) => `${d.path}:${d.message}`)).toContain('changeNote:اذكر التعديلات التي أُجريت');
    const noNote = await api(fx.t.ziad).post(path, resendBody({ changeNote: '' }));
    expect(noNote.status).toBe(400);
    expect(noNote.body.error.message).toBe('اذكر التعديلات التي أُجريت');
    const view = (await api(fx.t.ziad).get(`/legal/requests/${sent._id}`)).body;
    expect(view.can).toMatchObject({ resend: true });
    expect((await api(fx.t.maha).get(`/legal/requests/${sent._id}`)).body.can.resend).toBe(false);
  });
});

describe('LEG l3 — version n+1 keeps version n untouched [LEG §1.6, §3 «سجل التعديلات»]', () => {
  it('a new version with its files and what was changed; the earlier one intact; back to «مرسل»; Legal told; the same number and token mailed', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const first = await legalFile(fx.u.ziad, 'النسخة-الأولى.pdf');
    const sent = await sendLegal(fx.t.ziad, { attachmentIds: [first] });
    await api(fx.t.maha).post(`/legal/requests/${sent._id}/reply`, { body: 'يلزم تعديل بند المدة', outcome: 'needs_changes' });
    const token = (await LegalRequest.findById(sent._id).lean())!.replyToken;
    const second = await legalFile(fx.u.ziad, 'النسخة-الثانية.pdf');
    const res = await api(fx.t.ziad).post(`/legal/requests/${sent._id}/resend`, resendBody({ attachmentIds: [second] }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ version: 2, state: 'sent', title: 'مراجعة عقد تجريبي (معدل)', priority: 'urgent', number: sent.number });
    expect(res.body.mail.delivery).toBe('sent');
    const versions = await LegalVersion.find({ requestId: sent._id }).sort({ version: 1 }).lean();
    expect(versions.map((v) => [v.version, v.kind, v.title, v.attachmentIds.map(String)])).toEqual([
      [1, 'original', 'مراجعة عقد تجريبي', [first]],
      [2, 'resend', 'مراجعة عقد تجريبي (معدل)', [second]],
    ]);
    expect(versions[1].changeNote).toBe('تعديل بند المدة وإضافة بند الفسخ');
    // The earlier version's file stays readable and can never be deleted.
    expect((await api(fx.t.bassam).get(`/files/${first}/url`)).status).toBe(200);
    expect((await api(fx.t.admin).del(`/files/${first}`)).status).toBe(409);
    const mail = await LegalMessage.findOne({ requestId: sent._id, kind: 'resend' }).lean();
    expect(mail).toMatchObject({ version: 2, delivery: 'sent', to: [REPRESENTATIVE] });
    expect(mail!.subject).toContain(sent.number);
    expect(mail!.subject).toContain(token);
    expect(mail!.bodyText).toContain('تعديل بند المدة وإضافة بند الفسخ');
    expect(await Notification.countDocuments({ userId: fx.u.maha._id, type: 'legal.request.resent' })).toBe(1);
    const page = (await api(fx.t.ziad).get(`/legal/requests/${sent._id}`)).body;
    expect(page.versions.map((v: { version: number; current: boolean }) => [v.version, v.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(page.events.map((e: { type: string }) => e.type)).toContain('resent');
    // A reply to version 2 is counted on version 2.
    const reply = await api(fx.t.maha).post(`/legal/requests/${sent._id}/reply`, { body: 'لا ملاحظات على النسخة المعدلة', outcome: 'completed' });
    expect(reply.body.messages.at(-1)).toMatchObject({ kind: 'officer_reply', version: 2 });
  });

  it('a department manager resends his employee\'s request keeping the employee\'s files; another request\'s file is refused', async () => {
    const fx = await legalSetup();
    const kept = await legalFile(fx.u.ziad, 'مرفق-زياد.pdf');
    const sent = await sendLegal(fx.t.ziad, { attachmentIds: [kept] });
    const ok = await api(fx.t.bassam).post(`/legal/requests/${sent._id}/resend`, resendBody({ attachmentIds: [kept] }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.versions[0]).toMatchObject({ version: 2, byNameAr: 'بسام' });
    const other = await legalFile(fx.u.hamad, 'ملف-آخر.pdf');
    await sendLegal(fx.t.hamad, { attachmentIds: [other] });
    const bad = await api(fx.t.bassam).post(`/legal/requests/${sent._id}/resend`, resendBody({ attachmentIds: [kept, other] }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('أحد المرفقات غير صالح أو لا يخصك');
  });

  it('a «مكتمل» request is not edited', async () => {
    const fx = await legalSetup();
    const sent = await sendLegal(fx.t.ziad);
    await api(fx.t.maha).post(`/legal/requests/${sent._id}/reply`, { body: 'الرد النهائي', outcome: 'completed' });
    const res = await api(fx.t.ziad).post(`/legal/requests/${sent._id}/resend`, resendBody());
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(`الطلب ${sent.number} «مكتمل»، والحالة نهائية: لا يُعدَّل ولا يُعاد إرساله`);
    expect((await api(fx.t.ziad).get(`/legal/requests/${sent._id}`)).body.can.resend).toBe(false);
  });
});
