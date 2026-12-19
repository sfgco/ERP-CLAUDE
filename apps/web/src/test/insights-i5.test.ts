import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HEATMAP_DAYS, type WeekHourHeatmap as Grid } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { WeekHourHeatmap, hourSpan } from '../shared/ui/WeekHourHeatmap';

/**
 * I5 — the weekday × hour heatmap, web side [DECISIONS §45 Q23; INSIGHTS_PLAN §3.3]: Sunday first, each count in its
 * tooltip and in the table for a screen reader, empty cells empty, the busiest three named, and a phone layout of 24
 * rows × 7 columns. The screen draws the server's grid; it counts nothing itself.
 */
function grid(): Grid {
  const cells = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  cells[0][0] = 2; // Sunday 00
  cells[6][23] = 5; // Saturday 23
  cells[2][9] = 1; // Tuesday 09
  return {
    range: { from: '2026-11-22', to: '2026-12-19' },
    cells,
    total: 8,
    busiest: [
      { day: 6, hour: 23, count: 5 },
      { day: 0, hour: 0, count: 2 },
      { day: 2, hour: 9, count: 1 },
    ],
    computedAt: '2026-12-19T09:00:00.000Z',
  };
}

describe('I5 — the heatmap on the screen', () => {
  it('labels the seven days in Arabic, Sunday first', () => {
    expect(HEATMAP_DAYS[0]).toBe('sun');
    expect(HEATMAP_DAYS.map((d) => ar.heatmap.days[d])).toEqual([
      'الأحد',
      'الاثنين',
      'الثلاثاء',
      'الأربعاء',
      'الخميس',
      'الجمعة',
      'السبت',
    ]);
  });

  it('writes an hour as its span, midnight closing the day', () => {
    expect(hourSpan(9)).toBe('9–10');
    expect(hourSpan(23)).toBe('23–0');
    // Customer Service's pages write Arabic-Indic digits (§45 I3 «Digits»).
    expect(hourSpan(9, 'arab')).toBe('٩–١٠');
  });

  it('draws a desktop table of 7 × 24 and a phone table of 24 × 7, each count in a tooltip, empty cells empty', () => {
    const html = renderToStaticMarkup(createElement(WeekHourHeatmap, { grid: grid() }));
    const tables = html.match(/<table/g) ?? [];
    expect(tables).toHaveLength(2);
    expect(html).toContain('md:hidden');
    // 168 cells in each table.
    expect((html.match(/<td /g) ?? []).length).toBe(2 * 168);
    expect(html).toContain('title="السبت 23–0: 5"');
    expect(html).toContain('title="الأحد 0–1: 2"');
    // An empty cell keeps its tooltip with zero and has no colour step.
    expect(html).toContain('title="الاثنين 0–1: 0"');
    expect(html).toContain('الاثنين 0–1: لا شيء');
    expect(html).toContain('أكثر الأوقات ازدحامًا: السبت 23–0 (5)، الأحد 0–1 (2)، الثلاثاء 9–10 (1)');
    expect(html).toContain('المجموع: 8');
  });

  it('says so when nothing arrived', () => {
    const empty = {
      ...grid(),
      cells: Array.from({ length: 7 }, () => Array<number>(24).fill(0)),
      total: 0,
      busiest: [],
    };
    expect(renderToStaticMarkup(createElement(WeekHourHeatmap, { grid: empty }))).toContain(ar.heatmap.empty);
  });
});
