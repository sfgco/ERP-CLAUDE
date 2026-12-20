import {
  DEPARTMENT_MANAGER_IMPLIED_ROLES,
  WEEKLY_SUMMARY_PAGE,
  type HeatmapCell,
  type KpiDayRange,
  type RoleAssignment,
  type WeeklyFigureUnit,
  type WeeklySummaryAnswer,
  type WeeklySummaryDto,
  type WeeklySummaryFacts,
} from '@eayni/shared';
import { logger } from '../../logger';
import { compareKpi } from '../kpi/compare';
import { riyadhDate, riyadhWeekday } from '../dates/businessDays';
import { Department } from '../org/model';
import { User } from '../auth/model';
import { notify } from '../notifications/service';
import { recordAudit } from '../audit/service';
import { SYSTEM_ACTOR, type AuthedRequest } from '../http/context';
import { AppError, forbidden } from '../http/errors';
import { staleHeldCount } from './stale';
import { summaryWriter } from './summary/writer';
import { WeeklySummary } from './weeklySummary.model';

/**
 * «الملخص الأسبوعي» [DECISIONS §45 Q1 (a), Q10, Q11 (d), Q14 (a), Q30; INSIGHTS_PLAN §3.6]. Each module registers the
 * period cards of its dashboard (`registerSummarySource`) — the same figures the cards show, read for a run of Riyadh days
 * — and, for Operations and Customer Service, the busiest hours of its heatmap. On Sunday, the first day of the Riyadh
 * week, the job compares the Sunday–Saturday just ended with the seven days before it, adds the department's stuck count,
 * hands the facts to the writer and keeps one summary per department and week. Core imports no module.
 */

/** One period card of a dashboard as its module reads it for a week; core adds the comparison. */
export interface SummaryFigureInput {
  key: string;
  labelAr: string;
  unit: WeeklyFigureUnit;
  value: number | null;
  /** The KPI's declared direction (Q20); none for a grey card. */
  direction?: 'higher' | 'lower' | null;
  /** The card's own list for those days. */
  link?: string | null;
}
export interface SummarySource {
  /** The department code whose dashboard this is. */
  department: string;
  figures(days: KpiDayRange, now: Date): Promise<SummaryFigureInput[]>;
  /** The three busiest hours of the days (§3.3), and where the heatmap is. */
  busiest?(days: KpiDayRange, now: Date): Promise<{ cells: HeatmapCell[]; link: string | null }>;
  /**
   * The department's own manager role where `department_manager` does not carry it (DEPARTMENT_MANAGER_IMPLIED_ROLES):
   * «مدير المالية» (`finance_manager`) and «مدير الموارد البشرية» (`hr_manager`) — I9 part 3a. Its holders read the
   * summary as the department's manager does (Q14 (a)).
   */
  managerRoles?: readonly string[];
}

const sources = new Map<string, SummarySource>();
export function registerSummarySource(src: SummarySource): void {
  sources.set(src.department, src);
}
export const summaryDepartments = (): string[] => [...sources.keys()];

const DAY_MS = 86_400_000;
const addDays = (day: string, n: number) =>
  new Date(
    Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) + n * DAY_MS,
  )
    .toISOString()
    .slice(0, 10);

/**
 * The week summarized (Q1 (a)): the Sunday–Saturday just ended in Riyadh — the week in progress is never summarized,
 * even on its Saturday — and the seven days before it.
 */
export function summaryWeek(now = new Date()): { week: KpiDayRange; previous: KpiDayRange } {
  const lastSaturday = addDays(riyadhDate(now), -(riyadhWeekday(now) + 1));
  const from = addDays(lastSaturday, -6);
  return { week: { from, to: lastSaturday }, previous: { from: addDays(from, -7), to: addDays(from, -1) } };
}

/** The job acts on Sunday only, the first day of the Riyadh week; the daily cadence runs it at 06:00 Riyadh. */
export const isSummaryDay = (now = new Date()): boolean => riyadhWeekday(now) === 0;

/**
 * The facts pack of one department and week — an allow-list, built field by field: the period cards with their
 * comparison, the stuck count and the busiest hours. Counts and changes only; no person, record or text from a record.
 */
export async function buildFacts(
  department: { code: string; nameAr: string },
  weeks: { week: KpiDayRange; previous: KpiDayRange },
  now = new Date(),
): Promise<WeeklySummaryFacts> {
  const src = sources.get(department.code);
  if (!src) throw new Error(`no weekly summary source for ${department.code}`);
  const [current, before, stale, busiest] = await Promise.all([
    src.figures(weeks.week, now),
    src.figures(weeks.previous, now),
    staleHeldCount(department.code, now),
    src.busiest ? src.busiest(weeks.week, now) : null,
  ]);
  const previous = new Map(before.map((f) => [f.key, f.value]));
  return {
    department: department.code,
    departmentAr: department.nameAr,
    week: { from: weeks.week.from, to: weeks.week.to },
    previous: { from: weeks.previous.from, to: weeks.previous.to },
    figures: current.map((f) => ({
      key: f.key,
      labelAr: f.labelAr,
      unit: f.unit,
      value: f.value,
      compare: compareKpi(f.value, previous.get(f.key) ?? null, {
        unit: f.unit,
        direction: f.direction ?? null,
      }),
      link: f.link ?? null,
    })),
    stale: stale
      ? {
          businessDays: stale.businessDays,
          count: stale.count,
          link: `/insights/stale?department=${encodeURIComponent(department.code)}`,
        }
      : null,
    busiest: busiest ? busiest.cells.map((c) => ({ day: c.day, hour: c.hour, count: c.count })) : null,
    busiestLink: busiest?.link ?? null,
  };
}

/** The department's own manager roles: the one `department_manager` implies, and those its source names (part 3a). */
const managerRolesOf = (code: string): string[] => [
  ...new Set([
    ...(DEPARTMENT_MANAGER_IMPLIED_ROLES[code] ? [DEPARTMENT_MANAGER_IMPLIED_ROLES[code]] : []),
    ...(sources.get(code)?.managerRoles ?? []),
  ]),
];

/**
 * Who reads a department's summary (Q14 (a)), and so who is notified: its department managers — the role scoped to it,
 * or the department's own manager role («مدير التشغيل», «مدير المالية») — and the executive, who reads every department's
 * but Legal's (DECISIONS §33 d). The system admin reads none.
 */
export async function summaryReaders(department: { _id: unknown; code: string }): Promise<string[]> {
  const id = String(department._id);
  const own = managerRolesOf(department.code);
  const or: Record<string, unknown>[] = [
    { roles: { $elemMatch: { role: 'department_manager', departmentId: id } } },
    { departmentId: id, roles: { $elemMatch: { role: 'department_manager', departmentId: null } } },
  ];
  if (own.length) or.push({ 'roles.role': { $in: own } });
  if (department.code !== 'legal') or.push({ 'roles.role': 'executive' });
  const users = await User.find({ status: 'active', deletedAt: null, $or: or }).select('_id').lean();
  return users.map((u) => String(u._id));
}

/** The same rule on a request: the departments whose summaries the caller reads. */
async function readableDepartments(req: AuthedRequest): Promise<{ code: string; nameAr: string }[]> {
  const codes = new Set([
    ...summaryDepartments(),
    ...((await WeeklySummary.distinct('department')) as string[]),
  ]);
  const depts = await Department.find({ deletedAt: null, code: { $in: [...codes] } })
    .select('code nameAr')
    .sort({ nameAr: 1 })
    .lean();
  const user = req.auth.user;
  const roles = req.auth.roleCodes;
  const assignments = (user.roles ?? []) as RoleAssignment[];
  const executive = roles.includes('executive');
  return depts
    .filter((d) => {
      const id = String(d._id);
      const manages =
        assignments.some(
          (a) => a.role === 'department_manager' && String(a.departmentId ?? user.departmentId ?? '') === id,
        ) || managerRolesOf(d.code as string).some((r) => roles.includes(r));
      return manages || (executive && d.code !== 'legal');
    })
    .map((d) => ({ code: d.code as string, nameAr: d.nameAr as string }));
}

const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;

/**
 * The job `insights.weeklySummary` (daily cadence, acting on Sunday): one summary per registered department that is in
 * the org chart, written once — a second run of the same week writes nothing. A department whose module refuses to read
 * (not set up yet) is skipped and logged; the others go on. Each reader is notified (Q14 (a)); one audit entry per run.
 */
export async function runWeeklySummaries(now = new Date()): Promise<Record<string, unknown>> {
  if (!isSummaryDay(now)) return { skipped: 'not Sunday in Riyadh' };
  const weeks = summaryWeek(now);
  const depts = await Department.find({ deletedAt: null, code: { $in: summaryDepartments() } })
    .select('code nameAr')
    .lean();
  const written: string[] = [];
  const failed: string[] = [];
  for (const d of depts) {
    const code = d.code as string;
    if (await WeeklySummary.exists({ department: code, weekFrom: weeks.week.from })) continue;
    try {
      const facts = await buildFacts({ code, nameAr: d.nameAr as string }, weeks, now);
      const writer = summaryWriter();
      const lines = await writer.write(facts);
      await WeeklySummary.create({
        department: code,
        departmentAr: d.nameAr,
        weekFrom: weeks.week.from,
        weekTo: weeks.week.to,
        facts,
        lines,
        writer: writer.name,
        writtenAt: now,
      });
      written.push(code);
      await notify({
        userIds: await summaryReaders(d),
        type: 'insights.weekly_summary',
        bodyAr: `${d.nameAr as string} — من ${weeks.week.from} إلى ${weeks.week.to}`,
        link: `/insights/weekly?department=${encodeURIComponent(code)}`,
        data: { department: code, weekFrom: weeks.week.from },
      });
    } catch (e) {
      if (isDuplicate(e)) continue;
      failed.push(code);
      if (e instanceof AppError && e.status < 500)
        logger.warn({ err: e, department: code }, 'weekly summary skipped');
      else logger.error({ err: e, department: code }, 'weekly summary failed');
    }
  }
  await recordAudit(SYSTEM_ACTOR, {
    action: 'create',
    resource: 'insights.weekly_summary',
    meta: {
      job: 'insights.weeklySummary',
      week: weeks.week,
      departments: written,
      written: written.length,
      failed,
    },
  });
  return { week: weeks.week, written: written.length, departments: written, failed };
}

const toDto = (r: Record<string, unknown>): WeeklySummaryDto => ({
  id: String(r._id),
  department: r.department as string,
  departmentAr: r.departmentAr as string,
  week: { from: r.weekFrom as string, to: r.weekTo as string },
  facts: r.facts as WeeklySummaryFacts,
  lines: ((r.lines as { text: string; link?: string | null }[]) ?? []).map((l) => ({
    text: l.text,
    link: l.link ?? null,
  })),
  writer: r.writer as string,
  writtenAt: (r.writtenAt as Date).toISOString(),
});

/** `GET /insights/weekly`: the caller's summaries, newest week first; the server checks the reader every time (Q14 (a)). */
export async function listWeeklySummaries(
  req: AuthedRequest,
  q: { department?: string; page?: number },
): Promise<WeeklySummaryAnswer> {
  const departments = await readableDepartments(req);
  if (!departments.length) throw forbidden('الملخص الأسبوعي لمدير الإدارة والإدارة التنفيذية');
  const codes = departments.map((d) => d.code);
  if (q.department && !codes.includes(q.department)) throw forbidden('لا تقرأ الملخص الأسبوعي لهذه الإدارة');
  const page = q.page ?? 1;
  const filter = { department: q.department ? q.department : { $in: codes } };
  const [rows, total] = await Promise.all([
    WeeklySummary.find(filter)
      .sort({ weekFrom: -1, department: 1 })
      .skip((page - 1) * WEEKLY_SUMMARY_PAGE)
      .limit(WEEKLY_SUMMARY_PAGE)
      .lean(),
    WeeklySummary.countDocuments(filter),
  ]);
  return {
    departments,
    department: q.department ?? null,
    items: rows.map((r) => toDto(r as unknown as Record<string, unknown>)),
    page,
    limit: WEEKLY_SUMMARY_PAGE,
    total,
  };
}
