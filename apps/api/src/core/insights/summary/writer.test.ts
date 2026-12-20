import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WeeklySummaryFacts } from '@eayni/shared';
import { compareKpi, dayRangeBounds } from '../../kpi/compare';
import { isSummaryDay, summaryWeek } from '../weeklySummary';
import { RuleBasedSummaryWriter, setSummaryWriter, summaryWriter, type SummaryWriter } from './writer';

/**
 * I9 — «الملخص الأسبوعي» by fixed rules [DECISIONS §45 Q1 (a), Q10, Q11 (d), Q30; INSIGHTS_PLAN §3.6]: the week, the
 * order of the sentences, the stuck sentence only while X has a value, the single line of a quiet week, and the guard
 * that nothing in the writer's folder can reach the network or a provider key.
 */
const fig = (
  key: string,
  cur: number | null,
  prev: number | null,
  o: { direction?: 'higher' | 'lower'; unit?: 'count' | 'bp' | 'kg' } = {},
) => ({
  key,
  labelAr: `المؤشر ${key}`,
  unit: o.unit ?? 'count',
  value: cur,
  compare: compareKpi(cur, prev, { unit: o.unit ?? 'count', direction: o.direction ?? null }),
  link: `/x/${key}`,
});
const facts = (over: Partial<WeeklySummaryFacts> = {}): WeeklySummaryFacts => ({
  department: 'ops',
  departmentAr: 'التشغيل',
  week: { from: '2026-12-13', to: '2026-12-19' },
  previous: { from: '2026-12-06', to: '2026-12-12' },
  figures: [],
  stale: null,
  busiest: null,
  busiestLink: null,
  ...over,
});
const write = (f: WeeklySummaryFacts) => new RuleBasedSummaryWriter().write(f);

describe('I9 — the week summarized (Q1 (a))', () => {
  it('on Sunday 06:00 Riyadh: the Sunday–Saturday just ended, against the seven days before it', () => {
    const sunday = new Date('2026-12-20T06:00:00+03:00');
    expect(isSummaryDay(sunday)).toBe(true);
    expect(summaryWeek(sunday)).toEqual({
      week: { from: '2026-12-13', to: '2026-12-19' },
      previous: { from: '2026-12-06', to: '2026-12-12' },
    });
  });

  it('a week starting on the 1st is still compared with the seven days just before it', () => {
    expect(summaryWeek(new Date('2026-11-08T06:00:00+03:00'))).toEqual({
      week: { from: '2026-11-01', to: '2026-11-07' },
      previous: { from: '2026-10-25', to: '2026-10-31' },
    });
  });

  it('acts on Sunday only; on Saturday the week in progress is never summarized', () => {
    const saturday = new Date('2026-12-19T23:59:00+03:00');
    expect(isSummaryDay(saturday)).toBe(false);
    expect(summaryWeek(saturday).week).toEqual({ from: '2026-12-06', to: '2026-12-12' });
    // Saturday 20:59 UTC is still Saturday in Riyadh; Saturday 21:00 UTC is Sunday 00:00 there.
    expect(isSummaryDay(new Date('2026-12-19T20:59:00Z'))).toBe(false);
    expect(isSummaryDay(new Date('2026-12-19T21:00:00Z'))).toBe(true);
  });

  it('a Saturday-evening item (23:30 Riyadh) counts in the week just ended, not in the next one', () => {
    const { week, previous } = summaryWeek(new Date('2026-12-20T06:00:00+03:00'));
    const item = new Date('2026-12-19T23:30:00+03:00');
    const inRange = (r: { from: string; to: string }) => {
      const b = dayRangeBounds(r);
      return item >= b.from && item < b.to;
    };
    expect(inRange(week)).toBe(true);
    expect(inRange(previous)).toBe(false);
    expect(inRange(summaryWeek(new Date('2026-12-27T06:00:00+03:00')).week)).toBe(false);
  });
});

describe('I9 — the fixed rules (Q30)', () => {
  it('«سيئ» first, then «جيد», then the grey cards, each group in the card order; no arrow, no line', async () => {
    const lines = await write(
      facts({
        figures: [
          fig('a', 12, 10, { direction: 'higher' }), // up, good
          fig('b', 15, 10, { direction: 'lower' }), // up, bad
          fig('c', 5, 10), // down, grey
          fig('d', 3, 3, { direction: 'higher' }), // no change: not mentioned
          fig('e', 4500, 4000, { direction: 'higher', unit: 'bp' }), // a rate: points
          fig('f', 7, 0), // nothing to compare with: not mentioned
          fig('g', null, 4), // no data: not mentioned
          fig('h', 8, 10, { direction: 'higher' }), // down, bad
        ],
      }),
    );
    expect(lines.map((l) => l.text)).toEqual([
      'ارتفع المؤشر b بنسبة 50٪ عن الأسبوع السابق',
      'انخفض المؤشر h بنسبة 20٪ عن الأسبوع السابق',
      'ارتفع المؤشر a بنسبة 20٪ عن الأسبوع السابق',
      'ارتفع المؤشر e بـ 5 نقطة عن الأسبوع السابق',
      'انخفض المؤشر c بنسبة 50٪ عن الأسبوع السابق',
    ]);
    // Each line opens its dashboard card.
    expect(lines.map((l) => l.link)).toEqual(['/x/b', '/x/h', '/x/a', '/x/e', '/x/c']);
  });

  it('the stuck count only while X has a value and something is stuck; then the busiest hours; nothing else', async () => {
    const busiest = [
      { day: 0, hour: 9, count: 14 },
      { day: 2, hour: 11, count: 9 },
      { day: 4, hour: 13, count: 9 },
    ];
    const lines = await write(
      facts({
        figures: [fig('a', 12, 10)],
        stale: { businessDays: 3, count: 4, link: '/insights/stale?department=ops' },
        busiest,
        busiestLink: '/ops/dashboard',
      }),
    );
    expect(lines).toEqual([
      { text: 'ارتفع المؤشر a بنسبة 20٪ عن الأسبوع السابق', link: '/x/a' },
      { text: '4 من الطلبات واقفة منذ 3 أيام عمل أو أكثر', link: '/insights/stale?department=ops' },
      {
        text: 'أكثر الأوقات ازدحامًا هذا الأسبوع: الأحد الساعة 9:00 (14)، الثلاثاء الساعة 11:00 (9)، الخميس الساعة 13:00 (9)',
        link: '/ops/dashboard',
      },
    ]);
    // X empty (`stale: null`) or nothing stuck: no stuck sentence.
    expect((await write(facts({ figures: [fig('a', 12, 10)] }))).map((l) => l.text)).toEqual([
      'ارتفع المؤشر a بنسبة 20٪ عن الأسبوع السابق',
    ]);
    expect(
      (await write(facts({ stale: { businessDays: 3, count: 0, link: '/insights/stale?department=ops' } })))
        .length,
    ).toBe(1);
  });

  it('a department with nothing to say gets one line, never a page of zeros', async () => {
    expect(await write(facts({ figures: [fig('a', 0, 0), fig('b', 3, 3)], busiest: [] }))).toEqual([
      { text: 'لا تغييرات تستحق الذكر هذا الأسبوع', link: null },
    ]);
  });

  it('the writer is behind the interface: the fixed rules by default, another set in one place', async () => {
    expect(summaryWriter().name).toBe('rules');
    const other: SummaryWriter = { name: 'other', write: async () => [{ text: 'x', link: null }] };
    setSummaryWriter(other);
    try {
      expect(summaryWriter()).toBe(other);
    } finally {
      setSummaryWriter(new RuleBasedSummaryWriter());
    }
  });
});

describe('I9 — nothing leaves the system (Q11 (d))', () => {
  it('no file of the writer folder imports an HTTP client, calls fetch or reads a key', () => {
    const dir = fileURLToPath(new URL('.', import.meta.url));
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    expect(files.length).toBeGreaterThan(0);
    const banned = [
      /from\s+['"](?:node:)?https?['"]/,
      /from\s+['"](?:axios|node-fetch|undici|got|superagent|openai|@anthropic-ai\/[^'"]*|@aws-sdk\/[^'"]*|@azure\/[^'"]*)['"]/,
      /require\(\s*['"](?:node:)?https?['"]\s*\)/,
      /\bfetch\s*\(/,
      /XMLHttpRequest|WebSocket/,
      /process\.env/,
      /getSecret|SecretsManager|\bSSM\b|apiKey|API_KEY/i,
    ];
    const offenders = files.flatMap((f) => {
      const src = readFileSync(join(dir, f), 'utf8');
      return banned.filter((re) => re.test(src)).map((re) => `${f}: ${re}`);
    });
    expect(offenders).toEqual([]);
  });
});
