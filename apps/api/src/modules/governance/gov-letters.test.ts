import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { runJobs } from '../../core/jobs/registry';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { govApi as api, govSetup, messagesOf, english, type GovFx } from '../../test/govFixtures';
import { GovLetter, GovLetterEvent, GovLetterNumber } from './letters.model';
import { expireHolds, holdNumber, riyadhYear } from './letters.numbers';

/**
 * GOV-r د «الخطابات الصادرة» [the reviewer's notes of 2026-12-20; DECISIONS §34 GOV-r]: «رقم الصادر» NNNNN/ع from an
 * atomic per-year series, held two hours by the draft and given to the next request when the hold ends (no gap among the
 * approved numbers, an approved number never reused); who writes, reviews and approves; the print page and the Word
 * file with the signature and stamp after approval only; the letter's full log. Every name and text here is invented.
 */
const LETTER = {
  subject: 'طلب تعاون تجريبي',
  body: 'السلام عليكم\nنص تجريبي للخطاب الصادر.',
  attachmentsNote: 'مرفقان',
};
const RED_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4wcAARwzIHABXmgZBuV9YqwAAAABJRU5ErkJggg==';
const BLUE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAYAAAADCAIAAAA/Y+msAAAAEElEQVR4nGNgYDiBgYgRAgCDAA4R0mm8XQAAAABJRU5ErkJggg==';

type LetterBody = {
  _id: string;
  number: string | null;
  numberStatus: string;
  state: string;
  stateAr: string;
  heldUntil: string | null;
  date: string | null;
  gregorianAr: string;
  hijriAr: string;
  events: { type: string; number: string; note: string }[];
  can: Record<string, boolean>;
  sealed: { signature: boolean; stamp: boolean } | null;
};

async function write(token: string, extra: Record<string, unknown> = {}) {
  const res = await api(token).post('/governance/letters', { ...LETTER, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as LetterBody;
}
const open = async (token: string, id: string) =>
  (await api(token).get(`/governance/letters/${id}`)).body as LetterBody;
const step = (token: string, id: string, s: string, body?: object) =>
  api(token).post(`/governance/letters/${id}/${s}`, body);
/** Ends a letter's hold now, as if its two hours had passed. */
async function endHold(id: string) {
  const l = await GovLetter.findById(id).lean();
  const past = new Date(Date.now() - 60_000);
  await GovLetterNumber.updateOne({ _id: l!.hold!.numberId }, { $set: { heldUntil: past } });
  await GovLetter.updateOne({ _id: id }, { $set: { 'hold.heldUntil': past } });
}
/** Draft → reviewed by a Governance member → forwarded to the executive. */
async function toExecutive(fx: GovFx, author = fx.t.sultan, reviewer = fx.t.ziad) {
  const l = await write(author);
  expect((await step(author, l._id, 'submit')).status).toBe(200);
  expect((await step(reviewer, l._id, 'forward')).status).toBe(200);
  return l;
}
const binary = (token: string, path: string) =>
  request(testApp())
    .get(`/api/v1${path}`)
    .set(auth(token))
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
/** The images inside a Word file: the zip's entry names are stored as plain text. */
const mediaIn = (docx: Buffer) =>
  new Set(docx.toString('latin1').match(/word\/media\/[A-Za-z0-9_-]+\.(?:png|jpe?g)/g) ?? []).size;

async function uploadImage(fx: GovFx, base64: string, name: string) {
  const key = `test/gov-letters/${Date.now()}-${Math.random()}.png`;
  await storage().putObject(key, Buffer.from(base64, 'base64'), 'image/png');
  const a = await Attachment.create({
    key,
    originalName: name,
    mimeType: 'image/png',
    size: 100,
    status: 'uploaded',
    uploadedBy: fx.u.bassam._id,
    uploadedAt: new Date(),
  });
  return String(a._id);
}

describe('GOV-r د — who writes an outgoing letter', () => {
  it('a department manager and every member of Governance write; staff, the executive and the system admin are refused before the body is read', async () => {
    const fx = await govSetup();
    await write(fx.t.sultan);
    await write(fx.t.ziad);
    await write(fx.t.bassam);
    const cases: [keyof GovFx['t'], RegExp][] = [
      ['reem', /لمدراء الإدارات وقسم الحوكمة والرقابة فقط/],
      ['rashed', /لمدراء الإدارات وقسم الحوكمة والرقابة فقط/],
      ['ceo', /الإدارة التنفيذية تعتمد الخطابات الصادرة ولا تنشئها/],
      ['admin', /لمدراء الإدارات وقسم الحوكمة والرقابة فقط/],
    ];
    for (const [who, msg] of cases) {
      const res = await api(fx.t[who]).post('/governance/letters', {});
      expect(res.status, who).toBe(403);
      expect(res.body.error.message, who).toMatch(msg);
    }
    expect(await GovLetter.countDocuments()).toBe(3);
    // The menu entry: Governance, the executive and department managers.
    expect((await api(fx.t.sultan).get('/governance/meta')).body.letters).toBe(true);
    expect((await api(fx.t.ceo).get('/governance/meta')).body.letters).toBe(true);
    expect((await api(fx.t.reem).get('/governance/meta')).body.letters).toBe(false);
    expect((await api(fx.t.admin).get('/governance/meta')).body.letters).toBe(false);
  });

  it("the fields: subject and body required in Arabic; the number, date and state are the system's; the letter is the author's department's", async () => {
    const fx = await govSetup();
    const empty = await api(fx.t.sultan).post('/governance/letters', {});
    expect(empty.status).toBe(400);
    const msgs = messagesOf(empty.body);
    expect(msgs).toEqual(expect.arrayContaining(['موضوع الخطاب مطلوب', 'نص الخطاب مطلوب']));
    expect(msgs.filter(english)).toEqual([]);
    const elsewhere = await api(fx.t.sultan).post('/governance/letters', {
      ...LETTER,
      departmentId: String(fx.dept.governance._id),
    });
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.body.error.message).toBe('تكتب الخطابات الصادرة لإدارتك فقط');
    const res = await api(fx.t.sultan).post('/governance/letters', {
      ...LETTER,
      number: '99999/ع',
      state: 'approved',
      outgoing: { seq: 7 },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      number: '00001/ع',
      numberStatus: 'held',
      state: 'draft',
      stateAr: 'مسودة',
      departmentNameAr: 'المبيعات',
      attachmentsNote: 'مرفقان',
    });
    expect(res.body.gregorianAr).toMatch(/م$/);
    expect(res.body.hijriAr).toMatch(/هـ/);
    // The owner's two hours.
    const until = new Date(res.body.heldUntil).getTime() - new Date(res.body.date).getTime();
    expect(until).toBe(2 * 3_600_000);
    expect(await AuditLog.countDocuments({ resource: 'governance.letters', action: 'create' })).toBe(1);
    expect((await write(fx.t.sultan)).number).toBe('00002/ع');
  });

  it("«نوع الصادر» comes from the Governance manager's list: empty until he fills it, then required and checked", async () => {
    const fx = await govSetup();
    const refused = await api(fx.t.sultan).post('/governance/letters', { ...LETTER, letterType: 'تعميم' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/قائمة أنواع الصادر فارغة/);
    await write(fx.t.sultan); // empty list: no type
    expect(
      (
        await api(fx.t.ziad).put('/governance/letters/settings/governance.letters.types', {
          value: ['خطاب رسمي'],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.types', {
          value: ['خطاب رسمي', 'خطاب رسمي'],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.types', {
          value: ['خطاب رسمي', 'إفادة'],
        })
      ).status,
    ).toBe(200);
    expect((await api(fx.t.sultan).post('/governance/letters', LETTER)).body.error.message).toBe(
      'اختر نوع الصادر',
    );
    expect(
      (await api(fx.t.sultan).post('/governance/letters', { ...LETTER, letterType: 'تعميم' })).body.error
        .message,
    ).toBe('نوع الصادر غير موجود في القائمة');
    const ok = await write(fx.t.sultan, { letterType: 'إفادة' });
    expect((await open(fx.t.sultan, ok._id)).can.edit).toBe(true);
    expect((await api(fx.t.sultan).get('/governance/letters/meta')).body.types).toEqual([
      'خطاب رسمي',
      'إفادة',
    ]);
  });
});

describe('GOV-r د — who sees which letter', () => {
  it("Governance sees every letter; a department manager his department's; the executive what was forwarded to him; anyone else nothing", async () => {
    const fx = await govSetup();
    const sales = await write(fx.t.sultan);
    const gov = await write(fx.t.ziad);
    const ids = async (t: string) =>
      ((await api(t).get('/governance/letters')).body.items as { _id: string }[]).map((x) => x._id).sort();
    expect(await ids(fx.t.hamad)).toEqual([sales._id, gov._id].sort());
    expect(await ids(fx.t.sultan)).toEqual([sales._id]);
    expect((await api(fx.t.sultan).get(`/governance/letters/${gov._id}`)).status).toBe(404);
    for (const who of ['reem', 'rashed', 'admin', 'ceo'] as const) {
      expect(await ids(fx.t[who]), who).toEqual([]);
      expect((await api(fx.t[who]).get(`/governance/letters/${sales._id}`)).status, who).toBe(404);
    }
    // Another manager of Sales sees and writes the department's letters too.
    await makeUser(
      'salesmgr2@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(fx.dept.sales._id) }],
      { departmentId: fx.dept.sales._id, displayNameAr: 'مدير ثان' },
    );
    expect(await ids(await loginAs('salesmgr2@eayni.local'))).toEqual([sales._id]);
    await step(fx.t.sultan, sales._id, 'submit');
    await step(fx.t.ziad, sales._id, 'forward');
    expect(await ids(fx.t.ceo)).toEqual([sales._id]);
  });
});

describe('GOV-r د — the steps: author → Governance → the executive', () => {
  it('submit, forward and approve: each by its actor only, each told to whoever acts next, the number final at approval', async () => {
    const fx = await govSetup();
    const l = await write(fx.t.sultan);
    // Only the author submits: Governance reads it but does not submit it; staff do not see it.
    expect((await step(fx.t.ziad, l._id, 'submit')).status).toBe(403);
    expect((await step(fx.t.reem, l._id, 'submit')).status).toBe(404);
    expect((await step(fx.t.sultan, l._id, 'forward')).status).toBe(403);
    const sub = await step(fx.t.sultan, l._id, 'submit');
    expect(sub.body).toMatchObject({ state: 'in_review', stateAr: 'قيد مراجعة الحوكمة' });
    expect(await Notification.countDocuments({ type: 'gov.letter.submitted', userId: fx.u.ziad._id })).toBe(
      1,
    );
    expect((await step(fx.t.sultan, l._id, 'submit')).status).toBe(409);
    // Approval is the executive's, and only once forwarded.
    expect((await step(fx.t.ceo, l._id, 'approve')).status).toBe(404);
    expect((await step(fx.t.ziad, l._id, 'approve')).status).toBe(403);
    const fwd = await step(fx.t.ziad, l._id, 'forward');
    expect(fwd.body).toMatchObject({ state: 'with_executive' });
    expect(await Notification.countDocuments({ type: 'gov.letter.forwarded', userId: fx.u.ceo._id })).toBe(1);
    for (const who of ['sultan', 'ziad', 'bassam', 'admin'] as const)
      expect((await step(fx.t[who], l._id, 'approve')).status, who).not.toBe(200);
    expect((await step(fx.t.admin, l._id, 'approve')).status).toBe(404); // the system admin has no approval right
    const ok = await step(fx.t.ceo, l._id, 'approve');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({
      state: 'approved',
      stateAr: 'معتمد',
      number: '00001/ع',
      numberStatus: 'approved',
      heldUntil: null,
      approvedByName: 'الرئيس التنفيذي',
    });
    expect(await Notification.countDocuments({ type: 'gov.letter.approved', userId: fx.u.sultan._id })).toBe(
      1,
    );
    expect(await GovLetterNumber.findOne({ seq: 1 }).lean()).toMatchObject({ state: 'approved' });
    // An approved letter moves no further and is not edited.
    expect((await step(fx.t.ceo, l._id, 'approve')).status).toBe(409);
    expect((await step(fx.t.sultan, l._id, 'cancel')).status).toBe(409);
    expect((await api(fx.t.sultan).put(`/governance/letters/${l._id}`, LETTER)).status).toBe(409);
    expect((await step(fx.t.ceo, l._id, 'hold')).status).toBe(409);
    expect(await AuditLog.countDocuments({ resource: 'governance.letters', action: 'approve' })).toBe(1);
  });

  it('a return says why (Governance or the executive); the author edits and submits again; every step is in the log', async () => {
    const fx = await govSetup();
    const l = await write(fx.t.sultan);
    await step(fx.t.sultan, l._id, 'submit');
    const noReason = await step(fx.t.ziad, l._id, 'return', {});
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.message).toBe('اذكر سبب الإعادة');
    expect((await step(fx.t.sultan, l._id, 'return', { reason: 'تعديل الصياغة' })).status).toBe(403);
    const back = await step(fx.t.ziad, l._id, 'return', { reason: 'تعديل الصياغة' });
    expect(back.body).toMatchObject({ state: 'returned', returnReason: 'تعديل الصياغة' });
    expect(await Notification.countDocuments({ type: 'gov.letter.returned', userId: fx.u.sultan._id })).toBe(
      1,
    );
    // Governance does not edit the author's text; the author does.
    expect(
      (await api(fx.t.ziad).put(`/governance/letters/${l._id}`, { ...LETTER, subject: 'موضوع آخر' })).status,
    ).toBe(403);
    const edited = await api(fx.t.sultan).put(`/governance/letters/${l._id}`, {
      ...LETTER,
      subject: 'موضوع معدل تجريبي',
    });
    expect(edited.status).toBe(200);
    expect(edited.body.subject).toBe('موضوع معدل تجريبي');
    await step(fx.t.sultan, l._id, 'submit');
    await step(fx.t.hamad, l._id, 'forward');
    expect((await step(fx.t.ceo, l._id, 'return', { reason: 'إضافة المرفقات' })).body).toMatchObject({
      state: 'returned',
      returnReason: 'إضافة المرفقات',
    });
    const types = (await open(fx.t.sultan, l._id)).events.map((e) => e.type);
    expect(types).toEqual([
      'created',
      'held',
      'submitted',
      'returned',
      'edited',
      'submitted',
      'forwarded',
      'exec_returned',
    ]);
    expect(await AuditLog.countDocuments({ resource: 'governance.letters', action: 'update' })).toBe(1);
  });

  it('a Governance member never reviews a letter he wrote: another member does', async () => {
    const fx = await govSetup();
    const l = await write(fx.t.ziad);
    await step(fx.t.ziad, l._id, 'submit');
    const own = await step(fx.t.ziad, l._id, 'forward');
    expect(own.status).toBe(403);
    expect(own.body.error.message).toMatch(/لا يراجع العضو خطاباً كتبه/);
    expect((await step(fx.t.hamad, l._id, 'forward')).status).toBe(200);
  });

  it('a cancelled draft gives its number back to the next letter', async () => {
    const fx = await govSetup();
    const a = await write(fx.t.sultan);
    await write(fx.t.sultan);
    expect((await step(fx.t.ziad, a._id, 'cancel')).status).toBe(403);
    const c = await step(fx.t.sultan, a._id, 'cancel');
    expect(c.body).toMatchObject({ state: 'cancelled', number: null, numberStatus: 'none' });
    expect((await write(fx.t.bassam)).number).toBe('00001/ع');
    expect((await open(fx.t.sultan, a._id)).events.map((e) => e.type)).toEqual([
      'created',
      'held',
      'released',
      'cancelled',
    ]);
  });
});

describe('GOV-r د — «حجز الرقم»: two hours, then the number goes to the next request', () => {
  it('a hold that ended frees its number for the very next letter; the draft stays and takes a new number when held again', async () => {
    const fx = await govSetup();
    const a = await write(fx.t.sultan); // 00001
    await write(fx.t.sultan); // 00002
    await endHold(a._id);
    const read = await open(fx.t.sultan, a._id);
    expect(read).toMatchObject({
      number: null,
      numberStatus: 'none',
      state: 'draft',
      subject: LETTER.subject,
    });
    expect(read.events.find((e) => e.type === 'hold_expired')).toMatchObject({ number: '00001/ع' });
    expect(read.can.hold).toBe(true);
    expect((await write(fx.t.ziad)).number).toBe('00001/ع');
    // The draft holds again: the next number of the year, the old one is taken.
    expect((await step(fx.t.reem, a._id, 'hold')).status).toBe(404);
    expect((await step(fx.t.ziad, a._id, 'hold')).status).toBe(403);
    const again = await step(fx.t.sultan, a._id, 'hold');
    expect(again.body).toMatchObject({ number: '00003/ع', numberStatus: 'held' });
    expect((await step(fx.t.sultan, a._id, 'hold')).status).toBe(409);
  });

  it('approval needs a live hold: refused with the reason once it ended, then the executive holds a new number and approves', async () => {
    const fx = await govSetup();
    const l = await toExecutive(fx);
    await endHold(l._id);
    const refused = await step(fx.t.ceo, l._id, 'approve');
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'انتهى حجز رقم الصادر قبل الاعتماد؛ احجز رقماً جديداً للخطاب ثم اعتمده',
    );
    expect((await open(fx.t.ceo, l._id)).state).toBe('with_executive');
    // Whoever has the letter in hand holds: the executive now, not the author or Governance.
    expect((await step(fx.t.sultan, l._id, 'hold')).status).toBe(403);
    expect((await step(fx.t.ziad, l._id, 'hold')).status).toBe(403);
    expect((await step(fx.t.ceo, l._id, 'hold')).body).toMatchObject({
      number: '00001/ع',
      numberStatus: 'held',
    });
    expect((await step(fx.t.ceo, l._id, 'approve')).body).toMatchObject({
      state: 'approved',
      number: '00001/ع',
    });
  });

  it('the approved numbers have no gap and are never given again', async () => {
    const fx = await govSetup();
    const a = await toExecutive(fx); // 00001
    const b = await toExecutive(fx); // 00002
    const c = await toExecutive(fx); // 00003
    await endHold(b._id); // 00002 goes back
    await step(fx.t.ceo, a._id, 'approve');
    await step(fx.t.ceo, c._id, 'approve');
    const d = await write(fx.t.sultan);
    expect(d.number).toBe('00002/ع'); // the gap is filled by the next request
    await step(fx.t.sultan, d._id, 'submit');
    await step(fx.t.ziad, d._id, 'forward');
    await step(fx.t.ceo, d._id, 'approve');
    await step(fx.t.ceo, b._id, 'hold');
    await step(fx.t.ceo, b._id, 'approve');
    const approved = (await GovLetter.find({ state: 'approved' }).lean())
      .map((l) => l.outgoing!.seq)
      .sort((x, y) => x! - y!);
    expect(approved).toEqual([1, 2, 3, 4]);
    // No hold ever takes an approved number back, even once every hold has ended.
    await expireHolds(new Date(Date.now() + 10 * 3_600_000));
    expect((await write(fx.t.sultan)).number).toBe('00005/ع');
  });

  it('two requests at the same moment never take the same number', async () => {
    const fx = await govSetup();
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        api([fx.t.sultan, fx.t.ziad, fx.t.bassam][i % 3]).post('/governance/letters', LETTER),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    const numbers = results.map((r) => r.body.number as string).sort();
    expect(numbers).toEqual(['00001/ع', '00002/ع', '00003/ع', '00004/ع', '00005/ع', '00006/ع']);
    // Two holds of the same letter at once: one number, the other request refused, nothing left held for nobody.
    const l = results[0].body as LetterBody;
    await endHold(l._id);
    await expireHolds();
    const both = await Promise.all([step(fx.t.sultan, l._id, 'hold'), step(fx.t.sultan, l._id, 'hold')]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await GovLetterNumber.countDocuments({ state: 'held' })).toBe(6);
    expect(await GovLetterNumber.countDocuments({ state: 'free' })).toBe(0);
  });

  it('a released number goes to the next request even when two ask at once', async () => {
    const fx = await govSetup();
    const a = await write(fx.t.sultan);
    await write(fx.t.sultan);
    await endHold(a._id);
    const [x, y] = await Promise.all([
      api(fx.t.ziad).post('/governance/letters', LETTER),
      api(fx.t.bassam).post('/governance/letters', LETTER),
    ]);
    expect([x.body.number, y.body.number].sort()).toEqual(['00001/ع', '00003/ع']);
  });

  it('each Gregorian year (Riyadh) starts again at 00001', async () => {
    const fx = await govSetup();
    const draft = async () =>
      String(
        (
          await GovLetter.create({
            departmentId: fx.dept.sales._id,
            subject: 'تجربة',
            body: 'نص تجريبي',
            state: 'draft',
            createdBy: fx.u.sultan._id,
            createdByName: 'سلطان',
          })
        )._id,
      );
    const by = { userId: fx.u.sultan._id, name: 'سلطان' };
    const dec31 = new Date('2030-12-31T23:30:00+03:00');
    expect(riyadhYear(dec31)).toBe(2030);
    expect(riyadhYear(new Date('2030-12-31T21:30:00Z'))).toBe(2031); // already 1 January in Riyadh
    expect(await holdNumber(await draft(), by, dec31)).toMatchObject({ year: 2030, seq: 1 });
    expect(await holdNumber(await draft(), by, new Date('2030-12-31T23:40:00+03:00'))).toMatchObject({
      year: 2030,
      seq: 2,
    });
    expect(await holdNumber(await draft(), by, new Date('2031-01-01T00:10:00+03:00'))).toMatchObject({
      year: 2031,
      seq: 1,
    });
  });

  it("the frequent job ends the holds whose time is up, each in its letter's log", async () => {
    const fx = await govSetup();
    const a = await write(fx.t.sultan);
    await runJobs(new Date(Date.now() + 3 * 3_600_000), ['gov.letterHolds']);
    expect(await GovLetterNumber.countDocuments({ state: 'free' })).toBe(1);
    expect(await GovLetterEvent.countDocuments({ letterId: a._id, type: 'hold_expired' })).toBe(1);
    expect((await GovLetter.findById(a._id).lean())!.hold).toBeNull();
  });
});

describe('GOV-r د — the print page and the Word file; the signature and stamp after approval only', () => {
  it('the settings: images are private (no page, no other reader), set by the Governance manager only', async () => {
    const fx = await govSetup();
    const sig = await uploadImage(fx, RED_PNG, 'توقيع.png');
    expect(
      (
        await api(fx.t.ziad).put('/governance/letters/settings/governance.letters.signatureAttachmentId', {
          value: sig,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(fx.t.sultan).put('/governance/letters/settings/governance.letters.signatureAttachmentId', {
          value: sig,
        })
      ).status,
    ).toBe(403);
    const ok = await api(fx.t.bassam).put(
      '/governance/letters/settings/governance.letters.signatureAttachmentId',
      { value: sig },
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const row = ok.body.items.find(
      (i: { key: string }) => i.key === 'governance.letters.signatureAttachmentId',
    );
    expect(row).toMatchObject({ kind: 'image', value: null, image: { fileName: 'توقيع.png' } });
    expect(JSON.stringify(ok.body)).not.toContain(sig);
    expect(await Attachment.findById(sig).lean()).toMatchObject({
      ownerType: 'gov_letter_seal',
      sensitive: true,
    });
    for (const who of ['ziad', 'sultan', 'ceo', 'admin'] as const)
      expect((await api(fx.t[who]).get(`/files/${sig}/url`)).status, who).toBe(403);
    // The settings page is Governance's and the executive's.
    expect((await api(fx.t.sultan).get('/governance/letters/settings')).status).toBe(403);
    expect((await api(fx.t.ceo).get('/governance/letters/settings')).body.canEdit).toBe(false);
    // The admin settings route refuses the group.
    expect((await api(fx.t.admin).put('/settings/governance.letters.holdHours', { value: 3 })).status).toBe(
      403,
    );
  });

  it('the address and contact numbers print only when the owner filled them — never a placeholder', async () => {
    const fx = await govSetup();
    const l = await write(fx.t.sultan);
    const bare = await api(fx.t.sultan).get(`/governance/letters/${l._id}/print`);
    expect(bare.status).toBe(200);
    expect(bare.headers['content-security-policy']).toContain('img-src data:');
    expect(bare.text).toContain('صادر رقم');
    expect(bare.text).toContain('00001/ع');
    expect(bare.text).toContain('نوع الصادر');
    expect(bare.text).not.toContain('<footer');
    await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.address', {
      value: 'عنوان تجريبي',
    });
    await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.contactNumbers', {
      value: ['0000-تجريبي'],
    });
    const filled = await api(fx.t.sultan).get(`/governance/letters/${l._id}/print`);
    expect(filled.text).toContain('<footer');
    expect(filled.text).toContain('عنوان تجريبي');
    expect(filled.text).toContain('0000-تجريبي');
  });

  it('the signature and stamp are absent before approval and present after; every print and download is logged', async () => {
    const fx = await govSetup();
    const sig = await uploadImage(fx, RED_PNG, 'توقيع.png');
    const stamp = await uploadImage(fx, BLUE_PNG, 'ختم.png');
    await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.signatureAttachmentId', {
      value: sig,
    });
    await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.stampAttachmentId', {
      value: stamp,
    });
    const l = await toExecutive(fx);
    const draftHtml = (await api(fx.t.ceo).get(`/governance/letters/${l._id}/print`)).text;
    expect(draftHtml).toContain('مسودة غير معتمدة');
    expect(draftHtml).not.toContain(RED_PNG);
    expect(draftHtml).not.toContain(BLUE_PNG);
    const draftDocx = await binary(fx.t.ceo, `/governance/letters/${l._id}/docx`);
    expect(draftDocx.status).toBe(200);
    expect((draftDocx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect(mediaIn(draftDocx.body as Buffer)).toBe(1); // the logo only
    await step(fx.t.ceo, l._id, 'approve');
    const html = (await api(fx.t.sultan).get(`/governance/letters/${l._id}/print`)).text;
    expect(html).toContain(RED_PNG);
    expect(html).toContain(BLUE_PNG);
    expect(html).not.toContain('مسودة غير معتمدة');
    const docx = await binary(fx.t.sultan, `/governance/letters/${l._id}/docx`);
    expect(docx.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(docx.headers['content-disposition']).toMatch(/attachment/);
    expect((docx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect(mediaIn(docx.body as Buffer)).toBe(3); // the logo, the stamp and the signature
    const view = await open(fx.t.sultan, l._id);
    expect(view.sealed).toEqual({ signature: true, stamp: true });
    expect(view.events.filter((e) => e.type === 'printed')).toHaveLength(2);
    expect(view.events.filter((e) => e.type === 'downloaded')).toHaveLength(2);
    expect(await AuditLog.countDocuments({ resource: 'governance.letters', action: 'download' })).toBe(2);
    expect(await AuditLog.countDocuments({ resource: 'governance.letters', action: 'view' })).toBe(2);
    // The outputs follow the letter's readers: anyone else gets 404.
    expect((await api(fx.t.reem).get(`/governance/letters/${l._id}/print`)).status).toBe(404);
    expect((await binary(fx.t.admin, `/governance/letters/${l._id}/docx`)).status).toBe(404);
  });

  it('an approved letter keeps the images in force when it was approved', async () => {
    const fx = await govSetup();
    const first = await uploadImage(fx, RED_PNG, 'توقيع.png');
    await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.signatureAttachmentId', {
      value: first,
    });
    const l = await toExecutive(fx);
    await step(fx.t.ceo, l._id, 'approve');
    const second = await uploadImage(fx, BLUE_PNG, 'توقيع-جديد.png');
    await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.signatureAttachmentId', {
      value: second,
    });
    const html = (await api(fx.t.sultan).get(`/governance/letters/${l._id}/print`)).text;
    expect(html).toContain(RED_PNG);
    expect(html).not.toContain(BLUE_PNG);
    // The file stays: approved letters keep it (even the system admin, who may delete files, is refused).
    expect((await api(fx.t.admin).del(`/files/${first}`)).status).toBe(409);
    expect((await Attachment.findById(first).lean())!.deletedAt ?? null).toBeNull();
  });
});
