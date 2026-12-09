/**
 * Business Development's figures, always in Arabic-Indic digits like the rest of the platform (owner's walk 2026-12-09,
 * point 1). No React here, so the web tests can check the output without a DOM.
 */
const nf = (max = 0) => new Intl.NumberFormat('ar-SA', { maximumFractionDigits: max });

/** A count or any plain number: «١٬٢٠٣». */
export const arNum = (n: number) => nf().format(n);
/** A number without grouping — a year, days, a weight, a version: «٢٠٢٦». */
export const arPlain = (n: number) => new Intl.NumberFormat('ar-SA', { useGrouping: false, maximumFractionDigits: 2 }).format(n);
/** Halalas as riyals with up to two decimals. */
export const sar = (h: number) => nf(2).format(h / 100);
/** Basis points as a percent figure with up to one decimal (the «٪» sign comes from the locale). */
export const pct = (bp: number) => nf(1).format(bp / 100);

export interface KpiFigure {
  unit: 'bp' | 'halalas' | 'count';
  actual: number | null;
}
/** «مؤشرات الأداء» [BD §6]: one KPI's value as the card shows it. */
export function kpiValue(k: KpiFigure, t: (key: string) => string): string {
  if (k.actual === null) return t('bd.kpi.noData');
  if (k.unit === 'halalas') return `${sar(k.actual)} ${t('bd.common.sar')}`;
  if (k.unit === 'bp') return `${pct(k.actual)}${t('bd.common.percent')}`;
  return arNum(k.actual);
}
