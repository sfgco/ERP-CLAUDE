import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '@eayni/shared';
import { conversation, csApi as api, csSetup, transfer } from '../../test/csFixtures';
import { loginAs, makeUser } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import type { Id } from '../../db';
import type { NotificationType } from '@eayni/shared';

/**
 * R11 — what Customer Service transfers to Sales follows the lead's route: Customer Service → the Sales manager → the
 * representative [SAL §3, §15; CS §6.7; DECISIONS §42 Q39 (c), Q40 (a), Q41 (a)]. The setting
 * «cs.managerRoutedDepartments» names the departments whose manager directs every transfer — Sales only. Names and
 * numbers are invented.
 */
const toSales = (extra: Record<string, unknown> = {}) =>
  transfer({
    toDepartment: 'sales',
    topic: 'العقود',
    priority: 'medium',
    description: 'يطلب العميل تجديد عقد الفرز قبل نهايته.',
    ...extra,
  });

async function world() {
  const fx = await csSetup();
  // A second representative in Sales, beside sami.
  const majed = await makeUser('majed@eayni.local', [{ role: 'employee' }], {
    departmentId: fx.dept.sales._id,
  });
  const send = async (body: Record<string, unknown>) => {
    const c = await api(fx.t.arwa).post('/cs/conversations', conversation({ subject: 'تجديد عقد' }));
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const t = await api(fx.t.arwa).post(`/cs/conversations/${c.body._id}/transfers`, body);
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    return t.body as { _id: string; number: string };
  };
  return { fx, majed: { u: majed, t: await loginAs(majed.email) }, send };
}
const told = (userId: Id, type: NotificationType) => Notification.countDocuments({ userId, type });
const incoming = async (token: string) =>
  (await api(token).get('/cs/transfers?view=incoming')).body as {
    items: { number: string }[];
    total: number;
  };

describe('R11 — Customer Service transfers routed by the Sales manager', () => {
  it('the setting: Sales only, as the owner approved (Q40 (a))', () => {
    expect(SETTING_DEFINITIONS['cs.managerRoutedDepartments'].default).toEqual(['sales']);
  });

  it('a transfer to Sales reaches the manager alone; he assigns it; the representative sees only what is his and takes nothing', async () => {
    const { fx, majed, send } = await world();
    const a = await send(toSales());

    // 1. The manager is told and sees it; neither representative is told or sees it.
    expect(await told(fx.u.saleh._id, 'cs.transfer.created')).toBe(1);
    for (const who of [fx.u.sami, majed.u]) expect(await told(who._id, 'cs.transfer.created')).toBe(0);
    expect((await incoming(fx.t.saleh)).items.map((i) => i.number)).toEqual([a.number]);
    for (const tok of [fx.t.sami, majed.t])
      expect(await incoming(tok)).toMatchObject({ items: [], total: 0 });
    expect((await api(fx.t.sami).get('/cs/transfers/meta')).body).toMatchObject({
      receiving: 'sales',
      receivingManager: false,
      routed: true,
    });
    expect((await api(fx.t.saleh).get('/cs/transfers/meta')).body).toMatchObject({
      receiving: 'sales',
      receivingManager: true,
      routed: false,
    });

    // 3. Unassigned, the transfer is «غير موجود» for a representative: no reading, no taking, no acting.
    expect((await api(fx.t.sami).get(`/cs/transfers/${a._id}`)).status).toBe(404);
    expect(
      (await api(fx.t.sami).post(`/cs/transfers/${a._id}/assign`, { assigneeUserId: String(fx.u.sami._id) }))
        .status,
    ).toBe(404);
    expect((await api(fx.t.sami).post(`/cs/transfers/${a._id}/actions`, { action: 'start' })).status).toBe(
      404,
    );
    const byNumber = await api(fx.t.sami).get(`/records/by-number?n=${a.number}`);
    expect(byNumber.body.results ?? []).toEqual([]);

    // 2. The manager assigns it to sami: sami is told and sees it, majed still does not.
    const view = await api(fx.t.saleh).get(`/cs/transfers/${a._id}`);
    expect(view.body.can).toMatchObject({ assign: true });
    const assigned = await api(fx.t.saleh).post(`/cs/transfers/${a._id}/assign`, {
      assigneeUserId: String(fx.u.sami._id),
    });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(await told(fx.u.sami._id, 'cs.transfer.assigned')).toBe(1);
    expect((await incoming(fx.t.sami)).items.map((i) => i.number)).toEqual([a.number]);
    expect(await incoming(majed.t)).toMatchObject({ items: [], total: 0 });
    expect((await api(majed.t).get(`/cs/transfers/${a._id}`)).status).toBe(404);

    // 3. Assigned, sami works it — and never takes or passes it on himself.
    const mine = await api(fx.t.sami).get(`/cs/transfers/${a._id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.can).toMatchObject({ take: false, assign: false });
    expect(
      (await api(fx.t.sami).post(`/cs/transfers/${a._id}/assign`, { assigneeUserId: String(majed.u._id) }))
        .status,
    ).toBe(403);
    expect((await api(fx.t.sami).post(`/cs/transfers/${a._id}/actions`, { action: 'start' })).status).toBe(
      200,
    );

    // A reassignment moves it: majed sees it, sami no longer does.
    expect(
      (await api(fx.t.saleh).post(`/cs/transfers/${a._id}/assign`, { assigneeUserId: String(majed.u._id) }))
        .status,
    ).toBe(200);
    expect((await incoming(majed.t)).items.map((i) => i.number)).toEqual([a.number]);
    expect((await api(fx.t.sami).get(`/cs/transfers/${a._id}`)).status).toBe(404);
  });

  it('a later notice of a transfer nobody holds goes to the manager only', async () => {
    const { fx, majed, send } = await world();
    const b = await send(toSales());
    expect(
      (
        await api(fx.t.arwa).post(`/cs/transfers/${b._id}/actions`, {
          action: 'withdraw',
          reason: 'أُحيل خطأً',
        })
      ).status,
    ).toBe(200);
    expect(await told(fx.u.saleh._id, 'cs.transfer.updated')).toBe(1);
    for (const who of [fx.u.sami, majed.u]) expect(await told(who._id, 'cs.transfer.updated')).toBe(0);
  });

  it('5. Operations keeps today’s queue: the desk sees and takes an unassigned transfer; with Sales off the setting, its members do too', async () => {
    const { fx, send } = await world();
    const o = await send(transfer());
    expect(await told(fx.u.turki._id, 'cs.transfer.created')).toBe(1);
    expect((await api(fx.t.turki).get('/cs/transfers/meta')).body).toMatchObject({
      receiving: 'ops',
      routed: false,
    });
    expect((await api(fx.t.turki).get(`/cs/transfers/${o._id}`)).body.can).toMatchObject({ take: true });
    expect(
      (
        await api(fx.t.turki).post(`/cs/transfers/${o._id}/assign`, {
          assigneeUserId: String(fx.u.turki._id),
        })
      ).status,
    ).toBe(200);

    await setSetting('cs.managerRoutedDepartments', [], SYSTEM_ACTOR);
    const s = await send(toSales());
    expect(await told(fx.u.sami._id, 'cs.transfer.created')).toBe(1);
    expect((await incoming(fx.t.sami)).items.map((i) => i.number)).toEqual([s.number]);
    expect((await api(fx.t.sami).get(`/cs/transfers/${s._id}`)).body.can).toMatchObject({ take: true });
  });
});
