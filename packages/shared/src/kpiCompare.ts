/**
 * The previous period on a KPI card [DECISIONS §45; INSIGHTS_PLAN §3.2]: the types the dashboards answer with and the web
 * renders. The computation is in the API (`apps/api/src/core/kpi/compare.ts`); the screen only shows it.
 */

/** Riyadh days `YYYY-MM-DD`, inclusive. */
export interface KpiDayRange {
  from: string;
  to: string;
}

/**
 * The window a comparison is made over (Q1 (a)): the current period cut at today, and the same calendar period before
 * it cut at the same number of days — 1–17 December against 1–17 November, a full month against the full month before,
 * a free range of N days against the N days just before it.
 */
export interface KpiComparisonWindow {
  current: KpiDayRange;
  previous: KpiDayRange;
}

/**
 * One card's change against its previous window. `trend: null` means no arrow: the previous value is 0 or empty, or the
 * current one has no data (the owner's rule). Rates change in points, every other unit in percent with one decimal
 * (Q20). `tone` comes from the KPI's declared direction, `neutral` when none is declared.
 */
export interface KpiComparison {
  previous: number | null;
  change: number | null;
  changeKind: 'pct' | 'points';
  trend: 'up' | 'down' | 'flat' | null;
  tone: 'good' | 'bad' | 'neutral';
}

/** What a dashboard answer carries for its cards' comparisons and «آخر تحديث» (Q21). */
export interface KpiFreshness {
  /** The server's read time (ISO). */
  computedAt: string;
  /** The comparison window, or null when the period has not begun. */
  comparison: KpiComparisonWindow | null;
}
