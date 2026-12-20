import { CS_KPIS, targetPeriodAr, type GovComplianceQuery, type TargetStatus, type GovDashboardQuery, type KpiComparison, type KpiComparisonWindow, type KpiDayRange } from '@eayni/shared';
import { compareKpi, freshness, previousWindow } from '../../core/kpi/compare';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { riyadhDate, riyadhDayRange } from '../../core/dates/businessDays';
import { targetPeriodBounds } from '../../core/targets/service';
import { Department } from '../../core/org/model';
import { User } from '../../core/auth/model';
import { GovNote, GovTask } from './model';
import { requireReader } from './access';
import { refuse } from './errors';
import { listGovTargets } from './targets.service';
import { unreadNotices } from './hub.service';
import * as ports from './ports';

/**
 * «لوحة الأداء المالي والإداري والتشغيلي» [GOV §1.2; plan §9.1] and «لوحة التزام الإدارات والموظفين» [GOV §1.3; plan
 * §9.2]. Governance and the executive read them (Q21). Each card carries the link of the Governance list behind it; the
 * numbers are computed with the same filters as those lists, so a card and its list always agree.
 */
export interface Card {
  key: string;
  value: number | null;
  unit: 'count' | 'halalas' | 'kg' | 'hours' | 'bp';
  link: string | null;
  tone?: 'red' | 'amber' | 'green' | 'slate';
  /** Against the same days of the period before (DECISIONS §45 Q1); a card that counts «الآن» has `snapshot` instead (Q2). */
  compare?: KpiComparison | null;
  snapshot?: true;
}
const card = (key: string, value: number | null, unit: Card['unit'], link: string | null, tone?: Card['tone']): Card => ({ key, value, unit, link, ...(tone ? { tone } : {}) });
const sum = (m: Map<string, number>) => [...m.values()].reduce((s, n) => s + n, 0);
const report = (code: string, resource: string) => `/governance/departments/${code}?report=${encodeURIComponent(resource)}`;

/** The period of a dashboard: a month, a quarter or a year; this month in Riyadh when empty. */
export function dashboardPeriod(period: string | undefined, now = new Date()) {
  const p = period ?? riyadhDate(now).slice(0, 7);
  const { from, to } = targetPeriodBounds(p);
  return { period: p, periodAr: targetPeriodAr(p), from: riyadhDate(from), to: riyadhDate(new Date(to.getTime() - 1)) };
}

/**
 * «نسبة تحقيق كل إدارة» [BD-r هـ, the reviewer's note of 2026-12-20; DECISIONS §35 «BD-r part 2»]: every active department
 * of the org structure with its targets of the period in the one store — the count by status, the average achievement of
 * the targets that have an actual (basis points, 10000 = 100%) and what money targets miss to their minimum. A department
 * with no target in the period is listed with `noTargets` («لا توجد مستهدفات»), never hidden. A target whose department is
 * not an active one of the org chart is still counted, under its own name, after them. Used by Governance's «لوحة متابعة
 * الأداء», Business Development's «لوحة الأداء» and its «التحليل والتقارير».
 */
export interface DepartmentAchievement {
  departmentId: string;
  departmentCode: string;
  departmentNameAr: string;
  targets: number;
  below: number;
  achieved: number;
  exceeded: number;
  noActual: number;
  achievementBp: number | null;
  moneyGap: number;
  noTargets: boolean;
}
export interface AchievementRow {
  departmentId: string | null;
  departmentCode?: string;
  departmentNameAr: string;
  status: string;
  achievementBp: number | null;
  gap: number | null;
  unit: string;
}
export async function activeDepartments(onlyId?: string) {
  const rows = await Department.find({ deletedAt: null, active: { $ne: false }, ...(onlyId ? { _id: onlyId } : {}) }).select('code nameAr').lean();
  return rows.map((d) => ({ _id: String(d._id), code: d.code ?? '', nameAr: d.nameAr }));
}
export function achievementByDepartment(rows: AchievementRow[], departments: { _id: string; code: string; nameAr: string }[]): DepartmentAchievement[] {
  const blank = (id: string, code: string, nameAr: string) => ({ departmentId: id, departmentCode: code, departmentNameAr: nameAr, targets: 0, below: 0, achieved: 0, exceeded: 0, noActual: 0, sumBp: 0, nBp: 0, moneyGap: 0 });
  const by = new Map(departments.map((d) => [d._id, blank(d._id, d.code, d.nameAr)]));
  const byCode = new Map(departments.map((d) => [d.code, d._id]));
  const extra = new Map<string, ReturnType<typeof blank>>();
  for (const t of rows) {
    const id = t.departmentId ?? (t.departmentCode ? byCode.get(t.departmentCode) : undefined);
    let r = id ? by.get(id) : undefined;
    if (!r) {
      const k = t.departmentId ?? t.departmentCode ?? t.departmentNameAr;
      r = extra.get(k) ?? extra.set(k, blank(k, t.departmentCode ?? '', t.departmentNameAr)).get(k)!;
    }
    r.targets += 1;
    const st = t.status as TargetStatus;
    if (st === 'below') r.below += 1;
    else if (st === 'achieved') r.achieved += 1;
    else if (st === 'exceeded') r.exceeded += 1;
    else r.noActual += 1;
    if (t.achievementBp !== null && t.achievementBp !== undefined) {
      r.sumBp += t.achievementBp;
      r.nBp += 1;
    }
    if (t.unit === 'halalas' && t.gap) r.moneyGap += t.gap;
  }
  const done = (list: ReturnType<typeof blank>[]) =>
    list
      .map(({ sumBp, nBp, ...r }) => ({ ...r, achievementBp: nBp ? Math.round(sumBp / nBp) : null, noTargets: r.targets === 0 }))
      .sort((a, b) => a.departmentNameAr.localeCompare(b.departmentNameAr, 'ar'));
  return [...done([...by.values()]), ...done([...extra.values()])];
}

/**
 * The figures of the boards that happened in a run of Riyadh days [GOV §1.2; BD §1.2] — Finance's revenue and expenses,
 * Operations' arrivals, completions, visits and kilograms, Customer Service's conversations and response time,
 * Procurement's arrivals — read through the same ports, with the same period kind, as the cards. What counts «الآن» on
 * those ports (open, late, receivable, payable) is not a period figure and is left out.
 */
export async function windowFigures(range: KpiDayRange, period: string, now: Date): Promise<Record<string, number | null>> {
  const [fin, ops] = await Promise.all([ports.financeFacts(range.from, range.to, now), ports.operationalFacts(range.from, range.to, period, now)]);
  return {
    revenue: fin.revenueHalalas,
    expensesApproved: fin.expensesApprovedHalalas,
    expensesPaid: fin.expensesPaidHalalas,
    opsIncoming: ops.ops.incoming,
    opsCompleted: ops.ops.completed,
    visitsScheduled: ops.ops.visitsScheduled,
    visitsDone: ops.ops.visitsDone,
    weightKg: ops.ops.weightKg,
    csReceived: ops.cs.received,
    csResponse: ops.cs.responseTime,
    prcReceived: ops.procurement.received,
  };
}
const PERIOD_KEYS = ['revenue', 'expensesApproved', 'expensesPaid', 'opsIncoming', 'opsCompleted', 'visitsScheduled', 'visitsDone', 'weightKg', 'csReceived', 'csResponse', 'prcReceived'];
/** The one declared direction among these cards: «متوسط وقت الاستجابة» reports CS §6.11's KPI (Q20); the rest are grey. */
const DIRECTION: Record<string, 'higher' | 'lower'> = { csResponse: CS_KPIS.find((k) => k.code === 'cs.response_time')!.direction };

/**
 * The previous period of a board [DECISIONS §45 Q1, Q2, Q20; INSIGHTS_PLAN §3.2]: the period cut at today against the same
 * calendar period before — a month, a quarter or a year back, cut at the same number of days — read with windowFigures.
 * `extra` adds figures derived from them (Business Development's profit and margin). `mark` gives each period card its
 * change and each card that counts «الآن» its «لقطة حالية»; the target cards are read against a target and get neither.
 */
export async function previousPeriodOf(
  p: { period: string; from: string; to: string },
  now: Date,
  extra: { keys: string[]; derive: (f: Record<string, number | null>) => Record<string, number | null> } = { keys: [], derive: () => ({}) },
): Promise<{ window: KpiComparisonWindow | null; mark: <C extends Card>(cards: C[]) => C[] }> {
  const window = previousWindow(p.from, p.to, now);
  const read = async (range: KpiDayRange) => {
    const f = await windowFigures(range, p.period, now);
    return { ...f, ...extra.derive(f) };
  };
  const [cur, prev] = window ? await Promise.all([read(window.current), read(window.previous)]) : [null, null];
  const keys = new Set([...PERIOD_KEYS, ...extra.keys]);
  const mark = <C extends Card>(cards: C[]): C[] =>
    cards.map((c) =>
      keys.has(c.key)
        ? { ...c, compare: cur && prev ? compareKpi(cur[c.key], prev[c.key], { unit: c.unit, direction: DIRECTION[c.key] }) : null }
        : { ...c, snapshot: true as const },
    );
  return { window, mark };
}

export async function performanceDashboard(req: AuthedRequest, q: GovDashboardQuery) {
  requireReader(req, 'لوحة متابعة الأداء');
  const now = new Date();
  const today = riyadhDate(now);
  const p = dashboardPeriod(q.period, now);
  const [fin, heads, hr, tickets, core, ops, govNew, govProgress, govLate, govDone, actionsLate, notesOpen, targets] = await Promise.all([
    ports.financeFacts(p.from, p.to, now),
    ports.headcountByDepartment(),
    ports.hrRequestFacts(now),
    ports.ticketFacts(now),
    ports.coreTaskFacts(now),
    ports.operationalFacts(p.from, p.to, p.period, now),
    // The same filters as «متابعة المهام» (tasks.service statusFilter), so a card and its list agree.
    GovTask.countDocuments({ stage: 'new', dueDate: { $gte: today } }),
    GovTask.countDocuments({ stage: 'in_progress', dueDate: { $gte: today } }),
    GovTask.countDocuments({ stage: { $ne: 'completed' }, dueDate: { $lt: today } }),
    GovTask.countDocuments({ stage: 'completed' }),
    lateActionCount(today),
    GovNote.countDocuments({ state: 'open' }),
    listGovTargets(req, { period: p.period, page: 1, limit: 1000, mine: false } as never),
  ]);
  const [depts, active] = await Promise.all([Department.find({ deletedAt: null }).select('code nameAr').sort({ nameAr: 1 }).lean(), activeDepartments()]);
  // The previous period (DECISIONS §45 Q1): the same days of the period before, through the same ports.
  const { window, mark } = await previousPeriodOf(p, now);
  await recordAudit(actorFrom(req), { action: 'view', resource: 'governance.dashboard', meta: { period: p.period } });
  const tp = encodeURIComponent(p.period);
  return {
    ...p,
    ...freshness(window, now),
    financial: mark([
      card('revenue', fin.revenueHalalas, 'halalas', report('finance', 'fin.report.revenue')),
      card('expensesApproved', fin.expensesApprovedHalalas, 'halalas', report('finance', 'fin.report.expenses')),
      card('expensesPaid', fin.expensesPaidHalalas, 'halalas', report('finance', 'fin.report.payments')),
      card('receivable', fin.receivableHalalas, 'halalas', report('finance', 'fin.report.ageing')),
      card('payable', fin.payableHalalas, 'halalas', report('finance', 'fin.report.outgoing')),
      card('payableOverdue', fin.payableOverdueHalalas, 'halalas', report('finance', 'fin.report.outgoing'), fin.payableOverdueHalalas ? 'red' : undefined),
    ]),
    administrative: mark([
      card('headcount', sum(heads), 'count', '/governance/employees'),
      card('hrRequestsOpen', sum(hr.open), 'count', report('hr', 'hr.requests')),
      card('hrRequestsLate', sum(hr.late), 'count', report('hr', 'hr.requests'), sum(hr.late) ? 'red' : undefined),
      card('ticketsOpen', sum(tickets.open), 'count', '/governance/compliance'),
      card('ticketsLate', sum(tickets.late), 'count', '/governance/compliance', sum(tickets.late) ? 'red' : undefined),
      card('tasksOpen', sum(core.open), 'count', '/governance/compliance'),
      card('tasksLate', sum(core.late), 'count', '/governance/compliance', sum(core.late) ? 'red' : undefined),
    ]),
    operational: mark([
      card('opsIncoming', ops.ops.incoming, 'count', report('ops', 'ops.report.requests')),
      card('opsOpen', ops.ops.open, 'count', report('ops', 'ops.report.requests')),
      card('opsLate', ops.ops.late, 'count', report('ops', 'ops.report.delays'), ops.ops.late ? 'red' : undefined),
      card('opsCompleted', ops.ops.completed, 'count', report('ops', 'ops.report.requests')),
      card('visitsScheduled', ops.ops.visitsScheduled, 'count', report('ops', 'ops.report.visits')),
      card('visitsDone', ops.ops.visitsDone, 'count', report('ops', 'ops.report.visits')),
      card('weightKg', ops.ops.weightKg, 'kg', report('ops', 'ops.report.weights')),
      card('csReceived', ops.cs.received, 'count', report('cs', 'cs.report.conversations')),
      card('csOpen', ops.cs.open, 'count', report('cs', 'cs.report.conversations')),
      card('csResponse', ops.cs.responseTime, 'hours', report('cs', 'cs.report.response_times')),
      card('prcReceived', ops.procurement.received, 'count', report('procurement', 'procurement.report.requests')),
      card('prcOpen', ops.procurement.open, 'count', report('procurement', 'procurement.report.requests')),
      card('itProjectsLate', ops.projects.itLate, 'count', report('it', 'it.report.projects'), ops.projects.itLate ? 'red' : undefined),
      card('mktProjectsLate', ops.projects.mktLate, 'count', report('marketing', 'marketing.projects'), ops.projects.mktLate ? 'red' : undefined),
    ]),
    governance: mark([
      card('govTasksNew', govNew, 'count', '/governance/tasks?status=new'),
      card('govTasksInProgress', govProgress, 'count', '/governance/tasks?status=in_progress'),
      card('govTasksLate', govLate, 'count', '/governance/tasks?status=late', govLate ? 'red' : undefined),
      card('govTasksCompleted', govDone, 'count', '/governance/tasks?status=completed'),
      card('notesOpen', notesOpen, 'count', '/governance/notes?state=open'),
      card('actionsLate', actionsLate, 'count', '/governance/log?type=action&late=true', actionsLate ? 'red' : undefined),
    ]),
    targets: (['below', 'achieved', 'exceeded', 'no_data', 'no_source'] as const).map((s) => card(`target_${s}`, (targets.counts as Record<string, number>)[s] ?? 0, 'count', `/governance/targets?period=${tp}&status=${s}`, s === 'below' && (targets.counts as Record<string, number>)[s] ? 'red' : undefined)),
    // BD-r هـ: every department with its achievement in the period; «لا توجد مستهدفات» rather than hidden.
    departments: achievementByDepartment(targets.items, active),
    headcountByDepartment: depts.map((d) => ({ code: d.code, nameAr: d.nameAr, headcount: heads.get(String(d._id)) ?? 0 })).filter((d) => d.headcount > 0),
  };
}

/** Corrective actions not closed and past their deadline (the same rule as the note's page and the log). */
async function lateActionCount(today: string): Promise<number> {
  const [r] = await GovNote.aggregate<{ n: number }>([{ $unwind: '$actions' }, { $match: { 'actions.state': { $ne: 'closed' }, 'actions.deadline': { $lt: today } } }, { $count: 'n' }]);
  return r?.n ?? 0;
}

/**
 * «لوحة التزام الإدارات والموظفين» [GOV §1.3; plan §9.2]: per department — its headcount, the platform's and Governance's
 * tasks not done (open, and of them late) and done in the period, late corrective actions, open notes, unread notices,
 * late tickets and the count of warnings delivered. No attendance: Governance does not read it (GOV-r (b), the reviewer's
 * note of 2026-12-20). The per-employee view of a department is `/governance/employees` (hub.service); «لوحة تحكم الفريق»
 * of a Governance member reads both (GOV-r (a)).
 */
export async function complianceDashboard(req: AuthedRequest, q: GovComplianceQuery) {
  requireReader(req, 'لوحة الالتزام');
  const now = new Date();
  const today = riyadhDate(now);
  const from = q.from ?? `${today.slice(0, 8)}01`;
  const to = q.to ?? today;
  if (from > to) throw refuse([{ path: 'to', message: 'إلى تاريخ لا يسبق من تاريخ' }]);
  const [depts, heads, core, done, tickets, warnings, govOpen, govDone, govLate, actionsLate, notesOpen, users] = await Promise.all([
    Department.find({ deletedAt: null }).select('code nameAr').sort({ nameAr: 1 }).lean(),
    ports.headcountByDepartment(),
    ports.coreTaskFacts(now),
    ports.coreTasksDone(from, to),
    ports.ticketFacts(now),
    ports.warningsByDepartment(),
    GovTask.aggregate<{ _id: unknown; n: number }>([{ $match: { stage: { $ne: 'completed' } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    GovTask.aggregate<{ _id: unknown; n: number }>([{ $match: { stage: 'completed', completedAt: riyadhDayRange(from, to) } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    GovTask.aggregate<{ _id: unknown; n: number }>([{ $match: { stage: { $ne: 'completed' }, dueDate: { $lt: today } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    GovNote.aggregate<{ _id: unknown; n: number }>([{ $unwind: '$actions' }, { $match: { 'actions.state': { $ne: 'closed' }, 'actions.deadline': { $lt: today } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    GovNote.aggregate<{ _id: unknown; n: number }>([{ $match: { state: 'open' } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    User.find({ status: 'active', deletedAt: null, departmentId: { $ne: null } }).select('_id departmentId').lean(),
  ]);
  const unread = await unreadNotices(users.map((u) => u._id));
  const unreadByDept = new Map<string, number>();
  for (const u of users) unreadByDept.set(String(u.departmentId), (unreadByDept.get(String(u.departmentId)) ?? 0) + (unread.get(String(u._id)) ?? 0));
  const m = (rows: { _id: unknown; n: number }[]) => new Map(rows.map((r) => [String(r._id), r.n]));
  const [go, gd, gl, al, no] = [m(govOpen), m(govDone), m(govLate), m(actionsLate), m(notesOpen)];
  await recordAudit(actorFrom(req), { action: 'view', resource: 'governance.compliance', meta: { from, to } });
  return {
    from,
    to,
    items: depts.map((d) => {
      const id = String(d._id);
      return {
        _id: id,
        code: d.code,
        nameAr: d.nameAr,
        headcount: heads.get(id) ?? 0,
        tasksOpen: core.open.get(id) ?? 0,
        tasksLate: core.late.get(id) ?? 0,
        tasksDone: done.byDepartment.get(id) ?? 0,
        govTasksOpen: go.get(id) ?? 0,
        govTasksLate: gl.get(id) ?? 0,
        govTasksDone: gd.get(id) ?? 0,
        actionsLate: al.get(id) ?? 0,
        notesOpen: no.get(id) ?? 0,
        unreadNotices: unreadByDept.get(id) ?? 0,
        ticketsLate: tickets.late.get(id) ?? 0,
        warnings: warnings.get(id) ?? 0,
      };
    }),
  };
}
