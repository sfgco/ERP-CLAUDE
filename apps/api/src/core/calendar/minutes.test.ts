import { describe, expect, it } from 'vitest';
import { loginAs, makeDepartment, makeUser } from '../../test/helpers';
import { govApi as api, govFile, govSetup } from '../../test/govFixtures';
import { AuditLog } from '../audit/model';
import { Notification } from '../notifications/model';
import { Attachment } from '../files/model';
import { codesOf, getCode, liveCodeOf } from '../coding';
import { DocumentCode } from '../coding/model';
import { MeetingMinutes, MeetingMinutesEvent } from './minutes.model';

/**
 * NUM2 «محاضر الاجتماعات» [POL-ADM-001; EP §13; DECISIONS §40 Q22 (b), §47 NUM2 M1–M10]: the minutes of a calendar
 * meeting take `MIN-MTG-YYYY-NNN` from the coding service when the department's manager approves them — never before;
 * who writes, submits, approves, returns, cancels, amends and reads; the audit and the append-only history. Every name
 * and text here is invented.
 */
const YEAR = Number(
  new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date()),
);
const MIN = (n: number) => `MIN-MTG-${YEAR}-${String(n).padStart(3, '0')}`;
const HOUR = 3_600_000;

/** Governance's fixtures (Sales: sultan manages, reem and majed; Operations: rashed), plus Operations' manager khaled. */
async function setup() {
  const fx = await govSetup();
  await Promise.all([MeetingMinutes.init(), MeetingMinutesEvent.init()]);
  const khaled = await makeUser(
    'khaled@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(fx.dept.ops._id) }],
    { departmentId: fx.dept.ops._id, displayNameAr: 'خالد' },
  );
  return { ...fx, u: { ...fx.u, khaled }, t: { ...fx.t, khaled: await loginAs(khaled.email) } };
}
type Fx = Awaited<ReturnType<typeof setup>>;
type Token = string;

/** A meeting of `token`'s (reem's by default) that took place two hours ago, with majed named. */
async function meeting(fx: Fx, token: Token = fx.t.reem, extra: Record<string, unknown> = {}) {
  const res = await api(token).post('/calendar/events', {
    title: 'اجتماع متابعة تجريبي',
    type: 'meeting',
    startAt: new Date(Date.now() - 2 * HOUR).toISOString(),
    endAt: new Date(Date.now() - HOUR).toISOString(),
    participantIds: [String(fx.u.majed._id)],
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return String(res.body._id);
}
const content = (fx: Fx, extra: Record<string, unknown> = {}) => ({
  title: 'محضر اجتماع متابعة تجريبي',
  attendees: [
    { userId: String(fx.u.reem._id), present: true },
    { userId: String(fx.u.majed._id), present: false },
  ],
  agenda: ['متابعة العروض المفتوحة', 'خطة الأسبوع القادم'],
  summary: 'ناقش الفريق العروض المفتوحة وخطة الأسبوع القادم. (نص تجريبي)',
  decisions: ['متابعة العروض المتأخرة هاتفياً'],
  actionItems: [
    { text: 'إعداد قائمة العروض المفتوحة', ownerId: String(fx.u.majed._id), dueDate: '2027-01-15' },
  ],
  attachmentIds: [],
  ...extra,
});
/** The organizer's draft, complete. */
async function draft(fx: Fx, eventId: string, token: Token = fx.t.reem, body = content(fx)) {
  const made = await api(token).post(`/calendar/events/${eventId}/minutes`, {});
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const id = made.body._id as string;
  const saved = await api(token).put(`/calendar/minutes/${id}`, body);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  return id;
}
const step = (token: Token, id: string, s: string, body: object = {}) =>
  api(token).post(`/calendar/minutes/${id}/${s}`, body);
async function submitted(fx: Fx, eventId?: string, token: Token = fx.t.reem) {
  const id = await draft(fx, eventId ?? (await meeting(fx, token)), token);
  const res = await step(token, id, 'submit');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.state).toBe('pending');
  return id;
}
async function approved(fx: Fx, eventId?: string) {
  const id = await submitted(fx, eventId);
  const res = await step(fx.t.sultan, id, 'approve');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { id, code: res.body.code as string };
}
const ids = (r: { body: { items: { _id: string }[] } }) => r.body.items.map((x) => x._id);

describe('NUM2 — no number before approval [POL-ADM-001 «متى يصدر»; M5]', () => {
  it('a new draft has no code and nothing in «سجل الترميز»; the organizer saves it and completes it later', async () => {
    const fx = await setup();
    const eventId = await meeting(fx);
    const made = await api(fx.t.reem).post(`/calendar/events/${eventId}/minutes`, {});
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({
      state: 'draft',
      stateAr: 'مسودة',
      code: null,
      title: 'اجتماع متابعة تجريبي',
      departmentId: String(fx.dept.sales._id),
      organizerId: String(fx.u.reem._id),
      can: { edit: true, submit: true, approve: false, return: false, cancel: true, amend: false },
    });
    // The attendance list is the meeting's invitees; a new draft marks the organizer present.
    expect(made.body.attendees).toEqual([
      { userId: String(fx.u.reem._id), nameAr: 'ريم', present: true },
      { userId: String(fx.u.majed._id), nameAr: 'ماجد', present: false },
    ]);
    const id = made.body._id as string;
    expect(await DocumentCode.countDocuments()).toBe(0);
    expect(await liveCodeOf('calendar.minutes', id)).toBeNull();
    // A draft saved incomplete, then completed.
    const partial = await api(fx.t.reem).put(`/calendar/minutes/${id}`, { title: 'محضر أولي' });
    expect(partial.status, JSON.stringify(partial.body)).toBe(200);
    expect(partial.body).toMatchObject({ state: 'draft', code: null, agenda: [], summary: '' });
    const full = await api(fx.t.reem).put(`/calendar/minutes/${id}`, content(fx));
    expect(full.status, JSON.stringify(full.body)).toBe(200);
    expect(full.body).toMatchObject({
      code: null,
      agenda: ['متابعة العروض المفتوحة', 'خطة الأسبوع القادم'],
      actionItems: [
        {
          text: 'إعداد قائمة العروض المفتوحة',
          ownerId: String(fx.u.majed._id),
          ownerNameAr: 'ماجد',
          dueDate: '2027-01-15',
        },
      ],
    });
    // One live minutes per meeting (M1).
    expect((await api(fx.t.reem).post(`/calendar/events/${eventId}/minutes`, {})).status).toBe(409);
    // The panel of the meeting: the organizer sees his draft and may not start a second one.
    const panel = await api(fx.t.reem).get(`/calendar/events/${eventId}/minutes`);
    expect(panel.status).toBe(200);
    expect(panel.body).toMatchObject({ meeting: true, can: { create: false } });
    expect(ids(panel)).toEqual([id]);
    // Submitted, still no number.
    expect((await step(fx.t.reem, id, 'submit')).body).toMatchObject({ state: 'pending', code: null });
    expect(await DocumentCode.countDocuments()).toBe(0);
  });

  it('a code, a number, a state or any unknown field in a body is refused (400); the step is checked first (403)', async () => {
    const fx = await setup();
    const eventId = await meeting(fx);
    expect((await api(fx.t.reem).post(`/calendar/events/${eventId}/minutes`, { code: MIN(1) })).status).toBe(
      400,
    );
    const id = await draft(fx, eventId);
    for (const extra of [{ code: MIN(1) }, { number: '001' }, { state: 'approved' }, { seq: 1 }]) {
      const res = await api(fx.t.reem).put(`/calendar/minutes/${id}`, content(fx, extra));
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    const sneaky = content(fx, {
      attendees: [{ userId: String(fx.u.reem._id), present: true, code: MIN(1) }],
    });
    expect((await api(fx.t.reem).put(`/calendar/minutes/${id}`, sneaky)).status).toBe(400);
    expect((await step(fx.t.reem, id, 'submit', { number: 7 })).status).toBe(400);
    expect((await step(fx.t.reem, id, 'submit')).status).toBe(200);
    const res = await step(fx.t.sultan, id, 'approve', { code: MIN(9) });
    expect(res.status).toBe(400);
    expect((await MeetingMinutes.findById(id).lean())?.state).toBe('pending');
    expect(await DocumentCode.countDocuments()).toBe(0);
    // 403 before 400: majed is not the organizer, whatever his body says.
    expect((await api(fx.t.majed).put(`/calendar/minutes/${id}`, { code: 'x' })).status).toBe(403);
    // An attendee who is not invited is refused.
    const stranger = content(fx, { attendees: [{ userId: String(fx.u.rashed._id), present: true }] });
    const back = await step(fx.t.sultan, id, 'return', { reason: 'أكمل المحضر' });
    expect(back.status).toBe(200);
    expect((await api(fx.t.reem).put(`/calendar/minutes/${id}`, stranger)).status).toBe(400);
  });
});

describe('NUM2 — the approval issues MIN-MTG [M4, M5]', () => {
  it('approval issues the code in the register with the department and the link; a second approval issues nothing', async () => {
    const fx = await setup();
    const { id, code } = await approved(fx);
    expect(code).toBe(MIN(1));
    const one = await api(fx.t.reem).get(`/calendar/minutes/${id}`);
    expect(one.body).toMatchObject({
      state: 'approved',
      code: MIN(1),
      approvedByName: 'سلطان',
      selfApproved: false,
      can: { edit: false, submit: false, approve: false, cancel: false, amend: true },
    });
    const live = await liveCodeOf('calendar.minutes', id);
    expect(live).toMatchObject({
      code: MIN(1),
      classification: 'MIN-MTG',
      typeAr: 'المحاضر',
      classificationAr: 'اجتماعات',
      departmentId: String(fx.dept.sales._id),
      link: `/calendar/minutes/${id}`,
      title: 'محضر اجتماع متابعة تجريبي',
      state: 'approved',
    });
    // A second approval: refused, no second number.
    expect((await step(fx.t.sultan, id, 'approve')).status).toBe(409);
    expect((await codesOf('calendar.minutes', id)).map((c) => c.code)).toEqual([MIN(1)]);
    expect(await getCode(MIN(2))).toBeNull();
    // Read-only once approved (M5).
    expect((await api(fx.t.reem).put(`/calendar/minutes/${id}`, content(fx))).status).toBe(409);
    expect((await step(fx.t.reem, id, 'submit')).status).toBe(409);
    expect((await step(fx.t.sultan, id, 'return', { reason: 'ملاحظة' })).status).toBe(409);
  });

  it('two different minutes approved at the same moment get different numbers; the same minutes twice gets one', async () => {
    const fx = await setup();
    const [a, b] = [await submitted(fx), await submitted(fx)];
    const both = await Promise.all([step(fx.t.sultan, a, 'approve'), step(fx.t.sultan, b, 'approve')]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both.map((r) => r.body.code as string).sort()).toEqual([MIN(1), MIN(2)]);
    const c = await submitted(fx);
    const twice = await Promise.all([step(fx.t.sultan, c, 'approve'), step(fx.t.sultan, c, 'approve')]);
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await codesOf('calendar.minutes', c)).map((x) => x.code)).toEqual([MIN(3)]);
    expect(await DocumentCode.countDocuments()).toBe(3);
  });

  it('the organizer who manages the department approves his own minutes; it is recorded', async () => {
    const fx = await setup();
    const eventId = await meeting(fx, fx.t.sultan, { participantIds: [String(fx.u.reem._id)] });
    const id = await draft(
      fx,
      eventId,
      fx.t.sultan,
      content(fx, {
        attendees: [
          { userId: String(fx.u.sultan._id), present: true },
          { userId: String(fx.u.reem._id), present: true },
        ],
      }),
    );
    expect((await step(fx.t.sultan, id, 'submit')).status).toBe(200);
    const res = await step(fx.t.sultan, id, 'approve');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ code: MIN(1), selfApproved: true });
    expect(res.body.events.map((e: { type: string }) => e.type)).toEqual([
      'created',
      'edited',
      'submitted',
      'self_approved',
    ]);
    // He is not told of his own steps; the invitee is told of the approval.
    expect(
      await Notification.exists({ userId: fx.u.sultan._id, type: { $regex: /^calendar\.minutes\./ } }),
    ).toBeFalsy();
    expect(
      await Notification.exists({ userId: fx.u.reem._id, type: 'calendar.minutes.approved' }),
    ).toBeTruthy();
  });

  it('submission needs a meeting that started, the agenda, the summary, an attendee and a manager for the department', async () => {
    const fx = await setup();
    const future = await meeting(fx, fx.t.reem, {
      startAt: new Date(Date.now() + 24 * HOUR).toISOString(),
      endAt: new Date(Date.now() + 25 * HOUR).toISOString(),
    });
    const early = await draft(fx, future);
    const tooEarly = await step(fx.t.reem, early, 'submit');
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.error.message).toContain('لم يبدأ');
    const empty = (await api(fx.t.reem).post(`/calendar/events/${await meeting(fx)}/minutes`, {})).body
      ._id as string;
    const incomplete = await step(fx.t.reem, empty, 'submit');
    expect(incomplete.status).toBe(400);
    expect(incomplete.body.error.details.map((d: { path: string }) => d.path)).toEqual(['agenda', 'summary']);
    const nobody = await api(fx.t.reem).put(
      `/calendar/minutes/${empty}`,
      content(fx, {
        attendees: [
          { userId: String(fx.u.reem._id), present: false },
          { userId: String(fx.u.majed._id), present: false },
        ],
      }),
    );
    expect(nobody.status).toBe(200);
    expect(
      (await step(fx.t.reem, empty, 'submit')).body.error.details.map((d: { path: string }) => d.path),
    ).toEqual(['attendees']);
    // A department with no manager: nobody approves, so nothing is submitted (M4).
    const marketing = await makeDepartment('marketing', 'التسويق');
    const lama = await makeUser('lama@eayni.local', [{ role: 'employee' }], {
      departmentId: marketing._id,
      displayNameAr: 'لمى',
    });
    const tLama = await loginAs(lama.email);
    const own = await draft(
      fx,
      await meeting(fx, tLama, { participantIds: [] }),
      tLama,
      content(fx, {
        attendees: [{ userId: String(lama._id), present: true }],
        actionItems: [],
      }),
    );
    const orphan = await step(tLama, own, 'submit');
    expect(orphan.status).toBe(409);
    expect(orphan.body.error.message).toContain('مدير');
  });
});

describe('NUM2 — return, cancel and amend [M4, M6, M7]', () => {
  it('the manager returns with a note; the organizer edits and resubmits; the notices follow each step', async () => {
    const fx = await setup();
    const id = await submitted(fx);
    expect(
      await Notification.exists({ userId: fx.u.sultan._id, type: 'calendar.minutes.submitted' }),
    ).toBeTruthy();
    expect((await step(fx.t.sultan, id, 'return', {})).status).toBe(400);
    const back = await step(fx.t.sultan, id, 'return', { reason: 'أضف قرار الاجتماع الثاني' });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({
      state: 'returned',
      returnNote: 'أضف قرار الاجتماع الثاني',
      code: null,
    });
    expect(
      await Notification.exists({ userId: fx.u.reem._id, type: 'calendar.minutes.returned' }),
    ).toBeTruthy();
    const edited = await api(fx.t.reem).put(
      `/calendar/minutes/${id}`,
      content(fx, { decisions: ['قرار أول', 'قرار ثانٍ'] }),
    );
    expect(edited.status).toBe(200);
    expect((await step(fx.t.reem, id, 'submit')).body.state).toBe('pending');
    const ok = await step(fx.t.sultan, id, 'approve');
    expect(ok.body.code).toBe(MIN(1));
    for (const u of [fx.u.reem, fx.u.majed])
      expect(await Notification.exists({ userId: u._id, type: 'calendar.minutes.approved' })).toBeTruthy();
    expect(
      await Notification.exists({ userId: fx.u.sultan._id, type: 'calendar.minutes.approved' }),
    ).toBeFalsy();
    expect(ok.body.events.map((e: { type: string }) => e.type)).toEqual([
      'created',
      'edited',
      'submitted',
      'returned',
      'edited',
      'submitted',
      'approved',
    ]);
  });

  it('cancelling approved minutes needs a reason and the manager, keeps the number; the meeting takes new minutes', async () => {
    const fx = await setup();
    const eventId = await meeting(fx);
    const { id, code } = await approved(fx, eventId);
    expect((await step(fx.t.sultan, id, 'cancel', {})).status).toBe(400);
    expect((await step(fx.t.sultan, id, 'cancel', { reason: '  ' })).status).toBe(400);
    expect((await step(fx.t.reem, id, 'cancel', { reason: 'خطأ' })).status).toBe(403); // the organizer cancels drafts only
    const cancelled = await step(fx.t.sultan, id, 'cancel', { reason: 'عُقد الاجتماع مرة أخرى بجدول مختلف' });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body).toMatchObject({
      state: 'cancelled',
      code,
      cancelReason: 'عُقد الاجتماع مرة أخرى بجدول مختلف',
    });
    expect(await getCode(code)).toMatchObject({
      state: 'cancelled',
      cancelReason: 'عُقد الاجتماع مرة أخرى بجدول مختلف',
    });
    expect(await liveCodeOf('calendar.minutes', id)).toBeNull();
    expect((await step(fx.t.sultan, id, 'cancel', { reason: 'مرة ثانية' })).status).toBe(409);
    // New minutes for the same meeting take the next number; the cancelled one is never reused.
    const again = await approved(fx, eventId);
    expect(again.code).toBe(MIN(2));
    // A draft is cancelled by its organizer, with a reason and without a number.
    const d = await draft(fx, await meeting(fx));
    const gone = await step(fx.t.reem, d, 'cancel', { reason: 'كُتب بالخطأ' });
    expect(gone.body).toMatchObject({ state: 'cancelled', code: null });
    expect(await codesOf('calendar.minutes', d)).toEqual([]);
  });

  it('a substantive amendment is a new draft whose approval takes a new number linked to the original', async () => {
    const fx = await setup();
    const eventId = await meeting(fx);
    const original = await approved(fx, eventId);
    expect((await step(fx.t.reem, original.id, 'amend', {})).status).toBe(400);
    expect((await step(fx.t.majed, original.id, 'amend', { reason: 'تصحيح' })).status).toBe(403);
    // The amendment is the organizer's: the department's manager who approved the original does not start it.
    expect((await step(fx.t.sultan, original.id, 'amend', { reason: 'تصحيح' })).status).toBe(403);
    const made = await step(fx.t.reem, original.id, 'amend', { reason: 'تصحيح قرار جوهري' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const amendment = made.body._id as string;
    expect(made.body).toMatchObject({
      state: 'draft',
      code: null,
      amendsCode: original.code,
      amendmentReason: 'تصحيح قرار جوهري',
    });
    // The original stays approved with its number while the amendment is prepared.
    const before = await api(fx.t.sultan).get(`/calendar/minutes/${original.id}`);
    expect(before.body).toMatchObject({ state: 'approved', code: MIN(1), openAmendment: { _id: amendment } });
    expect(before.body.can.cancel).toBe(false);
    expect((await step(fx.t.sultan, original.id, 'cancel', { reason: 'إلغاء' })).status).toBe(409);
    expect((await step(fx.t.reem, original.id, 'amend', { reason: 'مرة ثانية' })).status).toBe(409);
    const changed = await api(fx.t.reem).put(
      `/calendar/minutes/${amendment}`,
      content(fx, { decisions: ['القرار المصحح'] }),
    );
    expect(changed.status).toBe(200);
    expect((await step(fx.t.reem, amendment, 'submit')).status).toBe(200);
    const ok = await step(fx.t.sultan, amendment, 'approve');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ state: 'approved', code: MIN(2), amendsCode: MIN(1) });
    expect((await api(fx.t.reem).get(`/calendar/minutes/${original.id}`)).body).toMatchObject({
      state: 'superseded',
      code: MIN(1),
      supersededByCode: MIN(2),
    });
    expect(await getCode(MIN(1))).toMatchObject({ state: 'superseded', amendedBy: MIN(2) });
    expect(await getCode(MIN(2))).toMatchObject({
      state: 'approved',
      amendsCode: MIN(1),
      documentId: amendment,
    });
    // The meeting's one live minutes is the amendment; the panel shows both.
    expect(await MeetingMinutes.countDocuments({ eventId, live: true })).toBe(1);
    const panel = await api(fx.t.reem).get(`/calendar/events/${eventId}/minutes`);
    expect(ids(panel).sort()).toEqual([original.id, amendment].sort());
    expect(panel.body.can.create).toBe(false);
    // Superseded minutes are cancelled no more.
    expect((await step(fx.t.sultan, original.id, 'cancel', { reason: 'إلغاء' })).status).toBe(409);
    expect(await getCode(MIN(1))).toMatchObject({ state: 'superseded' });
  });

  it('a cancellation and an amendment of the same approved minutes at once: one of them, never both', async () => {
    const fx = await setup();
    const { id } = await approved(fx);
    const [cancel, amend] = await Promise.all([
      step(fx.t.sultan, id, 'cancel', { reason: 'إلغاء متزامن' }),
      step(fx.t.reem, id, 'amend', { reason: 'تعديل متزامن' }),
    ]);
    expect([cancel.status, amend.status].filter((x) => x < 300)).toHaveLength(1);
    expect([cancel.status, amend.status].filter((x) => x === 409)).toHaveLength(1);
    const original = await MeetingMinutes.findById(id).lean();
    const open = await MeetingMinutes.countDocuments({
      amendsId: id,
      state: { $in: ['draft', 'pending', 'returned'] },
    });
    if (cancel.status === 200) {
      expect(original?.state).toBe('cancelled');
      expect(open).toBe(0);
    } else {
      expect(original?.state).toBe('approved');
      expect(open).toBe(1);
      expect(await getCode(MIN(1))).toMatchObject({ state: 'approved' });
    }
  });
});

describe('NUM2 — who reads, writes and approves [M3, M4, M8]', () => {
  it('organizer, participant, the department manager, another manager, an outsider, Governance, the executive, the admin', async () => {
    const fx = await setup();
    const eventId = await meeting(fx);
    // Writing: the organizer only.
    for (const who of ['majed', 'sultan', 'ceo', 'ziad', 'admin'] as const)
      expect((await api(fx.t[who]).post(`/calendar/events/${eventId}/minutes`, {})).status, who).toBe(403);
    const id = await draft(fx, eventId);
    for (const who of ['majed', 'sultan', 'rashed', 'ziad', 'ceo', 'admin'] as const) {
      expect((await api(fx.t[who]).put(`/calendar/minutes/${id}`, content(fx))).status, who).toBe(403);
      expect((await step(fx.t[who], id, 'submit')).status, who).toBe(403);
    }
    // Reading a draft: the organizer and the department's manager only.
    const read = async (who: keyof Fx['t']) => (await api(fx.t[who]).get(`/calendar/minutes/${id}`)).status;
    expect(await read('reem')).toBe(200);
    expect(await read('sultan')).toBe(200);
    for (const who of ['majed', 'rashed', 'khaled', 'ziad', 'bassam', 'ceo', 'admin'] as const)
      expect(await read(who), who).toBe(403);
    expect((await step(fx.t.reem, id, 'submit')).status).toBe(200);
    // Approving and returning: the manager of the minutes' department only.
    for (const who of ['reem', 'majed', 'khaled', 'rashed', 'ziad', 'bassam', 'ceo', 'admin'] as const) {
      expect((await step(fx.t[who], id, 'approve')).status, who).toBe(403);
      expect((await step(fx.t[who], id, 'return', { reason: 'ملاحظة' })).status, who).toBe(403);
    }
    expect(await DocumentCode.countDocuments()).toBe(0);
    expect((await step(fx.t.sultan, id, 'approve')).status).toBe(200);
    // Issued: the invitees, Governance and the executive read it too; nobody else (the admin neither).
    for (const who of ['reem', 'sultan', 'majed', 'ziad', 'hamad', 'bassam', 'ceo'] as const)
      expect(await read(who), who).toBe(200);
    for (const who of ['rashed', 'khaled', 'admin'] as const) expect(await read(who), who).toBe(403);
    // Cancelling approved minutes: the department's manager only.
    for (const who of ['reem', 'majed', 'khaled', 'ziad', 'ceo', 'admin'] as const)
      expect((await step(fx.t[who], id, 'cancel', { reason: 'إلغاء' })).status, who).toBe(403);
    // The list: what each one reads.
    const list = async (who: keyof Fx['t']) => {
      const r = await api(fx.t[who]).get('/calendar/minutes');
      expect(r.status, who).toBe(200);
      return ids(r);
    };
    for (const who of ['reem', 'sultan', 'majed', 'ziad', 'ceo'] as const)
      expect(await list(who), who).toEqual([id]);
    for (const who of ['rashed', 'khaled', 'admin'] as const) expect(await list(who), who).toEqual([]);
    // The meeting's panel: a reader of the calendar outside the minutes' circle is refused; one who does not see the meeting
    // finds none.
    expect((await api(fx.t.admin).get(`/calendar/events/${eventId}/minutes`)).status).toBe(403);
    expect((await api(fx.t.rashed).get(`/calendar/events/${eventId}/minutes`)).status).toBe(404);
    expect(ids(await api(fx.t.majed).get(`/calendar/events/${eventId}/minutes`))).toEqual([id]);
    // Search by code and by title; filters by state and department.
    const q = async (qs: string) => ids(await api(fx.t.ceo).get(`/calendar/minutes?${qs}`));
    expect(await q(`q=${encodeURIComponent(MIN(1).toLowerCase())}`)).toEqual([id]);
    expect(await q(`q=${encodeURIComponent('متابعه')}`)).toEqual([id]); // ة/ه normalized
    expect(await q(`q=${encodeURIComponent('لا يوجد')}`)).toEqual([]);
    expect(await q('state=approved')).toEqual([id]);
    expect(await q('state=draft')).toEqual([]);
    expect(await q(`departmentId=${fx.dept.ops._id}`)).toEqual([]);
  });

  it("a «اجتماع داخلي للقسم»: the department is the meeting's and its members are the invitees and readers", async () => {
    const fx = await setup();
    const eventId = await meeting(fx, fx.t.reem, { departmentMeeting: true, participantIds: [] });
    const made = await api(fx.t.reem).post(`/calendar/events/${eventId}/minutes`, {});
    expect(made.status).toBe(201);
    expect(made.body.departmentId).toBe(String(fx.dept.sales._id));
    expect(made.body.candidates.map((c: { userId: string }) => c.userId).sort()).toEqual(
      [fx.u.reem, fx.u.sultan, fx.u.majed].map((u) => String(u._id)).sort(),
    );
    const id = made.body._id as string;
    expect((await api(fx.t.reem).put(`/calendar/minutes/${id}`, content(fx))).status).toBe(200);
    expect((await step(fx.t.reem, id, 'submit')).status).toBe(200);
    expect((await step(fx.t.sultan, id, 'approve')).status).toBe(200);
    // majed was not named: he reads the minutes as a member of the department and is told of the approval.
    expect((await api(fx.t.majed).get(`/calendar/minutes/${id}`)).status).toBe(200);
    expect(
      await Notification.exists({ userId: fx.u.majed._id, type: 'calendar.minutes.approved' }),
    ).toBeTruthy();
    expect((await api(fx.t.rashed).get(`/calendar/minutes/${id}`)).status).toBe(403);
  });

  it("the minutes' files open for their readers only", async () => {
    const fx = await setup();
    const id = await draft(fx, await meeting(fx));
    const file = await govFile(fx.u.reem, 'جدول-الأعمال.pdf');
    const saved = await api(fx.t.reem).put(`/calendar/minutes/${id}`, content(fx, { attachmentIds: [file] }));
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.attachments).toEqual([{ attachmentId: file, fileName: 'جدول-الأعمال.pdf' }]);
    expect(await Attachment.findById(file).lean()).toMatchObject({
      ownerType: 'calendar_minutes',
      ownerId: id,
    });
    expect((await step(fx.t.reem, id, 'submit')).status).toBe(200);
    expect((await step(fx.t.sultan, id, 'approve')).status).toBe(200);
    expect((await api(fx.t.majed).get(`/files/${file}`)).status).toBe(200);
    expect((await api(fx.t.rashed).get(`/files/${file}`)).status).toBe(403);
  });
});

describe('NUM2 — the independent review (2026-12-23)', () => {
  it('a draft cancelled before approval has no code and stays with its organizer and the manager', async () => {
    const fx = await setup();
    const eventId = await meeting(fx);
    const file = await govFile(fx.u.reem, 'مسودة.pdf');
    const id = await draft(fx, eventId, fx.t.reem, content(fx, { attachmentIds: [file] }));
    expect((await step(fx.t.reem, id, 'cancel', { reason: 'كُتب بالخطأ' })).body).toMatchObject({
      state: 'cancelled',
      code: null,
    });
    // Pending minutes cancelled by the manager stay private too.
    const pending = await submitted(fx);
    expect((await step(fx.t.sultan, pending, 'cancel', { reason: 'لا حاجة له' })).status).toBe(200);
    for (const who of ['majed', 'ziad', 'bassam', 'ceo'] as const) {
      expect((await api(fx.t[who]).get(`/calendar/minutes/${id}`)).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/calendar/minutes/${pending}`)).status, who).toBe(403);
      expect(ids(await api(fx.t[who]).get('/calendar/minutes')), who).toEqual([]);
    }
    expect((await api(fx.t.majed).get(`/files/${file}`)).status).toBe(403);
    expect(ids(await api(fx.t.majed).get(`/calendar/events/${eventId}/minutes`))).toEqual([]);
    // Its organizer and the department's manager still read it.
    for (const who of ['reem', 'sultan'] as const)
      expect((await api(fx.t[who]).get(`/calendar/minutes/${id}`)).status, who).toBe(200);
  });

  it("a minutes' files are locked once submitted, and the system admin does not read them", async () => {
    const fx = await setup();
    const file = await govFile(fx.u.reem, 'جدول.pdf');
    const id = await draft(fx, await meeting(fx), fx.t.reem, content(fx, { attachmentIds: [file] }));
    expect((await step(fx.t.reem, id, 'submit')).status).toBe(200);
    expect((await api(fx.t.admin).del(`/files/${file}`)).status).toBe(409);
    expect((await api(fx.t.admin).get(`/files/${file}`)).status).toBe(403);
    expect((await step(fx.t.sultan, id, 'approve')).status).toBe(200);
    expect((await api(fx.t.admin).del(`/files/${file}`)).status).toBe(409);
    expect((await api(fx.t.admin).get(`/files/${file}`)).status).toBe(403);
    expect((await Attachment.findById(file).lean())?.deletedAt ?? null).toBeNull();
  });

  it('minutes are written for a meeting only, and never for a cancelled one', async () => {
    const fx = await setup();
    const visit = await meeting(fx, fx.t.reem, { type: 'visit', title: 'زيارة عميل تجريبية' });
    expect((await api(fx.t.reem).post(`/calendar/events/${visit}/minutes`, {})).status).toBe(400);
    const off = await meeting(fx);
    expect((await api(fx.t.reem).patch(`/calendar/events/${off}`, { status: 'cancelled' })).status).toBe(200);
    expect((await api(fx.t.reem).post(`/calendar/events/${off}/minutes`, {})).status).toBe(409);
    expect(await MeetingMinutes.countDocuments()).toBe(0);
  });

  it("the audit keeps the state and the names of the changed fields, never the minutes' content or reasons", async () => {
    const fx = await setup();
    const id = await submitted(fx);
    expect((await step(fx.t.sultan, id, 'return', { reason: 'ملاحظة سرية للمنظم' })).status).toBe(200);
    expect(
      (await api(fx.t.reem).put(`/calendar/minutes/${id}`, content(fx, { summary: 'ملخص معدل خاص' }))).status,
    ).toBe(200);
    expect((await step(fx.t.reem, id, 'submit')).status).toBe(200);
    expect((await step(fx.t.sultan, id, 'approve')).status).toBe(200);
    const amended = await step(fx.t.reem, id, 'amend', { reason: 'سبب تعديل خاص' });
    expect(amended.status).toBe(201);
    expect((await step(fx.t.reem, amended.body._id, 'cancel', { reason: 'سبب إلغاء خاص' })).status).toBe(200);
    const rows = await AuditLog.find({ resource: 'calendar.minutes' }).sort({ _id: 1 }).lean();
    expect(rows.length).toBeGreaterThan(5);
    const text = JSON.stringify(rows.map((a) => [a.before, a.after, a.meta]));
    for (const secret of [
      'ملخص معدل خاص',
      'متابعة العروض المفتوحة',
      'متابعة العروض المتأخرة هاتفياً',
      'إعداد قائمة العروض المفتوحة',
      'محضر اجتماع متابعة تجريبي',
      'ملاحظة سرية للمنظم',
      'سبب تعديل خاص',
      'سبب إلغاء خاص',
      'ريم',
      'ماجد',
    ])
      expect(text, secret).not.toContain(secret);
    // The two saves: the draft's and the returned minutes' — each says which fields changed, and only its state.
    const edits = rows.filter((a) => a.action === 'update');
    expect(edits.map((a) => a.after)).toEqual([{ state: 'draft' }, { state: 'returned' }]);
    expect(edits.map((a) => (a.meta as { changed: string[] }).changed.includes('summary'))).toEqual([
      true,
      true,
    ]);
    expect((edits[1]!.meta as { changed: string[] }).changed).toEqual(['summary']);
  });

  it('the model refuses to delete minutes or to change or remove an issued code', async () => {
    const fx = await setup();
    const { id, code } = await approved(fx);
    await expect(MeetingMinutes.updateOne({ _id: id }, { $set: { code: MIN(9) } })).rejects.toThrow();
    await expect(MeetingMinutes.updateOne({ _id: id }, { $unset: { code: 1 } })).rejects.toThrow();
    await expect(MeetingMinutes.updateOne({ _id: id }, { code: MIN(9) })).rejects.toThrow();
    await expect(
      MeetingMinutes.findOneAndUpdate({ _id: id }, { $rename: { code: 'oldCode' } }),
    ).rejects.toThrow();
    const doc = await MeetingMinutes.findById(id);
    await expect(
      MeetingMinutes.replaceOne({ _id: id }, { ...doc!.toObject(), code: MIN(9) } as never),
    ).rejects.toThrow();
    doc!.code = MIN(9);
    await expect(doc!.save()).rejects.toThrow();
    const fresh = await MeetingMinutes.findById(id);
    await expect(fresh!.deleteOne()).rejects.toThrow();
    expect((await MeetingMinutes.findById(id).lean())?.code).toBe(code);
    // What does not touch the code still writes.
    expect((await MeetingMinutes.updateOne({ _id: id }, { $set: { searchText: 'x' } })).matchedCount).toBe(1);
  });
});

describe('NUM2 — audit and history [M9]', () => {
  it('every write is audited, the code too; the history is append-only and minutes are never deleted', async () => {
    const fx = await setup();
    const { id, code } = await approved(fx);
    for (const action of ['create', 'update', 'transition', 'approve'] as const)
      expect(
        await AuditLog.exists({ resource: 'calendar.minutes', resourceId: id, action }),
        action,
      ).toBeTruthy();
    expect(
      await AuditLog.exists({ resource: 'coding.code', resourceId: code, action: 'create' }),
    ).toBeTruthy();
    const events = await MeetingMinutesEvent.find({ minutesId: id }).sort({ at: 1, _id: 1 }).lean();
    expect(events.map((e) => [e.type, e.code])).toEqual([
      ['created', ''],
      ['edited', ''],
      ['submitted', ''],
      ['approved', code],
    ]);
    await expect(
      MeetingMinutesEvent.updateOne({ minutesId: id }, { $set: { note: 'تعديل' } }),
    ).rejects.toThrow();
    await expect(MeetingMinutesEvent.deleteMany({ minutesId: id })).rejects.toThrow();
    const row = await MeetingMinutesEvent.findOne({ minutesId: id });
    row!.note = 'تعديل';
    await expect(row!.save()).rejects.toThrow();
    await expect(MeetingMinutes.deleteOne({ _id: id })).rejects.toThrow();
    expect(await MeetingMinutesEvent.countDocuments({ minutesId: id })).toBe(4);
    expect(await MeetingMinutes.exists({ _id: id })).toBeTruthy();
  });
});
