import { describe, expect, it } from 'vitest';
import {
  addBusinessDays,
  businessDaysBetween,
  formatHijri,
  formatRiyadhDateTime,
  isWeekend,
  loadHolidaySet,
  riyadhDate,
} from './businessDays';
import { Holiday } from './model';

describe('business days [CLAUDE.md Business days, SAL §6.1]', () => {
  it('treats Friday and Saturday as weekend in Asia/Riyadh', () => {
    expect(isWeekend(new Date('2026-11-06T08:00:00Z'))).toBe(true); // Friday
    expect(isWeekend(new Date('2026-11-07T08:00:00Z'))).toBe(true); // Saturday
    expect(isWeekend(new Date('2026-11-08T08:00:00Z'))).toBe(false); // Sunday
    // 21:30 UTC Thursday = 00:30 Friday in Riyadh
    expect(isWeekend(new Date('2026-11-05T21:30:00Z'))).toBe(true);
  });

  it('adds business days skipping weekend and holidays', async () => {
    await Holiday.create({ date: '2026-11-09', nameAr: 'عطلة تجريبية' }); // Monday
    const holidays = await loadHolidaySet();
    // Wednesday 2026-11-04 + 3 business days → Thu 5, (Fri/Sat skipped), Sun 8, (Mon 9 holiday), Tue 10
    const due = addBusinessDays(new Date('2026-11-04T06:00:00Z'), 3, holidays);
    expect(riyadhDate(due)).toBe('2026-11-10');
    expect(businessDaysBetween(new Date('2026-11-04T06:00:00Z'), due, holidays)).toBe(3);
  });

  it('renders Hijri (Umm al-Qura) dates', () => {
    const s = formatHijri(new Date('2026-11-04T06:00:00Z'));
    expect(s).toMatch(/١٤٤٨|1448/);
  });
});

describe('formatRiyadhDateTime — a date and time the server writes into text is Riyadh time, never UTC (QA-e)', () => {
  it('06:00 UTC reads 9:00 in the morning; 22:30 UTC is the next day in Riyadh; 12:15 UTC is the afternoon', () => {
    const morning = formatRiyadhDateTime(new Date('2026-12-13T06:00:00.000Z'));
    expect(morning).toMatch(/13\D+12\D+2026/);
    expect(morning).toContain('9:00');
    expect(morning).toContain('ص');
    expect(morning).not.toMatch(/T|06:00|2026-12-13/);
    const night = formatRiyadhDateTime(new Date('2026-12-13T22:30:00.000Z'));
    expect(night).toMatch(/14\D+12\D+2026/);
    expect(night).toContain('1:30');
    const afternoon = formatRiyadhDateTime(new Date('2026-12-13T12:15:00.000Z'));
    expect(afternoon).toContain('3:15');
    expect(afternoon).toContain('م');
  });
});
