import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { User } from '../../core/auth/model';
import { loginAs, makeUser } from '../../test/helpers';
import { govApi as api, govSetup, type GovFx } from '../../test/govFixtures';
import { GovLetter, GovLetterEvent } from './letters.model';
import type { Id } from '../../db';

/**
 * QA owner FLW-22 (2026-12-24) [GOV §1.7; POL-ADM-001; DECISIONS §34 L7, L9 as amended by §50 FLW-22]: «نفصل الكاتب عن
 * المراجع: اللي عدّل نص الخطاب ما يراجعه ولا يرفعه ولا يعيده. ومسودة الخطاب ما يلغيها إلا كاتبها أو مدير الحوكمة.»
 * The writers of a letter are its creator and every author who saved a change to its subject or body; none of them
 * reviews, raises or returns it (nor, our ruling, approves or returns it as the executive). Editing stays every author's
 * (L7). A draft or a returned letter is cancelled by one of its writers or the Governance manager. Every name and text
 * here is invented.
 */
const LETTER = {
  subject: 'طلب تعاون تجريبي',
  body: 'السلام عليكم\nنص تجريبي للخطاب الصادر.',
  attachmentsNote: '',
};
type View = {
  _id: string;
  state: string;
  subject: string;
  writers: string[];
  notes: string[];
  can: Record<string, boolean>;
  events: { type: string; byName: string; note: string }[];
};

async function setup() {
  const fx = await govSetup();
  // A third member of Governance who never touches the letters below: the one who may review them.
  const fahad = await makeUser('fahad@eayni.local', [{ role: 'employee' }], {
    departmentId: fx.dept.governance._id,
    displayNameAr: 'فهد',
  });
  return { ...fx, fahad, tFahad: await loginAs('fahad@eayni.local') };
}
async function write(token: string, extra: Record<string, unknown> = {}) {
  const res = await api(token).post('/governance/letters', { ...LETTER, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as View;
}
const open = async (token: string, id: string) => {
  const res = await api(token).get(`/governance/letters/${id}`);
  expect(res.status).toBe(200);
  return res.body as View;
};
const edit = (token: string, id: string, over: Record<string, unknown>) =>
  api(token).put(`/governance/letters/${id}`, { ...LETTER, ...over });
const step = (token: string, id: string, s: string, body?: object) =>
  api(token).post(`/governance/letters/${id}/${s}`, body);
const transitions = (id: string) =>
  AuditLog.countDocuments({
    resource: 'governance.letters',
    resourceId: id,
    action: { $in: ['transition', 'approve'] },
  });
async function expectWriterRefused(token: string, id: string, s: string, body?: object) {
  const res = await step(token, id, s, body);
  expect(res.status, s).toBe(403);
  expect(res.body.error.code, s).toBe('gov_letter_writer');
  expect(res.body.error.message, s).toMatch(/لا يراجع العضو خطاباً كتبه أو عدّل نصه/);
}

describe('FLW-22 — the writer of a letter is not its reviewer', () => {
  it('A writes, B edits the text: neither reviews, raises nor returns it (403, nothing written); C, who never edited it, does', async () => {
    const fx = await setup();
    const l = await write(fx.t.ziad);
    // L7 unchanged: another member of Governance edits a Governance letter.
    const edited = await edit(fx.t.hamad, l._id, { body: 'السلام عليكم\nنص عدّله عضو آخر.' });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((edited.body as View).writers).toEqual(['زياد', 'حمد']);
    expect((await GovLetter.findById(l._id).lean())!.writerIds!.map(String)).toEqual([
      String(fx.u.ziad._id),
      String(fx.u.hamad._id),
    ]);
    // The edit's audit says the editor joined the writers.
    const update = await AuditLog.findOne({
      resource: 'governance.letters',
      resourceId: l._id,
      action: 'update',
    }).lean();
    expect(update!.before).toMatchObject({ writerIds: [String(fx.u.ziad._id)] });
    expect(update!.after).toMatchObject({ writerIds: [String(fx.u.ziad._id), String(fx.u.hamad._id)] });

    // The editor sends it (submitting stays every author's): the members who may review it are told, its writers not.
    expect((await step(fx.t.hamad, l._id, 'submit')).status).toBe(200);
    const told = async (u: { _id: Id }) =>
      Notification.countDocuments({
        type: 'gov.letter.submitted',
        userId: u._id,
        link: `/governance/letters/${l._id}`,
      });
    expect(await told(fx.fahad)).toBe(1);
    expect(await told(fx.u.bassam)).toBe(1);
    expect(await told(fx.u.ziad)).toBe(0);
    expect(await told(fx.u.hamad)).toBe(0);

    const before = await transitions(l._id);
    for (const who of [fx.t.ziad, fx.t.hamad]) {
      await expectWriterRefused(who, l._id, 'forward');
      await expectWriterRefused(who, l._id, 'return', { reason: 'تعديل الصياغة' });
      const v = await open(who, l._id);
      expect(v.can).toMatchObject({ forward: false, return: false, approve: false });
      expect(v.notes).toEqual(['writer']);
    }
    // A refusal writes nothing: no step, no log entry, no audit entry.
    expect(await transitions(l._id)).toBe(before);
    expect((await open(fx.tFahad, l._id)).state).toBe('in_review');
    expect(
      await GovLetterEvent.countDocuments({ letterId: l._id, type: { $in: ['forwarded', 'returned'] } }),
    ).toBe(0);

    // C reviews it: the page offers him the steps, says nothing, and his step is logged and audited as before.
    const c = await open(fx.tFahad, l._id);
    expect(c.can).toMatchObject({ forward: true, return: true });
    expect(c.notes).toEqual([]);
    expect(c.writers).toEqual(['زياد', 'حمد']);
    const fwd = await step(fx.tFahad, l._id, 'forward');
    expect(fwd.status, JSON.stringify(fwd.body)).toBe(200);
    expect((fwd.body as View).events.at(-1)).toMatchObject({ type: 'forwarded', byName: 'فهد' });
    expect(
      await AuditLog.countDocuments({
        resource: 'governance.letters',
        resourceId: l._id,
        action: 'transition',
        actorUserId: String(fx.fahad._id),
      }),
    ).toBe(1);
    expect(await Notification.countDocuments({ type: 'gov.letter.forwarded', userId: fx.u.ceo._id })).toBe(1);
  });

  it('a reviewer who edits the letter after returning it joins its writers and reviews it no more; another member does', async () => {
    const fx = await setup();
    const l = await write(fx.t.ziad);
    await step(fx.t.ziad, l._id, 'submit');
    expect((await step(fx.tFahad, l._id, 'return', { reason: 'تعديل الصياغة' })).status).toBe(200);
    // The reviewer himself now edits the returned letter: he joins the writers, so he reviews it no more.
    expect((await edit(fx.tFahad, l._id, { subject: 'موضوع عدّله المراجع' })).status).toBe(200);
    await step(fx.t.ziad, l._id, 'submit');
    await expectWriterRefused(fx.tFahad, l._id, 'forward');
    await expectWriterRefused(fx.t.ziad, l._id, 'return', { reason: 'سبب' });
    expect((await step(fx.t.hamad, l._id, 'forward')).status).toBe(200);
  });

  it('the Governance manager reviews only a letter whose text he did not edit', async () => {
    const fx = await setup();
    const touched = await write(fx.t.ziad);
    expect((await edit(fx.t.bassam, touched._id, { body: 'نص عدّله مدير الحوكمة.' })).status).toBe(200);
    await step(fx.t.ziad, touched._id, 'submit');
    await expectWriterRefused(fx.t.bassam, touched._id, 'forward');
    await expectWriterRefused(fx.t.bassam, touched._id, 'return', { reason: 'سبب' });
    expect((await open(fx.t.bassam, touched._id)).notes).toEqual(['writer']);
    expect((await step(fx.t.hamad, touched._id, 'forward')).status).toBe(200);

    const untouched = await write(fx.t.ziad);
    await step(fx.t.ziad, untouched._id, 'submit');
    expect((await open(fx.t.bassam, untouched._id)).can).toMatchObject({ forward: true, return: true });
    expect((await step(fx.t.bassam, untouched._id, 'return', { reason: 'سبب تجريبي' })).status).toBe(200);
  });

  it('«المرفقات» and «نوع الصادر» are not the text: changing only them, or saving nothing new, makes nobody a writer', async () => {
    const fx = await setup();
    await api(fx.t.bassam).put('/governance/letters/settings/governance.letters.types', {
      value: ['إفادة', 'خطاب رسمي'],
    });
    const l = await write(fx.t.ziad, { letterType: 'إفادة' });
    expect(
      (await edit(fx.t.hamad, l._id, { letterType: 'خطاب رسمي', attachmentsNote: 'مرفقان' })).status,
    ).toBe(200);
    expect(
      (await edit(fx.t.bassam, l._id, { letterType: 'خطاب رسمي', attachmentsNote: 'مرفقان' })).status,
    ).toBe(200);
    const view = await open(fx.t.hamad, l._id);
    expect(view.writers).toEqual(['زياد']);
    expect(view.events.filter((e) => e.type === 'edited').map((e) => e.note)).toEqual([
      'المرفقات، نوع الصادر',
    ]);
    await step(fx.t.ziad, l._id, 'submit');
    expect((await step(fx.t.hamad, l._id, 'forward')).status).toBe(200);
  });

  it('a department manager’s letter: Governance never edits it, so every member reviews it; a second manager who edits it is a writer', async () => {
    const fx = await setup();
    await makeUser(
      'exec.sales@eayni.local',
      [
        { role: 'employee' },
        { role: 'executive' },
        { role: 'department_manager', departmentId: String(fx.dept.sales._id) },
      ],
      { departmentId: fx.dept.sales._id, displayNameAr: 'تنفيذي ومدير' },
    );
    const tExec = await loginAs('exec.sales@eayni.local');
    const l = await write(fx.t.sultan);
    expect((await edit(tExec, l._id, { subject: 'موضوع عدّله مدير ثان' })).status).toBe(200);
    await step(fx.t.sultan, l._id, 'submit');
    for (const who of [fx.t.ziad, fx.t.hamad, fx.t.bassam])
      expect((await open(who, l._id)).can.forward).toBe(true);
    expect((await step(fx.t.ziad, l._id, 'forward')).status).toBe(200);
    // Our ruling (مؤقت حتى اعتماد المالك): an executive who wrote or edited the text neither approves nor returns it;
    // another executive does.
    for (const s of ['approve', 'return']) {
      const res = await step(tExec, l._id, s, { reason: 'سبب' });
      expect(res.status, s).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'gov_letter_writer' });
      expect(res.body.error.message).toMatch(/لا يعتمد الخطاب ولا يعيده من كتب نصه أو عدّله/);
    }
    const ev = await open(tExec, l._id);
    expect(ev.can).toMatchObject({ approve: false, return: false });
    expect(ev.notes).toEqual(['writer']);
    const ok = await step(fx.t.ceo, l._id, 'approve');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.number).toMatch(/^LTR-OUT-\d{4}-001$/);
  });
});

describe('FLW-22 — when every member of Governance wrote the text, nobody reviews it', () => {
  it('submitting is refused (409) while no member is left to review; the page says why; the writer may still cancel', async () => {
    const fx = await govSetup(); // Governance: bassam, ziad, hamad
    const l = await write(fx.t.ziad);
    await edit(fx.t.hamad, l._id, { subject: 'موضوع عدّله حمد' });
    await edit(fx.t.bassam, l._id, { body: 'نص عدّله بسام.' });
    const res = await step(fx.t.ziad, l._id, 'submit');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('gov_letter_no_reviewer');
    expect(res.body.error.message).toMatch(/كل أعضاء الحوكمة والرقابة كتبوا نص هذا الخطاب أو عدّلوه/);
    const v = await open(fx.t.ziad, l._id);
    expect(v.state).toBe('draft');
    expect(v.can.submit).toBe(false);
    expect(v.notes).toEqual(['no_reviewer']);
    expect(await Notification.countDocuments({ type: 'gov.letter.submitted' })).toBe(0);
    expect((await step(fx.t.ziad, l._id, 'cancel')).status).toBe(200);
  });

  it('a letter in review whose last possible reviewer is gone stays refused to every writer — no override', async () => {
    const fx = await setup();
    const l = await write(fx.t.ziad);
    await edit(fx.t.hamad, l._id, { subject: 'موضوع عدّله حمد' });
    await edit(fx.t.bassam, l._id, { body: 'نص عدّله بسام.' });
    await step(fx.t.ziad, l._id, 'submit'); // fahad may still review it
    await User.updateOne({ _id: fx.fahad._id }, { status: 'disabled' });
    for (const who of [fx.t.ziad, fx.t.hamad, fx.t.bassam]) {
      await expectWriterRefused(who, l._id, 'forward');
      await expectWriterRefused(who, l._id, 'return', { reason: 'سبب' });
      expect((await open(who, l._id)).notes).toEqual(['no_reviewer']);
    }
    expect((await open(fx.t.ziad, l._id)).state).toBe('in_review');
  });
});

describe('FLW-22 — a draft is cancelled by one of its writers or the Governance manager only', () => {
  const CANCEL_REFUSAL = 'إلغاء الخطاب لمن كتب نصه أو عدّله أو لمدير الحوكمة والرقابة فقط';

  it('on a Governance draft: a member who never edited the text may not cancel it; once he edits it he may; the creator and the manager may', async () => {
    const fx = await setup();
    const a = await write(fx.t.ziad);
    const refused = await step(fx.t.hamad, a._id, 'cancel');
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toBe(CANCEL_REFUSAL);
    const hv = await open(fx.t.hamad, a._id);
    expect(hv.can).toMatchObject({ edit: true, submit: true, cancel: false });
    expect(hv.notes).toContain('cancel_by_writer');
    // «المرفقات» alone does not make him a writer: still refused.
    expect((await edit(fx.t.hamad, a._id, { attachmentsNote: 'مرفق واحد' })).status).toBe(200);
    expect((await step(fx.t.hamad, a._id, 'cancel')).status).toBe(403);
    // He edits the body: he is one of its writers, so he may cancel it.
    expect((await edit(fx.t.hamad, a._id, { body: 'نص عدّله حمد.' })).status).toBe(200);
    const hv2 = await open(fx.t.hamad, a._id);
    expect(hv2.can.cancel).toBe(true);
    expect(hv2.notes).not.toContain('cancel_by_writer');
    expect((await step(fx.tFahad, a._id, 'cancel')).body.error.message).toBe(CANCEL_REFUSAL);
    const ok = await step(fx.t.hamad, a._id, 'cancel');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as View).events.at(-1)).toMatchObject({ type: 'cancelled', byName: 'حمد' });

    // Its creator cancels it.
    const b0 = await write(fx.t.ziad);
    expect((await step(fx.t.ziad, b0._id, 'cancel')).body).toMatchObject({ state: 'cancelled' });

    // The Governance manager cancels a member's draft; a member does not cancel the manager's.
    const b = await write(fx.t.ziad);
    expect((await open(fx.t.bassam, b._id)).can.cancel).toBe(true);
    const byManager = await step(fx.t.bassam, b._id, 'cancel');
    expect(byManager.status).toBe(200);
    expect((byManager.body as View).events.at(-1)).toMatchObject({ type: 'cancelled', byName: 'بسام' });
    expect(
      await AuditLog.countDocuments({
        resource: 'governance.letters',
        resourceId: b._id,
        action: 'transition',
        actorUserId: String(fx.u.bassam._id),
        'meta.transition': 'cancel',
      }),
    ).toBe(1);
    const c = await write(fx.t.bassam);
    expect((await step(fx.t.ziad, c._id, 'cancel')).status).toBe(403);
    expect((await step(fx.t.hamad, c._id, 'cancel')).status).toBe(403);
  });

  it('a returned letter (مؤقت حتى اعتماد المالك): the same rule — its reviewer and a member who never edited it are refused', async () => {
    const fx = await setup();
    const l = await write(fx.t.ziad);
    await step(fx.t.ziad, l._id, 'submit');
    await step(fx.tFahad, l._id, 'return', { reason: 'تعديل الصياغة' });
    expect((await step(fx.t.hamad, l._id, 'cancel')).status).toBe(403);
    expect((await step(fx.tFahad, l._id, 'cancel')).status).toBe(403);
    expect((await step(fx.t.ziad, l._id, 'cancel')).status).toBe(200);
  });

  it("a department's draft: a writer or the Governance manager (مؤقت حتى اعتماد المالك); a manager of the department who never edited it and Governance staff are refused", async () => {
    const fx = await setup();
    await makeUser(
      'salesmgr2@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(fx.dept.sales._id) }],
      { departmentId: fx.dept.sales._id, displayNameAr: 'مدير ثان' },
    );
    const second = await loginAs('salesmgr2@eayni.local');
    const l = await write(fx.t.sultan);
    expect((await step(second, l._id, 'cancel')).status).toBe(403);
    expect((await open(second, l._id)).notes).toContain('cancel_by_writer');
    expect((await step(fx.t.ziad, l._id, 'cancel')).status).toBe(403);
    expect((await step(fx.t.bassam, l._id, 'cancel')).status).toBe(200);
    // The second manager edits the text of another one: he may cancel it.
    const m = await write(fx.t.sultan);
    expect((await edit(second, m._id, { body: 'نص عدّله مدير ثان.' })).status).toBe(200);
    expect((await step(second, m._id, 'cancel')).status).toBe(200);
    const n = await write(fx.t.sultan);
    expect((await step(fx.t.sultan, n._id, 'cancel')).status).toBe(200);
  });
});

describe('FLW-22 — a letter written before the rule', () => {
  async function legacy(fx: GovFx & { fahad: { _id: Id } }, state: 'in_review' | 'draft') {
    const l = await GovLetter.create({
      departmentId: fx.dept.governance._id,
      subject: 'خطاب قديم تجريبي',
      body: 'نص تجريبي قديم',
      state,
      createdBy: fx.u.ziad._id,
      createdByName: 'زياد',
    });
    const at = (n: number) => new Date(Date.now() - (10 - n) * 60_000);
    await GovLetterEvent.create([
      { letterId: l._id, type: 'created', byUserId: fx.u.ziad._id, byName: 'زياد', at: at(1) },
      {
        letterId: l._id,
        type: 'edited',
        note: 'الموضوع',
        byUserId: fx.u.hamad._id,
        byName: 'حمد',
        at: at(2),
      },
      { letterId: l._id, type: 'edited', note: 'المرفقات', byUserId: fx.fahad._id, byName: 'فهد', at: at(3) },
    ]);
    return String(l._id);
  }

  it('its writers are read from its log: the creator and whoever changed the subject or the body', async () => {
    const fx = await setup();
    const id = await legacy(fx, 'in_review');
    expect((await open(fx.tFahad, id)).writers).toEqual(['زياد', 'حمد']);
    await expectWriterRefused(fx.t.hamad, id, 'forward');
    await expectWriterRefused(fx.t.ziad, id, 'forward');
    expect((await step(fx.tFahad, id, 'forward')).status).toBe(200);
  });

  it('its next text edit records the writers its log names along with the editor, audited', async () => {
    const fx = await setup();
    const id = await legacy(fx, 'draft');
    expect((await edit(fx.t.bassam, id, { body: 'نص جديد عدّله بسام.' })).status).toBe(200);
    const all = [String(fx.u.ziad._id), String(fx.u.hamad._id), String(fx.u.bassam._id)];
    expect((await GovLetter.findById(id).lean())!.writerIds!.map(String)).toEqual(all);
    const audit = await AuditLog.findOne({
      resource: 'governance.letters',
      resourceId: id,
      action: 'update',
    }).lean();
    expect(audit!.before).toMatchObject({ writerIds: null });
    expect(audit!.after).toMatchObject({ writerIds: all });
  });

  it('an editor the log already names: the edit that creates the list is audited too', async () => {
    const fx = await setup();
    const id = await legacy(fx, 'draft');
    expect((await edit(fx.t.hamad, id, { body: 'نص عدّله حمد مرة ثانية.' })).status).toBe(200);
    const all = [String(fx.u.ziad._id), String(fx.u.hamad._id)];
    expect((await GovLetter.findById(id).lean())!.writerIds!.map(String)).toEqual(all);
    const audit = await AuditLog.findOne({
      resource: 'governance.letters',
      resourceId: id,
      action: 'update',
    }).lean();
    expect(audit!.before).toMatchObject({ writerIds: null });
    expect(audit!.after).toMatchObject({ writerIds: all });
    // A later edit by a writer already on the list changes no list: nothing about the writers in its audit.
    expect((await edit(fx.t.hamad, id, { body: 'نص عدّله حمد مرة ثالثة.' })).status).toBe(200);
    const last = await AuditLog.findOne({ resource: 'governance.letters', resourceId: id, action: 'update' })
      .sort({ at: -1, _id: -1 })
      .lean();
    expect(last!.after).not.toHaveProperty('writerIds');
  });

  it('two first text edits of an older letter at the same moment keep both editors', async () => {
    const fx = await setup();
    const id = await legacy(fx, 'draft');
    const both = await Promise.all([
      edit(fx.t.bassam, id, { body: 'نص عدّله بسام.' }),
      edit(fx.tFahad, id, { subject: 'موضوع عدّله فهد' }),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(new Set((await GovLetter.findById(id).lean())!.writerIds!.map(String))).toEqual(
      new Set([String(fx.u.ziad._id), String(fx.u.hamad._id), String(fx.u.bassam._id), String(fx.fahad._id)]),
    );
  });
});
