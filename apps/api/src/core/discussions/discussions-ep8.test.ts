import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { Notification } from '../notifications/model';
import { AuditLog } from '../audit/model';
import { Discussion, DiscussionEntry } from './model';

/**
 * EP8 — «مساحة التعاون» [SAL §10.3; DECISIONS §40 Q25]: a general thread («موضوع عام») addressed to a department with
 * no record, with the same states, log and `DSC-…` numbers, seen only by the opener, the target department and the
 * participants. Each rule is checked with the three people it lets in and the ones it keeps out — another
 * department's employee, the opener's department manager and the executive — on the thread, the lists, replies,
 * state changes, participants, files and the search by number. Record threads are unchanged. Names are invented.
 */
const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body: object = {}) =>
    request(app()).post(`/api/v1${path}`).set(auth(token)).send(body),
});
const ids = (r: { body: { items: { _id: string }[] } }) => r.body.items.map((d) => String(d._id));

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sales = await makeDepartment('sales', 'المبيعات');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const finance = await makeDepartment('finance', 'المالية');
  const u = {
    // The opener, a Sales employee.
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    // The opener's department manager: requester side of a record thread, outside a general one.
    sultan: await makeUser(
      'sultan@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sales._id) }],
      { departmentId: sales._id },
    ),
    // The target department: a member and its manager.
    noura: await makeUser('noura@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
    hind: await makeUser(
      'hind@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(hr._id) }],
      { departmentId: hr._id },
    ),
    // A participant from a third department, and a colleague of hers who is not one.
    shahad: await makeUser('shahad@eayni.local', [{ role: 'employee' }], { departmentId: finance._id }),
    majed: await makeUser('majed@eayni.local', [{ role: 'employee' }], { departmentId: finance._id }),
    // `discussions:view` scope all.
    ceo: await makeUser('abdullah@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  return { u, t, depts: { sales: String(sales._id), hr: String(hr._id), finance: String(finance._id) } };
}
type Fx = Awaited<ReturnType<typeof setup>>;

async function openGeneral(fx: Fx, extra: Record<string, unknown> = {}) {
  const r = await api(fx.t.reem).post('/discussions', {
    kind: 'general',
    title: 'توحيد نموذج طلب الإجازة',
    details: 'نقترح نموذجًا واحدًا لطلبات الإجازة بين الأقسام',
    targetDepartmentId: fx.depts.hr,
    participantUserIds: [String(fx.u.shahad._id)],
    ...extra,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { _id: string; number: string; kind: string; recordType?: string };
}

const INSIDE = ['reem', 'noura', 'hind', 'shahad'] as const;
const OUTSIDE = ['majed', 'sultan', 'ceo'] as const;

describe('EP8 — opening a general thread', () => {
  it('no record, a `DSC-` number, the opened entry, an audit row, and the target department and the participants notified', async () => {
    const fx = await setup();
    const file = await upload(fx.t.reem, 'proposal.pdf');
    const d = await openGeneral(fx, { attachmentIds: [file] });
    expect(d.number).toMatch(/^DSC-\d{4}-\d{5}$/);
    expect(d.kind).toBe('general');
    const row = await Discussion.findById(d._id).lean();
    expect(row).toMatchObject({ kind: 'general', state: 'new' });
    expect(String(row?.targetDepartmentId)).toBe(fx.depts.hr);
    expect(row?.recordType).toBeUndefined();
    expect(row?.recordId).toBeUndefined();
    expect(row?.recordLabel).toBeUndefined();
    expect(await DiscussionEntry.countDocuments({ discussionId: d._id, kind: 'opened' })).toBe(1);
    const audit = await AuditLog.findOne({
      resource: 'discussions',
      resourceId: d._id,
      action: 'create',
    }).lean();
    expect(audit?.after).toMatchObject({
      number: d.number,
      kind: 'general',
      targetDepartmentId: fx.depts.hr,
    });
    // Notification 15 «وجود مشكلة أو استفسار من قسم آخر», the existing type, to the target department and the participant.
    for (const who of ['noura', 'hind', 'shahad'] as const)
      expect(
        await Notification.exists({
          userId: fx.u[who]._id,
          type: 'discussion.opened',
          link: `/discussions/${d._id}`,
        }),
        who,
      ).toBeTruthy();
    for (const who of ['reem', 'majed', 'sultan', 'ceo'] as const)
      expect(await Notification.exists({ userId: fx.u[who]._id, type: 'discussion.opened' }), who).toBeNull();
  });

  it('a general thread with a record, a record thread without one, and an unknown department are refused', async () => {
    const fx = await setup();
    const base = { title: 'موضوع تجريبي', details: 'تفاصيل الموضوع', targetDepartmentId: fx.depts.hr };
    expect(
      (
        await api(fx.t.reem).post('/discussions', {
          ...base,
          kind: 'general',
          recordType: 'customer',
          recordId: 'x1',
        })
      ).status,
    ).toBe(400);
    expect((await api(fx.t.reem).post('/discussions', base)).status).toBe(400);
    expect((await api(fx.t.reem).post('/discussions', { ...base, kind: 'record' })).status).toBe(400);
    expect(
      (
        await api(fx.t.reem).post('/discussions', {
          ...base,
          kind: 'general',
          targetDepartmentId: String(fx.u.reem._id),
        })
      ).status,
    ).toBe(400);
    expect(await Discussion.countDocuments()).toBe(0);
  });
});

describe('EP8 — who sees a general thread', () => {
  it('the thread: the opener, the target department and the participant read it; another department, the opener’s manager and the executive get 404', async () => {
    const fx = await setup();
    const d = await openGeneral(fx);
    for (const who of INSIDE) {
      const r = await api(fx.t[who]).get(`/discussions/${d._id}`);
      expect(r.status, who).toBe(200);
      expect(r.body.kind).toBe('general');
    }
    expect((await api(fx.t.reem).get(`/discussions/${d._id}`)).body.side).toBe('requester');
    expect((await api(fx.t.noura).get(`/discussions/${d._id}`)).body.side).toBe('handler');
    expect((await api(fx.t.shahad).get(`/discussions/${d._id}`)).body.side).toBe('handler');
    for (const who of OUTSIDE)
      expect((await api(fx.t[who]).get(`/discussions/${d._id}`)).status, who).toBe(404);
  });

  it('the lists: mine for the opener and the participant, the inbox for the target department, nowhere for the others', async () => {
    const fx = await setup();
    const d = await openGeneral(fx);
    expect(ids(await api(fx.t.reem).get('/discussions?view=mine'))).toEqual([d._id]);
    expect(ids(await api(fx.t.shahad).get('/discussions?view=mine'))).toEqual([d._id]);
    expect(ids(await api(fx.t.noura).get('/discussions?view=department'))).toEqual([d._id]);
    expect(ids(await api(fx.t.hind).get('/discussions?view=department'))).toEqual([d._id]);
    expect(ids(await api(fx.t.noura).get('/discussions?view=department&kind=general'))).toEqual([d._id]);
    expect(ids(await api(fx.t.noura).get('/discussions?view=department&kind=record'))).toEqual([]);
    for (const who of OUTSIDE)
      for (const view of ['mine', 'department']) {
        const r = await api(fx.t[who]).get(`/discussions?view=${view}`);
        expect(r.status, `${who} ${view}`).toBe(200);
        expect(ids(r), `${who} ${view}`).toEqual([]);
        expect(r.body.total, `${who} ${view}`).toBe(0);
      }
    // A record panel never lists a general thread.
    expect(
      ids(await api(fx.t.reem).get('/discussions?recordType=customer&recordId=64b000000000000000000001')),
    ).toEqual([]);
  });

  it('the executive reads a general thread once he is a participant, as a handler', async () => {
    const fx = await setup();
    const d = await openGeneral(fx, { participantUserIds: [String(fx.u.ceo._id)] });
    expect((await api(fx.t.ceo).get(`/discussions/${d._id}`)).status).toBe(200);
    expect(ids(await api(fx.t.ceo).get('/discussions?view=department'))).toEqual([d._id]);
    expect(ids(await api(fx.t.ceo).get('/discussions?view=mine'))).toEqual([d._id]);
  });

  it('the search by number: found for the circle, the same empty answer as a missing number for everyone else', async () => {
    const fx = await setup();
    const d = await openGeneral(fx);
    const search = (token: string, n: string) =>
      request(app()).get('/api/v1/records/by-number').query({ n }).set(auth(token));
    for (const who of INSIDE) {
      const r = await search(fx.t[who], d.number);
      expect(r.status, who).toBe(200);
      expect(r.body.results, who).toEqual([expect.objectContaining({ type: 'discussion', id: d._id })]);
    }
    const missing = (await search(fx.t.majed, 'DSC-2026-99999')).body as { results: unknown[] };
    for (const who of OUTSIDE) {
      const r = await search(fx.t[who], d.number);
      expect(r.status, who).toBe(200);
      expect(r.body.results, who).toEqual([]);
      expect(r.body.results, who).toEqual(missing.results);
    }
  });

  it('the files: the circle downloads the opener’s and the department’s attachments; the others get 403', async () => {
    const fx = await setup();
    const opening = await upload(fx.t.reem, 'proposal.pdf');
    const d = await openGeneral(fx, { attachmentIds: [opening] });
    const answer = await upload(fx.t.noura, 'policy.pdf');
    expect(
      (
        await api(fx.t.noura).post(`/discussions/${d._id}/messages`, {
          body: 'مرفق النموذج',
          attachmentIds: [answer],
        })
      ).status,
    ).toBe(201);
    for (const file of [opening, answer]) {
      for (const who of INSIDE)
        expect((await api(fx.t[who]).get(`/files/${file}/url`)).status, who).toBe(200);
      for (const who of OUTSIDE)
        expect((await api(fx.t[who]).get(`/files/${file}/url`)).status, who).toBe(403);
    }
  });
});

describe('EP8 — working a general thread', () => {
  it('the same states and log: the department answers and resolves, the requester confirms; outsiders reply, move or add nobody', async () => {
    const fx = await setup();
    const d = await openGeneral(fx);
    // Outsiders: 404 on every write, as on the read.
    for (const who of OUTSIDE) {
      expect(
        (await api(fx.t[who]).post(`/discussions/${d._id}/messages`, { body: 'تعليق' })).status,
        who,
      ).toBe(404);
      expect(
        (await api(fx.t[who]).post(`/discussions/${d._id}/state`, { state: 'in_progress' })).status,
        who,
      ).toBe(404);
      expect(
        (
          await api(fx.t[who]).post(`/discussions/${d._id}/participants`, {
            userIds: [String(fx.u.majed._id)],
          })
        ).status,
        who,
      ).toBe(404);
    }
    // The handling department's first answer moves it to «قيد المعالجة», as on a record thread.
    expect(
      (await api(fx.t.noura).post(`/discussions/${d._id}/messages`, { body: 'قيد الدراسة' })).status,
    ).toBe(201);
    expect((await api(fx.t.reem).get(`/discussions/${d._id}`)).body.state).toBe('in_progress');
    expect(await Notification.exists({ userId: fx.u.reem._id, type: 'discussion.replied' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.majed._id, type: 'discussion.replied' })).toBeNull();
    // The requester cannot mark it resolved; the department needs the action taken.
    expect(
      (await api(fx.t.reem).post(`/discussions/${d._id}/state`, { state: 'resolved', note: 'تم' })).status,
    ).toBe(400);
    expect((await api(fx.t.hind).post(`/discussions/${d._id}/state`, { state: 'resolved' })).status).toBe(
      400,
    );
    const resolved = await api(fx.t.hind).post(`/discussions/${d._id}/state`, {
      state: 'resolved',
      note: 'اعتُمد النموذج الموحد',
    });
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
    // Only the requester closes.
    expect((await api(fx.t.shahad).post(`/discussions/${d._id}/state`, { state: 'closed' })).status).toBe(
      400,
    );
    const closed = await api(fx.t.reem).post(`/discussions/${d._id}/state`, { state: 'closed' });
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ state: 'closed', canReply: false, kind: 'general' });
    expect((await api(fx.t.noura).post(`/discussions/${d._id}/messages`, { body: 'إضافة' })).status).toBe(
      409,
    );
    // The whole conversation is kept: opened, message, auto state, resolved, closed — and audited.
    expect(await DiscussionEntry.countDocuments({ discussionId: d._id })).toBe(5);
    expect(
      await AuditLog.countDocuments({ resource: 'discussions', resourceId: d._id, action: 'update' }),
    ).toBe(3);
    // Still out of reach once closed.
    for (const who of OUTSIDE)
      expect((await api(fx.t[who]).get(`/discussions/${d._id}`)).status, who).toBe(404);
  });

  it('a participant added later joins the circle; a colleague in his department does not', async () => {
    const fx = await setup();
    const d = await openGeneral(fx, { participantUserIds: [] });
    expect((await api(fx.t.shahad).get(`/discussions/${d._id}`)).status).toBe(404);
    const added = await api(fx.t.noura).post(`/discussions/${d._id}/participants`, {
      userIds: [String(fx.u.shahad._id)],
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect((await api(fx.t.shahad).get(`/discussions/${d._id}`)).status).toBe(200);
    expect(await Notification.exists({ userId: fx.u.shahad._id, type: 'discussion.opened' })).toBeTruthy();
    expect((await api(fx.t.majed).get(`/discussions/${d._id}`)).status).toBe(404);
    expect(
      await AuditLog.exists({
        resource: 'discussions',
        resourceId: d._id,
        action: 'update',
        'after.addedParticipants': [String(fx.u.shahad._id)],
      }),
    ).toBeTruthy();
  });
});

describe('EP8 — record threads are unchanged', () => {
  it('a thread on a record still reaches the opener’s department manager and the executive, beside a general one they do not see', async () => {
    const fx = await setup();
    const ev = await api(fx.t.reem).post('/calendar/events', {
      title: 'اجتماع تنسيق',
      startAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      endAt: new Date(Date.now() + 3 * 86_400_000 + 3_600_000).toISOString(),
    });
    expect(ev.status, JSON.stringify(ev.body)).toBe(201);
    const onRecord = await api(fx.t.reem).post('/discussions', {
      recordType: 'calendar_event',
      recordId: ev.body._id,
      title: 'قاعة الاجتماع',
      details: 'نحتاج قاعة أكبر للاجتماع',
      targetDepartmentId: fx.depts.hr,
    });
    expect(onRecord.status, JSON.stringify(onRecord.body)).toBe(201);
    expect(onRecord.body).toMatchObject({
      kind: 'record',
      recordType: 'calendar_event',
      recordId: ev.body._id,
    });
    const general = await openGeneral(fx);
    // QA-c SAL-4 [SAL §10.3]: the thread tells its reader whether he opens the record — the opener opens her event; the
    // handling department reads the thread but not the event (the record's own check), so its page shows no link.
    expect((await api(fx.t.reem).get(`/discussions/${onRecord.body._id}`)).body.recordOpen).toBe(true);
    const asHandler = await api(fx.t.noura).get(`/discussions/${onRecord.body._id}`);
    expect(asHandler.status, JSON.stringify(asHandler.body)).toBe(200);
    expect(asHandler.body.recordOpen).toBe(false);
    expect((await api(fx.t.reem).get(`/discussions/${general._id}`)).body.recordOpen).toBeUndefined();
    // The opener's manager: the record thread in his inbox (requester side), not the general one.
    expect(ids(await api(fx.t.sultan).get('/discussions?view=department'))).toEqual([onRecord.body._id]);
    expect((await api(fx.t.sultan).get(`/discussions/${onRecord.body._id}`)).status).toBe(200);
    // The executive reads every record thread, as before, and still writes nothing on it.
    expect(ids(await api(fx.t.ceo).get('/discussions?view=department'))).toEqual([onRecord.body._id]);
    const asCeo = await api(fx.t.ceo).get(`/discussions/${onRecord.body._id}`);
    expect(asCeo.status).toBe(200);
    expect(asCeo.body).toMatchObject({ side: 'viewer', canReply: false, allowedStates: [] });
    // The target department lists both; the record panel lists the record's thread only.
    expect(ids(await api(fx.t.noura).get('/discussions?view=department')).sort()).toEqual(
      [onRecord.body._id, general._id].sort(),
    );
    expect(
      ids(await api(fx.t.reem).get(`/discussions?recordType=calendar_event&recordId=${ev.body._id}`)),
    ).toEqual([onRecord.body._id]);
    // A row stored before EP8 has no kind and stays a record thread.
    await Discussion.updateOne({ _id: onRecord.body._id }, { $unset: { kind: 1 } });
    expect((await api(fx.t.ceo).get(`/discussions/${onRecord.body._id}`)).body.kind).toBe('record');
    expect(ids(await api(fx.t.sultan).get('/discussions?view=department&kind=record'))).toEqual([
      onRecord.body._id,
    ]);
  });
});
