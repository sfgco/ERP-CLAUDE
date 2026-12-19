import { describe, expect, it } from 'vitest';
import {
  compareKpi,
  completedPeriodWindow,
  dayRangeBounds,
  previousWindow,
  shiftMonthPeriod,
} from './compare';

/** The previous period on KPI cards [DECISIONS §45 Q1, Q20; INSIGHTS_PLAN §3.2]. Pure functions, no database. */
describe('previousWindow — the same calendar period before, cut at the same number of days (Q1 (a))', () => {
  const at = (iso: string) => new Date(iso);

  it('a month in progress: 1–17 December against 1–17 November', () => {
    expect(previousWindow('2026-12-01', '2026-12-31', at('2026-12-17T09:00:00Z'))).toEqual({
      current: { from: '2026-12-01', to: '2026-12-17' },
      previous: { from: '2026-11-01', to: '2026-11-17' },
    });
  });

  it('a month cut at a day the previous month does not have: all of the previous month', () => {
    expect(previousWindow('2026-03-01', '2026-03-31', at('2026-03-30T09:00:00Z'))?.previous).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
  });

  it('full months of 28, 29, 30 and 31 days against the whole month before', () => {
    const later = at('2029-01-01T09:00:00Z');
    expect(previousWindow('2026-03-01', '2026-03-31', later)?.previous).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(previousWindow('2028-03-01', '2028-03-31', later)?.previous).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
    expect(previousWindow('2028-02-01', '2028-02-29', later)?.previous).toEqual({
      from: '2028-01-01',
      to: '2028-01-31',
    });
    expect(previousWindow('2026-05-01', '2026-05-31', later)?.previous).toEqual({
      from: '2026-04-01',
      to: '2026-04-30',
    });
    expect(previousWindow('2026-04-01', '2026-04-30', later)?.previous).toEqual({
      from: '2026-03-01',
      to: '2026-03-31',
    });
  });

  it('the first of January goes back to December of the year before', () => {
    expect(previousWindow('2027-01-01', '2027-01-31', at('2027-01-10T09:00:00Z'))).toEqual({
      current: { from: '2027-01-01', to: '2027-01-10' },
      previous: { from: '2026-12-01', to: '2026-12-10' },
    });
  });

  it('a quarter and a year in progress go back as many months as they span', () => {
    const now = at('2026-12-19T09:00:00Z');
    expect(previousWindow('2026-10-01', '2026-12-31', now)?.previous).toEqual({
      from: '2026-07-01',
      to: '2026-09-18',
    });
    expect(previousWindow('2026-01-01', '2026-12-31', now)?.previous).toEqual({
      from: '2025-01-01',
      to: '2025-12-19',
    });
  });

  it('a free range of N days against the N days just before it', () => {
    expect(previousWindow('2026-12-05', '2026-12-14', at('2026-12-19T09:00:00Z'))).toEqual({
      current: { from: '2026-12-05', to: '2026-12-14' },
      previous: { from: '2026-11-25', to: '2026-12-04' },
    });
    // A free range still running is cut at today, and so is the length it is compared with.
    expect(previousWindow('2026-12-10', '2026-12-25', at('2026-12-19T09:00:00Z'))?.previous).toEqual({
      from: '2026-11-30',
      to: '2026-12-09',
    });
  });

  it('00:30 Riyadh on the 1st is 21:30 UTC the day before, and already counts in the new month', () => {
    expect(previousWindow('2026-12-01', '2026-12-31', at('2026-11-30T21:30:00Z'))).toEqual({
      current: { from: '2026-12-01', to: '2026-12-01' },
      previous: { from: '2026-11-01', to: '2026-11-01' },
    });
    // One hour earlier it is still November in Riyadh: December has not begun.
    expect(previousWindow('2026-12-01', '2026-12-31', at('2026-11-30T20:30:00Z'))).toBeNull();
  });

  it('a day range is bounded on Riyadh midnights', () => {
    const b = dayRangeBounds({ from: '2026-12-01', to: '2026-12-31' });
    expect(b.from.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    expect(b.to.toISOString()).toBe('2026-12-31T21:00:00.000Z');
  });
});

describe('compareKpi — how the change is written (Q20)', () => {
  it('direction × trend gives the tone; no direction is grey', () => {
    expect(compareKpi(120, 100, { direction: 'higher' })).toEqual({
      previous: 100,
      change: 20,
      changeKind: 'pct',
      trend: 'up',
      tone: 'good',
    });
    expect(compareKpi(80, 100, { direction: 'higher' })).toMatchObject({
      change: -20,
      trend: 'down',
      tone: 'bad',
    });
    expect(compareKpi(30, 45, { direction: 'lower', unit: 'days' })).toMatchObject({
      change: -33.3,
      trend: 'down',
      tone: 'good',
    });
    expect(compareKpi(50, 45, { direction: 'lower', unit: 'days' })).toMatchObject({
      change: 11.1,
      trend: 'up',
      tone: 'bad',
    });
    expect(compareKpi(7, 5)).toMatchObject({ change: 40, trend: 'up', tone: 'neutral' });
  });

  it('no arrow when the previous value is 0 or empty, or the current has no data', () => {
    for (const [cur, prev] of [
      [5, 0],
      [5, null],
      [null, 5],
      [undefined, 5],
    ] as const)
      expect(compareKpi(cur, prev, { direction: 'higher' })).toMatchObject({
        change: null,
        trend: null,
        tone: 'neutral',
      });
  });

  it('no change is «بدون تغيير», grey whatever the direction', () => {
    expect(compareKpi(5, 5, { direction: 'higher' })).toMatchObject({
      change: 0,
      trend: 'flat',
      tone: 'neutral',
    });
  });

  it('rates change in points, not in a percentage of a percentage', () => {
    // 40% → 43% in basis points is +3 points.
    expect(compareKpi(4300, 4000, { direction: 'higher', unit: 'bp' })).toMatchObject({
      change: 3,
      changeKind: 'points',
      trend: 'up',
      tone: 'good',
    });
    expect(compareKpi(62.5, 70, { direction: 'higher', unit: 'percent' })).toMatchObject({
      change: -7.5,
      changeKind: 'points',
      tone: 'bad',
    });
  });

  it('a negative previous value changes against its size', () => {
    expect(compareKpi(-50, -100)).toMatchObject({ change: 50, trend: 'up' });
  });
});

/** I4 [DECISIONS §45 «I4 built»]: the month shift, and the window of figures kept per whole period. */
describe('shiftMonthPeriod — the one month shift', () => {
  it('back and forth across the year', () => {
    expect(shiftMonthPeriod('2026-01', -1)).toBe('2025-12');
    expect(shiftMonthPeriod('2026-12', 1)).toBe('2027-01');
    expect(shiftMonthPeriod('2026-11', -5)).toBe('2026-06');
    expect(shiftMonthPeriod('2028-03', -12)).toBe('2027-03');
  });
});

describe('completedPeriodWindow — a whole period against the whole period before, once complete', () => {
  const nov = { from: '2026-11-01', to: '2026-11-30' };
  const oct = { from: '2026-10-01', to: '2026-10-31' };
  it('a finished month against the whole month before', () => {
    expect(completedPeriodWindow(nov, oct, new Date('2026-12-01T09:00:00Z'))).toEqual({
      window: { current: nov, previous: oct },
      untilEnd: false,
    });
  });
  it('a month in progress, its last day included: no window, compared at its end', () => {
    expect(completedPeriodWindow(nov, oct, new Date('2026-11-17T09:00:00Z'))).toEqual({
      window: null,
      untilEnd: true,
    });
    // 23:30 Riyadh on the 30th is still the 30th (20:30 UTC).
    expect(completedPeriodWindow(nov, oct, new Date('2026-11-30T20:30:00Z')).untilEnd).toBe(true);
    // 00:30 Riyadh on the 1st is the next month (21:30 UTC the day before): November is complete.
    expect(completedPeriodWindow(nov, oct, new Date('2026-11-30T21:30:00Z')).window).toEqual({
      current: nov,
      previous: oct,
    });
  });
  it('a period not begun: neither', () => {
    expect(completedPeriodWindow(nov, oct, new Date('2026-10-15T09:00:00Z'))).toEqual({
      window: null,
      untilEnd: false,
    });
  });
  it('a quarter and a year', () => {
    const q4 = { from: '2026-10-01', to: '2026-12-31' };
    const q3 = { from: '2026-07-01', to: '2026-09-30' };
    expect(completedPeriodWindow(q4, q3, new Date('2026-12-19T09:00:00Z')).untilEnd).toBe(true);
    expect(completedPeriodWindow(q4, q3, new Date('2027-01-02T09:00:00Z')).window?.previous).toEqual(q3);
  });
});
