import { describe, expect, it } from 'vitest';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { opsApi as api, opsSetup, rentalAtOps, type OpsFx } from '../../test/opsFixtures';
import { dayEnd, riyadhDay } from './access';
import { rebuildJobs } from './jobs.service';
import { OpsVisit } from './model';
import { lateCondition } from './visits.service';

/**
 * OR8 — «التقويم التشغيلي» with the list's filters [OPS §3, §8.7; DECISIONS §44 Q37 (c)], and «السيارات» by region
 * [OPS §2.3; Q42 (b)]: the period read returns every visit of a day, a week or a month (no 200 cut), with the
 * calendar's filters and the list's — the state, «المفتوحة فقط», «المتأخرة فقط», «المسندة إليّ» — inside the caller's
 * scope: the desk and the executive every visit, a field employee his own and his teams', anyone else none. The
 * records list keeps its pages, and its total counts what the calendar shows. The vehicles and the availability
 * result carry each vehicle's home region and type; a field employee is refused both.
 */
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const dayOf = (iso: string) => riyadhDay(new Date(iso));
const on = (day: string, hh: number) => `${day}T${String(hh).padStart(2, '0')}:00:00+03:00`;
const numbers = (r: { body: { items: { number: string }[] } }) => r.body.items.map((i) => i.number).sort();
const sorted = (...v: { number: string }[]) => v.map((x) => x.number).sort();
const cal = (token: string, params: Record<string, string>) =>
  api(token).get(`/ops/visits/calendar?${new URLSearchParams(params).toString()}`);

/**
 * Four visits on one Riyadh day, two days ahead: fahad's (then confirmed), yousef's, one of fahad's team assigned to no
 * one, and one of fahad's cancelled.
 */
async function fourVisits(fx: OpsFx) {
  const rental = await rentalAtOps(fx);
  await rebuildJobs();
  const team = await api(fx.t.khalid).post('/ops/teams', {
    nameAr: 'فريق الجمع',
    memberUserIds: [String(fx.u.fahad._id)],
  });
  expect(team.status, JSON.stringify(team.body)).toBe(201);
  const teamId = team.body.items.find((x: { nameAr: string }) => x.nameAr === 'فريق الجمع')._id as string;
  const day = dayOf(at(48));
  const mk = async (hh: number, body: Record<string, unknown>) => {
    const v = await api(fx.t.khalid).post(`/ops/requests/sales_request/${rental.id}/visits`, {
      type: 'deliver',
      scheduledStart: on(day, hh),
      ...body,
    });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    return v.body as { _id: string; number: string };
  };
  const vF = await mk(9, { assigneeUserIds: [String(fx.u.fahad._id)] });
  const vY = await mk(10, { assigneeUserIds: [String(fx.u.yousef._id)] });
  const vT = await mk(11, { assigneeUserIds: [], teamId });
  const vC = await mk(12, { assigneeUserIds: [String(fx.u.fahad._id)] });
  const confirmed = await api(fx.t.fahad).post(`/ops/visits/${vF._id}/actions`, { action: 'confirm' });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  const cancelled = await api(fx.t.khalid).post(`/ops/visits/${vC._id}/actions`, {
    action: 'cancel',
    reason: 'ألغت الجهة الموعد',
  });
  expect(cancelled.body.stateAr, JSON.stringify(cancelled.body)).toBe('ملغاة');
  return { day, vF, vY, vT, vC, teamId };
}

describe('Operations OR8 — the calendar with the list’s filters [OPS §3; DECISIONS §44 Q37 (c)]', () => {
  it('reads the period in the caller’s scope: the desk every visit and the day by employee and team; a field employee his own and his team’s', async () => {
    const fx = await opsSetup();
    const { day, vF, vY, vT, vC } = await fourVisits(fx);
    const period = { from: day, to: day };

    const desk = await cal(fx.t.khalid, period);
    expect(desk.status, JSON.stringify(desk.body)).toBe(200);
    expect(numbers(desk)).toEqual(sorted(vF, vY, vT, vC));
    expect(desk.body).toMatchObject({ from: day, to: day, total: 4 });
    // The day by employee and team: the same grouping as «زيارات القسم» (OR3).
    const groups = desk.body.groups as { kind: string; nameAr: string; items: { number: string }[] }[];
    const group = (kind: string, nameAr: string) =>
      groups
        .find((g) => g.kind === kind && g.nameAr === nameAr)
        ?.items.map((i) => i.number)
        .sort();
    expect(group('employee', fx.u.fahad.displayNameAr)).toEqual(sorted(vF, vC));
    expect(group('employee', fx.u.yousef.displayNameAr)).toEqual(sorted(vY));
    expect(group('team', 'فريق الجمع')).toEqual(sorted(vT));
    // «موظف التشغيل» reads the same; the executive every visit, without the desk's day.
    expect(numbers(await cal(fx.t.turki, period))).toEqual(sorted(vF, vY, vT, vC));
    const ceo = await cal(fx.t.ceo, period);
    expect(numbers(ceo)).toEqual(sorted(vF, vY, vT, vC));
    expect(ceo.body.groups).toBeUndefined();

    // The field employee: his own and his team's, never yousef's — whatever the filters ask.
    const fahad = await cal(fx.t.fahad, period);
    expect(fahad.status).toBe(200);
    expect(numbers(fahad)).toEqual(sorted(vF, vT, vC));
    expect(fahad.body.groups).toBeUndefined();
    expect(numbers(await cal(fx.t.fahad, { ...period, assigneeUserId: String(fx.u.yousef._id) }))).toEqual(
      [],
    );
    expect(numbers(await cal(fx.t.yousef, period))).toEqual(sorted(vY));
    // Outside Operations: nothing.
    const sami = await cal(fx.t.sami, period);
    expect(sami.status).toBe(200);
    expect(sami.body.items).toEqual([]);

    // A filter of the day narrows its groups too.
    const onlyYousef = await cal(fx.t.khalid, { ...period, assigneeUserId: String(fx.u.yousef._id) });
    expect(numbers(onlyYousef)).toEqual(sorted(vY));
    expect(onlyYousef.body.groups.map((g: { nameAr: string }) => g.nameAr)).toEqual([
      fx.u.yousef.displayNameAr,
    ]);
    // A week holds the day; the period's own filters still work.
    const week = await cal(fx.t.khalid, { from: day, to: dayOf(at(48 + 24 * 6)), type: 'deliver' });
    expect(numbers(week)).toEqual(sorted(vF, vY, vT, vC));
    expect(week.body.groups).toBeUndefined();
    expect(numbers(await cal(fx.t.khalid, { ...period, type: 'collect' }))).toEqual([]);
  });

  it('the state and the three boxes: «المفتوحة فقط» and «المسندة إليّ», for the desk and narrower for a field employee', async () => {
    const fx = await opsSetup();
    const { day, vF, vY, vT, vC } = await fourVisits(fx);
    const period = { from: day, to: day };

    // The state.
    expect(numbers(await cal(fx.t.khalid, { ...period, state: 'confirmed' }))).toEqual(sorted(vF));
    expect(numbers(await cal(fx.t.yousef, { ...period, state: 'confirmed' }))).toEqual([]);
    expect(numbers(await cal(fx.t.khalid, { ...period, state: 'scheduled' }))).toEqual(sorted(vY, vT));
    expect(numbers(await cal(fx.t.fahad, { ...period, state: 'scheduled' }))).toEqual(sorted(vT));
    expect(numbers(await cal(fx.t.khalid, { ...period, state: 'cancelled' }))).toEqual(sorted(vC));
    expect((await cal(fx.t.khalid, { ...period, state: 'lost' })).status).toBe(400);

    // «المفتوحة فقط»: the cancelled visit leaves.
    expect(numbers(await cal(fx.t.khalid, { ...period, open: 'true' }))).toEqual(sorted(vF, vY, vT));
    expect(numbers(await cal(fx.t.fahad, { ...period, open: 'true' }))).toEqual(sorted(vF, vT));

    // «المسندة إليّ»: the visits named to the caller — not his team's, not someone else's.
    expect(numbers(await cal(fx.t.fahad, { ...period, mine: 'true' }))).toEqual(sorted(vF, vC));
    expect(numbers(await cal(fx.t.fahad, { ...period, mine: 'true', open: 'true' }))).toEqual(sorted(vF));
    expect(numbers(await cal(fx.t.yousef, { ...period, mine: 'true' }))).toEqual(sorted(vY));
    expect(numbers(await cal(fx.t.khalid, { ...period, mine: 'true' }))).toEqual([]);
    expect((await cal(fx.t.khalid, { ...period, mine: 'yes' })).status).toBe(400);

    // The list reads the same filters the same way.
    const list = await api(fx.t.khalid).get(`/ops/visits?from=${day}&to=${day}&open=true`);
    expect(list.body.total).toBe(3);
    expect((await api(fx.t.fahad).get(`/ops/visits?from=${day}&to=${day}&mine=true`)).body.total).toBe(2);
  });

  it('«المتأخرة فقط»: nothing on an empty grace; the late visits of the caller’s scope once it is set — on every page of the list', async () => {
    const fx = await opsSetup();
    const { vF, vY, vT } = await fourVisits(fx);
    // yousef's visit and the team's were for a day three days ago, and are still «مجدولة».
    const past = dayOf(at(-72));
    await OpsVisit.updateOne(
      { _id: vY._id },
      { $set: { scheduledStart: new Date(on(past, 10)), scheduledEnd: new Date(on(past, 11)) } },
    );
    await OpsVisit.updateOne(
      { _id: vT._id },
      { $set: { scheduledStart: new Date(on(past, 11)), scheduledEnd: new Date(on(past, 12)) } },
    );
    const period = { from: past, to: past };
    const late = { ...period, late: 'true' };
    expect(numbers(await cal(fx.t.khalid, period))).toEqual(sorted(vY, vT));

    // The grace is empty (the owner's value): nothing is late, nothing is listed (§28 Q10).
    expect(numbers(await cal(fx.t.khalid, late))).toEqual([]);
    expect((await api(fx.t.khalid).get('/ops/visits?late=true')).body.total).toBe(0);

    await setSetting('ops.lateGraceHours', 0, SYSTEM_ACTOR);
    const desk = await cal(fx.t.khalid, late);
    expect(numbers(desk)).toEqual(sorted(vY, vT));
    expect(desk.body.items.every((i: { late: boolean }) => i.late)).toBe(true);
    expect(numbers(await cal(fx.t.fahad, late))).toEqual(sorted(vT));
    expect(numbers(await cal(fx.t.yousef, late))).toEqual(sorted(vY));
    expect(numbers(await cal(fx.t.sami, late))).toEqual([]);
    expect(numbers(await cal(fx.t.fahad, { ...late, mine: 'true' }))).toEqual([]);
    expect(numbers(await cal(fx.t.khalid, { ...late, state: 'done' }))).toEqual([]);
    // Visits still to come are not late.
    expect(numbers(await cal(fx.t.khalid, { from: dayOf(at(48)), to: dayOf(at(48)), late: 'true' }))).toEqual(
      [],
    );
    expect(numbers(await cal(fx.t.khalid, { from: dayOf(at(48)), to: dayOf(at(48)) }))).toContain(vF.number);

    // The list filters before its page: a page of one still counts both, and the field employee only his.
    const page1 = await api(fx.t.khalid).get('/ops/visits?late=true&limit=1');
    expect(page1.body).toMatchObject({ total: 2, page: 1, limit: 1 });
    expect(page1.body.items).toHaveLength(1);
    const page2 = await api(fx.t.khalid).get('/ops/visits?late=true&limit=1&page=2');
    expect([page1.body.items[0].number, page2.body.items[0].number].sort()).toEqual(sorted(vY, vT));
    expect((await api(fx.t.fahad).get('/ops/visits?late=true')).body.total).toBe(1);

    // A grace longer than the time since: not late yet.
    await setSetting('ops.lateGraceHours', 240, SYSTEM_ACTOR);
    expect(numbers(await cal(fx.t.khalid, late))).toEqual([]);
  });

  it('a month of more than 200 visits returns every one of them, and the list counts the same', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const month = dayOf(at(24 * 100)).slice(0, 7);
    const [y, m] = month.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const from = `${month}-01`;
    const to = `${month}-${String(last).padStart(2, '0')}`;
    const base = await api(fx.t.khalid).post(`/ops/requests/sales_request/${rental.id}/visits`, {
      type: 'deliver',
      scheduledStart: on(`${month}-15`, 10),
      assigneeUserIds: [String(fx.u.fahad._id)],
    });
    expect(base.status, JSON.stringify(base.body)).toBe(201);
    // 205 more visits of the same request spread over the month, fahad's and yousef's in turn.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { _id, createdAt, updatedAt, __v, ...rest } = (await OpsVisit.findById(
      base.body._id,
    ).lean()) as Record<string, unknown>;
    const N = 205;
    await OpsVisit.insertMany(
      Array.from({ length: N }, (_, i) => {
        const start = new Date(on(`${month}-${String((i % last) + 1).padStart(2, '0')}`, 7 + (i % 12)));
        return {
          ...rest,
          number: `VST-OR8-${String(i).padStart(4, '0')}`,
          scheduledStart: start,
          scheduledEnd: new Date(start.getTime() + 3600_000),
          assigneeUserIds: [i % 2 ? fx.u.yousef._id : fx.u.fahad._id],
        };
      }),
    );
    const total = N + 1;

    const desk = await cal(fx.t.khalid, { from, to });
    expect(desk.status, JSON.stringify(desk.body).slice(0, 500)).toBe(200);
    expect(desk.body.items).toHaveLength(total);
    expect(desk.body.total).toBe(total);
    expect(new Set(desk.body.items.map((i: { number: string }) => i.number)).size).toBe(total);
    const starts = desk.body.items.map((i: { scheduledStart: string }) => Date.parse(i.scheduledStart));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(desk.body.groups).toBeUndefined();
    // Inside the scope: fahad's half and the base visit; yousef's half.
    expect((await cal(fx.t.fahad, { from, to })).body.items).toHaveLength(Math.ceil(N / 2) + 1);
    expect((await cal(fx.t.yousef, { from, to })).body.items).toHaveLength(Math.floor(N / 2));

    // The records list keeps its pages, and its total is the calendar's month.
    const list = await api(fx.t.khalid).get(`/ops/visits?from=${from}&to=${to}&limit=200`);
    expect(list.body.total).toBe(total);
    expect(list.body.items).toHaveLength(200);
    expect(
      (await api(fx.t.khalid).get(`/ops/visits?from=${from}&to=${to}&limit=200&page=2`)).body.items,
    ).toHaveLength(total - 200);
    expect((await api(fx.t.khalid).get(`/ops/visits?from=${from}&to=${to}&limit=201`)).status).toBe(400);
  });

  it('the period is a day, a week or a month: at most 31 days, its end on or after its start, both days required', async () => {
    const fx = await opsSetup();
    expect((await cal(fx.t.khalid, { from: '2027-01-01', to: '2027-01-31' })).status).toBe(200);
    expect((await cal(fx.t.khalid, { from: '2027-01-01', to: '2027-02-01' })).status).toBe(400);
    expect((await cal(fx.t.khalid, { from: '2027-01-02', to: '2027-01-01' })).status).toBe(400);
    expect((await cal(fx.t.khalid, { from: '2027-02-01', to: '2027-02-30' })).status).toBe(400);
    expect((await cal(fx.t.khalid, { from: '2027-01-01' })).status).toBe(400);
    expect((await cal(fx.t.khalid, { from: '2027-01-01', to: '2027-01-01', limit: '500' })).status).toBe(400);
  });
});

describe('OR8 — «المتأخرة فقط» as a query is the cards’ own rule', () => {
  it('lateCondition keeps exactly the visits each card marks «متأخرة»', () => {
    expect(lateCondition(null)).toBeNull();
    expect(lateCondition(undefined)).toBeNull();
    const now = new Date('2027-03-10T05:30:00Z');
    // The card's rule (visits.service `lateOf`): the Riyadh day of the visit, extended by the grace, has ended.
    const cardSaysLate = (s: Date, grace: number) =>
      dayEnd(riyadhDay(s)).getTime() + grace * 3600_000 < now.getTime();
    for (const grace of [0, 1, 5, 24, 30, 72]) {
      const c = lateCondition(grace, now) as { state: { $in: string[] }; scheduledStart: { $lt: Date } };
      expect(c.state.$in.sort()).toEqual(['confirmed', 'in_progress', 'scheduled']);
      for (let h = -24 * 6; h <= 24; h += 0.25) {
        const s = new Date(now.getTime() + h * 3600_000);
        expect(s < c.scheduledStart.$lt, `grace ${grace}, ${s.toISOString()}`).toBe(cardSaysLate(s, grace));
      }
    }
    // On the edge: the grace ends exactly now — not late yet (the card's «<»).
    const edge = lateCondition(0, new Date('2027-03-09T21:00:00Z')) as { scheduledStart: { $lt: Date } };
    expect(edge.scheduledStart.$lt.toISOString()).toBe('2027-03-08T21:00:00.000Z');
  });
});

describe('OR8 — «السيارات» by region and the type in the availability result [OPS §2.3; DECISIONS §44 Q42 (b)]', () => {
  it('each vehicle carries its home region and type; the region filter keeps those serving it; a field employee is refused', async () => {
    const fx = await opsSetup();
    const add = async (body: Record<string, unknown>) => {
      const r = await api(fx.t.khalid).post('/ops/vehicles', body);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body as { _id: string };
    };
    const riyadh = await add({
      plate: 'OR8-1',
      typeLabel: 'شاحنة صغيرة',
      homeRegion: 'الرياض',
      serviceAreas: [{ region: 'الرياض' }],
    });
    await add({
      plate: 'OR8-2',
      typeLabel: 'شاحنة كبيرة',
      homeRegion: 'المنطقة الشرقية',
      serviceAreas: [{ region: 'المنطقة الشرقية' }, { region: 'الرياض' }],
    });
    await add({ plate: 'OR8-3', typeLabel: 'رافعة', serviceAreas: [{ region: 'المنطقة الشرقية' }] });
    type Card = { plate: string; typeLabel: string; homeRegion: string };
    const brief = (items: Card[]) => items.map((v) => [v.plate, v.homeRegion, v.typeLabel]).sort();

    const all = await api(fx.t.turki).get('/ops/vehicles');
    expect(all.status).toBe(200);
    expect(brief(all.body.items)).toEqual([
      ['OR8-1', 'الرياض', 'شاحنة صغيرة'],
      ['OR8-2', 'المنطقة الشرقية', 'شاحنة كبيرة'],
      ['OR8-3', '', 'رافعة'],
    ]);
    // The region filter: based there or serving it — the page then shows each under its own home region.
    const inRiyadh = await api(fx.t.turki).get(`/ops/vehicles?region=${encodeURIComponent('الرياض')}`);
    expect(brief(inRiyadh.body.items)).toEqual([
      ['OR8-1', 'الرياض', 'شاحنة صغيرة'],
      ['OR8-2', 'المنطقة الشرقية', 'شاحنة كبيرة'],
    ]);
    expect((await api(fx.t.ceo).get('/ops/vehicles')).status).toBe(200);
    expect((await api(fx.t.fahad).get('/ops/vehicles')).status).toBe(403);
    expect((await api(fx.t.sami).get('/ops/vehicles')).status).toBe(403);

    // Availability names every vehicle's type, in the region and in the others; a booked one is not free in its window.
    const booked = await api(fx.t.turki).post('/ops/vehicles/bookings', {
      vehicleId: riyadh._id,
      from: at(24),
      to: at(27),
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const a = await api(fx.t.turki).get(
      `/ops/availability?region=${encodeURIComponent('الرياض')}&at=${encodeURIComponent(at(25))}`,
    );
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(brief(a.body.vehicles.inRegion)).toEqual([['OR8-2', 'المنطقة الشرقية', 'شاحنة كبيرة']]);
    expect(brief(a.body.vehicles.otherRegions)).toEqual([['OR8-3', '', 'رافعة']]);
    const free = await api(fx.t.turki).get(
      `/ops/availability?region=${encodeURIComponent('الرياض')}&at=${encodeURIComponent(at(30))}`,
    );
    expect(brief(free.body.vehicles.inRegion).map((v) => v[0])).toEqual(['OR8-1', 'OR8-2']);
    expect(
      (await api(fx.t.fahad).get(`/ops/availability?region=${encodeURIComponent('الرياض')}`)).status,
    ).toBe(403);
  });
});
