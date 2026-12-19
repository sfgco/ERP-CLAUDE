import { targetPeriodAr, type TargetStatus } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { Department } from '../../core/org/model';
import { freshness } from '../../core/kpi/compare';
import { dashboardPeriod, previousPeriodOf, type Card } from '../governance/dashboards.service';
import * as ports from '../governance/ports';
import { requireReader } from './access';
import { listBdTargets } from './targets';
import { refuse } from './errors';

/**
 * «لوحة الأداء — أداء جميع الإدارات» [BD §1.2, §1.7; plan §12; port P3] and «التحليل والتقارير — تحليل نتائج الإدارات»
 * [BD §1.7; plan §12.2]. The financial, administrative and operational figures are Governance's read ports, as they are —
 * the same figures Governance's dashboard shows, read through the owning modules' read functions; BD adds profitability,
 * the targets by status per department and its own work. Every card opens the BD list or the door's report behind it.
 * BD and the executive read it (Q36).
 */
export type BdCard = Card & { unit: Card['unit'] | 'percent' };
const card = (key: string, value: number | null, unit: BdCard['unit'], link: string | null, tone?: Card['tone']): BdCard => ({ key, value, unit, link, ...(tone ? { tone } : {}) });
const sum = (m: Map<string, number>) => [...m.values()].reduce((s, n) => s + n, 0);
const report = (code: string, resource: string) => `/bd/departments/${code}?report=${encodeURIComponent(resource)}`;

/** BD's own work on the dashboard: each slice registers its cards (projects, plans, recommendations, risks, alerts, KPIs). */
type WorkSource = (period: { period: string; from: string; to: string }, now: Date) => Promise<BdCard[]>;
const workSources: WorkSource[] = [];
export function registerBdWorkCards(fn: WorkSource): void {
  workSources.push(fn);
}

/** Margin of approved revenue over approved expenses, in basis points; null without revenue. */
export const marginBp = (revenue: number, expenses: number) => (revenue > 0 ? Math.round(((revenue - expenses) / revenue) * 10_000) : null);

export async function bdDashboard(req: AuthedRequest, q: { period?: string }) {
  requireReader(req, 'لوحة الأداء');
  const now = new Date();
  const p = dashboardPeriod(q.period, now);
  const [fin, heads, hr, tickets, core, ops, targets] = await Promise.all([
    ports.financeFacts(p.from, p.to, now),
    ports.headcountByDepartment(),
    ports.hrRequestFacts(now),
    ports.ticketFacts(now),
    ports.coreTaskFacts(now),
    ports.operationalFacts(p.from, p.to, p.period, now),
    listBdTargets(req, { period: p.period, page: 1, limit: 1000, mine: false } as never),
  ]);
  const work = (await Promise.all(workSources.map((fn) => fn(p, now)))).flat();
  const profit = fin.revenueHalalas - fin.expensesApprovedHalalas;
  const margin = marginBp(fin.revenueHalalas, fin.expensesApprovedHalalas);
  // The previous period (DECISIONS §45 Q1): Governance's figures through the same ports, and BD's profit and margin derived
  // from them the same way; the margin is a rate and changes in points (Q20). BD's own work counts «الآن».
  const { window, mark } = await previousPeriodOf(p, now, {
    keys: ['profit', 'marginBp'],
    derive: (f) => ({
      profit: f.revenue === null || f.expensesApproved === null ? null : f.revenue - f.expensesApproved,
      marginBp: f.revenue === null || f.expensesApproved === null ? null : marginBp(f.revenue, f.expensesApproved),
    }),
  });
  await recordAudit(actorFrom(req), { action: 'view', resource: 'bd.dashboard', meta: { period: p.period } });
  const tp = encodeURIComponent(p.period);
  const counts = targets.counts as Record<string, number>;
  return {
    ...p,
    ...freshness(window, now),
    financial: mark([
      card('revenue', fin.revenueHalalas, 'halalas', report('finance', 'fin.report.revenue')),
      card('expensesApproved', fin.expensesApprovedHalalas, 'halalas', report('finance', 'fin.report.expenses')),
      card('expensesPaid', fin.expensesPaidHalalas, 'halalas', report('finance', 'fin.report.expenses')),
      card('profit', profit, 'halalas', report('finance', 'fin.report.monthly'), profit < 0 ? 'red' : undefined),
      card('marginBp', margin, 'bp', report('finance', 'fin.report.monthly'), margin !== null && margin < 0 ? 'red' : undefined),
      card('receivable', fin.receivableHalalas, 'halalas', report('finance', 'fin.report.revenue')),
      card('payable', fin.payableHalalas, 'halalas', report('finance', 'fin.report.expenses')),
    ]),
    administrative: mark([
      card('headcount', sum(heads), 'count', '/bd/employees'),
      card('hrRequestsOpen', sum(hr.open), 'count', '/bd/departments/hr'),
      card('hrRequestsLate', sum(hr.late), 'count', '/bd/departments/hr', sum(hr.late) ? 'red' : undefined),
      card('ticketsOpen', sum(tickets.open), 'count', '/bd/departments'),
      card('ticketsLate', sum(tickets.late), 'count', '/bd/departments', sum(tickets.late) ? 'red' : undefined),
      card('tasksOpen', sum(core.open), 'count', '/bd/departments'),
      card('tasksLate', sum(core.late), 'count', '/bd/departments', sum(core.late) ? 'red' : undefined),
    ]),
    operational: mark([
      card('opsIncoming', ops.ops.incoming, 'count', report('ops', 'ops.report.requests')),
      card('opsLate', ops.ops.late, 'count', report('ops', 'ops.report.delays'), ops.ops.late ? 'red' : undefined),
      card('opsCompleted', ops.ops.completed, 'count', report('ops', 'ops.report.requests')),
      card('visitsScheduled', ops.ops.visitsScheduled, 'count', report('ops', 'ops.report.visits')),
      card('visitsDone', ops.ops.visitsDone, 'count', report('ops', 'ops.report.visits')),
      card('weightKg', ops.ops.weightKg, 'kg', report('ops', 'ops.report.weights')),
      card('csReceived', ops.cs.received, 'count', report('cs', 'cs.report.conversations')),
      card('csResponse', ops.cs.responseTime, 'hours', report('cs', 'cs.report.response_times')),
      card('prcReceived', ops.procurement.received, 'count', report('procurement', 'procurement.report.requests')),
      card('itProjectsLate', ops.projects.itLate, 'count', report('it', 'it.report.projects'), ops.projects.itLate ? 'red' : undefined),
      card('mktProjectsLate', ops.projects.mktLate, 'count', '/bd/departments/marketing', ops.projects.mktLate ? 'red' : undefined),
    ]),
    targets: (['below', 'achieved', 'exceeded', 'no_data', 'no_source'] as const).map((s) => card(`target_${s}`, counts[s] ?? 0, 'count', `/bd/targets?period=${tp}&status=${s}`, s === 'below' && counts[s] ? 'red' : undefined)),
    work: mark(work),
  };
}

// ---- «التحليل والتقارير — تحليل نتائج الإدارات» [BD §1.7; plan §12.2] -------------------------------------------------
type Row = Awaited<ReturnType<typeof listBdTargets>>['items'][number];
interface DeptResult {
  departmentId: string;
  departmentNameAr: string;
  targets: number;
  below: number;
  achieved: number;
  exceeded: number;
  noActual: number;
  /** The average achievement of the targets with an actual, in basis points (10000 = 100%). */
  achievementBp: number | null;
  /** What is missing to the minimum on money targets (halalas). */
  moneyGap: number;
}
export function resultsByDepartment(rows: Row[]): DeptResult[] {
  const by = new Map<string, DeptResult & { sumBp: number; nBp: number }>();
  for (const t of rows) {
    const id = t.departmentId ?? t.departmentNameAr;
    const r = by.get(id) ?? { departmentId: id, departmentNameAr: t.departmentNameAr, targets: 0, below: 0, achieved: 0, exceeded: 0, noActual: 0, achievementBp: null, moneyGap: 0, sumBp: 0, nBp: 0 };
    r.targets += 1;
    const s = t.status as TargetStatus;
    if (s === 'below') r.below += 1;
    else if (s === 'achieved') r.achieved += 1;
    else if (s === 'exceeded') r.exceeded += 1;
    else r.noActual += 1;
    if (t.achievementBp !== null && t.achievementBp !== undefined) {
      r.sumBp += t.achievementBp;
      r.nBp += 1;
    }
    if (t.unit === 'halalas' && t.gap) r.moneyGap += t.gap;
    by.set(id, r);
  }
  return [...by.values()]
    .map(({ sumBp, nBp, ...r }) => ({ ...r, achievementBp: nBp ? Math.round(sumBp / nBp) : null }))
    .sort((a, b) => a.departmentNameAr.localeCompare(b.departmentNameAr, 'ar'));
}
/** The average achievement of every target with an actual in a period (basis points) — §6 «نسبة تحسن أداء الإدارات» reads it. */
export const averageAchievementBp = (rows: Row[]) => {
  const v = rows.map((r) => r.achievementBp).filter((x): x is number => typeof x === 'number');
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
};

/** The periods before `period` of the same kind, oldest first (a month, a quarter or a year). */
export function previousPeriods(period: string, n: number): string[] {
  const out: string[] = [];
  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  for (let i = n; i >= 1; i--) {
    if (q) {
      const idx = Number(q[1]) * 4 + Number(q[2]) - 1 - i;
      out.push(`${Math.floor(idx / 4)}-Q${(idx % 4) + 1}`);
    } else if (m) {
      const idx = Number(m[1]) * 12 + Number(m[2]) - 1 - i;
      out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`);
    } else out.push(String(Number(period) - i));
  }
  return out;
}

export async function bdAnalysis(req: AuthedRequest, q: { period?: string; departmentId?: string }) {
  requireReader(req, 'التحليل والتقارير');
  const p = dashboardPeriod(q.period);
  if (q.departmentId && !(await Department.exists({ _id: q.departmentId, deletedAt: null }))) throw refuse([{ path: 'departmentId', message: 'الإدارة غير موجودة' }]);
  const list = async (period: string) => (await listBdTargets(req, { period, page: 1, limit: 1000, mine: false, ...(q.departmentId ? { departmentId: q.departmentId } : {}) } as never)).items;
  const rows = await list(p.period);
  // The trend over the last periods of the same kind: the average achievement of each one.
  const trend = await Promise.all(
    [...previousPeriods(p.period, 5), p.period].map(async (period) => ({ period, periodAr: targetPeriodAr(period), achievementBp: averageAchievementBp(period === p.period ? rows : await list(period)) })),
  );
  await recordAudit(actorFrom(req), { action: 'view', resource: 'bd.analysis', meta: { period: p.period, departmentId: q.departmentId ?? null } });
  return { ...p, departments: resultsByDepartment(rows), trend, targets: q.departmentId ? rows : [] };
}
