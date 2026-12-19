import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LINK_TYPES, eventLineParts, eventWhere, joinLine } from '@/pages/calendar/eventLine';

/**
 * EP7 — «تحسين خط العنوان» [EP §13; DECISIONS §40 Q22 (a)]: every view shows time · title · type · place or organizer,
 * and every record type a new event links to has its Arabic label. Names are invented.
 */
const locale = JSON.parse(
  readFileSync(fileURLToPath(new URL('../locales/ar/common.json', import.meta.url)), 'utf8'),
) as { calendar: { linkTypes: Record<string, string>; types: Record<string, string> } };
const time = (iso: string) => iso.slice(11, 16);
const type = (x: string) => locale.calendar.types[x] ?? x;

describe('EP7 — the title line', () => {
  it('time · title · type · place, in that order', () => {
    const parts = eventLineParts(
      {
        title: 'اجتماع الفريق',
        type: 'meeting',
        startAt: '2026-12-20T07:30:00.000Z',
        location: 'القاعة 2',
        ownerNameAr: 'ريم',
      },
      time,
      type,
    );
    expect(parts).toEqual({ time: '07:30', title: 'اجتماع الفريق', type: 'اجتماع', where: 'القاعة 2' });
    expect(joinLine(parts)).toBe('07:30 · اجتماع الفريق · اجتماع · القاعة 2');
  });

  it('without a place: the organizing body of an occasion, then the colleague who organized it; an all-day item has no time', () => {
    expect(eventWhere({ organizer: 'جهة تجريبية', ownerNameAr: 'ريم' })).toBe('جهة تجريبية');
    expect(eventWhere({ location: '  ', ownerNameAr: 'ريم' })).toBe('ريم');
    expect(eventWhere({})).toBeUndefined();
    const allDay = eventLineParts(
      { title: 'دورة السلامة', type: 'training', startAt: '2026-12-20T00:00:00.000Z', allDay: true },
      time,
      type,
    );
    expect(joinLine(allDay)).toBe('دورة السلامة · دورة تدريبية');
  });

  it('every record type a new event links to has its label, the three the shared-calendar rules read among them', () => {
    expect(LINK_TYPES).toEqual(
      expect.arrayContaining(['sales_request', 'sales_contract', 'prc_request', 'marketing_ticket']),
    );
    expect(LINK_TYPES.filter((x) => !locale.calendar.linkTypes[x])).toEqual([]);
  });
});
