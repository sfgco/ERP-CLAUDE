import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { opsApi as api, opsSetup, rentalAtOps, type OpsFx } from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';

/**
 * OR3 — «مهامي اليوم» [OPS §2.4, §3, §7; DECISIONS §44 Q9–Q11]: the team's day for the desk (the manager and the
 * Operations employee), refused to anyone else; the field employee's own day unchanged; the manager moves a visit that
 * has not started, with a reason, logged, both sides told.
 */
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const riyadhDay = (iso: string) =>
  new Date(new Date(iso).getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const here = { lat: 24.71, lng: 46.67, accuracyM: 12 };

async function twoVisits(fx: OpsFx) {
  const rental = await rentalAtOps(fx);
  await rebuildJobs();
  // Two days ahead, both in the same Riyadh day whatever the hour the test runs.
  const day = riyadhDay(at(48));
  const onDay = (hh: number) => new Date(`${day}T${String(hh).padStart(2, '0')}:00:00+03:00`).toISOString();
  const mk = async (userId: string, h: number) => {
    const v = await api(fx.t.khalid).post(`/ops/requests/sales_request/${rental.id}/visits`, {
      type: 'deliver',
      scheduledStart: onDay(9 + h),
      assigneeUserIds: [userId],
    });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    return v.body as { _id: string; number: string };
  };
  const forFahad = await mk(String(fx.u.fahad._id), 0);
  const forYousef = await mk(String(fx.u.yousef._id), 1);
  return { day, forFahad, forYousef };
}
const numbers = (items: { number: string }[]) => items.map((i) => i.number);

describe('Operations OR3 — the day [OPS §2.4, §7; DECISIONS §44 Q9–Q11]', () => {
  it('the desk sees the department’s day by employee; the field employee keeps his own and is refused the team’s', async () => {
    const fx = await opsSetup();
    const { day, forFahad, forYousef } = await twoVisits(fx);

    const team = await api(fx.t.khalid).get(`/ops/visits/day?view=team&day=${day}`);
    expect(team.status, JSON.stringify(team.body)).toBe(200);
    expect(team.body).toMatchObject({ day, view: 'team', canMove: true });
    expect(numbers(team.body.items)).toEqual(expect.arrayContaining([forFahad.number, forYousef.number]));
    const groups = team.body.groups as {
      kind: string;
      nameAr: string;
      items: { number: string; stateAr: string }[];
    }[];
    const byName = (n: string) => groups.find((g) => g.kind === 'employee' && g.nameAr === n);
    expect(numbers(byName(fx.u.fahad.displayNameAr)!.items)).toEqual([forFahad.number]);
    expect(numbers(byName(fx.u.yousef.displayNameAr)!.items)).toEqual([forYousef.number]);
    expect(byName(fx.u.fahad.displayNameAr)!.items[0].stateAr).toBe('مجدولة');
    // Another day shows another day.
    const other = await api(fx.t.khalid).get(`/ops/visits/day?view=team&day=${riyadhDay(at(48 + 72))}`);
    expect(numbers(other.body.items)).not.toContain(forFahad.number);

    // «موظف التشغيل» sees the department's day and may not move.
    const staff = await api(fx.t.turki).get(`/ops/visits/day?view=team&day=${day}`);
    expect(staff.status).toBe(200);
    expect(staff.body.canMove).toBe(false);
    expect(numbers(staff.body.items)).toEqual(expect.arrayContaining([forFahad.number, forYousef.number]));

    // The field employee: his own visits only, and the team's day is refused even by the address.
    const mine = await api(fx.t.fahad).get(`/ops/visits/day?day=${day}`);
    expect(mine.body.view).toBe('mine');
    expect(numbers(mine.body.items)).toEqual([forFahad.number]);
    expect((await api(fx.t.fahad).get(`/ops/visits/day?view=team&day=${day}`)).status).toBe(403);
    // Outside Operations: refused too.
    expect((await api(fx.t.sami).get(`/ops/visits/day?view=team&day=${day}`)).status).toBe(403);
  });

  it('the manager moves a visit that has not started, with a reason; it leaves one day and reaches the other; both are told', async () => {
    const fx = await opsSetup();
    const { day, forFahad } = await twoVisits(fx);
    const move = (token: string, body: Record<string, unknown>, id = forFahad._id) =>
      api(token).post(`/ops/visits/${id}/move`, body);
    const toYousef = { assigneeUserIds: [String(fx.u.yousef._id)], reason: 'ضغط مواعيد فهد في هذا اليوم' };

    expect((await api(fx.t.khalid).get(`/ops/visits/${forFahad._id}`)).body.can.move).toBe(true);
    expect((await api(fx.t.turki).get(`/ops/visits/${forFahad._id}`)).body.can.move).toBe(false);
    // Only the manager; a reason; someone from Operations; a real change.
    expect((await move(fx.t.turki, toYousef)).status).toBe(403);
    expect((await move(fx.t.fahad, toYousef)).status).toBe(403);
    expect((await move(fx.t.khalid, { assigneeUserIds: [String(fx.u.yousef._id)] })).status).toBe(400);
    expect((await move(fx.t.khalid, { assigneeUserIds: [], reason: 'سبب' })).status).toBe(400);
    expect(
      (await move(fx.t.khalid, { assigneeUserIds: [String(fx.u.sami._id)], reason: 'سبب' })).status,
    ).toBe(400);
    expect(
      (await move(fx.t.khalid, { assigneeUserIds: [String(fx.u.fahad._id)], reason: 'سبب' })).status,
    ).toBe(400);

    const moved = await move(fx.t.khalid, toYousef);
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.assignees.map((a: { userId: string }) => a.userId)).toEqual([String(fx.u.yousef._id)]);
    expect(moved.body.number).toBe(forFahad.number);
    expect(moved.body.stateAr).toBe('مجدولة');
    const ev = moved.body.events.find((e: { type: string }) => e.type === 'moved');
    expect(ev).toMatchObject({
      from: fx.u.fahad.displayNameAr,
      to: fx.u.yousef.displayNameAr,
      note: toYousef.reason,
      byName: fx.u.khalid.displayNameAr,
    });
    expect(
      await AuditLog.exists({ resource: 'ops.visits', resourceId: forFahad._id, action: 'update' }),
    ).toBeTruthy();

    // It leaves fahad's day and his reach, and reaches yousef's.
    expect(numbers((await api(fx.t.fahad).get(`/ops/visits/day?day=${day}`)).body.items)).not.toContain(
      forFahad.number,
    );
    expect((await api(fx.t.fahad).get(`/ops/visits/${forFahad._id}`)).status).toBe(404);
    expect(numbers((await api(fx.t.yousef).get(`/ops/visits/day?day=${day}`)).body.items)).toContain(
      forFahad.number,
    );
    expect(
      await Notification.exists({
        userId: fx.u.fahad._id,
        type: 'ops.visit.moved',
        'data.visitId': forFahad._id,
      }),
    ).toBeTruthy();
    expect(
      await Notification.exists({
        userId: fx.u.yousef._id,
        type: 'ops.visit.assigned',
        'data.visitId': forFahad._id,
      }),
    ).toBeTruthy();

    // To a team: the team's members reach it.
    const team = await api(fx.t.khalid).post('/ops/teams', {
      nameAr: 'فريق التسليم',
      leaderUserId: String(fx.u.fahad._id),
      memberUserIds: [String(fx.u.yousef._id)],
    });
    expect(team.status, JSON.stringify(team.body)).toBe(201);
    const toTeam = await move(fx.t.khalid, {
      assigneeUserIds: [],
      teamId: team.body.items.find((x: { nameAr: string }) => x.nameAr === 'فريق التسليم')._id,
      reason: 'يتولاها الفريق',
    });
    expect(toTeam.status, JSON.stringify(toTeam.body)).toBe(200);
    expect(toTeam.body).toMatchObject({ teamName: 'فريق التسليم', assignees: [] });
    expect((await api(fx.t.fahad).get(`/ops/visits/${forFahad._id}`)).status).toBe(200);
  });

  it('a visit that has started is not moved', async () => {
    const fx = await opsSetup();
    const { forFahad } = await twoVisits(fx);
    const started = await api(fx.t.fahad).post(`/ops/visits/${forFahad._id}/actions`, {
      action: 'start',
      location: here,
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body.can.move).toBe(false);
    const r = await api(fx.t.khalid).post(`/ops/visits/${forFahad._id}/move`, {
      assigneeUserIds: [String(fx.u.yousef._id)],
      reason: 'سبب',
    });
    expect(r.status).toBe(409);
  });
});
