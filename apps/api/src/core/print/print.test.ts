import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { testApp } from '../../test/helpers';
import { govApi as api, govSetup } from '../../test/govFixtures';
import { AuditLog } from '../audit/model';
import { MeetingMinutes, MeetingMinutesEvent } from '../calendar/minutes.model';
import { listPrintables } from './service';

/**
 * «تنزيل PDF» [DECISIONS §52 ط]: the one printable route — a session first, the document's own permission and its
 * module's read rules, an inert RTL page, a refusal shown as a page with its status, and one «download» audit entry per
 * print. «محضر الاجتماع» is the document checked here (M8: the organizer and the manager before approval, the invitees
 * once issued). Every name and text is invented.
 */
const HOUR = 3_600_000;

async function setup() {
  const fx = await govSetup();
  await Promise.all([MeetingMinutes.init(), MeetingMinutesEvent.init()]);
  return fx;
}
type Fx = Awaited<ReturnType<typeof setup>>;

/** reem's meeting two hours ago with majed invited, and its minutes saved as a draft. */
async function draftMinutes(fx: Fx) {
  const ev = await api(fx.t.reem).post('/calendar/events', {
    title: 'اجتماع متابعة تجريبي',
    type: 'meeting',
    startAt: new Date(Date.now() - 2 * HOUR).toISOString(),
    endAt: new Date(Date.now() - HOUR).toISOString(),
    participantIds: [String(fx.u.majed._id)],
  });
  expect(ev.status, JSON.stringify(ev.body)).toBe(201);
  const made = await api(fx.t.reem).post(`/calendar/events/${ev.body._id}/minutes`, {});
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const id = String(made.body._id);
  const saved = await api(fx.t.reem).put(`/calendar/minutes/${id}`, {
    title: 'محضر اجتماع متابعة تجريبي',
    attendees: [
      { userId: String(fx.u.reem._id), present: true },
      { userId: String(fx.u.majed._id), present: false },
    ],
    agenda: ['متابعة العروض المفتوحة'],
    summary: 'نص تجريبي <script>alert(1)</script>',
    decisions: ['متابعة العروض المتأخرة'],
    actionItems: [{ text: 'إعداد قائمة تجريبية', ownerId: String(fx.u.majed._id), dueDate: '2027-01-15' }],
    attachmentIds: [],
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  return id;
}
const print = (token: string, kind: string, id: string) => api(token).get(`/print/${kind}/${id}`);

describe('the printable route [DECISIONS §52 ط]', () => {
  it('needs a session (401, as every route)', async () => {
    const res = await request(testApp()).get('/api/v1/print/calendar.minutes/000000000000000000000000');
    expect(res.status).toBe(401);
    // Shown as a page, because the button opens it in a new tab.
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('تعذّر فتح المستند');
  });

  it('a page asked for from another site is refused (403) before the document is read or audited', async () => {
    const fx = await setup();
    const id = await draftMinutes(fx);
    const res = await api(fx.t.reem).get(`/print/calendar.minutes/${id}`).set('Sec-Fetch-Site', 'cross-site');
    expect(res.status).toBe(403);
    expect(res.text).toContain('لا يُفتح المستند من موقع آخر');
    expect(res.text).not.toContain('متابعة العروض المفتوحة');
    expect(await AuditLog.countDocuments({ action: 'download', resource: 'calendar.minutes' })).toBe(0);
    const same = await api(fx.t.reem)
      .get(`/print/calendar.minutes/${id}`)
      .set('Sec-Fetch-Site', 'same-origin');
    expect(same.status).toBe(200);
  });

  it('an unknown document is refused as a page (400), and the registry lists the documents', async () => {
    const fx = await setup();
    const res = await print(fx.t.reem, 'nothing.here', '000000000000000000000000');
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('تعذّر فتح المستند');
    expect(listPrintables()).toContain('calendar.minutes');
  });
});

describe('«محضر الاجتماع» as a PDF [EP §13; DECISIONS §47 NUM2 M8, §52 ط]', () => {
  it('the organizer prints his draft: an inert RTL page with the content escaped and the state at the top; audited', async () => {
    const fx = await setup();
    const id = await draftMinutes(fx);
    const res = await print(fx.t.reem, 'calendar.minutes', id);
    expect(res.status, res.text).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.text).toContain('dir="rtl"');
    expect(res.text).toContain('محضر اجتماع');
    expect(res.text).toContain('متابعة العروض المفتوحة');
    expect(res.text).toContain('يصدر الرقم عند الاعتماد');
    expect(res.text).not.toContain('<script>');
    expect(res.text).toContain('&lt;script&gt;');
    const audit = await AuditLog.findOne({
      action: 'download',
      resource: 'calendar.minutes',
      resourceId: id,
    }).lean();
    expect(audit).toMatchObject({ sensitive: false, meta: { print: 'calendar.minutes' } });
  });

  it('a draft stays with its organizer and the manager: the invitee and an outsider are refused (403)', async () => {
    const fx = await setup();
    const id = await draftMinutes(fx);
    expect((await print(fx.t.sultan, 'calendar.minutes', id)).status).toBe(200);
    const invitee = await print(fx.t.majed, 'calendar.minutes', id);
    expect(invitee.status).toBe(403);
    expect(invitee.text).toContain('تعذّر فتح المستند');
    expect((await print(fx.t.rashed, 'calendar.minutes', id)).status).toBe(403);
    expect(
      await AuditLog.countDocuments({
        action: 'download',
        resource: 'calendar.minutes',
        actorEmail: 'majed@eayni.local',
      }),
    ).toBe(0);
  });

  it('once approved it carries its code and the invitee prints it; an outsider still cannot', async () => {
    const fx = await setup();
    const id = await draftMinutes(fx);
    expect((await api(fx.t.reem).post(`/calendar/minutes/${id}/submit`, {})).status).toBe(200);
    const ok = await api(fx.t.sultan).post(`/calendar/minutes/${id}/approve`, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const res = await print(fx.t.majed, 'calendar.minutes', id);
    expect(res.status, res.text).toBe(200);
    expect(res.text).toContain(String(ok.body.code));
    expect(res.text).not.toContain('يصدر الرقم عند الاعتماد');
    expect((await print(fx.t.rashed, 'calendar.minutes', id)).status).toBe(403);
    expect((await print(fx.t.admin, 'calendar.minutes', id)).status).toBe(403);
  });
});
