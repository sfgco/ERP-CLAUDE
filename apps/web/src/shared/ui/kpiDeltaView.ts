import type { KpiComparison } from '@eayni/shared';

/**
 * What a KPI card shows under its value [DECISIONS §45 Q1, Q2, Q20; INSIGHTS_PLAN §3.2] — decided from the server's
 * comparison only; the screen never computes a change itself.
 * - `snapshot`: the card counts «الآن» — «لقطة حالية», no arrow;
 * - `none`: nothing under the value (no comparison sent, the period has not begun, or the card has no figure);
 * - `no_previous`: the previous value is 0 or empty — «لا توجد قيمة سابقة للمقارنة», no arrow;
 * - `flat`: «بدون تغيير», grey;
 * - `change`: an arrow and the change, coloured by the tone the KPI's declared direction gave.
 */
export type DeltaView =
  | { kind: 'snapshot' }
  | { kind: 'none' }
  | { kind: 'no_previous' }
  | { kind: 'flat' }
  | {
      kind: 'change';
      arrow: 'up' | 'down';
      tone: KpiComparison['tone'];
      label: string;
      unitKey: 'pct' | 'point' | 'points';
    };

/** The page's digits (DECISIONS §41.4): Latin on most pages, Arabic-Indic where the page writes them (Customer Service). */
export type Digits = 'latn' | 'arab';
const formats: Record<Digits, Intl.NumberFormat> = {
  latn: new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 1, minimumFractionDigits: 0 }),
  arab: new Intl.NumberFormat('ar-SA-u-nu-arab', { maximumFractionDigits: 1, minimumFractionDigits: 0 }),
};

/** «+12.5» / «-3», isolated left-to-right inside the RTL line, in the page's digits. */
export function signed(change: number, digits: Digits = 'latn'): string {
  const sign = change > 0 ? '+' : change < 0 ? '-' : '';
  return `\u2066${sign}${formats[digits].format(Math.abs(change))}\u2069`;
}

export function deltaView(
  compare: KpiComparison | null | undefined,
  value: number | null | undefined,
  snapshot?: boolean,
  digits: Digits = 'latn',
): DeltaView {
  if (snapshot) return { kind: 'snapshot' };
  if (!compare || value === null || value === undefined) return { kind: 'none' };
  if (compare.trend === null || compare.change === null) return { kind: 'no_previous' };
  if (compare.trend === 'flat') return { kind: 'flat' };
  const unitKey = compare.changeKind === 'pct' ? 'pct' : Math.abs(compare.change) === 1 ? 'point' : 'points';
  return {
    kind: 'change',
    arrow: compare.trend,
    tone: compare.tone,
    label: signed(compare.change, digits),
    unitKey,
  };
}

/** The colour of each tone: «جيد» green, «سيئ» red, no declared direction grey (Q20). */
export const DELTA_TONE_CLASS: Record<KpiComparison['tone'], string> = {
  good: 'text-emerald-700',
  bad: 'text-red-700',
  neutral: 'text-slate-500',
};
