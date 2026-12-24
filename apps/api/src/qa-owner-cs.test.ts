import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { DEFAULT_CS_SHARE_POLICY } from '@eayni/shared';
import { conversation, csApi as api, day, transfer } from './test/csFixtures';
import { opsSetup, type OpsFx } from './test/opsFixtures';
import { getSetting, setSetting } from './core/settings/service';
import { SYSTEM_ACTOR } from './core/http/context';
import { AuditLog } from './core/audit/model';
import { Notification } from './core/notifications/model';
import { Outbox } from './core/outbox/model';
import { Customer } from './modules/crm/model';
import { CsInactivity } from './modules/cs/model';
import { runInactivityJob } from './modules/cs/inactivity.service';
import { rebuildJobs } from './modules/ops/jobs.service';

/**
 * QA owner FLW-15 [DECISIONS §50 «قرارات المالك 2026-12-24»; CS §6.2, §6.6, §6.7; OPS §2.4; §27 Q8]: the collection visits
 * Operations makes on a customer's Customer Service transfers, and their weights, show under «آخر زيارة ميدانية ونتيجتها»
 * in the customer file and count as activity in the inactive-customer rule. Every step through the HTTP API by the
 * account of the role that does it; Operations' facts reach Customer Service only through Operations' read functions.
 */

const DAY = 86_400_000;
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const here = { lat: 24.71, lng: 46.67, accuracyM: 10 };

/** A customer file opened by the agent; «عميل نشط» and `ageDays` old when `followed` (raw driver: test fixture only). */
async function customerFile(fx: OpsFx, nameAr: string, phone: string, followed?: { ageDays: number }) {
  const c = await api(fx.t.arwa).post('/cs/customers', { kind: 'organization', nameAr, phone });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  if (followed)
    await Customer.collection.updateOne(
      { _id: new Types.ObjectId(c.body._id) },
      { $set: { status: 'active', createdAt: new Date(Date.now() - followed.ageDays * DAY) } },
    );
  return c.body as { _id: string; number: string };
}
/** The agent's conversation with the customer, transferred to «التشغيل» [CS §6.7]. */
async function transferOf(fx: OpsFx, customerId: string, topic = 'تأخر الجمع') {
  const conv = await api(fx.t.arwa).post(
    '/cs/conversations',
    conversation({ customerId, contact: undefined, type: 'complaint', subject: topic }),
  );
  expect(conv.status, JSON.stringify(conv.body)).toBe(201);
  const t = await api(fx.t.arwa).post(`/cs/conversations/${conv.body._id}/transfers`, transfer({ topic }));
  expect(t.status, JSON.stringify(t.body)).toBe(201);
  return t.body as { _id: string; number: string };
}
/** Operations' desk schedules a visit on the transfer for the field employee. */
async function visitOn(fx: OpsFx, transferId: string, type = 'collect') {
  await rebuildJobs();
  const v = await api(fx.t.turki).post(`/ops/requests/cs_transfer/${transferId}/visits`, {
    type,
    scheduledStart: inHours(2),
    assigneeUserIds: [String(fx.u.fahad._id)],
    final: true,
  });
  expect(v.status, JSON.stringify(v.body)).toBe(201);
  return v.body as { _id: string; number: string; scheduledStart: string };
}
const visitAct = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/visits/${id}/actions`, body);
/** The field employee collects: start, weights, finish with his own notes («تمت»). */
async function collect(fx: OpsFx, visitId: string, kg: number, notes = 'ملاحظة الموظف الميداني الخاصة') {
  expect((await visitAct(fx.t.fahad, visitId, { action: 'start', location: here })).status).toBe(200);
  const w = await api(fx.t.fahad).post(`/ops/visits/${visitId}/weights`, {
    receivedAt: today(),
    lines: [{ materialCode: 'paper', weightKg: kg }],
  });
  expect(w.status, JSON.stringify(w.body)).toBe(200);
  const done = await visitAct(fx.t.fahad, visitId, {
    action: 'finish',
    location: here,
    notes,
    recommendations: 'توصية داخلية للتشغيل',
  });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  expect(done.body.stateAr).toBe('تمت');
  return done.body as { finishedAt: string };
}
type FileRow = {
  _id: string;
  number: string;
  typeAr: string;
  title: string;
  stateAr: string;
  closed: boolean;
  visitAt: string | null;
  completedAt: string | null;
  weightKg: number | null;
  visitNumber?: string;
  visitTypeAr?: string;
  visitReason?: string | null;
};
/** A visit on a new transfer of the customer, started, with weights received on `receivedAt`; finished if asked. */
async function weighed(fx: OpsFx, customerId: string, receivedAt: string, finish = false) {
  const trf = await transferOf(fx, customerId);
  const v = await visitOn(fx, trf._id);
  expect((await visitAct(fx.t.fahad, v._id, { action: 'start', location: here })).status).toBe(200);
  const w = await api(fx.t.fahad).post(`/ops/visits/${v._id}/weights`, {
    receivedAt,
    lines: [{ materialCode: 'paper', weightKg: 30 }],
  });
  expect(w.status, JSON.stringify(w.body)).toBe(200);
  if (finish)
    expect((await visitAct(fx.t.fahad, v._id, { action: 'finish', location: here })).status).toBe(200);
}
const spells = (customerId: string) => CsInactivity.find({ customerId }).lean();
const notices = (fx: OpsFx) =>
  Notification.countDocuments({ userId: fx.u.muneera._id, type: 'cs.customer.inactive' });
const inactiveNames = async (token: string, q = '') =>
  ((await api(token).get(`/cs/inactive${q}`)).body.items as { customerName: string }[]).map(
    (i) => i.customerName,
  );

describe('QA owner FLW-15 — Customer Service transfers count in the customer file and as activity [DECISIONS §50; CS §6.2, §6.6; §27 Q8]', () => {
  it("FLW-15: the visits on the customer's Customer Service transfers show under «آخر زيارة ميدانية ونتيجتها» with their result and weights, a cancelled, postponed or not-done visit with its state and reason, nothing of another customer and no internal note; the share policy decides; the executive reads them; no Customer Service read, 403", async () => {
    const fx = await opsSetup();
    const a = await customerFile(fx, 'جهة تجريبية للملف', '0500000151');
    const b = await customerFile(fx, 'جهة تجريبية أخرى', '0500000152');
    const trfA = await transferOf(fx, a._id, 'تأخر الجمع');
    const vA = await visitOn(fx, trfA._id);
    const finished = await collect(fx, vA._id, 120);
    // A second transfer of the same customer: one visit the field employee could not make, one the desk cancelled, one
    // it postponed.
    const trfA2 = await transferOf(fx, a._id, 'الزيارات');
    const notDone = await visitOn(fx, trfA2._id);
    expect(
      (await visitAct(fx.t.fahad, notDone._id, { action: 'not_done', reason: 'سبب عدم التنفيذ الداخلي' }))
        .status,
    ).toBe(200);
    const cancelled = await visitOn(fx, trfA2._id, 'inspect');
    expect(
      (await visitAct(fx.t.turki, cancelled._id, { action: 'cancel', reason: 'سبب الإلغاء الداخلي' })).status,
    ).toBe(200);
    const postponed = await visitOn(fx, trfA2._id);
    expect(
      (await visitAct(fx.t.turki, postponed._id, { action: 'postpone', reason: 'طلبت الجهة موعداً لاحقاً' }))
        .status,
    ).toBe(200);
    // Another customer's transfer and visit never reach this file.
    const trfB = await transferOf(fx, b._id, 'استلام المواد');
    const vB = await visitOn(fx, trfB._id);
    await collect(fx, vB._id, 75);

    const file = await api(fx.t.arwa).get(`/cs/customers/${a._id}`);
    expect(file.status, JSON.stringify(file.body)).toBe(200);
    const rows = file.body.data.requests as FileRow[];
    // The latest first, in the Sales rows' shape: the transfer's number and topic, the visit, its state as its result.
    expect(rows.map((r) => r.visitNumber)).toEqual([
      postponed.number,
      cancelled.number,
      notDone.number,
      vA.number,
    ]);
    expect(rows[3]).toMatchObject({
      _id: vA._id,
      number: trfA.number,
      typeAr: 'تحويل من خدمة العملاء',
      title: 'تأخر الجمع',
      visitTypeAr: 'جمع',
      stateAr: 'تمت',
      closed: true,
      visitAt: vA.scheduledStart,
      completedAt: finished.finishedAt,
      weightKg: 120,
      visitReason: null,
    });
    // A visit that did not take place keeps its state and its reason (OPS §2.4), with no execution date and no weights
    // (as an unfinished Sales request).
    expect(rows[2]).toMatchObject({
      number: trfA2.number,
      title: 'الزيارات',
      visitTypeAr: 'جمع',
      stateAr: 'لم تتم',
      closed: true,
      completedAt: null,
      weightKg: null,
      visitReason: 'سبب عدم التنفيذ الداخلي',
    });
    expect(rows[1]).toMatchObject({
      number: trfA2.number,
      visitTypeAr: 'معاينة',
      stateAr: 'ملغاة',
      closed: true,
      completedAt: null,
      weightKg: null,
      visitReason: 'سبب الإلغاء الداخلي',
    });
    expect(rows[0]).toMatchObject({
      visitTypeAr: 'جمع',
      stateAr: 'مؤجلة',
      closed: false,
      completedAt: null,
      visitReason: 'طلبت الجهة موعداً لاحقاً',
    });
    // The weights section keeps the visit's 120 kg once (FLW-14), not twice now that the row carries them too.
    expect(file.body.data.weights).toMatchObject({
      totalKg: 120,
      rows: [expect.objectContaining({ sourceLabel: trfA.number, totalKg: 120 })],
    });
    // Nothing of the other customer, and none of the field employee's own notes and recommendations.
    const text = JSON.stringify(file.body);
    for (const leak of [vB.number, trfB.number, 'ملاحظة الموظف الميداني', 'توصية داخلية'])
      expect(text, leak).not.toContain(leak);
    const other = (await api(fx.t.arwa).get(`/cs/customers/${b._id}`)).body.data.requests as FileRow[];
    expect(other.map((r) => [r.number, r.visitNumber, r.weightKg])).toEqual([[trfB.number, vB.number, 75]]);
    // The executive reads the customer file as the manager does (DECISIONS §27 Q3), these rows included.
    const exec = await api(fx.t.ceo).get(`/cs/customers/${a._id}`);
    expect(exec.status, JSON.stringify(exec.body)).toBe(200);
    expect((exec.body.data.requests as FileRow[]).map((r) => [r.visitNumber, r.stateAr, r.weightKg])).toEqual(
      [
        [postponed.number, 'مؤجلة', null],
        [cancelled.number, 'ملغاة', null],
        [notDone.number, 'لم تتم', null],
        [vA.number, 'تمت', 120],
      ],
    );

    // The share policy decides: «طلبات الجمع والزيارات وحالة الخدمة» for the manager only → absent for the agent, read by the manager.
    await setSetting(
      'cs.sharePolicy',
      { ...DEFAULT_CS_SHARE_POLICY, requests: { view: 'manager', send: 'none' } },
      SYSTEM_ACTOR,
    );
    const agent = (await api(fx.t.arwa).get(`/cs/customers/${a._id}`)).body;
    expect(agent.data.requests).toBeUndefined();
    expect(agent.hidden.map((h: { kind: string }) => h.kind)).toContain('requests');
    expect(
      ((await api(fx.t.muneera).get(`/cs/customers/${a._id}`)).body.data.requests as FileRow[]).map(
        (r) => r.visitNumber,
      ),
    ).toEqual([postponed.number, cancelled.number, notDone.number, vA.number]);

    // Roles without Customer Service's read are refused, as before: Sales, Operations' desk and its field employee.
    for (const who of [fx.t.sami, fx.t.turki, fx.t.fahad]) {
      expect((await api(who).get(`/cs/customers/${a._id}`)).status).toBe(403);
      expect((await api(who).get('/cs/inactive')).status).toBe(403);
    }
  });

  it('FLW-15: a customer whose only activity is a visit on his Customer Service transfer is not «غير نشط» within the window and is once it is older; a not-done or cancelled visit is no activity; a visit reactivates an inactive customer', async () => {
    const fx = await opsSetup();
    const days = (await getSetting('cs.inactiveAfterDays')) as number;
    const old = { ageDays: days + 30 };
    const visited = await customerFile(fx, 'جهة تجريبية زارها التشغيل', '0500000153', old);
    const missed = await customerFile(fx, 'جهة تجريبية لم تتم زيارتها', '0500000154', old);
    const later = await customerFile(fx, 'جهة تجريبية تعود للنشاط', '0500000155', old);

    const trf = await transferOf(fx, visited._id);
    const v = await visitOn(fx, trf._id);
    const finished = await collect(fx, v._id, 90);
    const trfMissed = await transferOf(fx, missed._id);
    const nd = await visitOn(fx, trfMissed._id);
    expect((await visitAct(fx.t.fahad, nd._id, { action: 'not_done', reason: 'الجهة مغلقة' })).status).toBe(
      200,
    );
    const cancelled = await visitOn(fx, trfMissed._id);
    expect(
      (await visitAct(fx.t.turki, cancelled._id, { action: 'cancel', reason: 'ألغت الجهة الموعد' })).status,
    ).toBe(200);

    // Within the window: the visited customer is active; the two without a visit that took place are flagged.
    expect(await runInactivityJob()).toEqual({ opened: 2, closed: 0 });
    expect((await inactiveNames(fx.t.arwa)).sort()).toEqual(
      ['جهة تجريبية تعود للنشاط', 'جهة تجريبية لم تتم زيارتها'].sort(),
    );

    // The kinds in `cs.activityKinds` decide: the weights alone keep him active; without either kind he is flagged too.
    await setSetting('cs.activityKinds', ['weights'], SYSTEM_ACTOR);
    expect((await runInactivityJob()).opened).toBe(0);
    await setSetting('cs.activityKinds', ['invoice', 'contract_visit'], SYSTEM_ACTOR);
    expect((await runInactivityJob()).opened).toBe(1);
    await CsInactivity.deleteMany({ customerId: visited._id });
    await setSetting(
      'cs.activityKinds',
      ['ops_completed', 'contract_visit', 'weights', 'invoice'],
      SYSTEM_ACTOR,
    );

    // Older than the window (the configured days, measured from the visit): he is «غير نشط», with the visit as last activity.
    const past = new Date(new Date(finished.finishedAt).getTime() + (days + 1) * DAY);
    expect(await runInactivityJob(past)).toMatchObject({ opened: 1 });
    const spell = await CsInactivity.findOne({ customerId: visited._id, reactivatedAt: null }).lean();
    expect(spell).toMatchObject({
      lastActivityKind: 'ops_completed',
      lastActivityAt: new Date(finished.finishedAt),
    });
    const row = (
      (await api(fx.t.arwa).get('/cs/inactive')).body.items as {
        customerName: string;
        lastActivityAr: string;
        lastActivityAt: string;
      }[]
    ).find((i) => i.customerName === 'جهة تجريبية زارها التشغيل');
    expect(row).toMatchObject({
      lastActivityAr: 'استلام أو زيارة مكتملة لدى التشغيل',
      lastActivityAt: finished.finishedAt,
    });
    expect(
      (await api(fx.t.arwa).get('/cs/inactive')).body.items.find(
        (i: { customerName: string }) => i.customerName === 'جهة تجريبية لم تتم زيارتها',
      ),
    ).toMatchObject({ lastActivityAr: '' });
    await CsInactivity.deleteMany({ customerId: visited._id }); // that spell was opened at a future date

    // A visit on a new transfer reactivates the inactive customer: the spell closes («reactivated» count, Marketing's list).
    const back = await transferOf(fx, later._id, 'استلام المواد');
    const vBack = await visitOn(fx, back._id);
    await collect(fx, vBack._id, 40);
    expect(await runInactivityJob()).toMatchObject({ closed: 1 });
    expect(
      await inactiveNames(fx.t.arwa, `?open=false&reactivatedFrom=${today()}&reactivatedTo=${today()}`),
    ).toEqual(['جهة تجريبية تعود للنشاط']);
    expect(
      (
        await api(fx.t.muneera).get(
          `/cs/inactive?open=false&reactivatedFrom=${today()}&reactivatedTo=${today()}`,
        )
      ).body.items[0],
    ).toMatchObject({ reactivatedAr: 'استلام أو زيارة مكتملة لدى التشغيل' });
    expect(
      await Outbox.exists({
        type: 'cs.customer.reactivated',
        aggregateId: later._id,
        'payload.kind': 'ops_completed',
      }),
    ).toBeTruthy();
    // The not-done and cancelled visits still count for nothing.
    expect(await inactiveNames(fx.t.arwa)).toEqual(['جهة تجريبية لم تتم زيارتها']);
  });
  it("FLW-15: weights are dated by the receipt's day — weights received before the window are old activity, and back-dated weights never close a spell the next run would reopen", async () => {
    const fx = await opsSetup();
    const days = (await getSetting('cs.inactiveAfterDays')) as number;

    // Weights received before the window, typed today on a visit finished today: the visit keeps him active; counted by
    // the weights alone, he is flagged at the receipt's day — not at the day it was typed.
    const dated = await customerFile(fx, 'جهة تجريبية بأوزان قديمة', '0500000161', { ageDays: days + 40 });
    await weighed(fx, dated._id, day(-(days + 5)), true);
    expect(await runInactivityJob()).toEqual({ opened: 0, closed: 0 });
    await setSetting('cs.activityKinds', ['weights'], SYSTEM_ACTOR);
    expect(await runInactivityJob()).toEqual({ opened: 1, closed: 0 });
    expect((await spells(dated._id))[0]).toMatchObject({
      lastActivityKind: 'weights',
      lastActivityAt: new Date(`${day(-(days + 5))}T00:00:00+03:00`),
    });
    await CsInactivity.deleteMany({});
    await setSetting(
      'cs.activityKinds',
      ['ops_completed', 'contract_visit', 'weights', 'invoice'],
      SYSTEM_ACTOR,
    );

    // An inactive customer; weights entered today for a day before the window: the spell stays open, and the next run
    // neither reopens it nor tells the managers again.
    const quiet = await customerFile(fx, 'جهة تجريبية خاملة', '0500000162', { ageDays: days + 30 });
    expect(await runInactivityJob()).toEqual({ opened: 1, closed: 0 });
    const told = await notices(fx);
    await weighed(fx, quiet._id, day(-(days + 10)));
    expect(await runInactivityJob()).toEqual({ opened: 0, closed: 0 });
    expect(await runInactivityJob()).toEqual({ opened: 0, closed: 0 });
    expect((await spells(quiet._id)).map((x) => x.reactivatedAt ?? null)).toEqual([null]);
    expect(await notices(fx)).toBe(told);
    expect(await Outbox.exists({ type: 'cs.customer.reactivated', aggregateId: quiet._id })).toBeFalsy();
    expect(await inactiveNames(fx.t.arwa)).toEqual(['جهة تجريبية خاملة']);
  });

  it('FLW-15: a reactivation by back-dated weights inside the window is never dated before the spell was flagged', async () => {
    const fx = await opsSetup();
    const days = (await getSetting('cs.inactiveAfterDays')) as number;
    // Flagged twenty days ago; weights entered today for thirty days ago — inside the window: the spell closes, dated
    // when it was flagged, never before; the next run opens nothing.
    const flagged = await customerFile(fx, 'جهة تجريبية عادت بأوزان', '0500000163', { ageDays: days + 40 });
    const flagTime = new Date(Date.now() - 20 * DAY);
    expect(await runInactivityJob(flagTime)).toEqual({ opened: 1, closed: 0 });
    await weighed(fx, flagged._id, day(-30));
    expect(await runInactivityJob()).toEqual({ opened: 0, closed: 1 });
    const [closed] = await spells(flagged._id);
    expect(closed).toMatchObject({ reactivatedBy: 'weights', reactivatedAt: closed.flaggedAt });
    expect(closed.flaggedAt).toEqual(flagTime);
    expect(await runInactivityJob()).toEqual({ opened: 0, closed: 0 });
    expect(await spells(flagged._id)).toHaveLength(1);
  });

  it("FLW-15: a conversation linked to the customer file later brings its earlier transfers with it — their visits and weights reach the file and the rule; the link is in the transfer's log and audited", async () => {
    const fx = await opsSetup();
    const days = (await getSetting('cs.inactiveAfterDays')) as number;
    // A caller with no file yet: the transfer carries no customer.
    const conv = await api(fx.t.arwa).post(
      '/cs/conversations',
      conversation({
        contact: { name: 'متصل تجريبي', phone: '0500000171' },
        type: 'complaint',
        subject: 'تأخر الجمع',
      }),
    );
    expect(conv.status, JSON.stringify(conv.body)).toBe(201);
    const trf = await api(fx.t.arwa).post(`/cs/conversations/${conv.body._id}/transfers`, transfer());
    expect(trf.status, JSON.stringify(trf.body)).toBe(201);
    expect(trf.body.customerId).toBeNull();
    const v = await visitOn(fx, trf.body._id);
    await collect(fx, v._id, 60);
    // The file is opened afterwards (an old followed file, so only the transfer's visit can keep it active).
    const file = await customerFile(fx, 'جهة تجريبية رُبطت لاحقاً', '0500000172', { ageDays: days + 30 });
    expect((await api(fx.t.arwa).get(`/cs/customers/${file._id}`)).body.data.requests).toEqual([]);
    // Refused: someone outside Customer Service does not link the conversation.
    expect(
      (await api(fx.t.turki).post(`/cs/conversations/${conv.body._id}/customer`, { customerId: file._id }))
        .status,
    ).toBe(403);
    const linked = await api(fx.t.arwa).post(`/cs/conversations/${conv.body._id}/customer`, {
      customerId: file._id,
    });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);

    const seen = await api(fx.t.arwa).get(`/cs/transfers/${trf.body._id}`);
    expect(seen.body.customerId).toBe(file._id);
    expect(seen.body.log.map((l: { type: string }) => l.type)).toContain('customer_linked');
    expect(
      await AuditLog.exists({
        resource: 'cs.transfers',
        resourceId: trf.body._id,
        action: 'update',
        'after.customerId': file._id,
      }),
    ).toBeTruthy();
    const after = (await api(fx.t.arwa).get(`/cs/customers/${file._id}`)).body.data;
    expect(
      (after.requests as FileRow[]).map((r) => [r.number, r.visitNumber, r.stateAr, r.weightKg]),
    ).toEqual([[trf.body.number, v.number, 'تمت', 60]]);
    // FLW-14's weights too: the rows recorded before the link carry no customer, and are read by the transfer.
    expect(after.weights).toMatchObject({
      totalKg: 60,
      rows: [expect.objectContaining({ sourceLabel: trf.body.number })],
    });
    expect(await runInactivityJob()).toEqual({ opened: 0, closed: 0 });
  });
});
