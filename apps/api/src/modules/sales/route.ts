import {
  FINAL_STATES,
  FINANCE_OPTION_TYPES,
  STATE_HOLDER,
  type RequestHolder,
  type RequestRoute,
  type RequestRouteStage,
  type TransitionDef,
} from '@eayni/shared';

/**
 * «مسار الطلب» [SAL §6.1; DECISIONS §42 Q16]: the departments a Sales request passes, in order, computed when the page
 * is read from three things — the type's workflow as configured, the request's two answers («يحتاج توريداً من
 * المشتريات؟», «يحتاج زيارة من التشغيل؟») and the request's own log. It stores nothing and adds no state, number or record.
 *
 * - What already happened is read from the log (`holderTo` of each action), never guessed.
 * - What comes next is the shortest forward path through the workflow from the current state to «تم الإغلاق بنجاح»
 *   (or «تم التعاون») that passes Procurement when supply is needed, Finance when the workflow has a Finance stage
 *   (Procurement first when it needs supply, otherwise Finance directly), and Operations when there is a visit — and
 *   that never takes «رفع طلب إلى المشتريات» or «إحالة إلى التشغيل» when the answer is no. Forward means no step that
 *   asks for a reason (a refusal, a cancellation, a postponement, a return) and no step back to the start.
 * - Sales is not a stage of the strip: it is where the request starts and returns between stages (`atSales`).
 * - FLW-1b [SAL §5.2, §5.3 «عند الحاجة»; DECISIONS §50]: on a sorting or cleaning contract Finance is ahead only when
 *   «تحويل للمالية» is chosen (`needsFinanceApproval`) — and then until Finance approved it, even after a return to
 *   Sales cleared an earlier approval, as «إحالة إلى التشغيل» waits for it (FLW-1). Not chosen, the strip shows no
 *   Finance before or after the referral to Operations, unless the request really passes there (Procurement's
 *   purchase goes to Finance, or the log says it went).
 */
export interface RoutableRequest {
  type: string;
  state: string;
  holder?: string | null;
  needsProcurement?: boolean | null;
  needsFinanceApproval?: boolean | null;
  needsOperations?: boolean | null;
  scrap?: { direction?: string | null } | null;
  finance?: { decision?: string | null } | null;
}
export interface RoutableWorkflow {
  states: Record<string, { category?: string }>;
  transitions: (Pick<TransitionDef, 'code' | 'from' | 'to'> & { requireReason?: boolean })[];
}

type External = Exclude<RequestHolder, 'sales'>;
const GOALS = new Set(['closed_success', 'cooperated']);
/** Steps that go back or round: never part of the way forward. */
const NOT_FORWARD = new Set(['return_to_sales', 'resume', 'negotiate', 'back_to_study', 'execution_start']);
/** A state Sales holds because a department sent the request back: that department is ahead again. */
const SENT_BACK_BY: Record<string, External> = {
  finance_needs_info: 'finance',
  finance_rejected: 'finance',
  execution_rejected: 'procurement',
  ops_rejected: 'ops',
  ops_cancelled: 'ops',
};
const holderOf = (state: string): RequestHolder => STATE_HOLDER[state] ?? 'sales';
const isExternal = (h: string | null | undefined): h is External =>
  h === 'procurement' || h === 'finance' || h === 'ops';

/** Holders visited along a path of states, consecutive repeats folded. */
function fold<T>(xs: T[]): T[] {
  return xs.filter((x, i) => i === 0 || xs[i - 1] !== x);
}

/** The forward path of states from `from` (excluded) to a goal, meeting `required`; null when there is none. */
function forwardPath(
  def: RoutableWorkflow,
  from: string,
  required: External[],
  excluded: Set<string>,
): string[] | null {
  const full = (1 << required.length) - 1;
  const maskOf = (state: string, mask: number) => {
    const i = required.indexOf(holderOf(state) as External);
    return i >= 0 ? mask | (1 << i) : mask;
  };
  const forward = def.transitions.filter((t) => {
    if (t.requireReason || NOT_FORWARD.has(t.code) || excluded.has(t.code)) return false;
    const cat = def.states[t.to]?.category;
    if ((cat === 'done' || cat === 'cancelled') && !GOALS.has(t.to)) return false;
    return t.to !== 'new' && t.to !== 'suspended';
  });
  // Closing is Sales' step: it follows a state Sales holds, or a state with no other way forward (Procurement's
  // «تم الإنجاز» of a sale with no visit) — never a state a department is still working on.
  const goesOn = (s: string) => forward.some((t) => t.from.includes(s) && !GOALS.has(t.to));
  const edges = forward.filter(
    (t) => !GOALS.has(t.to) || t.from.some((s) => holderOf(s) === 'sales' || !goesOn(s)),
  );
  const closesFrom = (t: (typeof edges)[number], s: string) =>
    !GOALS.has(t.to) || holderOf(s) === 'sales' || !goesOn(s);
  const start = { state: from, mask: maskOf(from, 0) };
  const key = (s: string, m: number) => `${s}|${m}`;
  const prev = new Map<string, { state: string; mask: number } | null>([
    [key(start.state, start.mask), null],
  ]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift()!;
    if (GOALS.has(cur.state) && cur.mask === full) {
      const out: string[] = [];
      let k: { state: string; mask: number } | null = cur;
      while (k && !(k.state === start.state && k.mask === start.mask)) {
        out.unshift(k.state);
        k = prev.get(key(k.state, k.mask)) ?? null;
      }
      return out;
    }
    for (const t of edges) {
      if (!t.from.includes(cur.state) || !closesFrom(t, cur.state)) continue;
      const next = { state: t.to, mask: maskOf(t.to, cur.mask) };
      // A goal is reached only once every required department is passed.
      if (GOALS.has(next.state) && next.mask !== full) continue;
      const k = key(next.state, next.mask);
      if (prev.has(k)) continue;
      prev.set(k, cur);
      queue.push(next);
    }
  }
  return null;
}

export function planRoute(
  def: RoutableWorkflow,
  r: RoutableRequest,
  logHolders: readonly (string | null | undefined)[],
): RequestRoute {
  const current = (r.holder as RequestHolder | undefined) ?? holderOf(r.state);
  const closed = (FINAL_STATES as readonly string[]).includes(r.state);
  const past = fold(logHolders.filter((h): h is RequestHolder => !!h));
  if (!past.length || past.at(-1) !== current) past.push(current);
  const visited = new Set(past);

  let future: External[] = [];
  if (!closed) {
    const codes = new Set(def.transitions.map((t) => t.code));
    const hasState = (h: External) => Object.keys(def.states).some((s) => holderOf(s) === h);
    const excluded = new Set<string>();
    if (r.needsProcurement === false) excluded.add('send_to_procurement');
    if (r.needsOperations === false) excluded.add('send_to_operations');
    const ahead = (h: External) => !visited.has(h) || SENT_BACK_BY[r.state] === h;
    const required: External[] = [];
    if (r.needsProcurement && codes.has('send_to_procurement') && ahead('procurement'))
      required.push('procurement');
    const financeOption = (FINANCE_OPTION_TYPES as readonly string[]).includes(r.type);
    if (financeOption && r.needsFinanceApproval !== true) excluded.add('send_to_finance');
    const financeAsked = financeOption
      ? r.needsFinanceApproval === true
      : r.type !== 'scrap' || r.scrap?.direction === 'buy';
    const financeAhead =
      ahead('finance') || (financeOption && financeAsked && r.finance?.decision !== 'approved');
    if (financeAsked && def.states.at_finance && financeAhead) required.push('finance');
    if (r.needsOperations !== false && hasState('ops') && ahead('ops')) required.push('ops');
    // When the answers leave no way forward (an edited workflow, a request from before the questions), the strip
    // relaxes the answers rather than show a route that cannot happen.
    const path =
      forwardPath(def, r.state, required, excluded) ??
      forwardPath(def, r.state, required, new Set()) ??
      forwardPath(def, r.state, [], new Set()) ??
      [];
    future = fold(path.map(holderOf)).filter(isExternal);
    if (future[0] === current) future = future.slice(1);
  }

  const stages: RequestRouteStage[] = [];
  past.forEach((h, i) => {
    if (!isExternal(h)) return;
    const status = i === past.length - 1 && !closed ? 'current' : 'done';
    stages.push({ holder: h, status });
  });
  for (const h of future) stages.push({ holder: h, status: 'next' });
  // Sales between two visits of the same department (a completion asked by Finance, say) folds them on the strip.
  const folded: RequestRouteStage[] = [];
  for (const s of stages) {
    const last = folded.at(-1);
    if (last && last.holder === s.holder) {
      if (last.status !== 'current') last.status = s.status;
    } else folded.push({ ...s });
  }
  return { stages: folded, atSales: !closed && !isExternal(current), closed };
}
