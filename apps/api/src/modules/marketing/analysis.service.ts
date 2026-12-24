import { randomUUID } from 'node:crypto';
import { Types, type ClientSession } from 'mongoose';
import {
  MKT_BUILTIN_METRICS,
  MKT_KPI_CODE,
  MKT_KPI_STATUS_AR,
  type ImportMktActualsInput,
  type KpiComparison,
  type MktActualSource,
  type MktKpiStatus,
  type MktMetricUnit,
  type RecordMktActualInput,
  type SetMktTargetInput,
} from '@eayni/shared';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { achievementBp, kpiPace, kpiStatus, periodBounds, periodDays, periodsBetween, riyadhPeriod } from '../../core/kpi/service';
import { compareKpi, completedPeriodWindow, freshness, shiftMonthPeriod } from '../../core/kpi/compare';
import { withTransaction, type Id } from '../../db';
import { assertWide, canOnProject, loadProjectFor, projectFilter, reachableProjectIds, userNames, wide } from './access';
import { paidSpend } from './requests.service';
import { leadsToSales } from './growth.service';
import { trackingRollup } from './tracking.rollup';
import { MktActual, MktAnalysisForm, MktAnalysisNote, MktCampaign, MktContentItem, MktMetric, MktPlan, MktProject } from './model';
import type { TargetDoc } from '../../core/targets/model';
import { marketingCell, marketingFieldsOf, moduleHistories, moduleTarget, moduleTargets, moduleValue, moduleVersionById, setModuleTarget, withdrawModuleTarget, type ModuleVersion } from '../../core/targets/modules';
import { logEvent } from './service';

/**
 * Marketing M1 — the per-project analysis builder [MKT §12], the KPIs [MKT §4] and the dashboard [MKT §13].
 *
 * Numbers have three sources that are never mixed [MKT §12.2 ملاحظة]: `computed` (counted by the system from its own
 * records — published content, plan items, campaigns), `imported` (from a file or, later, a platform adapter) and
 * `manual` (typed by an employee). Every figure is kept per cell = month × project × campaign × platform × metric.
 * A cell shows one value: imported, else computed, else manual — and the screen always says which and lists the others.
 */

const COMPUTED_CONTENT: Record<string, string | null> = { 'content.all': null, 'content.photo': 'photo', 'content.video': 'video', 'content.reel': 'reel' };
/** Metrics whose figures need a later slice; the card says so instead of showing a zero. */
const PENDING_SLICE: Record<string, string> = {};

// ------------------------------------------------------------------------------------------------
// Metric definitions [MKT §4, §12.2, §15.9]
// ------------------------------------------------------------------------------------------------
/** Seed / refresh the built-in metrics; custom ones and the manager's `active` choices are left alone. */
export async function ensureMarketingMetrics(): Promise<void> {
  for (const [i, m] of MKT_BUILTIN_METRICS.entries()) {
    await MktMetric.updateOne(
      { code: m.code },
      {
        $set: { nameAr: m.nameAr, unit: m.unit, direction: m.direction, kind: 'builtin', computeKey: m.computeKey ?? null, formula: m.formula ?? null, kpi: !!m.kpi, analysis: !!m.analysis, order: i, defaultTarget: m.specTarget ?? null },
        $setOnInsert: { active: true },
      },
      { upsert: true },
    );
  }
}

type Metric = { code: string; nameAr: string; unit: MktMetricUnit; direction: 'higher' | 'lower'; kind: string; computeKey?: string | null; formula?: { numerators?: string[] | null; denominator?: string | null } | null; description?: string | null; kpi?: boolean | null; analysis?: boolean | null; active?: boolean | null; order?: number | null; defaultTarget?: number | null };
async function metrics(includeInactive = false): Promise<Metric[]> {
  if (!(await MktMetric.exists({ kind: 'builtin' }))) await ensureMarketingMetrics();
  const rows = (await MktMetric.find(includeInactive ? {} : { active: true }).sort({ order: 1, createdAt: 1 }).lean()) as unknown as Metric[];
  return rows.map((m) => ({ ...m, formula: m.formula?.denominator ? m.formula : null }));
}
const isTyped = (m: Metric) => !m.formula && (!m.computeKey || m.computeKey in COMPUTED_CONTENT);

export async function listMetrics(req: AuthedRequest) {
  const all = await metrics(true);
  return {
    items: all.map((m) => ({
      code: m.code,
      nameAr: m.nameAr,
      unit: m.unit,
      direction: m.direction,
      kind: m.kind,
      description: m.description ?? '',
      kpi: !!m.kpi,
      analysis: !!m.analysis,
      active: m.active !== false,
      // How the figure is obtained: typed / imported, counted by the system, or derived from other metrics.
      entry: m.formula ? ('formula' as const) : m.computeKey && !(m.computeKey in COMPUTED_CONTENT) ? ('computed' as const) : m.computeKey ? ('computed_or_typed' as const) : ('typed' as const),
      formula: m.formula ? { numerators: m.formula.numerators ?? [], denominator: m.formula.denominator } : null,
      pendingSlice: m.computeKey ? (PENDING_SLICE[m.computeKey] ?? null) : null,
    })),
    canEdit: await wide(req, 'marketing.analysis', 'edit'),
  };
}

/** «إمكانية إضافة مؤشرات جديدة عند الحاجة» [MKT §12.2, §15.9]. */
export async function createMetric(req: AuthedRequest, input: { nameAr: string; unit: MktMetricUnit; direction: 'higher' | 'lower'; description?: string }) {
  await assertWide(req, 'marketing.analysis', 'edit', 'إضافة المؤشرات من صلاحيات مدير التسويق');
  if (await MktMetric.exists({ nameAr: input.nameAr })) throw conflict('يوجد مؤشر بهذا الاسم');
  const doc = await MktMetric.create({ ...input, code: `custom_${randomUUID().slice(0, 8)}`, kind: 'custom', analysis: true, createdByUserId: req.auth.user._id });
  await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.analysis', resourceId: doc.code, after: doc });
  return { code: doc.code };
}
export async function updateMetric(req: AuthedRequest, code: string, input: { nameAr?: string; description?: string; active?: boolean }) {
  await assertWide(req, 'marketing.analysis', 'edit');
  const m = await MktMetric.findOne({ code });
  if (!m) throw notFound();
  if (input.nameAr && m.kind === 'builtin') throw badRequest('أسماء المؤشرات الأساسية من وثيقة المتطلبات ولا تُعدَّل');
  const before = m.toObject();
  Object.assign(m, input);
  await m.save();
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.analysis', resourceId: code, before, after: m });
  return { code };
}

// ------------------------------------------------------------------------------------------------
// The figures
// ------------------------------------------------------------------------------------------------
export interface Scope {
  /** `null` = every project of the department. */
  projectIds: string[] | null;
  campaignId?: string;
  platform?: string;
}
interface CellValue {
  period: string;
  metricCode: string;
  projectId: string;
  campaignId: string | null;
  platform: string | null;
  value: number;
  source: MktActualSource;
  /** Every source that holds a figure for this cell (the one shown first). */
  all: { source: MktActualSource; value: number; sourceDetail?: string | null; asOf?: Date | null; at?: Date | null; byName?: string | null }[];
}
const SOURCE_RANK: MktActualSource[] = ['imported', 'computed', 'manual'];
const cellKey = (c: { period: string; projectId: unknown; campaignId?: unknown; platform?: string | null; metricCode: string }) =>
  [c.period, String(c.projectId), c.campaignId ? String(c.campaignId) : '-', c.platform || '-', c.metricCode].join('|');

/** The published pieces of a window — what the content cards count when the system counts them [MKT §4 ملاحظة تقنية]. */
const publishedContent = (from: Date, to: Date, narrow: Record<string, unknown>) =>
  MktContentItem.find({ deletedAt: null, state: 'published', publishedAt: { $gte: from, $lt: to }, ...narrow })
    .select('projectId campaignId platform contentType')
    .lean();
/** «عدد المنشورات» counts every type; the photo, video and reel cards their own type. */
const ofContentType = (r: { contentType?: string | null }, type: string | null) => !type || r.contentType === type;

/**
 * The content cards' system count for a window, per metric code (`posts`, `photos`, `videos`, `reels`) — the source
 * «محسوب» of those cards, counted by the same query and type rule as the months' cells. «الملخص الأسبوعي» reads it for a
 * week [DECISIONS §45 «I9 built — part 3b»]: a typed or imported monthly number has no week of its own and is not read.
 */
export async function publishedContentCounts(from: Date, to: Date): Promise<Record<string, number>> {
  const rows = await publishedContent(from, to, {});
  const out: Record<string, number> = {};
  for (const [computeKey, type] of Object.entries(COMPUTED_CONTENT)) {
    const code = MKT_BUILTIN_METRICS.find((m) => m.computeKey === computeKey)!.code;
    out[code] = rows.filter((r) => ofContentType(r, type)).length;
  }
  return out;
}

/**
 * «عدد الحملات المنفذة» [MKT §13]: the campaigns not cancelled whose dates meet the days (Riyadh days, `YYYY-MM-DD`; a
 * month passes `-01` to `-31`). A campaign running across two weeks or two months counts in each.
 */
export async function campaignsExecutedBetween(fromDay: string, toDay: string, scope: Scope = { projectIds: null }): Promise<number> {
  if (scope.projectIds?.length === 0) return 0;
  return MktCampaign.countDocuments({ deletedAt: null, state: { $ne: 'cancelled' }, startDate: { $lte: toDay }, endDate: { $gte: fromDay }, ...projectFilter(scope.projectIds), ...(scope.campaignId ? { _id: scope.campaignId } : {}), ...(scope.platform ? { platforms: scope.platform } : {}) });
}

/** One value per cell for the typed and counted metrics of the given months. */
async function cells(periods: string[], scope: Scope): Promise<CellValue[]> {
  if (!periods.length || scope.projectIds?.length === 0) return [];
  const narrow: Record<string, unknown> = { ...projectFilter(scope.projectIds) };
  if (scope.campaignId) narrow.campaignId = scope.campaignId;
  if (scope.platform) narrow.platform = scope.platform;
  const byCell = new Map<string, CellValue>();
  const put = (c: Omit<CellValue, 'value' | 'source' | 'all'>, entry: CellValue['all'][number]) => {
    const k = cellKey(c);
    const cur = byCell.get(k) ?? { ...c, value: 0, source: entry.source, all: [] };
    cur.all.push(entry);
    cur.all.sort((a, b) => SOURCE_RANK.indexOf(a.source) - SOURCE_RANK.indexOf(b.source));
    cur.value = cur.all[0].value;
    cur.source = cur.all[0].source;
    byCell.set(k, cur);
  };
  // Typed and imported entries: the latest entry of each cell and source (append-only store).
  const entries = await MktActual.find({ period: { $in: periods }, ...narrow }).sort({ at: -1 }).lean();
  const seen = new Set<string>();
  for (const e of entries) {
    const k = `${e.cell}|${e.source}`;
    if (seen.has(k)) continue;
    seen.add(k);
    put(
      { period: e.period, metricCode: e.metricCode, projectId: String(e.projectId), campaignId: e.campaignId ? String(e.campaignId) : null, platform: e.platform ?? null },
      { source: e.source as MktActualSource, value: e.value, sourceDetail: e.sourceDetail, asOf: e.asOf, at: e.at, byName: e.byName },
    );
  }
  // Counted by the system: published content per platform and type [MKT §4 ملاحظة تقنية].
  for (const period of periods) {
    const { from, to } = periodBounds(period);
    const rows = await publishedContent(from, to, narrow);
    const counts = new Map<string, { c: Omit<CellValue, 'value' | 'source' | 'all'>; n: number }>();
    for (const r of rows) {
      for (const [computeKey, type] of Object.entries(COMPUTED_CONTENT)) {
        if (!ofContentType(r, type)) continue;
        const metricCode = MKT_BUILTIN_METRICS.find((m) => m.computeKey === computeKey)!.code;
        const c = { period, metricCode, projectId: String(r.projectId), campaignId: r.campaignId ? String(r.campaignId) : null, platform: r.platform ?? null };
        const k = cellKey(c);
        counts.set(k, { c, n: (counts.get(k)?.n ?? 0) + 1 });
      }
    }
    for (const { c, n } of counts.values()) put(c, { source: 'computed', value: n });
  }
  // Summed by the system from the campaign's tracking links and promo codes [MKT §2.4]: an imported campaign figure
  // still wins, a typed campaign figure gives way to the links.
  for (const r of await trackingRollup(periods, { projectIds: scope.projectIds, campaignId: scope.campaignId, platform: scope.platform }))
    put({ period: r.period, metricCode: r.metricCode, projectId: r.projectId, campaignId: r.campaignId, platform: null }, { source: 'computed', value: r.value, sourceDetail: 'روابط التتبع والرموز الترويجية' });
  return [...byCell.values()];
}

async function computedMetric(computeKey: string, period: string, scope: Scope, now: Date): Promise<number | null> {
  const [year, month] = period.split('-').map(Number);
  const day = riyadhDate(now);
  const lastDay = periodDays(period).to;
  if (computeKey === 'campaigns.executed') return campaignsExecutedBetween(`${period}-01`, `${period}-31`, scope);
  if (computeKey === 'plan.operating_adherence') {
    // Items of the operating plans in force, due up to today (or the end of the month looked at) [DECISIONS §25 Q8].
    const plans = await MktPlan.find({ deletedAt: null, state: 'approved', supersededById: null, kind: 'operating', year }).lean();
    const cutoff = day < lastDay ? day : lastDay;
    const items = plans.flatMap((p) => p.items.filter((i) => scope.projectIds === null || scope.projectIds.includes(String(i.projectId ?? p.projectId ?? ''))));
    const due = items.filter((i) => i.date <= cutoff && (!scope.campaignId || String(i.campaignId ?? '') === scope.campaignId));
    return due.length ? Math.round((due.filter((i) => i.status === 'done').length * 10_000) / due.length) : null;
  }
  if (computeKey === 'plan.content_adherence') {
    const planned = await plannedContent(period, scope);
    if (!planned) return null;
    const posts = (await cells([period], scope)).filter((c) => c.metricCode === 'posts').reduce((s, c) => s + c.value, 0);
    return Math.round((posts * 10_000) / planned);
  }
  if (computeKey === 'leads.to_sales') return leadsToSales(period, { projectIds: scope.projectIds, campaignId: scope.campaignId });
  if (computeKey === 'expenses.paid' || computeKey === 'cac') {
    // «المصروف الفعلي» is what Finance marked «تم الصرف» in the month (golden rule 5). CAC = that ÷ the customers
    // attributed to promotion in the same month and scope [MKT §4]; no figure when either side is missing.
    const { from, to } = periodBounds(period);
    const spend = await paidSpend(from, to, { projectIds: scope.projectIds, campaignId: scope.campaignId });
    if (computeKey === 'expenses.paid') return spend;
    const customers = (await cells([period], scope)).filter((c) => c.metricCode === 'promo_customers').reduce((s, c) => s + c.value, 0);
    return customers > 0 && spend > 0 ? Math.round(spend / customers) : null;
  }
  void month;
  return null;
}

/** Pieces planned in the content calendar in force for a month [MKT §4 «المحتوى المخطط»]. */
async function plannedContent(period: string, scope: Scope): Promise<number> {
  const [year, month] = period.split('-').map(Number);
  const plans = await MktPlan.find({ deletedAt: null, state: 'approved', supersededById: null, kind: 'content_month', year, month }).lean();
  return plans
    .flatMap((p) => p.items)
    .filter((i) => (scope.projectIds === null || scope.projectIds.includes(String(i.projectId ?? ''))) && (!scope.campaignId || String(i.campaignId ?? '') === scope.campaignId) && (!scope.platform || i.platform === scope.platform)).length;
}

/** Current target of a metric for a month in a scope; `null` when none is set. */
async function targetsFor(periods: string[], scope: Scope) {
  const { latest: current } = await marketingTargets({ periods });
  const platform = scope.platform ?? null;
  return (metric: Metric, period: string): { value: number | null; from: 'campaign' | 'project' | 'department' | 'projects_sum' | 'spec' | null } => {
    const of = current.filter((t) => t.metricCode === metric.code && t.period === period && (t.platform ?? null) === platform);
    if (scope.campaignId) {
      const t = of.find((x) => x.scope === 'campaign' && String(x.scopeId) === scope.campaignId);
      return { value: t?.value ?? null, from: t ? 'campaign' : null };
    }
    if (scope.projectIds?.length === 1) {
      const t = of.find((x) => x.scope === 'project' && String(x.scopeId) === scope.projectIds![0]);
      if (t) return { value: t.value, from: 'project' };
    }
    if (scope.projectIds === null) {
      const dept = of.find((x) => x.scope === 'department');
      if (dept) return { value: dept.value, from: 'department' };
    }
    // No department target: the projects' own targets add up for totals (never for rates).
    const projects = of.filter((x) => x.scope === 'project' && (scope.projectIds === null || scope.projectIds.includes(String(x.scopeId))));
    if (projects.length && metric.unit !== 'bp' && scope.projectIds?.length !== 1) return { value: projects.reduce((s, t) => s + t.value, 0), from: 'projects_sum' };
    // «30% فأعلى», «3% فأعلى» [MKT §4]: the spec's own target stands until the manager sets one.
    if (metric.defaultTarget !== null && metric.defaultTarget !== undefined && !platform) return { value: metric.defaultTarget, from: 'spec' };
    return { value: null, from: null };
  };
}

export interface MktCard {
  code: string;
  nameAr: string;
  unit: MktMetricUnit;
  direction: 'higher' | 'lower';
  period: string;
  actual: number | null;
  target: number | null;
  targetFrom: string | null;
  /** «نسبة الإنجاز», «المتبقي» [MKT §13]. */
  achievementBp: number | null;
  remaining: number | null;
  status: MktKpiStatus;
  statusAr: string;
  expectedNow: number | null;
  pace: 'ahead' | 'behind' | null;
  /** Which sources feed the figure, so a typed number is never read as a system one. */
  sources: MktActualSource[];
  /**
   * «آخر إدخال» [DECISIONS §45 Q21; MKT §12.2]: when the typed or imported number behind the figure was last entered —
   * the time it last changed; null for a figure the system counts.
   */
  enteredAt: Date | null;
  pendingSlice: string | null;
  link: string | null;
}

/** [MKT §13 مثال توضيحي]: target 20, done 15 on the 20th → 75%, remaining 5, «قيد التنفيذ». */
export function cardStatus(actual: number | null, target: number | null, direction: 'higher' | 'lower', period: string, now = new Date()): MktKpiStatus {
  const base = kpiStatus(actual, target, direction);
  if (base === 'below' && direction === 'higher' && now < periodBounds(period).to) return 'in_progress';
  return base;
}

const qs = (params: Record<string, string | undefined | null>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
};
function cardLink(m: Metric, period: string, scope: Scope): string | null {
  const projectId = scope.projectIds?.length === 1 ? scope.projectIds[0] : undefined;
  const common = { period, projectId, campaignId: scope.campaignId, platform: scope.platform };
  if (m.computeKey && m.computeKey in COMPUTED_CONTENT) return `/marketing/content${qs({ ...common, contentType: COMPUTED_CONTENT[m.computeKey] ?? undefined })}`;
  if (m.computeKey === 'campaigns.executed') return `/marketing/campaigns${qs({ period, projectId })}`;
  if (m.computeKey === 'plan.operating_adherence') return `/marketing/plans${qs({ kind: 'operating', year: period.slice(0, 4) })}`;
  if (m.computeKey === 'plan.content_adherence') return `/marketing/plans${qs({ kind: 'content_month', year: period.slice(0, 4), month: String(Number(period.slice(5))) })}`;
  // «المصروفات التسويقية» and CAC open the expenses Finance paid in that month — the same total as the card.
  if (m.computeKey === 'expenses.paid' || m.computeKey === 'cac') return `/marketing/expenses${qs({ paidPeriod: period, state: 'paid', projectId, campaignId: scope.campaignId })}`;
  if (m.computeKey === 'leads.to_sales') return `/marketing/leads${qs({ period, projectId, campaignId: scope.campaignId })}`;
  if (m.computeKey && PENDING_SLICE[m.computeKey]) return null;
  if (projectId) return `/marketing/projects/${projectId}${qs({ tab: 'analysis', period })}`;
  return `/marketing/reports${qs({ report: 'marketing.report.target_vs_actual', from: period, to: period })}`;
}

/**
 * The department-wide card's own list of a built-in metric for a month — what a line of «الملخص الأسبوعي» opens, on the
 * month the week ends in (Marketing's lists filter by month).
 */
export function builtinCardLink(code: string, period: string): string | null {
  const m = MKT_BUILTIN_METRICS.find((x) => x.code === code);
  return m ? cardLink({ code: m.code, nameAr: m.nameAr, unit: m.unit, direction: m.direction, kind: 'builtin', computeKey: m.computeKey ?? null }, period, { projectIds: null }) : null;
}

/** Cards for a list of metric codes in one month and scope. */
export async function buildCards(codes: string[], period: string, scope: Scope, now = new Date()): Promise<MktCard[]> {
  const defs = await metrics(true);
  const byCode = new Map(defs.map((m) => [m.code, m]));
  const all = await cells([period], scope);
  const sums = new Map<string, { value: number; sources: Set<MktActualSource>; enteredAt: Date | null }>();
  const later = (a: Date | null, b: Date | null | undefined) => (b && (!a || b > a) ? b : a);
  for (const c of all) {
    const cur = sums.get(c.metricCode) ?? { value: 0, sources: new Set<MktActualSource>(), enteredAt: null };
    cur.value += c.value;
    cur.sources.add(c.source);
    // The shown entry of a typed or imported cell says when it was entered (Q21).
    if (c.source !== 'computed') cur.enteredAt = later(cur.enteredAt, c.all[0]?.at ?? null);
    sums.set(c.metricCode, cur);
  }
  const target = await targetsFor([period], scope);
  const out: MktCard[] = [];
  for (const code of codes) {
    const m = byCode.get(code) ?? (code === 'interactions' ? INTERACTIONS : undefined);
    if (!m) continue;
    let actual: number | null = null;
    let sources: MktActualSource[] = [];
    let enteredAt: Date | null = null;
    if (m.formula?.denominator) {
      const den = sums.get(m.formula.denominator);
      const nums = (m.formula.numerators ?? []).map((n) => sums.get(n));
      enteredAt = [den, ...nums].reduce<Date | null>((a, x) => later(a, x?.enteredAt), null);
      if (m.formula.denominator === '1') {
        // A plain sum of other metrics («عدد التفاعلات»).
        if (nums.some(Boolean)) actual = nums.reduce((s, n) => s + (n?.value ?? 0), 0);
      } else if (den?.value && nums.some(Boolean)) actual = Math.round((nums.reduce((s, n) => s + (n?.value ?? 0), 0) * 10_000) / den.value);
      sources = [...new Set([...(den ? [...den.sources] : []), ...nums.flatMap((n) => (n ? [...n.sources] : []))])];
    } else if (m.computeKey && !(m.computeKey in COMPUTED_CONTENT)) {
      actual = await computedMetric(m.computeKey, period, scope, now);
      sources = actual === null ? [] : ['computed'];
    } else {
      const s = sums.get(code);
      // A counted metric with nothing published is a real zero; a typed metric with no entry is «لا توجد بيانات».
      actual = s ? s.value : m.computeKey ? 0 : null;
      sources = s ? [...s.sources] : m.computeKey ? ['computed'] : [];
      enteredAt = s?.enteredAt ?? null;
    }
    const t = target(m, period);
    const status = cardStatus(actual, t.value, m.direction, period, now);
    const cumulative = m.unit !== 'bp' && m.direction === 'higher';
    const pace = cumulative ? kpiPace(actual, t.value, period, now) : { expectedNow: null, pace: null };
    out.push({
      code,
      nameAr: m.nameAr,
      unit: m.unit,
      direction: m.direction,
      period,
      actual,
      target: t.value,
      targetFrom: t.from,
      achievementBp: actual === null ? null : achievementBp(actual, t.value),
      remaining: actual === null || t.value === null || m.unit === 'bp' ? null : Math.max(t.value - actual, 0),
      status,
      statusAr: MKT_KPI_STATUS_AR[status],
      expectedNow: pace.expectedNow,
      pace: pace.pace,
      sources,
      enteredAt,
      pendingSlice: m.computeKey ? (PENDING_SLICE[m.computeKey] ?? null) : null,
      link: cardLink(m, period, scope),
    });
  }
  return out;
}
/**
 * The actual of one Marketing target cell for a month — the same figure Marketing's card shows for that metric, project,
 * campaign and platform — for Governance, which reads the same record [GOV §1.5; answer a; MKT §12.2]. `null` when Marketing
 * itself shows «لا توجد بيانات».
 */
export async function marketingCellActual(
  cell: { period: string; metricCode: string; projectId?: string | null; campaignId?: string | null; platform?: string | null },
  now = new Date(),
): Promise<number | null> {
  const scope: Scope = { projectIds: cell.projectId ? [cell.projectId] : null, campaignId: cell.campaignId ?? undefined, platform: cell.platform ?? undefined };
  const [card] = await buildCards([cell.metricCode], cell.period, scope, now);
  return card ? card.actual : null;
}

/** Every Marketing metric's Arabic name by code (inactive ones too), for a module showing a Marketing target cell. */
export async function metricNames(): Promise<Map<string, string>> {
  return new Map((await metrics(true)).map((m) => [m.code, m.nameAr]));
}

/** Campaign names by id, for a module showing a Marketing target cell (Governance — GOV §1.4; answer a). */
export async function campaignNames(ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((id) => Types.ObjectId.isValid(id)))];
  if (!uniq.length) return new Map();
  const rows = await MktCampaign.find({ _id: { $in: uniq } }).select('nameAr').lean();
  return new Map(rows.map((c) => [String(c._id), (c as { nameAr?: string }).nameAr ?? '']));
}

/** «عدد المشاهدات والتفاعلات» [MKT §13]: interactions = likes + comments + shares + saves (the numerator of «معدل التفاعل»). */
const INTERACTIONS: Metric = { code: 'interactions', nameAr: 'عدد التفاعلات', unit: 'count', direction: 'higher', kind: 'builtin', formula: { numerators: ['likes', 'comments', 'shares', 'saves'], denominator: '1' } };

async function scopeFrom(req: AuthedRequest, resource: string, q: { projectId?: string; campaignId?: string; platform?: string }): Promise<Scope> {
  const reach = await reachableProjectIds(req, resource);
  let projectIds = reach;
  if (q.projectId) {
    if (reach !== null && !reach.includes(q.projectId)) throw notFound();
    projectIds = [q.projectId];
  }
  if (q.campaignId) {
    const c = await MktCampaign.findOne({ _id: q.campaignId, deletedAt: null }).select('projectId').lean();
    if (!c || (projectIds !== null && !projectIds.includes(String(c.projectId)))) throw notFound();
    projectIds = [String(c.projectId)];
  }
  return { projectIds, campaignId: q.campaignId, platform: q.platform };
}

/**
 * The previous period of Marketing's cards [DECISIONS §45 Q1, Q20; MKT §12.2 «المقارنة بين الأشهر»]. Every figure is a
 * monthly cell, and a typed or imported number has no day to cut at, so a month is compared with the whole month before
 * once it is complete (completedPeriodWindow); while it runs each card says it is compared at the month's end
 * (`untilEnd`). The previous month is read with the same function, metrics and scope — a project owner's previous month
 * is his own projects' too. The colour is the metric's declared direction; rates (`bp`) change in points.
 */
async function withPrevious(cards: MktCard[], period: string, scope: Scope, now: Date) {
  const prevPeriod = shiftMonthPeriod(period, -1);
  const { window, untilEnd } = completedPeriodWindow(periodDays(period), periodDays(prevPeriod), now);
  const before = window ? new Map((await buildCards(cards.map((c) => c.code), prevPeriod, scope, now)).map((c) => [c.code, c])) : null;
  const versus = (c: MktCard): { compare: KpiComparison | null; untilEnd?: true } =>
    untilEnd ? { compare: null, untilEnd: true } : { compare: before ? compareKpi(c.actual, before.get(c.code)?.actual ?? null, { direction: c.direction, unit: c.unit }) : null };
  return { cards: cards.map((c) => ({ ...c, ...versus(c) })), window };
}

/** The ten KPIs of MKT §4 (plus the operating-plan adherence of §6.6) and the per-platform content boxes. */
export async function marketingKpis(req: AuthedRequest, q: { period?: string; projectId?: string; campaignId?: string }, now = new Date()) {
  const period = q.period ?? riyadhPeriod(now);
  const scope = await scopeFrom(req, 'marketing.kpi', q);
  const defs = (await metrics()).filter((m) => m.kpi);
  const platforms = await getSetting('marketing.platforms');
  const content = (await cells([period], scope)).filter((c) => ['posts', 'photos', 'videos', 'reels'].includes(c.metricCode));
  const kpis = await withPrevious(await buildCards(defs.map((m) => m.code), period, scope, now), period, scope, now);
  return {
    period,
    ...freshness(kpis.window, now),
    kpis: kpis.cards,
    // «خانات مستقلة لتسجيل عدد الصور والفيديوهات والريلز المنشورة لكل منصة» [MKT §4].
    contentByPlatform: [...new Set([...platforms, ...content.map((c) => c.platform ?? '')])].filter(Boolean).map((platform) => ({
      platform,
      ...Object.fromEntries(['posts', 'photos', 'videos', 'reels'].map((code) => [code, content.filter((c) => c.platform === platform && c.metricCode === code).reduce((s, c) => s + c.value, 0)])),
      sources: [...new Set(content.filter((c) => c.platform === platform).map((c) => c.source))],
    })),
    canSetTargets: await wide(req, 'marketing.kpi', 'edit'),
    scopeWide: scope.projectIds === null,
  };
}

/** The cards of MKT §13, in the spec's order. */
const DASHBOARD_CODES = ['operating_plan_adherence', 'content_adherence', 'campaigns_executed', 'posts', 'photos', 'videos', 'reels', 'views', 'interactions', 'leads', 'promo_customers', 'downloads', 'orders', 'download_to_first_order', 'spend', 'cac'];
export async function marketingDashboard(req: AuthedRequest, q: { period?: string; projectId?: string; campaignId?: string }, now = new Date()) {
  const period = q.period ?? riyadhPeriod(now);
  const scope = await scopeFrom(req, 'marketing.dashboard', q);
  const compared = await withPrevious(await buildCards(DASHBOARD_CODES, period, scope, now), period, scope, now);
  const projectRows = await MktProject.find({ deletedAt: null, ...projectFilter(scope.projectIds, '_id') }).select('number nameAr state').sort({ nameAr: 1 }).lean();
  // «مقارنة النتائج الفعلية بالمستهدف الشهري»: one line per project — content published against its target.
  const perProject = await Promise.all(
    projectRows.slice(0, 50).map(async (p) => {
      const [posts] = await buildCards(['posts'], period, { projectIds: [String(p._id)] }, now);
      return { _id: String(p._id), number: p.number, nameAr: p.nameAr, state: p.state, posts, link: `/marketing/projects/${p._id}?tab=analysis&period=${period}` };
    }),
  );
  return {
    period,
    elapsedDay: riyadhDate(now),
    ...freshness(compared.window, now),
    cards: compared.cards,
    projects: perProject,
    filters: { projects: projectRows.map((p) => ({ _id: String(p._id), nameAr: p.nameAr })) },
    scopeWide: scope.projectIds === null,
  };
}

// ------------------------------------------------------------------------------------------------
// Targets [MKT §4, §12.2] — append-only versions in the one target store [GOV §1.4; answer a; DECISIONS §34 Q16]
// ------------------------------------------------------------------------------------------------
/** Marketing's own key of a cell, `period|scope|scopeId|platform|metric` — still the `key` its screens and audits show. */
const targetKey = (t: { period: string; scope: string; scopeId?: unknown; platform?: string | null; metricCode: string }) =>
  [t.period, t.scope, t.scopeId ? String(t.scopeId) : '-', t.platform || '-', t.metricCode].join('|');
type MktFields = NonNullable<ReturnType<typeof marketingFieldsOf>>;
/** One version as Marketing has always shown it (the store's version id is the row's `_id`). */
function mktRow(f: MktFields, v: ModuleVersion) {
  return {
    _id: v._id,
    key: f.key,
    metricCode: f.metricCode,
    period: f.period,
    scope: f.scope,
    scopeId: f.scopeId,
    projectId: f.projectId,
    platform: f.platform,
    value: v.value as number,
    previousValue: v.previousValue,
    version: v.version,
    withdrawn: v.withdrawn,
    reason: v.reason || undefined,
    byUserId: v.byUserId,
    byName: v.byName,
    at: v.at,
  };
}
type MktTargetRow = ReturnType<typeof mktRow>;

/** Every version of Marketing's targets (newest first per cell, cells by key) and the current one of each cell. */
async function marketingTargets(q: { periods?: string[]; metricCode?: string }) {
  const cells = (await moduleTargets('marketing', { measures: q.metricCode ? [MKT_KPI_CODE(q.metricCode)] : /^mkt\./, periods: q.periods }))
    .map((t) => ({ t, f: marketingFieldsOf(t) }))
    .filter((x): x is { t: TargetDoc; f: MktFields } => !!x.f)
    .sort((a, b) => (a.f.key < b.f.key ? -1 : a.f.key > b.f.key ? 1 : 0));
  const versions = await moduleHistories(cells.map((x) => x.t));
  const all = cells.flatMap((x) => (versions.get(String(x.t._id)) ?? []).map((v) => mktRow(x.f, v)));
  const latest = cells.map((x) => all.find((r) => r.key === x.f.key)).filter((r): r is MktTargetRow => !!r && !r.withdrawn && r.value !== null);
  return { latest, all };
}

export async function setTarget(req: AuthedRequest, input: SetMktTargetInput) {
  await assertWide(req, 'marketing.kpi', 'edit', 'تحديد المستهدفات من صلاحيات مدير التسويق');
  const m = (await metrics()).find((x) => x.code === input.metricCode);
  if (!m) throw badRequest('مؤشر غير معروف', [{ path: 'metricCode', message: 'اختر من قائمة المؤشرات' }]);
  let projectId: string | undefined;
  if (input.scope === 'department' && input.scopeId) throw badRequest('مستهدف القسم لا يرتبط بمشروع');
  if (input.scope === 'project') {
    if (!(await MktProject.exists({ _id: input.scopeId, deletedAt: null }))) throw badRequest('المشروع غير موجود', [{ path: 'scopeId', message: 'مشروع غير معروف' }]);
    projectId = input.scopeId;
  }
  if (input.scope === 'campaign') {
    const c = await MktCampaign.findOne({ _id: input.scopeId, deletedAt: null }).select('projectId').lean();
    if (!c) throw badRequest('الحملة غير موجودة', [{ path: 'scopeId', message: 'حملة غير معروفة' }]);
    projectId = String(c.projectId);
  }
  if (input.platform && !(await getSetting('marketing.platforms')).includes(input.platform)) throw badRequest('منصة غير معرّفة', [{ path: 'platform', message: 'اختر من القائمة' }]);
  const p = projectId ? await MktProject.findById(projectId).select('ownerUserId nameAr').lean() : null;
  // A project (and a campaign's project) is Governance's «مشروع» classification; the campaign and the platform are detail.
  const cell = marketingCell({ ...input, projectId }, m, p?.nameAr);
  const last = await moduleTarget(cell);
  // «مع إمكانية تعديلها حسب الخطة التسويقية المعتمدة» [MKT §4]: every change keeps the old value and says why.
  if (last && !input.reason?.trim()) throw badRequest('سبب التعديل مطلوب', [{ path: 'reason', message: 'اذكر سبب تعديل المستهدف' }]);
  if (last && !last.withdrawn && moduleValue(last) === input.value) throw badRequest('القيمة لم تتغير');
  const doc = await writeTarget(req, (session) => setModuleTarget(cell, input.value, editorOf(req), input.reason?.trim() ?? '', { expectedVersion: last?.version ?? null, session }));
  if (projectId && p && String(p.ownerUserId) !== String(req.auth.user._id))
    await notify({ userIds: [String(p.ownerUserId)], type: 'marketing.target.changed', bodyAr: `${p.nameAr} — ${m.nameAr} — ${input.period}`, link: `/marketing/projects/${projectId}?tab=analysis&period=${input.period}` });
  return doc;
}

export async function withdrawTarget(req: AuthedRequest, id: string, reason: string) {
  await assertWide(req, 'marketing.kpi', 'edit');
  const hit = await moduleVersionById(id);
  if (!hit || !marketingFieldsOf(hit.target)) throw notFound();
  if (hit.target.withdrawn) throw conflict('المستهدف مسحوب مسبقًا');
  return writeTarget(req, (session) => withdrawModuleTarget(hit.target, editorOf(req), reason.trim(), { session }));
}

const editorOf = (req: AuthedRequest) => ({ userId: String(req.auth.user._id), name: req.auth.user.displayNameAr });

async function writeTarget(req: AuthedRequest, write: (session: ClientSession | undefined) => Promise<{ target: TargetDoc; version: ModuleVersion }>): Promise<MktTargetRow> {
  try {
    return await withTransaction(async (session) => {
      const res = await write(session);
      const v = mktRow(marketingFieldsOf(res.target)!, res.version);
      await recordAudit(actorFrom(req), { action: v.withdrawn ? 'delete' : v.version > 1 ? 'update' : 'create', resource: 'marketing.kpi', resourceId: v._id, before: v.version > 1 ? { value: v.previousValue } : undefined, after: { key: v.key, value: v.value, version: v.version, withdrawn: v.withdrawn, reason: v.reason } }, session);
      return v;
    });
  } catch (err) {
    // A concurrent second write fails instead of forking the history.
    if ((err as { code?: number }).code === 11000 || (err instanceof AppError && err.status === 409)) throw conflict('عدّل شخص آخر هذا المستهدف في الوقت نفسه، حدّث الصفحة');
    throw err;
  }
}

export async function listTargets(req: AuthedRequest, q: { period?: string; scope?: string; scopeId?: string; metricCode?: string; history?: boolean }) {
  const reach = await reachableProjectIds(req, 'marketing.kpi');
  const { all } = await marketingTargets({ periods: q.period ? [q.period] : undefined, metricCode: q.metricCode });
  const rows = all
    .filter((r) => (!q.scope || r.scope === q.scope) && (!q.scopeId || r.scopeId === q.scopeId))
    .slice(0, 5000)
    .filter((r) => reach === null || !r.projectId || reach.includes(String(r.projectId)));
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.key)) latest.set(r.key, r);
  const defs = new Map((await metrics(true)).map((m) => [m.code, m]));
  const [projects, campaigns] = await Promise.all([
    MktProject.find({ _id: { $in: rows.filter((r) => r.scope === 'project').map((r) => r.scopeId) } }).select('nameAr').lean(),
    MktCampaign.find({ _id: { $in: rows.filter((r) => r.scope === 'campaign').map((r) => r.scopeId) } }).select('nameAr').lean(),
  ]);
  const names = new Map([...projects, ...campaigns].map((x) => [String(x._id), x.nameAr]));
  const view = (r: (typeof rows)[number]) => ({ ...r, _id: String(r._id), metricNameAr: defs.get(r.metricCode)?.nameAr ?? r.metricCode, unit: defs.get(r.metricCode)?.unit ?? 'count', scopeName: r.scopeId ? (names.get(String(r.scopeId)) ?? '') : null });
  return {
    items: [...latest.values()].filter((r) => !r.withdrawn).map(view),
    history: q.history ? rows.map(view) : undefined,
    canEdit: await wide(req, 'marketing.kpi', 'edit'),
  };
}

// ------------------------------------------------------------------------------------------------
// The analysis form of a project [MKT §12]
// ------------------------------------------------------------------------------------------------
async function formCodes(projectId: Id, defs: Metric[]) {
  const form = await MktAnalysisForm.findOne({ projectId }).sort({ version: -1 }).lean();
  // Until the manager designs the form, every optional field of §12.1 is offered.
  const codes = form?.metricCodes ?? defs.filter((m) => m.analysis).map((m) => m.code);
  return { form, codes: codes.filter((c) => defs.some((m) => m.code === c)) };
}

/** «يستطيع مدير القسم اختيار الحقول المطلوبة لكل مشروع» [MKT §12.2]. */
export async function saveAnalysisForm(req: AuthedRequest, projectId: string, metricCodes: string[]) {
  const p = await loadProjectFor(req, projectId, 'marketing.analysis', 'edit');
  if (!(await wide(req, 'marketing.analysis', 'edit'))) throw forbidden('تصميم نموذج المتابعة من صلاحيات مدير التسويق');
  const known = new Set((await metrics()).map((m) => m.code));
  const unknown = metricCodes.filter((c) => !known.has(c));
  if (unknown.length) throw badRequest('مؤشر غير معروف في النموذج', { unknown });
  const last = await MktAnalysisForm.findOne({ projectId: p._id }).sort({ version: -1 }).lean();
  const doc = await MktAnalysisForm.create({ projectId: p._id, version: (last?.version ?? 0) + 1, metricCodes: [...new Set(metricCodes)], byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
  await recordAudit(actorFrom(req), { action: last ? 'update' : 'create', resource: 'marketing.analysis', resourceId: String(p._id), before: last ? { metricCodes: last.metricCodes } : undefined, after: { metricCodes: doc.metricCodes, version: doc.version } });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'analysis_form_changed', note: `الإصدار ${doc.version}` });
  return { version: doc.version, metricCodes: doc.metricCodes };
}

/** «التقارير والتحليل» of one project: the form, monthly targets, actuals per platform and campaign, month comparison. */
export async function projectAnalysis(req: AuthedRequest, projectId: string, q: { period?: string; from?: string; to?: string; campaignId?: string; platform?: string }, now = new Date()) {
  const p = await loadProjectFor(req, projectId, 'marketing.analysis', 'view');
  const period = q.period ?? riyadhPeriod(now);
  const defs = await metrics();
  const { form, codes } = await formCodes(p._id, defs);
  const scope: Scope = { projectIds: [String(p._id)], campaignId: q.campaignId, platform: q.platform };
  const derived = defs.filter((m) => m.formula && [...(m.formula.numerators ?? []), m.formula.denominator].every((c) => !c || codes.includes(c))).map((m) => m.code);
  const shown = [...new Set([...codes, ...derived])];
  const cards = await buildCards(shown, period, scope, now);
  const breakdown = (await cells([period], scope)).filter((c) => shown.includes(c.metricCode));
  const months = periodsBetween(q.from ?? shiftMonthPeriod(period, -5), q.to ?? period);
  const history = await Promise.all(months.map(async (m) => ({ period: m, values: Object.fromEntries((await buildCards(shown, m, scope, now)).map((c) => [c.code, { actual: c.actual, target: c.target, status: c.status }])) })));
  const [campaigns, note] = await Promise.all([
    MktCampaign.find({ projectId: p._id, deletedAt: null }).select('number nameAr').sort({ startDate: -1 }).lean(),
    MktAnalysisNote.findOne({ projectId: p._id, period, campaignId: q.campaignId ?? null, platform: q.platform ?? null }).sort({ at: -1 }).lean(),
  ]);
  const cm = new Map(campaigns.map((c) => [String(c._id), c.nameAr]));
  const byCode = new Map(defs.map((m) => [m.code, m]));
  return {
    project: { _id: String(p._id), number: p.number, nameAr: p.nameAr, platforms: p.platforms },
    period,
    form: { version: form?.version ?? 0, designed: !!form, metricCodes: codes, byName: form?.byName ?? null, at: form?.at ?? null },
    available: defs.filter((m) => m.analysis || codes.includes(m.code)).map((m) => ({ code: m.code, nameAr: m.nameAr, unit: m.unit, kind: m.kind, description: m.description ?? '' })),
    cards,
    entryMetrics: codes.map((c) => byCode.get(c)!).filter(isTyped).map((m) => ({ code: m.code, nameAr: m.nameAr, unit: m.unit, counted: !!m.computeKey })),
    cells: breakdown.map((c) => ({ metricCode: c.metricCode, campaignId: c.campaignId, campaignName: c.campaignId ? (cm.get(c.campaignId) ?? '') : null, platform: c.platform, value: c.value, source: c.source, all: c.all })),
    history,
    campaigns: campaigns.map((c) => ({ _id: String(c._id), number: c.number, nameAr: c.nameAr })),
    note: note ? { topRegions: note.topRegions, notes: note.notes ?? '', byName: note.byName ?? '', at: note.at } : null,
    can: {
      design: await wide(req, 'marketing.analysis', 'edit'),
      record: await canOnProject(req, 'marketing.analysis', 'create', p),
      setTargets: await wide(req, 'marketing.kpi', 'edit'),
    },
  };
}

async function assertCell(projectId: Id, r: { metricCode: string; campaignId?: string; platform?: string }, defs: Metric[], path = '') {
  const m = defs.find((x) => x.code === r.metricCode);
  if (!m) throw badRequest('مؤشر غير معروف', [{ path: `${path}metricCode`, message: 'اختر من قائمة المؤشرات' }]);
  if (!isTyped(m)) throw badRequest(`«${m.nameAr}» يُحسب من النظام ولا يُدخل يدويًا`, [{ path: `${path}metricCode`, message: 'مؤشر محسوب' }]);
  if (r.campaignId && !(await MktCampaign.exists({ _id: r.campaignId, projectId, deletedAt: null }))) throw badRequest('الحملة ليست من هذا المشروع', [{ path: `${path}campaignId`, message: 'اختر حملة من المشروع' }]);
  if (r.platform && !(await getSetting('marketing.platforms')).includes(r.platform)) throw badRequest('منصة غير معرّفة', [{ path: `${path}platform`, message: 'اختر من القائمة' }]);
}

/** «تسجيل النتائج الفعلية لكل منصة وحملة» [MKT §12.2]: a new entry; the previous one of the same cell and source is kept. */
export async function recordActual(req: AuthedRequest, input: RecordMktActualInput) {
  const p = await loadProjectFor(req, input.projectId, 'marketing.analysis', 'create');
  await assertCell(p._id, input, await metrics());
  if (input.period > riyadhPeriod()) throw badRequest('لا تُسجَّل نتائج لشهر لم يبدأ', [{ path: 'period', message: 'شهر مستقبلي' }]);
  const cell = cellKey(input);
  const prev = await MktActual.findOne({ cell, source: input.source }).sort({ at: -1 }).select('_id value').lean();
  const doc = await MktActual.create({ ...input, cell, asOf: input.asOf ?? new Date(), supersedesId: prev?._id, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
  await recordAudit(actorFrom(req), { action: prev ? 'update' : 'create', resource: 'marketing.analysis', resourceId: String(doc._id), before: prev ? { value: prev.value } : undefined, after: { cell, value: input.value, source: input.source } });
  return { _id: String(doc._id), cell, source: doc.source };
}

/**
 * «استيرادها من المنصات عند توفر الربط التقني، مع تسجيل مصدر البيانات وتاريخ تحديثها» [MKT §12.2 ملاحظة]: rows read from a
 * platform export are stored as `imported` with the file or tool named; all rows of one import share a batch id.
 */
export async function importActuals(req: AuthedRequest, input: ImportMktActualsInput) {
  const p = await loadProjectFor(req, input.projectId, 'marketing.analysis', 'create');
  const defs = await metrics();
  for (const [i, r] of input.rows.entries()) await assertCell(p._id, r, defs, `rows.${i}.`);
  if (input.period > riyadhPeriod()) throw badRequest('لا تُسجَّل نتائج لشهر لم يبدأ', [{ path: 'period', message: 'شهر مستقبلي' }]);
  const batchId = randomUUID();
  const at = new Date();
  await withTransaction(async (session) => {
    await MktActual.create(
      input.rows.map((r) => ({ ...r, period: input.period, projectId: p._id, cell: cellKey({ ...r, period: input.period, projectId: p._id }), source: 'imported', sourceDetail: input.sourceDetail, asOf: input.asOf ?? at, batchId, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at })),
      { session, ordered: true },
    );
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.analysis', resourceId: batchId, after: { projectId: String(p._id), period: input.period, rows: input.rows.length, sourceDetail: input.sourceDetail } }, session);
  });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'actuals_imported', note: `${input.sourceDetail} — ${input.rows.length}` });
  return { batchId, rows: input.rows.length };
}

/**
 * Figures fetched by a platform adapter [MKT §12.2 ملاحظة]: written as «مستورد» with the adapter and the time as the
 * source, exactly like a file import, so they are never mixed with typed figures. Unknown metric codes are skipped.
 * The entry is the system's, on behalf of the manager who linked the account.
 */
export async function systemImportActuals(input: { projectId: Id; period: string; platform: string; sourceDetail: string; rows: { metricCode: string; value: number }[]; onBehalfOfUserId: Id | null | undefined }): Promise<number> {
  const known = new Set((await metrics()).filter((m) => !m.formula && !m.computeKey).map((m) => m.code));
  const rows = input.rows.filter((r) => known.has(r.metricCode) && Number.isFinite(r.value) && r.value >= 0);
  if (!rows.length) return 0;
  const at = new Date();
  const batchId = randomUUID();
  await MktActual.create(
    rows.map((r) => ({ metricCode: r.metricCode, value: Math.round(r.value), platform: input.platform, period: input.period, projectId: input.projectId, cell: cellKey({ metricCode: r.metricCode, platform: input.platform, period: input.period, projectId: input.projectId }), source: 'imported' as const, sourceDetail: input.sourceDetail, asOf: at, batchId, byUserId: input.onBehalfOfUserId ?? undefined, byName: 'النظام', at })),
  );
  return rows.length;
}

/** Every entry of a cell, newest first — «الاحتفاظ بالبيانات التاريخية» and the proof that nothing is overwritten. */
export async function actualEntries(req: AuthedRequest, projectId: string, q: { period: string; metricCode: string; campaignId?: string; platform?: string }) {
  const p = await loadProjectFor(req, projectId, 'marketing.analysis', 'view');
  const items = await MktActual.find({ cell: cellKey({ ...q, projectId: p._id }) }).sort({ at: -1 }).lean();
  return { items };
}

export async function saveAnalysisNote(req: AuthedRequest, projectId: string, input: { period: string; campaignId?: string; platform?: string; topRegions: string[]; notes?: string }) {
  const p = await loadProjectFor(req, projectId, 'marketing.analysis', 'create');
  const doc = await MktAnalysisNote.create({ ...input, campaignId: input.campaignId ?? null, platform: input.platform ?? null, projectId: p._id, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
  await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.analysis', resourceId: String(doc._id), after: doc });
  return { _id: String(doc._id) };
}

// Helpers the reports reuse.
export { cells as analysisCells, metrics as activeMetrics, plannedContent, targetsFor, userNames };
export const targetKeyOf = targetKey;
export type { Metric as MktMetricRow };
