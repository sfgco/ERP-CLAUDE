import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { dayFromToday, govApi as api, govSetup, sendTask, type GovFx } from '../../test/govFixtures';
import { GovAcknowledgment } from './model';
import type { Id } from '../../db';
import type { NotificationType } from '@eayni/shared';

/**
 * R13 — «مقروء — تم الاطلاع» on a Governance task, oversight note and corrective action [DECISIONS §42 Q45 (a), Q46 (a)]:
 * the department's managers are told of what is addressed to their department, may open it and sign that they have seen
 * it — once, with their name and the time, in an append-only log Governance reads. Opening a page signs nothing; the named
 * employee still answers. Names are invented.
 */
const told = (userId: Id, type: NotificationType) => Notification.countDocuments({ userId, type });

async function noteOnSales(fx: GovFx) {
  const res = await api(fx.t.ziad).post('/governance/notes', {
    departmentId: String(fx.dept.sales._id),
    kind: 'violation',
    title: 'تأخر تحديث سجل العملاء',
    description: 'لم تُحدَّث بيانات عدد من العملاء منذ ثلاثة أشهر',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string };
}

describe('R13 — «مقروء — تم الاطلاع»', () => {
  it('a task: the manager is told, opens it, signs once; opening signs nothing; only he signs; the task stays the employee’s', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx);
    expect(await told(fx.u.reem._id, 'gov.task.assigned')).toBe(1);
    expect(await told(fx.u.sultan._id, 'gov.task.department')).toBe(1);
    expect(await told(fx.u.reem._id, 'gov.task.department')).toBe(0);

    // The manager opens it; another employee still does not see it.
    const seen = await api(fx.t.sultan).get(`/governance/tasks/${task._id}`);
    expect(seen.status, JSON.stringify(seen.body)).toBe(200);
    expect(seen.body.can).toMatchObject({ acknowledge: true, reply: false, approve: false });
    expect(seen.body.acknowledgments).toEqual([]);
    expect((await api(fx.t.majed).get(`/governance/tasks/${task._id}`)).status).toBe(404);
    expect(await GovAcknowledgment.countDocuments()).toBe(0);

    // Only the department's manager signs: not the responsible employee, not Governance, not the executive.
    for (const who of ['reem', 'ziad', 'ceo'] as const)
      expect((await api(fx.t[who]).post(`/governance/tasks/${task._id}/acknowledge`)).status, who).toBe(403);
    const signed = await api(fx.t.sultan).post(`/governance/tasks/${task._id}/acknowledge`);
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body).toEqual([expect.objectContaining({ nameAr: 'سلطان', actionSeq: null })]);
    const again = await api(fx.t.sultan).post(`/governance/tasks/${task._id}/acknowledge`);
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe('سبق تسجيل اطلاعك');

    // Governance reads who signed and when; the task is still the employee's to answer.
    const gov = (await api(fx.t.ziad).get(`/governance/tasks/${task._id}`)).body;
    expect(gov.acknowledgments).toEqual([
      expect.objectContaining({ nameAr: 'سلطان', at: expect.any(String) }),
    ]);
    expect(gov.events.map((e: { type: string }) => e.type)).toContain('acknowledged');
    expect(gov.status).not.toBe('done');
    expect((await api(fx.t.sultan).get(`/governance/tasks/${task._id}`)).body.can.acknowledge).toBe(false);
    expect((await api(fx.t.reem).get(`/governance/tasks/${task._id}`)).body.can).toMatchObject({
      reply: true,
      acknowledge: false,
    });
  });

  it('a note and each corrective action: signed apart, by the department’s manager only; the action’s manager is told', async () => {
    const fx = await govSetup();
    const n = await noteOnSales(fx);
    expect(await told(fx.u.sultan._id, 'gov.note.registered')).toBe(1);
    const view = (await api(fx.t.sultan).get(`/governance/notes/${n._id}`)).body;
    expect(view.can.acknowledge).toBe(true);
    expect((await api(fx.t.sultan).post(`/governance/notes/${n._id}/acknowledge`, {})).status).toBe(200);

    const action = await api(fx.t.ziad).post(`/governance/notes/${n._id}/actions`, {
      responsibleUserId: String(fx.u.reem._id),
      required: 'تحديث بيانات العملاء المتأخرة',
      deadline: dayFromToday(7),
    });
    expect(action.status, JSON.stringify(action.body)).toBe(201);
    expect(await told(fx.u.reem._id, 'gov.action.requested')).toBe(1);
    expect(await told(fx.u.sultan._id, 'gov.action.department')).toBe(1);
    const withAction = (await api(fx.t.sultan).get(`/governance/notes/${n._id}`)).body;
    expect(withAction.can.acknowledge).toBe(false);
    expect(withAction.actions[0]).toMatchObject({ seq: 1, canAcknowledge: true, acknowledgments: [] });
    expect(
      (await api(fx.t.reem).post(`/governance/notes/${n._id}/acknowledge`, { actionSeq: 1 })).status,
    ).toBe(403);
    expect(
      (await api(fx.t.sultan).post(`/governance/notes/${n._id}/acknowledge`, { actionSeq: 9 })).status,
    ).toBe(404);
    expect(
      (await api(fx.t.sultan).post(`/governance/notes/${n._id}/acknowledge`, { actionSeq: 1 })).status,
    ).toBe(200);

    const gov = (await api(fx.t.ziad).get(`/governance/notes/${n._id}`)).body;
    expect(gov.acknowledgments).toEqual([expect.objectContaining({ nameAr: 'سلطان' })]);
    expect(gov.actions[0]).toMatchObject({
      state: 'requested',
      acknowledgments: [expect.objectContaining({ nameAr: 'سلطان' })],
    });
    // Another department's manager neither reads nor signs it.
    expect((await api(fx.t.rashed).post(`/governance/notes/${n._id}/acknowledge`, {})).status).toBe(403);
  });
});
