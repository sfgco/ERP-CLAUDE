import { BD_KPIS, targetPeriodAr, type BdKpiCode, type KpiDayRange } from '@eayni/shared';
import { compareKpi, freshness, previousWindow } from '../../core/kpi/compare';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { getSetting } from '../../core/settings/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { dashboardPeriod } from '../governance/dashboards.service';
import { originLeads } from '../crm/service';
import { approvedRevenueOfCustomers } from '../finance/reads';
import { requireReader } from './access';
import { BdGrowth, BdImprovement, BdPlan, BdProject, BdRecommendation, BdRisk } from './model';
import { averageAchievementBp, previousPeriods } from './dashboard';
import { listBdTargets } from './targets';

/**
 * BD's nine KPIs [BD §6; plan §14; DECISIONS §35 Q31, Q34, Q35]: each computed from BD's own registers or read from the
 * owning module (Finance for revenue, the one target store for the departments' achievement). No target is shipped: the
 * targets live in the one store under these codes and stay empty until the owner sets them. Only Finance-confirmed savings
 * count (Q31); unconfirmed estimates are shown apart.
 */
type Range = { period: string; from: string; to: string; fromAt: Date; toAt: Date };
const range = (period: string): Range => {
  const p = dashboardPeriod(period);
  return { period: p.period, from: p.from, to: p.to, fromAt: new Date(`${p.from}T00:00:00+03:00`), toAt: new Date(`${p.to}T23:59:59.999+03:00`) };
};
/** A run of Riyadh days inside a period — the window a KPI is compared over [DECISIONS §45 Q1]. */
const rangeOfDays = (period: string, d: KpiDayRange): Range => ({ period, from: d.from, to: d.to, fromAt: new Date(`${d.from}T00:00:00+03:00`), toAt: new Date(`${d.to}T23:59:59.999+03:00`) });
const ratio = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 10_000) : null);
const during = (r: Range) => ({ $gte: r.fromAt, $lte: r.toAt });
const addMonths = (day: string, months: number) => {
  const d = new Date(`${day}T12:00:00+03:00`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return riyadhDate(d);
};

export type KpiValue = { actual: number | null; detail?: Record<string, number | null> };

const COMPUTE: Record<BdKpiCode, (r: Range, req?: AuthedRequest) => Promise<KpiValue>> = {
  // The approved plans of the period's year: weight of activities done ÷ weight of activities due by the period's end.
  'bd.plan_execution': async (r) => {
    const plans = await BdPlan.find({ deletedAt: null, year: Number(r.from.slice(0, 4)), state: { $in: ['approved', 'running', 'closed'] } }).select('activities').lean();
    let due = 0;
    let done = 0;
    for (const p of plans)
      for (const a of p.activities ?? []) {
        if (a.state === 'cancelled' || a.endDate > r.to) continue;
        due += a.weight ?? 1;
        if (a.state === 'done') done += a.weight ?? 1;
      }
    return { actual: ratio(done, due), detail: { dueWeight: due, doneWeight: done } };
  },
  // Development projects due in the period (a project completed early counts in its completion period): completed ÷ all.
  'bd.project_execution': async (r) => {
    const rows = await BdProject.find({ deletedAt: null, $or: [{ completedAt: during(r) }, { completedAt: null, endDate: { $gte: r.from, $lte: r.to } }] }).select('state completedAt endDate').lean();
    const counted = rows.filter((p) => (p.completedAt ? true : p.endDate >= r.from && p.endDate <= r.to));
    const completed = counted.filter((p) => p.state === 'completed').length;
    return { actual: ratio(completed, counted.length), detail: { projects: counted.length, completed } };
  },
  // Finance's approved revenue before VAT from customers that came from BD's hand-overs to Sales (Q34).
  'bd.new_revenue': async (r) => {
    const handed = await BdGrowth.find({ deletedAt: null, 'handover.to': 'sales' }).select('_id').lean();
    const leads = (await originLeads('bd_growth', handed.map((g) => g._id))).filter((l) => l.customerId);
    const months = await getSetting('bd.kpi.newRevenueMonths');
    const rows = leads.map((l) => {
      const since = l.registeredAt ? riyadhDate(new Date(l.registeredAt)) : r.from;
      const fromDay = since > r.from ? since : r.from;
      const until = months === null ? r.to : addMonths(since, months);
      return { customerId: l.customerId as string, fromDay, toDay: until < r.to ? until : r.to };
    });
    return { actual: rows.length ? await approvedRevenueOfCustomers(rows) : 0, detail: { customers: rows.length } };
  },
  // Savings on opportunities implemented in the period, confirmed by Finance; pending estimates apart (Q31).
  'bd.savings': async (r) => {
    const rows = await BdImprovement.find({ deletedAt: null, state: 'implemented', implementedAt: during(r), savingConfirmation: { $ne: null } }).select('savingEstimateHalalas savingConfirmation').lean();
    const confirmed = rows.filter((x) => x.savingConfirmation?.state === 'confirmed').reduce((a, x) => a + (x.savingConfirmation?.confirmedHalalas ?? 0), 0);
    const pending = rows.filter((x) => x.savingConfirmation?.state === 'pending').reduce((a, x) => a + (x.savingEstimateHalalas ?? 0), 0);
    return { actual: confirmed, detail: { pendingHalalas: pending } };
  },
  // The average of (before − after) ÷ before over «تحسين إجراء» opportunities implemented in the period.
  'bd.duration_reduction': async (r) => {
    const rows = await BdImprovement.find({ deletedAt: null, kind: 'process', state: 'implemented', implementedAt: during(r), durationBeforeDays: { $gt: 0 }, durationAfterDays: { $ne: null } }).select('durationBeforeDays durationAfterDays').lean();
    if (!rows.length) return { actual: null, detail: { measured: 0 } };
    const sum = rows.reduce((a, x) => a + ((x.durationBeforeDays as number) - (x.durationAfterDays as number)) / (x.durationBeforeDays as number), 0);
    return { actual: Math.round((sum / rows.length) * 10_000), detail: { measured: rows.length } };
  },
  'bd.challenges_treated': async (r) => ({ actual: await BdRisk.countDocuments({ deletedAt: null, treatedAt: during(r) }) }),
  // Recommendations approved with a due date in the period: «منفذة» ÷ all of them (cancelled ones left out).
  'bd.recommendations_execution': async (r) => {
    const rows = await BdRecommendation.find({ deletedAt: null, approvedAt: { $ne: null }, state: { $ne: 'cancelled' }, dueDate: { $gte: r.from, $lte: r.to } }).select('state').lean();
    const done = rows.filter((x) => x.state === 'implemented').length;
    return { actual: ratio(done, rows.length), detail: { approved: rows.length, implemented: done } };
  },
  'bd.new_services': async (r) => ({ actual: await BdImprovement.countDocuments({ deletedAt: null, kind: 'new_service', state: 'implemented', implementedAt: during(r) }) }),
  // The departments' average achievement in the period minus the same period a year before (or the previous one) — Q35.
  'bd.dept_improvement': async (r, req) => {
    if (!req) return { actual: null };
    const avg = async (period: string) => averageAchievementBp((await listBdTargets(req, { period, page: 1, limit: 1000, mine: false } as never)).items.filter((t: { measure?: string }) => !String(t.measure ?? '').startsWith('bd.')));
    const now = await avg(r.period);
    const yearAgo = /^\d{4}$/.test(r.period) ? String(Number(r.period) - 1) : `${Number(r.period.slice(0, 4)) - 1}${r.period.slice(4)}`;
    let before = await avg(yearAgo);
    if (before === null) before = await avg(previousPeriods(r.period, 1)[0]);
    return { actual: now === null || before === null ? null : now - before, detail: { currentBp: now, previousBp: before } };
  },
};

/** One KPI for one period — read by the target store's actuals (Governance) without a user; the store-based one needs a reader. */
export async function bdKpiActual(code: string, period: string, req?: AuthedRequest): Promise<number | null> {
  const fn = COMPUTE[code as BdKpiCode];
  if (!fn) return null;
  return (await fn(range(period), req)).actual;
}

/**
 * «نسبة تحسن أداء الإدارات» is itself a change between periods of the target store (Q35), read against targets: no
 * comparison of its own and no «لقطة حالية» — as the target cards (DECISIONS §45 «I3 built»).
 */
const AGAINST_TARGETS: readonly BdKpiCode[] = ['bd.dept_improvement'];

/**
 * The KPIs over a run of Riyadh days, computed by the same functions as «مؤشرات الأداء» and its comparison — a week for
 * «الملخص الأسبوعي» [DECISIONS §45 «I9 built — part 3b»]. «نسبة تحسن أداء الإدارات» is read against the targets of a whole
 * period (Q35) and has no week: it is left out.
 */
export async function bdKpisBetween(days: KpiDayRange): Promise<{ code: BdKpiCode; nameAr: string; unit: (typeof BD_KPIS)[number]['unit']; direction: 'higher' | 'lower'; actual: number | null }[]> {
  const r = rangeOfDays(days.to.slice(0, 7), days);
  const out = [];
  for (const k of BD_KPIS) {
    if (AGAINST_TARGETS.includes(k.code)) continue;
    out.push({ code: k.code, nameAr: k.nameAr, unit: k.unit, direction: k.direction, actual: (await COMPUTE[k.code](r)).actual });
  }
  return out;
}

/**
 * «مؤشرات الأداء» [BD §6]: the nine KPIs of a period, for BD and the executive (Q36). Each one is compared with the same
 * days of the period before (DECISIONS §45 Q1): a month, a quarter or a year back, cut at today while it runs, computed
 * by the same function; the colour is BD_KPIS' declared direction (Q20), rates in points.
 */
export async function bdKpis(req: AuthedRequest, q: { period?: string | null }) {
  requireReader(req, 'مؤشرات أداء تطوير الأعمال');
  const now = new Date();
  const r = range(q.period ?? riyadhDate(now).slice(0, 7));
  const cmp = previousWindow(r.from, r.to, now);
  const items = [];
  for (const k of BD_KPIS) {
    const shown = await COMPUTE[k.code](r, req);
    let compare = null;
    if (cmp && !AGAINST_TARGETS.includes(k.code)) {
      const current = cmp.current.to !== r.to ? await COMPUTE[k.code](rangeOfDays(r.period, cmp.current), req) : shown;
      const previous = await COMPUTE[k.code](rangeOfDays(r.period, cmp.previous), req);
      compare = compareKpi(current.actual, previous.actual, { direction: k.direction, unit: k.unit });
    }
    items.push({ code: k.code, nameAr: k.nameAr, unit: k.unit, direction: k.direction, ...shown, ...(AGAINST_TARGETS.includes(k.code) ? {} : { compare }) });
  }
  await recordAudit(actorFrom(req), { action: 'view', resource: 'bd.kpi', meta: { period: r.period } });
  return { period: r.period, periodAr: targetPeriodAr(r.period), from: r.from, to: r.to, ...freshness(cmp, now), items };
}
