import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { conversation, csApi, csSetup } from '../../test/csFixtures';
import { opsApi, opsSetup } from '../../test/opsFixtures';
import { CsConversation } from '../../modules/cs/model';
import { OpsJob } from '../../modules/ops/model';
import { foldHeatmap, lastFourFullWeeks } from './heatmap';

/**
 * The weekday × hour heatmap [DECISIONS §45 Q23; INSIGHTS_PLAN §3.3, slice I5]: Riyadh time, Sunday first, counts only;
 * Operations by when a request reached it, Customer Service by when a conversation arrived, with a channel filter; each
 * with its dashboard's readers. Every record here is invented.
 */

// Sunday 29 November 2026, 00:30 in Riyadh — still Saturday 21:30 in UTC.
const SUNDAY_0030 = new Date('2026-11-28T21:30:00.000Z');
// Saturday 28 November 2026, 23:59 in Riyadh.
const SATURDAY_2359 = new Date('2026-11-28T20:59:00.000Z');
// Tuesday 1 December 2026, 09:15 in Riyadh.
const TUESDAY_0915 = new Date('2026-12-01T06:15:00.000Z');
const RANGE = 'from=2026-11-22&to=2026-12-05';

describe('I5 — the heatmap fold and its default range', () => {
  it('starts the week on Sunday and names the three busiest cells', () => {
    const grid = foldHeatmap(
      [
        { _id: { d: 1, h: 0 }, n: 2 }, // Sunday 00
        { _id: { d: 7, h: 23 }, n: 5 }, // Saturday 23
        { _id: { d: 3, h: 9 }, n: 1 }, // Tuesday 09
        { _id: { d: 2, h: 10 }, n: 2 }, // Monday 10
      ],
      { from: '2026-11-22', to: '2026-12-05' },
      new Date('2026-12-19T09:00:00.000Z'),
    );
    expect(grid.cells).toHaveLength(7);
    expect(grid.cells.every((h) => h.length === 24)).toBe(true);
    expect(grid.cells[0][0]).toBe(2);
    expect(grid.cells[6][23]).toBe(5);
    expect(grid.total).toBe(10);
    expect(grid.busiest).toEqual([
      { day: 6, hour: 23, count: 5 },
      { day: 0, hour: 0, count: 2 },
      { day: 1, hour: 10, count: 2 },
    ]);
    expect(grid.computedAt).toBe('2026-12-19T09:00:00.000Z');
  });

  it('defaults to the last four full weeks, Sunday to Saturday in Riyadh, the week in progress left out', () => {
    // Saturday 19 December 2026, noon in Riyadh: this week is not over yet.
    expect(lastFourFullWeeks(new Date('2026-12-19T09:00:00.000Z'))).toEqual({
      from: '2026-11-15',
      to: '2026-12-12',
    });
    // Sunday 20 December, 00:30 in Riyadh (Saturday evening in UTC): the week of the 13th–19th is now full.
    expect(lastFourFullWeeks(new Date('2026-12-19T21:30:00.000Z'))).toEqual({
      from: '2026-11-22',
      to: '2026-12-19',
    });
  });
});

describe('I5 — Operations: when requests reached it [OPS §5]', () => {
  it('counts referredAt in Riyadh time: 00:30 on Sunday is Sunday 00, 23:59 on Saturday is Saturday; dashboard readers only', async () => {
    const fx = await opsSetup();
    const job = (referredAt: Date, n: number) => ({
      sourceType: 'cs_transfer',
      sourceId: new Types.ObjectId(),
      number: `TRF-2026-9${String(n).padStart(4, '0')}`,
      departmentCode: 'cs',
      referredAt,
      state: 'new',
      phase: 'new',
      createdAt: new Date('2026-12-18T10:00:00.000Z'), // when a sync copied it — never counted
    });
    await OpsJob.collection.insertMany([
      job(SUNDAY_0030, 1),
      job(SATURDAY_2359, 2),
      job(TUESDAY_0915, 3),
      job(TUESDAY_0915, 4),
    ]);
    const res = await opsApi(fx.t.khalid).get(`/ops/dashboard/heatmap?${RANGE}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.range).toEqual({ from: '2026-11-22', to: '2026-12-05' });
    expect(res.body.cells[0][0]).toBe(1); // Sunday 00, not Saturday 21
    expect(res.body.cells[6][21]).toBe(0);
    expect(res.body.cells[6][23]).toBe(1);
    expect(res.body.cells[2][9]).toBe(2);
    expect(res.body.total).toBe(4);
    expect(res.body.busiest[0]).toEqual({ day: 2, hour: 9, count: 2 });
    // The grid's total is the intake's list for the same days.
    const list = await opsApi(fx.t.khalid).get('/ops/requests?from=2026-11-22&to=2026-12-05&limit=50');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.total).toBe(res.body.total);
    // Outside the range nothing is counted; a range that ends first, or is half given, is refused.
    expect(
      (await opsApi(fx.t.khalid).get('/ops/dashboard/heatmap?from=2026-12-06&to=2026-12-12')).body.total,
    ).toBe(0);
    expect(
      (await opsApi(fx.t.khalid).get('/ops/dashboard/heatmap?from=2026-12-05&to=2026-11-22')).status,
    ).toBe(400);
    expect((await opsApi(fx.t.khalid).get('/ops/dashboard/heatmap?from=2026-12-05')).status).toBe(400);
    expect(
      (await opsApi(fx.t.khalid).get('/ops/dashboard/heatmap?from=2025-01-01&to=2026-12-05')).status,
    ).toBe(400);
    // The executive reads the dashboard; field staff and other departments do not.
    expect((await opsApi(fx.t.ceo).get(`/ops/dashboard/heatmap?${RANGE}`)).status).toBe(200);
    expect((await opsApi(fx.t.turki).get(`/ops/dashboard/heatmap?${RANGE}`)).status).toBe(403);
    expect((await opsApi(fx.t.sami).get(`/ops/dashboard/heatmap?${RANGE}`)).status).toBe(403);
    // No range: the last four full weeks.
    const def = await opsApi(fx.t.khalid).get('/ops/dashboard/heatmap');
    expect(def.status).toBe(200);
    expect(def.body.range).toEqual(lastFourFullWeeks());
  });
});

describe('I5 — Customer Service: when conversations arrived [CS §6.10]', () => {
  it('counts receivedAt in Riyadh time, filters by channel, and gives an agent the grid the manager reads', async () => {
    const fx = await csSetup();
    const make = async (receivedAt: Date, channel: string) => {
      const c = await csApi(fx.t.arwa).post('/cs/conversations', conversation({ channel }));
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      await CsConversation.collection.updateOne(
        { _id: new Types.ObjectId(c.body._id) },
        { $set: { receivedAt } },
      );
    };
    await make(SUNDAY_0030, 'whatsapp');
    await make(SATURDAY_2359, 'whatsapp');
    await make(TUESDAY_0915, 'call');
    const manager = await csApi(fx.t.muneera).get(`/cs/dashboard/heatmap?${RANGE}`);
    expect(manager.status, JSON.stringify(manager.body)).toBe(200);
    expect(manager.headers['cache-control']).toBe('no-store');
    expect(manager.body.total).toBe(3);
    expect(manager.body.cells[0][0]).toBe(1);
    expect(manager.body.cells[6][23]).toBe(1);
    expect(manager.body.cells[2][9]).toBe(1);
    // One channel.
    const wa = await csApi(fx.t.muneera).get(`/cs/dashboard/heatmap?${RANGE}&channel=whatsapp`);
    expect(wa.body.total).toBe(2);
    expect(wa.body.cells[2][9]).toBe(0);
    expect((await csApi(fx.t.muneera).get(`/cs/dashboard/heatmap?${RANGE}&channel=fax`)).status).toBe(400);
    // An agent reads the department inbox (§27 Q11): the same grid.
    const agent = await csApi(fx.t.arwa).get(`/cs/dashboard/heatmap?${RANGE}`);
    expect(agent.status).toBe(200);
    expect(agent.body.cells).toEqual(manager.body.cells);
    // Outside Customer Service: refused.
    expect((await csApi(fx.t.sami).get(`/cs/dashboard/heatmap?${RANGE}`)).status).toBe(403);
    expect((await csApi(fx.t.omar).get(`/cs/dashboard/heatmap?${RANGE}`)).status).toBe(403);
    // Counts only: nothing about a customer or a conversation is sent.
    expect(JSON.stringify(manager.body)).not.toMatch(/contact|subject|customer|number/i);
  });
});
