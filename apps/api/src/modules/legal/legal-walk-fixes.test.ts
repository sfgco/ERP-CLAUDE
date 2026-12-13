import { describe, expect, it } from 'vitest';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Department } from '../../core/org/model';
import { setSetting } from '../../core/settings/service';
import { loginAs, makeDepartment, makeUser } from '../../test/helpers';
import { LegalRequest } from './model';
import { REPRESENTATIVE, legalApi as api, legalSetup, messagesOf, sendLegal, setRepresentative, type LegalFx } from '../../test/legalFixtures';

/**
 * The owner's walk of Legal Affairs, 2026-12-07 [LEG §1.4, §2, §3; DECISIONS §33 Q5, Q24, d]: the findings the API
 * answers — the sending departments chosen by name and checked (1), help texts without internal references (2), viewing
 * and sending refused with different words (5a), a short text told apart from a missing one (5b), the requester's name
 * on «طلب قانوني جديد» (7) and every reply token masked for the department (8). Every name and address is invented.
 */
const FOUR = 'الحوكمة والرقابة وتطوير الأعمال والمالية والموارد البشرية';
const VIEW = `الطلبات القانونية للشؤون القانونية والإدارات المرسلة فقط: ${FOUR}`;
const SEND = `إرسال الطلبات القانونية متاح لإدارات ${FOUR} فقط`;
const putCodes = (fx: LegalFx, value: unknown) => api(fx.t.layan).put('/legal/settings/legal.senderDepartmentCodes', { value });

describe('LEG walk 1–2 — «الإدارات التي ترسل طلبات قانونية» by name, checked against the org chart [DECISIONS §33 Q5]', () => {
  it('the settings offer the active departments by Arabic name (Legal and inactive ones left out) and no help text shows an internal reference', async () => {
    const fx = await legalSetup();
    await Department.create({ code: 'old_unit', nameAr: 'إدارة متوقفة', active: false });
    const res = await api(fx.t.layan).get('/legal/settings');
    expect(res.status).toBe(200);
    const names = res.body.departments.map((d: { nameAr: string }) => d.nameAr);
    expect(names).toEqual(expect.arrayContaining(['الحوكمة والرقابة', 'تطوير الأعمال', 'المالية', 'الموارد البشرية', 'المبيعات']));
    expect(names).not.toContain('الشؤون القانونية');
    expect(names).not.toContain('إدارة متوقفة');
    expect(res.body.departments.find((d: { nameAr: string }) => d.nameAr === 'الحوكمة والرقابة').code).toBe('governance');
    for (const item of res.body.items as { key: string; descriptionAr: string }[]) expect(item.descriptionAr, item.key).not.toMatch(/DECISIONS|§|\bQ\d|\(Q/);
    // The officer reads the same list (he sees the setting, the manager edits it).
    expect((await api(fx.t.maha).get('/legal/settings')).body.departments).toHaveLength(res.body.departments.length);
  });

  it('an unknown or inactive code, and Legal itself, are refused in Arabic on their own position; known codes are saved and take effect', async () => {
    const fx = await legalSetup();
    await Department.create({ code: 'old_unit', nameAr: 'إدارة متوقفة', active: false });
    const unknown = await putCodes(fx, ['governance', 'no_such_dept']);
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.message).toBe('الإدارة «no_such_dept» غير موجودة في الهيكل التنظيمي أو غير نشطة');
    expect(unknown.body.error.details).toEqual([{ path: 'value.1', message: unknown.body.error.message }]);
    const inactive = await putCodes(fx, ['old_unit']);
    expect(inactive.status).toBe(400);
    expect(inactive.body.error.message).toBe('الإدارة «old_unit» غير موجودة في الهيكل التنظيمي أو غير نشطة');
    const legal = await putCodes(fx, ['legal', 'hr']);
    expect(legal.status).toBe(400);
    expect(legal.body.error.message).toBe('الشؤون القانونية تستقبل الطلبات القانونية ولا ترسلها؛ لا تُضاف إلى الإدارات المرسلة');
    // Nothing was saved by a refused write.
    expect((await api(fx.t.layan).get('/legal/settings')).body.items.find((i: { key: string }) => i.key === 'legal.senderDepartmentCodes').value).toEqual(['governance', 'business_development', 'finance', 'hr']);
    const ok = await putCodes(fx, ['governance', 'finance']);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    // «تطوير الأعمال» no longer sends, and the refusal names the departments that do.
    const refused = await api(fx.t.raghad).post('/legal/requests', {});
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toBe('إرسال الطلبات القانونية متاح لإدارات الحوكمة والرقابة والمالية فقط');
    await sendLegal(fx.t.jawaher);
    // Only the legal manager edits it.
    expect((await api(fx.t.maha).put('/legal/settings/legal.senderDepartmentCodes', { value: ['hr'] })).status).toBe(403);
  });
});

describe('LEG walk 5a — viewing Legal and sending are refused with their own words [LEG §1.4; answer d]', () => {
  it('a Sales employee opening the lists or the summary reads who the requests are for; sending reads who may send', async () => {
    const fx = await legalSetup();
    for (const path of ['/legal/requests', '/legal/summary', '/legal/outbox', '/legal/settings', '/legal/inbound']) {
      const res = await api(fx.t.reem).get(path);
      expect(res.status, path).toBe(403);
      expect(res.body.error.message, path).toBe(VIEW);
    }
    const send = await api(fx.t.reem).post('/legal/requests', {});
    expect(send.status).toBe(403);
    expect(send.body.error.message).toBe(SEND);
    // The pages show the server's own words.
    const meta = (await api(fx.t.reem).get('/legal/meta')).body;
    expect(meta).toMatchObject({ place: false, canSend: false, noPlaceAr: VIEW, cannotSendAr: SEND });
    // The executive and the system admin keep their own reasons.
    expect((await api(fx.t.ceo).get('/legal/requests')).body.error.message).toMatch(/لا تطّلع عليها الإدارة التنفيذية/);
    expect((await api(fx.t.admin).get('/legal/summary')).body.error.message).toMatch(/لا يطّلع عليها مدير النظام/);
    // Legal may view but not send: its reason is its own.
    expect((await api(fx.t.maha).get('/legal/meta')).body).toMatchObject({ place: true, noPlaceAr: null, cannotSendAr: 'الشؤون القانونية تستقبل الطلبات القانونية وترد عليها، ويرسلها موظفو الإدارات الأربع' });
  });

  it('a sender reads no reason, and «اسم مقدم الطلب» is his name from the account (point 7)', async () => {
    const fx = await legalSetup();
    expect((await api(fx.t.ziad).get('/legal/meta')).body).toMatchObject({ place: true, canSend: true, noPlaceAr: null, cannotSendAr: null, userNameAr: 'زياد' });
    // The server still takes the name from the account, whatever the body says.
    const sent = await sendLegal(fx.t.ziad, { requesterNameAr: 'اسم آخر' });
    expect((await LegalRequest.findById(sent._id).lean())!.requesterNameAr).toBe('زياد');
  });
});

describe('LEG walk 5b — a short text is not a missing one [LEG §2, §3]', () => {
  it('each legal text field with a minimum answers its own short-text message; an empty or blank one is still «مطلوب»', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const base = { type: 'contract_review', title: 'مراجعة عقد تجريبي', details: 'تفاصيل كافية للطلب', priority: 'normal' };
    const cases: [Record<string, unknown>, string, string][] = [
      [{ title: 'x' }, 'title', 'عنوان الطلب قصير: 3 أحرف على الأقل'],
      [{ title: '  ' }, 'title', 'عنوان الطلب مطلوب'],
      [{ details: 'ab' }, 'details', 'تفاصيل الطلب قصيرة: 3 أحرف على الأقل'],
      [{ details: '' }, 'details', 'تفاصيل الطلب مطلوبة'],
    ];
    for (const [patch, path, message] of cases) {
      const res = await api(fx.t.ziad).post('/legal/requests', { ...base, ...patch });
      expect(res.status, message).toBe(400);
      expect(res.body.error.message, message).toBe(message);
      expect(res.body.error.details.find((d: { path: string }) => d.path === path)?.message, message).toBe(message);
    }
    const sent = await sendLegal(fx.t.ziad);
    const reply = (body: unknown) => api(fx.t.maha).post(`/legal/requests/${sent._id}/reply`, { body });
    expect((await reply('x')).body.error.message).toBe('نص الرد قصير: 3 أحرف على الأقل');
    expect((await reply('xy ')).body.error.message).toBe('نص الرد قصير: 3 أحرف على الأقل');
    expect((await reply('')).body.error.message).toBe('نص الرد مطلوب');
    const resend = await api(fx.t.ziad).post(`/legal/requests/${sent._id}/resend`, { ...base, changeNote: 'x' });
    expect(resend.status).toBe(400);
    expect(resend.body.error.message).toBe('وصف التعديلات قصير: 3 أحرف على الأقل');
    const unmatched = await api(fx.t.maha).post('/legal/inbound/simulate', { from: 'someone@example.com', subject: 'رسالة بلا رقم', body: 'نص' });
    expect(unmatched.status).toBe(201);
    const discard = await api(fx.t.maha).post(`/legal/inbound/${unmatched.body._id}/discard`, { reason: 'x' });
    expect(discard.status).toBe(400);
    expect(discard.body.error.message).toBe('سبب الاستبعاد قصير: 3 أحرف على الأقل');
    // Three letters pass everywhere.
    expect((await reply('موافق')).status).toBe(200);
    for (const m of messagesOf(discard.body)) expect(m).not.toMatch(/مطلوب/);
  });
});

describe('LEG walk 8 — no reply token reaches the department [Q24]', () => {
  it('a mail attached from «ردود غير مطابقة» carrying another token shows it masked to the sender and his manager, and in full to Legal', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const sent = await sendLegal(fx.t.ziad);
    const stray = await api(fx.t.maha).post('/legal/inbound/simulate', { from: REPRESENTATIVE, subject: `${sent.number} · R-AAAAAAAA · ملاحظات`, body: 'ردنا على الطلب، ونذكر R-BBBBBBBB للمتابعة' });
    expect(stray.body).toMatchObject({ match: 'unmatched', reason: 'token_mismatch' });
    const attach = await api(fx.t.maha).post(`/legal/inbound/${stray.body._id}/attach`, { requestNumber: sent.number, note: 'الرمز R-CCCCCCCC قديم' });
    expect(attach.status, JSON.stringify(attach.body)).toBe(200);
    for (const who of ['ziad', 'bassam'] as const) {
      const view = (await api(fx.t[who]).get(`/legal/requests/${sent._id}`)).body;
      expect(JSON.stringify(view), who).not.toMatch(/R-[A-Z0-9]{8}/i);
      const reply = view.messages.find((m: { kind: string }) => m.kind === 'representative_reply');
      expect(reply.subject, who).toBe(`${sent.number} · •••••••• · ملاحظات`);
    }
    const legal = JSON.stringify((await api(fx.t.maha).get(`/legal/requests/${sent._id}`)).body);
    for (const t of ['R-AAAAAAAA', 'R-BBBBBBBB']) expect(legal).toContain(t);
  });
});

describe('LEG — «الإدارة التنفيذية» is not a sending department (the owner\'s note from the Legal walk; answer d — DECISIONS §38.2)', () => {
  it('the settings no longer offer it, and saving it is refused in Arabic on its own position', async () => {
    const fx = await legalSetup();
    const executive = await makeDepartment('executive', 'الإدارة التنفيذية');
    const res = await api(fx.t.layan).get('/legal/settings');
    expect(res.status).toBe(200);
    const offered = res.body.departments as { code: string; nameAr: string }[];
    expect(offered.map((d) => d.code)).not.toContain('executive');
    expect(offered.map((d) => d.nameAr)).not.toContain('الإدارة التنفيذية');
    expect(offered.map((d) => d.nameAr)).toEqual(expect.arrayContaining(['الحوكمة والرقابة', 'تطوير الأعمال', 'المالية', 'الموارد البشرية', 'المبيعات']));
    expect((await Department.findById(executive._id).lean())!.active).toBe(true); // an active department of the org chart, left out on purpose
    const refused = await putCodes(fx, ['hr', 'executive']);
    expect(refused.status).toBe(400);
    expect(refused.body.error.details).toEqual([{ path: 'value.1', message: 'الإدارة التنفيذية لا تطّلع على الطلبات القانونية؛ لا تُضاف إلى الإدارات المرسلة' }]);
    expect((await api(fx.t.layan).get('/legal/settings')).body.items.find((i: { key: string }) => i.key === 'legal.senderDepartmentCodes').value).toEqual(['governance', 'business_development', 'finance', 'hr']);
  });

  it('existing records still read: a value saved with it before, and the requests already sent, from it and from the four', async () => {
    const fx = await legalSetup();
    const executive = await makeDepartment('executive', 'الإدارة التنفيذية');
    await makeUser('nouf@eayni.local', [{ role: 'employee' }], { departmentId: executive._id, displayNameAr: 'نوف' });
    // A value saved before this change (the list offered «الإدارة التنفيذية» until now), and a request sent under it.
    await setSetting('legal.senderDepartmentCodes', ['governance', 'business_development', 'finance', 'hr', 'executive'], SYSTEM_ACTOR);
    const older = await sendLegal(await loginAs('nouf@eayni.local'));
    const fromFinance = await sendLegal(fx.t.jawaher);
    // The settings still read: the saved value as it is, the offered list without «الإدارة التنفيذية».
    const settings = await api(fx.t.layan).get('/legal/settings');
    expect(settings.status).toBe(200);
    expect(settings.body.items.find((i: { key: string }) => i.key === 'legal.senderDepartmentCodes').value).toContain('executive');
    expect((settings.body.departments as { code: string }[]).map((d) => d.code)).not.toContain('executive');
    // The requests still read for Legal, in the list and on their page, with their department's name.
    const numbers = ((await api(fx.t.maha).get('/legal/requests')).body.items as { number: string }[]).map((x) => x.number);
    expect(numbers).toEqual(expect.arrayContaining([older.number, fromFinance.number]));
    const page = await api(fx.t.maha).get(`/legal/requests/${older._id}`);
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ number: older.number, departmentNameAr: 'الإدارة التنفيذية' });
    expect((await api(fx.t.jawaher).get(`/legal/requests/${fromFinance._id}`)).status).toBe(200);
    // Saving the setting again (what the page does: the offered departments only) is accepted, and the requests stay.
    expect((await putCodes(fx, ['governance', 'business_development', 'finance', 'hr'])).status).toBe(200);
    expect((await api(fx.t.maha).get(`/legal/requests/${older._id}`)).status).toBe(200);
    expect(await LegalRequest.countDocuments({ _id: { $in: [older._id, fromFinance._id] } })).toBe(2);
  });
});
