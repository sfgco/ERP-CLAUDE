import type { QueryFilter, Model } from 'mongoose';
import { STALE_PAGE, type StaleAnswer, type StaleRow } from '@eayni/shared';
import type { AuthedRequest } from '../http/context';
import { getSetting } from '../settings/service';
import { businessDaysBetween, loadHolidaySet, subtractBusinessDays } from '../dates/businessDays';
import { Department } from '../org/model';
import { User } from '../auth/model';
import { getWorkflow } from '../workflow/engine';
import { AppError } from '../http/errors';

/**
 * «الطلبات الواقفة» [DECISIONS §45 Q6–Q9, Q26–Q28; INSIGHTS_PLAN §3.5]: a record in a non-final state whose state has not
 * changed for X business days, X being `insights.stale.businessDays` (one value; empty = nothing is stuck and the card is
 * hidden). Each module registers its records here with its own visibility, so a representative reads his own and a
 * manager his department's; core never imports a module's model. A record whose «entered at» is unknown (`null`) is never
 * stuck (Q26), and `updatedAt` is never read. «واقفة» is a measure apart from every «متأخر».
 */

/** One stuck record as its module reads it; core adds the days and the names. */
export interface StaleHit {
  id: string;
  number: string;
  typeAr: string;
  stateAr: string;
  enteredAt: Date;
  /** A person's user id, or null when the state waits on a queue (shown «غير مسند — <القسم>»). */
  responsibleUserId: string | null;
  holder: string;
  owner: string;
  link: string;
}
export interface StaleSource {
  /** e.g. `sales_request`. */
  key: string;
  /**
   * The caller's stuck records of this source — entered before `cutoff`, not final, not deleted — within the module's
   * own list visibility; `null` when the caller may not read the list at all. `department` narrows to the records held
   * or owned by that department code. `all` is Governance's gathering (§3.5): every record, whatever the caller's lists —
   * only `staleForGovernance` sets it, behind Governance's own reader gate.
   */
  find(
    req: AuthedRequest,
    q: { cutoff: Date; department?: string; all?: boolean },
  ): Promise<StaleHit[] | null>;
}

const sources = new Map<string, StaleSource>();
export function registerStaleSource(src: StaleSource): void {
  sources.set(src.key, src);
}
export const staleSourceKeys = (): string[] => [...sources.keys()];

/**
 * A module's records entered before the cutoff, in a state that is not final (Q7: waiting states count too), inside its
 * visibility filter: one query, oldest first, at most 500 per source (the page is cut after the sources are merged).
 * `dateField` is where the module dates its state.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function staleDocs<R = any>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: Model<any>,
  q: {
    cutoff: Date;
    finalStates: readonly string[];
    visibility: QueryFilter<unknown>;
    stateField?: string;
    dateField?: string;
  },
): Promise<R[]> {
  const date = q.dateField ?? 'stateEnteredAt';
  const filter: QueryFilter<unknown> = {
    deletedAt: null,
    [q.stateField ?? 'state']: { $nin: [...q.finalStates] },
    [date]: { $ne: null, $lt: q.cutoff },
    $and: [q.visibility],
  };
  return model
    .find(filter)
    .sort({ [date]: 1 })
    .limit(500)
    .lean<R[]>();
}

/** The workflow's own state labels for the records' workflow types (records on the engine carry `workflowType`). */
export async function workflowStateLabels(
  types: Iterable<string>,
): Promise<(type: string, state: string) => string> {
  const byType = new Map<string, Record<string, { labelAr?: string }>>();
  for (const t of new Set(types)) {
    try {
      byType.set(t, (await getWorkflow(t)).states as Record<string, { labelAr?: string }>);
    } catch {
      byType.set(t, {});
    }
  }
  return (type, state) => byType.get(type)?.[state]?.labelAr ?? state;
}

/** The cutoff for X business days before `now`, or null while X is empty. */
export async function staleCutoff(
  now = new Date(),
): Promise<{ x: number; cutoff: Date; holidays: Set<string> } | null> {
  const x = (await getSetting('insights.stale.businessDays')) as number | null;
  if (!x) return null;
  const holidays = await loadHolidaySet();
  return { x, cutoff: subtractBusinessDays(now, x, holidays), holidays };
}

/** Department codes by id, for records that keep a department id rather than its code. */
export async function departmentCodesById(): Promise<Map<string, string>> {
  const rows = await Department.find({}).select('code').lean();
  return new Map(rows.map((d) => [String(d._id), d.code as string]));
}

async function departmentNames(): Promise<Map<string, string>> {
  const rows = await Department.find({ deletedAt: null }).select('code nameAr').lean();
  return new Map(rows.map((d) => [d.code as string, d.nameAr as string]));
}

type Hit = StaleHit & { source: string };

/**
 * One source's hits. A module that refuses the caller (403/404) or is not set up yet — its department missing from the
 * org chart (400) — simply has nothing to show here; only a server error stops the answer.
 */
async function readSource(
  s: StaleSource,
  req: AuthedRequest,
  q: { cutoff: Date; department?: string; all?: boolean },
): Promise<StaleHit[] | null> {
  try {
    return await s.find(req, q);
  } catch (e) {
    if (e instanceof AppError && e.status < 500) return null;
    throw e;
  }
}

/** Every registered source's hits for the caller, oldest first. */
async function collect(
  req: AuthedRequest,
  cutoff: Date,
  q: { department?: string; only?: (key: string) => boolean; all?: boolean },
): Promise<Hit[]> {
  const hits = (
    await Promise.all(
      [...sources.values()]
        .filter((s) => !q.only || q.only(s.key))
        .map(async (s) =>
          ((await readSource(s, req, { cutoff, department: q.department, all: q.all })) ?? []).map((h) => ({
            ...h,
            source: s.key,
          })),
        ),
    )
  ).flat();
  return hits.sort((a, b) => a.enteredAt.getTime() - b.enteredAt.getTime());
}

/** One page of rows with the names and the business days. */
async function pageOf(rows: Hit[], page: number, now: Date, holidays: Set<string>): Promise<StaleRow[]> {
  const slice = rows.slice((page - 1) * STALE_PAGE, page * STALE_PAGE);
  const [names, depts] = await Promise.all([
    User.find({ _id: { $in: [...new Set(slice.map((r) => r.responsibleUserId).filter(Boolean))] } })
      .select('displayNameAr')
      .lean(),
    departmentNames(),
  ]);
  const userName = new Map(names.map((u) => [String(u._id), u.displayNameAr as string]));
  return slice.map((r) => ({
    source: r.source,
    id: r.id,
    number: r.number,
    typeAr: r.typeAr,
    stateAr: r.stateAr,
    enteredAt: r.enteredAt.toISOString(),
    businessDays: businessDaysBetween(r.enteredAt, now, holidays),
    responsibleAr:
      (r.responsibleUserId && userName.get(r.responsibleUserId)) ||
      `غير مسند — ${depts.get(r.holder) ?? r.holder}`,
    holder: r.holder,
    holderAr: depts.get(r.holder) ?? r.holder,
    owner: r.owner,
    link: r.link,
  }));
}

const emptyAnswer = (page: number, now: Date): StaleAnswer => ({
  enabled: false,
  businessDays: null,
  count: 0,
  elsewhere: 0,
  items: [],
  page,
  limit: STALE_PAGE,
  computedAt: now.toISOString(),
});

/**
 * Every stuck record the caller may read, merged across the sources. With `department`: the records that department
 * holds (the card's number) and those it owns but another holds (marked «عند <القسم>»), each once (Q8). `only` limits
 * the sources.
 */
export async function staleFor(
  req: AuthedRequest,
  q: { department?: string; page?: number; only?: (key: string) => boolean },
  now = new Date(),
): Promise<StaleAnswer> {
  const page = q.page ?? 1;
  const c = await staleCutoff(now);
  if (!c) return emptyAnswer(page, now);
  const hits = await collect(req, c.cutoff, q);
  const rows = q.department
    ? hits.filter((h) => h.holder === q.department || h.owner === q.department)
    : hits;
  const held = q.department ? rows.filter((r) => r.holder === q.department).length : rows.length;
  return {
    enabled: true,
    businessDays: c.x,
    count: held,
    elsewhere: rows.length - held,
    items: await pageOf(rows, page, now, c.holidays),
    page,
    limit: STALE_PAGE,
    computedAt: now.toISOString(),
  };
}

/** Legal's sources and records never reach Governance (Q9; the hub's rule, DECISIONS §34). */
const LEGAL = /^legal/;

/**
 * Governance's gathering «الطلبات الواقفة في الإدارات» [INSIGHTS_PLAN §3.5; DECISIONS §45 Q9]: every department's stuck
 * records but Legal's, each counted once under the department that holds it (Q8), read-only. The caller has passed
 * Governance's reader gate; nothing else is granted. `department` narrows the list to what that department holds.
 */
export async function staleForGovernance(
  req: AuthedRequest,
  q: { department?: string; page?: number },
  now = new Date(),
): Promise<StaleAnswer & { byDepartment: { code: string; nameAr: string; count: number }[] }> {
  const page = q.page ?? 1;
  const c = await staleCutoff(now);
  if (!c) return { ...emptyAnswer(page, now), byDepartment: [] };
  const hits = (await collect(req, c.cutoff, { only: (k) => !LEGAL.test(k), all: true })).filter(
    (h) => h.holder !== 'legal' && h.owner !== 'legal',
  );
  const counts = new Map<string, number>();
  for (const h of hits) counts.set(h.holder, (counts.get(h.holder) ?? 0) + 1);
  const names = await departmentNames();
  const byDepartment = [...counts.entries()]
    .map(([code, count]) => ({ code, nameAr: names.get(code) ?? code, count }))
    .sort((a, b) => b.count - a.count || a.nameAr.localeCompare(b.nameAr, 'ar'));
  const rows = q.department ? hits.filter((h) => h.holder === q.department) : hits;
  return {
    enabled: true,
    businessDays: c.x,
    count: rows.length,
    elsewhere: 0,
    items: await pageOf(rows, page, now, c.holidays),
    page,
    limit: STALE_PAGE,
    computedAt: now.toISOString(),
    byDepartment,
  };
}

/**
 * The stuck records a department holds now, for its weekly summary [INSIGHTS_PLAN §3.6 rule 2]: every source read in full,
 * as Governance's gathering reads them, each record once under the department that holds it (Q8). Legal's records count
 * in Legal's own summary only (DECISIONS §33 d). Null while X is empty. Called by the job, with no caller: a source reads
 * nothing of the request when `all` is set.
 */
export async function staleHeldCount(
  department: string,
  now = new Date(),
): Promise<{ businessDays: number; count: number } | null> {
  const c = await staleCutoff(now);
  if (!c) return null;
  const legal = department === 'legal';
  const hits = await collect({} as AuthedRequest, c.cutoff, {
    only: (k) => legal || !LEGAL.test(k),
    all: true,
  });
  return { businessDays: c.x, count: hits.filter((h) => h.holder === department).length };
}
