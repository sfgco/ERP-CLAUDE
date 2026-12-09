import { SALES_SERVICE_TYPE_AR, type TargetUnit } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { listKpiDefinitions } from '../../core/kpi/registry';
import { targetMonths, targetPeriodBounds } from '../../core/targets/service';
import { kpiFactor, toStored } from '../../core/targets/modules';
import { riyadhDate } from '../../core/dates/businessDays';
import { revenueFacts } from '../finance/invoices.service';
import { kpiActuals as csActuals } from '../cs/kpi.service';
import { kpiActuals as prcActuals } from '../procurement/dashboard.service';
import { kpiActuals as itActuals } from '../it/dashboard.service';
import { kpiCards as susCards } from '../sustainability/impact.service';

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
  /** Can the actual be split by a classification of this kind? (only revenue by service today) */
  byService: boolean;
  /** Is there a reader for this measure at all? */
  sourced: boolean;
}

/** Finance's revenue: the one measure Governance needs that no module registers as a KPI. */
const FINANCE_MEASURES: Measure[] = [
  { code: 'finance.revenue', nameAr: 'الإيرادات المعتمدة قبل الضريبة', unit: 'halalas', direction: 'higher', module: 'finance', cumulative: true, byService: true, sourced: true },
];
const SOURCED_MODULES = new Set(['cs', 'procurement', 'it', 'sustainability']);
const CUMULATIVE_UNITS = new Set<string>(['halalas', 'kg', 'count']);

export function measures(): Measure[] {
  const registered = listKpiDefinitions().map((d) => ({
    code: d.code,
    nameAr: d.nameAr,
    unit: d.unit as TargetUnit,
    direction: d.direction,
    module: d.module,
    cumulative: CUMULATIVE_UNITS.has(d.unit),
    byService: d.code === 'sales.revenue',
    sourced: SOURCED_MODULES.has(d.module) || d.code === 'sales.revenue',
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
  if (m.module === 'sustainability') {
    // The card shows «المواد المحولة عن المرادم» in tons; the measure (and its target) is kept in kilograms (g6).
    const actual = (await susCards(month)).find((c) => c.code === m.code)?.actual ?? null;
    return actual === null ? null : toStored(actual, kpiFactor(m.code));
  }
  return null;
}

/** The actual of a target cell, read live; the current period runs to now. */
export async function actualOf(
  req: AuthedRequest,
  t: { measure: string; period: string; siteId?: unknown; classification?: { kind?: string | null; ref?: string | null } | null; scope?: { userId?: unknown } | null },
  now = new Date(),
): Promise<ActualResult> {
  const m = measureOf(t.measure);
  if (!m || !m.sourced) return NONE;
  // No module splits its actuals by operating site yet, nor by a single employee through this door.
  if (t.siteId || t.scope?.userId) return NONE;
  const kind = t.classification?.kind ?? null;
  if (kind && !(kind === 'service' && m.byService)) return NONE;
  const { from } = targetPeriodBounds(t.period);
  if (from > now) return { actual: null, source: 'module', noteAr: 'الفترة لم تبدأ بعد' };
  if (m.code === 'finance.revenue' || m.code === 'sales.revenue') {
    const { to } = targetPeriodBounds(t.period);
    const last = new Date(Math.min(to.getTime(), now.getTime()) - 1);
    const facts = await revenueFacts(req, { scope: 'all', departmentIds: [] }, { issuedFrom: riyadhDate(from), issuedTo: riyadhDate(last), serviceType: kind === 'service' ? (t.classification?.ref ?? undefined) : undefined });
    return { actual: facts.revenueHalalas, source: 'module' };
  }
  const months = targetMonths(t.period).filter((mm) => targetPeriodBounds(mm).from <= now);
  if (months.length > 1 && !m.cumulative) return { ...NONE, noteAr: 'هذا المؤشر يُقرأ شهريًا: لا يوجد مصدر للفعلي بهذا التفصيل' };
  const values = await Promise.all(months.map((mm) => monthly(m, mm)));
  if (values.every((v) => v === null)) return { actual: null, source: 'module' };
  return { actual: values.reduce<number>((a, v) => a + (v ?? 0), 0), source: 'module' };
}
