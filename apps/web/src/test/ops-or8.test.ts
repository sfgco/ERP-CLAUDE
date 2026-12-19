import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';
import { CALENDAR_BOXES, CALENDAR_FILTERS, bounds, calendarView, stepDay } from '../pages/ops/calendarPeriod';
import { groupByHomeRegion } from '../pages/ops/vehicleGroups';

/**
 * OR8, web side [OPS §2.3, §3; DECISIONS §44 Q37 (c), Q42 (b)]: «التقويم التشغيلي» with the list's state filter and its
 * three boxes, every visit of the period from the period read, one month at a press, the view kept in the link; the
 * visits list with the server's total; «السيارات» under a heading for each home region; the type in the availability
 * result.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
type Tree = Record<string, unknown>;
const at = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), ar as unknown);

describe('OR8 — the calendar’s period', () => {
  it('moves one month at a press, so no month is skipped', () => {
    expect(stepDay('2027-01-31', 'month', 1)).toBe('2027-02-01');
    expect(bounds(stepDay('2027-01-31', 'month', 1), 'month')).toEqual(['2027-02-01', '2027-02-28']);
    expect(stepDay('2027-03-31', 'month', -1)).toBe('2027-02-01');
    expect(stepDay('2026-12-19', 'month', 1)).toBe('2027-01-01');
    expect(stepDay('2027-01-15', 'month', -1)).toBe('2026-12-01');
    // Twelve presses from any day of January land on the next January, one month at a time.
    let d = '2027-01-31';
    const months: string[] = [];
    for (let i = 0; i < 12; i++) months.push((d = stepDay(d, 'month', 1)).slice(0, 7));
    expect(months).toEqual([
      '2027-02',
      '2027-03',
      '2027-04',
      '2027-05',
      '2027-06',
      '2027-07',
      '2027-08',
      '2027-09',
      '2027-10',
      '2027-11',
      '2027-12',
      '2028-01',
    ]);
    expect(bounds('2028-02-10', 'month')).toEqual(['2028-02-01', '2028-02-29']);
  });

  it('keeps the day and the Sunday-first week as before', () => {
    expect(stepDay('2027-02-28', 'day', 1)).toBe('2027-03-01');
    expect(stepDay('2027-01-01', 'week', -1)).toBe('2026-12-25');
    expect(bounds('2026-12-19', 'day')).toEqual(['2026-12-19', '2026-12-19']);
    // 2026-12-19 is a Saturday: its week runs from Sunday the 13th.
    expect(bounds('2026-12-19', 'week')).toEqual(['2026-12-13', '2026-12-19']);
    expect(bounds('2026-12-20', 'week')).toEqual(['2026-12-20', '2026-12-26']);
  });

  it('reads the view and the filters from the link; a broken value falls back to this week', () => {
    const v = calendarView(
      new URLSearchParams('range=month&day=2027-01-31&state=confirmed&late=true&mine=true&region=x'),
      '2026-12-19',
    );
    expect(v).toMatchObject({
      range: 'month',
      day: '2027-01-31',
      filters: { state: 'confirmed', late: 'true', mine: 'true', region: 'x', open: '' },
    });
    expect(calendarView(new URLSearchParams('range=year&day=2027-02-30'), '2026-12-19')).toMatchObject({
      range: 'week',
      day: '2026-12-19',
    });
    expect(CALENDAR_FILTERS).toEqual(
      expect.arrayContaining([
        'department',
        'region',
        'assigneeUserId',
        'teamId',
        'type',
        'state',
        'open',
        'late',
        'mine',
      ]),
    );
    expect([...CALENDAR_BOXES]).toEqual(['open', 'late', 'mine']);
  });
});

describe('OR8 — the calendar page', () => {
  const page = read('../pages/ops/CalendarPage.tsx');
  it('reads every visit of the period from the period read, with the list’s filters, kept in the link', () => {
    expect(page).toContain('/ops/visits/calendar');
    expect(page).not.toMatch(/limit:\s*200/);
    expect(page).toContain('useSearchParams');
    expect(page).toContain('stepDay(day, range, 1)');
    expect(page).toContain('OPS_VISIT_STATES.map');
    expect(page).toContain('CALENDAR_BOXES.map');
    expect(page).toContain("t('ops.calendar.count'");
    // The day by employee and team (OR3's grouping) in the day view.
    expect(page).toContain("range === 'day' ? q.data?.groups");
    for (const k of CALENDAR_BOXES) expect(at(`ops.visits.only.${k}`), k).toBeTruthy();
    expect(at('ops.visits.only.late')).toBe('المتأخرة فقط');
    expect(at('ops.calendar.count')).toContain('{{count}}');
  });
  it('the records list shows the server’s total and its pages', () => {
    const list = read('../pages/ops/VisitsPages.tsx');
    expect(list).toContain("t('ops.visits.total', { count: q.data.total })");
    expect(list).toContain("set('page', String(page + 1))");
    expect(at('ops.visits.page')).toContain('{{pages}}');
  });
});

describe('OR8 — «السيارات» by region', () => {
  const v = (plate: string, homeRegion: string) => ({ plate, homeRegion, typeLabel: 'شاحنة' });
  it('puts each vehicle under its home region, in the regions’ order, with «غير محددة» last', () => {
    const groups = groupByHomeRegion(
      [
        v('A', 'المنطقة الشرقية'),
        v('B', ''),
        v('C', 'الرياض'),
        v('D', 'المنطقة الشرقية'),
        v('E', 'منطقة أخرى'),
      ],
      ['الرياض', 'المنطقة الشرقية'],
    );
    expect(groups.map((g) => [g.region, g.items.map((x) => x.plate)])).toEqual([
      ['الرياض', ['C']],
      ['المنطقة الشرقية', ['A', 'D']],
      ['منطقة أخرى', ['E']],
      ['', ['B']],
    ]);
    expect(groupByHomeRegion([])).toEqual([]);
  });
  it('the page groups with a count; the availability result names each vehicle’s type', () => {
    const src = read('../pages/ops/VehiclesPages.tsx');
    expect(src).toContain('groupByHomeRegion(q.data.items, meta.data?.regions)');
    expect(src).toContain("t('ops.vehicles.groupCount', { count: g.items.length })");
    expect(src).toContain('[v.plate, v.typeLabel, v.homeRegion');
    expect(at('ops.vehicles.noRegion')).toBe('غير محددة');
    expect(at('ops.vehicles.groupCount')).toContain('{{count}}');
  });
});
