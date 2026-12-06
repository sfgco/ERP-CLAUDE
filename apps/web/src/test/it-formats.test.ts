import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { itDuration, itKpiValue, itMoney } from '../pages/it/_data';

/**
 * The owner's walk of IT 2026-12-07, point 5: «3,800.00ر.س» had no space before the currency, «متوسط نسبة إنجاز
 * المشاريع المفتوحة: 40» had no ٪, and a request solved in minutes showed «0 ساعة».
 */
describe('IT formats [IT §7.3, §7.4; owner point 5]', () => {
  it('an amount is written as everywhere else: the number, a space, «ر.س»', () => {
    expect(itMoney(380_000)).toBe('3,800.00 ر.س');
    expect(itMoney(null)).toBe('—');
    // No IT page keeps the amount component that glued the currency to the number.
    const dir = join(__dirname, '..', 'pages', 'it');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.tsx'))) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/<Sar\b/);
  });

  it('a duration under an hour is in minutes; above, in hours with one decimal', () => {
    expect(itDuration(0.2)).toBe('12 دقيقة');
    expect(itDuration(1 / 60)).toBe('1 دقيقة');
    expect(itDuration(2.5)).toBe('2.5 ساعة');
    expect(itDuration(3)).toBe('3.0 ساعة');
    expect(itDuration(null)).toBe('—');
  });

  it('a KPI value and each of its parts carries its unit', () => {
    expect(itKpiValue(40, 'percent')).toBe('40٪');
    expect(itKpiValue(0.2, 'hours')).toBe('12 دقيقة');
    expect(itKpiValue(4.5, 'rating')).toBe('4.5');
    expect(itKpiValue(3, 'count')).toBe('3');
    expect(itKpiValue(null, 'percent')).toBe('—');
    const page = readFileSync(join(__dirname, '..', 'pages', 'it', 'DashboardPages.tsx'), 'utf8');
    expect(page).toContain('${p.labelAr}: ${itKpiValue(p.actual, p.unit)}');
  });
});
