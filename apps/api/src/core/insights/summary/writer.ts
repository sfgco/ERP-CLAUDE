import {
  WEEKLY_SUMMARY_AR,
  type WeeklyFigure,
  type WeeklySummaryFacts,
  type WeeklySummaryLine,
} from '@eayni/shared';

/**
 * The seam of «الملخص الأسبوعي» [DECISIONS §45 Q10, Q11 (d); INSIGHTS_PLAN §3.6]: the job, the store and the page call
 * `summaryWriter()` and never name a writer. The fixed-rules writer is the only implementation and the default; a later
 * writer (an AI one, a new decision of the owner — Q11–Q13) is one more class set once from the bootstrap with
 * `setSummaryWriter`. Nothing in this folder makes a network call or reads a provider key (the guard test).
 */
export interface SummaryWriter {
  /** Stored with each summary, e.g. `rules`. */
  readonly name: string;
  /** The summary in Arabic, one line per sentence, each line with the dashboard card it opens. */
  write(facts: WeeklySummaryFacts): Promise<WeeklySummaryLine[]>;
}

const AR = WEEKLY_SUMMARY_AR;
const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
/** One decimal at most, never a sign: the verb says the direction. */
const amount = (n: number) => String(Math.round(Math.abs(n) * 10) / 10);
const TONE_ORDER: Record<WeeklyFigure['compare']['tone'], number> = { bad: 0, good: 1, neutral: 2 };

/**
 * The fixed rules (Q30), in this order:
 * 1. each period card with an arrow up or down — «سيئ» first, then «جيد», then the cards with no declared direction,
 *    each group in the dashboard's own order; a card with no arrow, or no change, is not mentioned;
 * 2. the stuck count, only while X has a value and something is stuck;
 * 3. the three busiest hours of the week, for Operations and Customer Service;
 * 4. nothing else — no advice, no ranking and no name. A week with nothing to say has one line (DECISIONS §40 Q29).
 */
export class RuleBasedSummaryWriter implements SummaryWriter {
  readonly name = 'rules';

  async write(facts: WeeklySummaryFacts): Promise<WeeklySummaryLine[]> {
    const lines: WeeklySummaryLine[] = [];
    const moved = facts.figures
      .map((f, i) => ({ f, i }))
      .filter(
        ({ f }) => (f.compare.trend === 'up' || f.compare.trend === 'down') && f.compare.change !== null,
      )
      .sort((a, b) => TONE_ORDER[a.f.compare.tone] - TONE_ORDER[b.f.compare.tone] || a.i - b.i);
    for (const { f } of moved) {
      const up = f.compare.trend === 'up';
      const template =
        f.compare.changeKind === 'points'
          ? up
            ? AR.rosePoints
            : AR.fellPoints
          : up
            ? AR.rosePct
            : AR.fellPct;
      lines.push({
        text: fill(template, { label: f.labelAr, change: amount(f.compare.change ?? 0) }),
        link: f.link,
      });
    }
    if (facts.stale && facts.stale.count > 0)
      lines.push({
        text: fill(AR.stale, { count: facts.stale.count, days: facts.stale.businessDays }),
        link: facts.stale.link,
      });
    if (facts.busiest?.length)
      lines.push({
        text: fill(AR.busiest, {
          slots: facts.busiest
            .map((c) => fill(AR.slot, { day: AR.days[c.day] ?? '', hour: c.hour, count: c.count }))
            .join(AR.slotSeparator),
        }),
        link: facts.busiestLink,
      });
    return lines.length ? lines : [{ text: AR.nothing, link: null }];
  }
}

let writer: SummaryWriter = new RuleBasedSummaryWriter();

/** The one place a later writer is set, from the bootstrap (Q10). */
export function setSummaryWriter(w: SummaryWriter): void {
  writer = w;
}

export const summaryWriter = (): SummaryWriter => writer;
