import { SALES_SERVICE_TYPE_AR, type TargetUnit } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { kpiReader, listKpiDefinitions } from '../../core/kpi/registry';
import { targetMonths, targetPeriodBounds } from '../../core/targets/service';
import { kpiFactor, toStored } from '../../core/targets/modules';
import { riyadhDate } from '../../core/dates/businessDays';
import { approvedRevenueHalalas } from '../finance/reads';
import { kpiActuals as csActuals } from '../cs/kpi.service';
import { kpiActuals as prcActuals } from '../procurement/dashboard.service';
import { kpiActuals as itActuals } from '../it/dashboard.service';
import { kpiCards as susCards } from '../sustainability/impact.service';
import { salesCellActual } from '../sales/management.service';
import { marketingCellActual } from '../marketing/analysis.service';
import { bdKpiMonthActual } from '../bd/reads';

/**
 * «الربط التلقائي بين المستهدفات والنتائج الفعلية للإدارات» [GOV §1.5; plan §8.3; DECISIONS §34 Q18]: the actual of a
 * target is read from the module that owns the measure, through that module's own function, for the target's period. Never
 * typed. When the measure has no source at the target's detail (a site, a classification the module cannot split by, a
 * quarter of an average), the answer is «لا يوجد مصدر للفعلي بهذا التفصيل» and nothing is computed.
 */
export interface Measure {
  code: string;
  nameAr: string;
  unit: TargetUnit;
  direction: 'higher' | 'lower';
  module: string;
  /** Money, weights and counts add up across months; averages and ratios do not. */
  cumulative: boolean;
  /** Can the actual be split by a service classification? (revenue; Sales also by material) */
  byService: boolean;
  /** Is there a reader for this measure at all? */
  sourced: boolean;
}

/** Finance's revenue: the one measure Governance needs that no module registers as a KPI. */
const FINANCE_MEASURES: Measure[] = [
  { code: 'finance.revenue', nameAr: 'الإيرادات المعتمدة قبل الضريبة', unit: 'halalas', direction: 'higher', module: 'finance', cumulative: true, byService: true, sourced: true },
];
const SOURCED_MODULES = new Set(['cs', 'procurement', 'it', 'sustainability', 'sales', 'marketing', 'business_development']);
const CUMULATIVE_UNITS = new Set<string>(['halalas', 'kg', 'count']);

export function measures(): Measure[] {
  const registered = listKpiDefinitions().map((d) => ({
    code: d.code,
    nameAr: d.nameAr,
    unit: d.unit as TargetUnit,
    direction: d.direction,
    module: d.module,
    cumulative: CUMULATIVE_UNITS.has(d.unit),
    byService: d.module === 'sales',
    // GOV-a: a module that registered a month reader (Operations) is a source too.
    sourced: SOURCED_MODULES.has(d.module) || !!kpiReader(d.module),
  }));
  return [...FINANCE_MEASURES, ...registered.filter((m) => !FINANCE_MEASURES.some((f) => f.code === m.code))];
}
export function measureOf(code: string): Measure | undefined {
  return measures().find((m) => m.code === code);
}
/** The service types a revenue target may be classified by (SAL §5 — the same list Finance tags invoices with). */
export function serviceClassifications() {
  return Object.entries(SALES_SERVICE_TYPE_AR).map(([ref, labelAr]) => ({ ref, labelAr }));
}

export type ActualResult = { actual: number | null; source: 'module' | 'none'; noteAr?: string };
const NONE: ActualResult = { actual: null, source: 'none', noteAr: 'لا يوجد مصدر للفعلي بهذا التفصيل' };

/** A request with no department scope, for reading the whole association in a job (no user behind it). */
export function systemReader(): AuthedRequest {
  return { auth: { user: { _id: '000000000000000000000000', roles: [] }, roleCodes: [], ip: '', userAgent: 'governance-job', requestId: 'governance-job' } } as unknown as AuthedRequest;
}

async function monthly(m: Measure, month: string): Promise<number | null> {
  if (m.module === 'cs') return ((await csActuals(month)) as Record<string, { actual: number | null }>)[m.code]?.actual ?? null;
  if (m.module === 'procurement') return ((await prcActuals(month)) as Record<string, { actual: number | null }>)[m.code]?.actual ?? null;
  if (m.module === 'it') return ((await itActuals(month)) as Record<string, { actual: number | null }>)[m.code]?.actual ?? null;
  // bd-b6 (port P1): Business Development's KPIs [BD §6], computed by BD; «نسبة تحسن أداء الإدارات» is read from this very store
  // on BD's own screen only (reading it here would read the store from inside the store).
  if (m.module === 'business_development') return m.code === 'bd.dept_improvement' ? null : bdKpiMonthActual(m.code, month);
  const reader = kpiReader(m.module);
  if (reader) return (await reader(month))[m.code]?.actual ?? null;
  if (m.module === 'sustainability') {
    // The card shows «المواد المحولة عن المرادم» in tons; the measure (and its target) is kept in kilograms (g6).
    const actual = (await susCards(month)).find((c) => c.code === m.code)?.actual ?? null;
    return actual === null ? null : toStored(actual, kpiFactor(m.code));
  }
  return null;
}

type Cell = {
  measure: string;
  period: string;
  siteId?: unknown;
  classification?: { kind?: string | null; ref?: string | null } | null;
  scope?: { userId?: unknown; campaignId?: unknown; platform?: unknown } | null;
};
const NOT_STARTED: ActualResult = { actual: null, source: 'module', noteAr: 'الفترة لم تبدأ بعد' };
const MONTHLY_ONLY: ActualResult = { ...NONE, noteAr: 'هذا المؤشر يُقرأ شهريًا: لا يوجد مصدر للفعلي بهذا التفصيل' };
const str = (v: unknown) => (v == null || v === '' ? undefined : String(v));

/** Adds the months read so far; `null` when the module has no figure for any of them. */
async function overMonths(t: Cell, now: Date, cumulative: boolean, read: (month: string) => Promise<number | null>): Promise<ActualResult> {
  const months = targetMonths(t.period).filter((mm) => targetPeriodBounds(mm).from <= now);
  if (months.length > 1 && !cumulative) return MONTHLY_ONLY;
  const values = await Promise.all(months.map(read));
  if (values.every((v) => v === null)) return { actual: null, source: 'module' };
  return { actual: values.reduce<number>((a, v) => a + (v ?? 0), 0), source: 'module' };
}

/**
 * The actual of a target cell, read live; the current period runs to now. A module's own cell (g6, answer a) is read through
 * that module's own calculation — Sales by rep, service or material; Marketing by project, campaign and platform — so
 * Governance and the module show the same figure for the same record.
 */
export async function actualOf(req: AuthedRequest, t: Cell, now = new Date()): Promise<ActualResult> {
  // No module splits its actuals by operating site yet.
  if (t.siteId) return NONE;
  const kind = t.classification?.kind ?? null;
  const { from, to } = targetPeriodBounds(t.period);
  if (t.measure.startsWith('mkt.')) {
    if (kind && kind !== 'project') return NONE;
    if (from > now) return NOT_STARTED;
    const registered = measureOf(t.measure);
    return overMonths(t, now, registered?.cumulative ?? false, (month) =>
      marketingCellActual({ period: month, metricCode: t.measure.slice(4), projectId: kind === 'project' ? str(t.classification?.ref) : undefined, campaignId: str(t.scope?.campaignId), platform: str(t.scope?.platform) }, now),
    );
  }
  const m = measureOf(t.measure);
  if (!m || !m.sourced) return NONE;
  if (t.scope?.userId && m.module !== 'sales') return NONE;
  if (kind && !((kind === 'service' && m.byService) || (kind === 'material' && m.module === 'sales'))) return NONE;
  if (from > now) return NOT_STARTED;
  if (m.module === 'sales') {
    const userId = str(t.scope?.userId);
    const cell = { scope: userId ? 'user' : 'department', userId, dimension: kind ?? 'none', dimensionKey: kind ? (t.classification?.ref ?? null) : null, metric: m.code === 'sales.tons_sold' ? 'quantity' : 'revenue' };
    return overMonths(t, now, true, (month) => salesCellActual(req, { ...cell, period: month }));
  }
  if (m.code === 'finance.revenue') {
    const last = new Date(Math.min(to.getTime(), now.getTime()) - 1);
    const actual = await approvedRevenueHalalas(riyadhDate(from), riyadhDate(last), kind === 'service' ? (t.classification?.ref ?? undefined) : undefined);
    return { actual, source: 'module' };
  }
  return overMonths(t, now, m.cumulative, (month) => monthly(m, month));
}
