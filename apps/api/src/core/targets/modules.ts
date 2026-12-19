import type { ClientSession } from 'mongoose';
import {
  CS_KPIS,
  IT_KPIS,
  MKT_KPI_CODE,
  PRC_KPIS,
  SALES_SERVICE_TYPE_AR,
  SUS_KPIS,
  type TargetClassificationKind,
  type TargetDirection,
  type TargetEditorRole,
  type TargetPeriodKind,
  type TargetUnit,
} from '@eayni/shared';
import { Department } from '../org/model';
import { Target, TargetVersion, type TargetDoc } from './model';
import { badRequest } from '../http/errors';
import { changeTarget, createTarget, crossedBounds, targetKey } from './service';

/** A module's value against the other bound Governance set on the same cell (owner 2026-12-09). */
export const CROSSED_MODULE_AR = {
  aboveMax: 'المستهدف أعلى من الحد الأقصى الذي حددته الحوكمة والرقابة لهذا المستهدف: أدخل قيمة لا تزيد عليه',
  belowMin: 'المستهدف أقل من الحد الأدنى الذي حددته الحوكمة والرقابة لهذا المستهدف: أدخل قيمة لا تقل عنه',
} as const;

/**
 * The module adapter of the one target store [GOV §1.4, §1.5; answer a; plan §3, §4.4, §15 g6; DECISIONS §34 Q16]. The
 * six modules that let their manager set KPI targets (Sales, Customer Service, Procurement, IT, Marketing,
 * Sustainability) read and write their targets here — never their own collections any more. A module speaks of one value
 * per cell; the store keeps a minimum and a maximum, so the value is the bound the measure's direction looks at (higher
 * is better → the minimum, lower is better → the maximum) and the other bound, when Governance set one, is kept. A cell is
 * the same record whoever writes it: the measure is the KPI registry code, a service, material or project is the
 * classification Governance uses, and only the detail Governance has no notion of (a Sales rep, a Marketing campaign or
 * platform) goes in `scope`. Every write is a new version (golden rule 3), made by the module's role (`module`).
 */
export type ModuleSource = 'sales' | 'cs' | 'procurement' | 'it' | 'marketing' | 'sustainability' | 'ops';
/** GOV-a [DECISIONS §44]: Operations joins the six — its measures come with its monthly report (OR6). */
export const MODULE_SOURCES: readonly ModuleSource[] = ['sales', 'cs', 'procurement', 'it', 'marketing', 'sustainability', 'ops'];

export interface ModuleCell {
  /** The module; it is also the code of the module's department (the responsible department of the cell). */
  source: ModuleSource;
  /** `YYYY-MM`, `YYYY-Qn` or `YYYY`. */
  period: string;
  measure: string;
  unit: TargetUnit;
  direction: TargetDirection;
  classification?: { kind: TargetClassificationKind; ref: string; labelAr: string } | null;
  scope?: { userId?: string; campaignId?: string; platform?: string } | null;
  /** Stored value = the module's value × factor (Sustainability keeps tons of a measure stored in kilograms). */
  factor?: number;
}
export interface ModuleEditor {
  userId: string;
  name: string;
}
/** One version as a module shows it: its single value and the value it replaced. */
export interface ModuleVersion {
  /** The `TargetVersion` id — what a module returns and later accepts (Sales and Marketing withdraw by it). */
  _id: string;
  targetId: string;
  version: number;
  value: number | null;
  previousValue: number | null;
  withdrawn: boolean;
  reason: string;
  byUserId: unknown;
  byName?: string;
  byRole: TargetEditorRole;
  at: Date;
}

/** `YYYY-MM` monthly, `YYYY-Qn` quarterly, `YYYY` yearly. */
export function periodShape(period: string): { year: number; periodKind: TargetPeriodKind } {
  const year = Number(period.slice(0, 4));
  if (/^\d{4}-Q[1-4]$/.test(period)) return { year, periodKind: 'quarterly' };
  if (/^\d{4}$/.test(period)) return { year, periodKind: 'yearly' };
  return { year, periodKind: 'monthly' };
}

/** The cell's unique key (Q16) — the same one Governance's form produces for the same cell (no site). */
export function moduleKey(cell: ModuleCell): string {
  return targetKey({ measure: cell.measure, period: cell.period, siteId: null, departmentCode: cell.source, classification: cell.classification ?? null, scope: cell.scope ?? null });
}

// Conversions keep the module's own numbers exact (a tenth of a ton stays a tenth of a ton after the round trip).
/** A module's value in the measure's stored unit. */
export const toStored = (v: number, factor = 1) => (factor === 1 ? v : Math.round(v * factor * 1e6) / 1e6);
/** A stored value in the module's unit. */
export const fromStored = (v: number | null | undefined, factor = 1) => (v === null || v === undefined ? null : factor === 1 ? v : Math.round((v / factor) * 1e9) / 1e9);

/** The bound a direction looks at: the minimum when higher is better, the maximum when lower is better. */
export function boundOf(direction: string, t: { minValue?: number | null; maxValue?: number | null }): number | null {
  return (direction === 'lower' ? t.maxValue : t.minValue) ?? null;
}
/** A target's value as the module shows it; null when withdrawn or without the module's bound. */
export function moduleValue(t: Pick<TargetDoc, 'direction' | 'minValue' | 'maxValue' | 'withdrawn'>, factor = 1): number | null {
  if (t.withdrawn) return null;
  return fromStored(boundOf(t.direction, t), factor);
}

/** No site, no classification and no module detail — the only cells a KPI module (CS, Procurement, IT, SUS) can show. */
export function isPlainCell(t: Pick<TargetDoc, 'siteId' | 'classification' | 'scope'>): boolean {
  const s = (t.scope ?? {}) as Record<string, unknown>;
  return !t.siteId && !t.classification?.kind && !['userId', 'dimension', 'dimensionKey', 'projectId', 'campaignId', 'platform'].some((k) => s[k]);
}

export async function moduleTarget(cell: ModuleCell, session?: ClientSession): Promise<TargetDoc | null> {
  return (await Target.findOne({ key: moduleKey(cell) }).session(session ?? null).lean()) as unknown as TargetDoc | null;
}
export async function currentModuleValue(cell: ModuleCell): Promise<number | null> {
  const t = await moduleTarget(cell);
  return t ? moduleValue(t, cell.factor) : null;
}

/** The module's targets of some measures (and periods), any version; the module decides which cells it can show. */
export async function moduleTargets(source: ModuleSource, q: { measures: string[] | RegExp; periods?: string[]; periodPattern?: RegExp; extra?: Record<string, unknown>; limit?: number }): Promise<TargetDoc[]> {
  const filter: Record<string, unknown> = { departmentCode: source, siteId: null, measure: q.measures instanceof RegExp ? q.measures : { $in: q.measures }, ...(q.extra ?? {}) };
  if (q.periods) filter.period = { $in: q.periods };
  else if (q.periodPattern) filter.period = q.periodPattern;
  return (await Target.find(filter).sort({ period: -1, measure: 1 }).limit(q.limit ?? 5000).lean()) as unknown as TargetDoc[];
}

type VersionRow = { _id: unknown; targetId: unknown; version: number; minValue?: number | null; maxValue?: number | null; withdrawn?: boolean | null; reason?: string | null; byUserId: unknown; byName?: string | null; byRole: string; at: Date };
/** The versions of a target as a module shows them, newest first. */
export function moduleVersionsOf(t: Pick<TargetDoc, 'direction'>, rows: VersionRow[], factor = 1): ModuleVersion[] {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const out = asc.map((v, i) => {
    const prev = i > 0 ? asc[i - 1] : null;
    return {
      _id: String(v._id),
      targetId: String(v.targetId),
      version: v.version,
      value: fromStored(boundOf(t.direction, v), factor),
      // As the modules kept it: the value replaced, none after a withdrawal.
      previousValue: prev && !prev.withdrawn ? fromStored(boundOf(t.direction, prev), factor) : null,
      withdrawn: !!v.withdrawn,
      reason: v.reason ?? '',
      byUserId: v.byUserId,
      byName: v.byName ?? undefined,
      byRole: v.byRole as TargetEditorRole,
      at: v.at,
    };
  });
  return out.reverse();
}
/** Versions of many targets at once, newest first per target. */
export async function moduleHistories(targets: TargetDoc[], factorOf: (t: TargetDoc) => number = () => 1, session?: ClientSession): Promise<Map<string, ModuleVersion[]>> {
  const rows = (await TargetVersion.find({ targetId: { $in: targets.map((t) => t._id) } }).session(session ?? null).lean()) as unknown as VersionRow[];
  const byTarget = new Map<string, VersionRow[]>();
  for (const r of rows) byTarget.set(String(r.targetId), [...(byTarget.get(String(r.targetId)) ?? []), r]);
  return new Map(targets.map((t) => [String(t._id), moduleVersionsOf(t, byTarget.get(String(t._id)) ?? [], factorOf(t))]));
}

/** A version by its id and the target it belongs to (Sales and Marketing withdraw by a version id). */
export async function moduleVersionById(id: string): Promise<{ target: TargetDoc; versionId: string } | null> {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const v = await TargetVersion.findById(id).select('targetId').lean();
  if (!v) return null;
  const target = (await Target.findById(v.targetId).lean()) as unknown as TargetDoc | null;
  return target ? { target, versionId: id } : null;
}

async function departmentIdOf(code: string, session?: ClientSession): Promise<string | null> {
  const d = await Department.findOne({ code, deletedAt: null }).select('_id').session(session ?? null).lean();
  return d ? String(d._id) : null;
}
async function versionOf(t: TargetDoc, version: number, factor: number, session?: ClientSession): Promise<ModuleVersion> {
  const rows = (await TargetVersion.find({ targetId: t._id, version: { $in: [version - 1, version] } }).session(session ?? null).lean()) as unknown as VersionRow[];
  return moduleVersionsOf(t, rows, factor)[0];
}

/**
 * Set a module's single value on a cell: version 1 of a new cell, or a new version of the existing one (whoever made it).
 * `expectedVersion` is the version the module read before checking its rules (null: the cell did not exist); someone
 * saving in between makes the core refuse (409). The other bound, set by Governance, is kept.
 */
export async function setModuleTarget(cell: ModuleCell, value: number, by: ModuleEditor, reason: string, opts: { expectedVersion: number | null; session?: ClientSession }): Promise<{ target: TargetDoc; version: ModuleVersion }> {
  const factor = cell.factor ?? 1;
  const stored = toStored(value, factor);
  const editor = { userId: by.userId, name: by.name, role: 'module' as const };
  const session = opts.session;
  if (opts.expectedVersion === null) {
    const { year, periodKind } = periodShape(cell.period);
    const t = await createTarget(
      {
        source: cell.source,
        year,
        periodKind,
        period: cell.period,
        siteId: null,
        departmentId: await departmentIdOf(cell.source, session),
        departmentCode: cell.source,
        classification: cell.classification ?? null,
        measure: cell.measure,
        unit: cell.unit,
        direction: cell.direction,
        scope: cell.scope ?? null,
      },
      cell.direction === 'lower' ? { minValue: null, maxValue: stored } : { minValue: stored, maxValue: null },
      editor,
      reason,
      session,
    );
    return { target: t, version: await versionOf(t, 1, factor, session) };
  }
  const current = await moduleTarget(cell, session);
  if (!current) throw new Error('module target vanished');
  const values = cell.direction === 'lower' ? { minValue: current.minValue ?? null, maxValue: stored } : { minValue: stored, maxValue: current.maxValue ?? null };
  // Governance's other bound stays: the module's value may not cross it (owner 2026-12-09).
  if (crossedBounds(values))
    throw badRequest(
      cell.direction === 'lower' ? CROSSED_MODULE_AR.belowMin : CROSSED_MODULE_AR.aboveMax,
      [{ path: 'value', message: cell.direction === 'lower' ? CROSSED_MODULE_AR.belowMin : CROSSED_MODULE_AR.aboveMax }],
    );
  const res = await changeTarget(String(current._id), opts.expectedVersion, { ...values, developmentActions: current.developmentActions ?? '', withdrawn: false }, editor, reason, session);
  if (!res) throw new Error('module target vanished');
  return { target: res.after, version: await versionOf(res.after, res.after.version, factor, session) };
}

/** Withdraw a cell: a new version that keeps the values and says why [SAL §11.1 «أي تعديل أو سحب»]. */
export async function withdrawModuleTarget(t: TargetDoc, by: ModuleEditor, reason: string, opts: { factor?: number; session?: ClientSession } = {}): Promise<{ target: TargetDoc; version: ModuleVersion }> {
  const res = await changeTarget(String(t._id), t.version, { minValue: t.minValue ?? null, maxValue: t.maxValue ?? null, developmentActions: t.developmentActions ?? '', withdrawn: true }, { userId: by.userId, name: by.name, role: 'module' }, reason, opts.session);
  if (!res) throw new Error('module target vanished');
  return { target: res.after, version: await versionOf(res.after, res.after.version, opts.factor ?? 1, opts.session) };
}

// ------------------------------------------------------------------------------------------------
// The cells of each module — one place, so a module's screen and the takeover build the same key
// ------------------------------------------------------------------------------------------------

/** Sales [SAL §11.1]: revenue → `sales.revenue` (halalas), quantity → `sales.tons_sold` (kg), both in the registry. */
export const SALES_MEASURES = { revenue: 'sales.revenue', quantity: 'sales.tons_sold' } as const;
export interface SalesTargetFields {
  period: string;
  scope: string;
  userId?: string | null;
  dimension?: string | null;
  dimensionKey?: string | null;
  metric?: string | null;
}
/** A Sales target's cell: a service or a material is Governance's classification; a rep is module detail (`scope`). */
export function salesCell(f: SalesTargetFields, materialLabel?: string): ModuleCell {
  const metric = f.metric === 'quantity' ? 'quantity' : 'revenue';
  const dimension = f.dimension ?? 'none';
  return {
    source: 'sales',
    period: f.period,
    measure: SALES_MEASURES[metric],
    unit: metric === 'quantity' ? 'kg' : 'halalas',
    direction: 'higher',
    classification:
      dimension === 'service' && f.dimensionKey
        ? { kind: 'service', ref: f.dimensionKey, labelAr: (SALES_SERVICE_TYPE_AR as Record<string, string>)[f.dimensionKey] ?? f.dimensionKey }
        : dimension === 'material' && f.dimensionKey
          ? { kind: 'material', ref: f.dimensionKey, labelAr: materialLabel ?? f.dimensionKey }
          : null,
    scope: f.scope === 'user' && f.userId ? { userId: String(f.userId) } : null,
  };
}
/** The Sales fields of a target, or null when Sales cannot show the cell (a site, a project, a campaign…). */
export function salesFieldsOf(t: TargetDoc) {
  const s = (t.scope ?? {}) as Record<string, unknown>;
  if (t.siteId || s.projectId || s.campaignId || s.platform || s.dimension || s.dimensionKey) return null;
  const kind = t.classification?.kind ?? null;
  if (kind && kind !== 'service' && kind !== 'material') return null;
  const metric = t.measure === SALES_MEASURES.quantity ? 'quantity' : t.measure === SALES_MEASURES.revenue ? 'revenue' : null;
  if (!metric || t.periodKind !== 'monthly') return null;
  const userId = s.userId ? String(s.userId) : undefined;
  const f = { period: t.period, scope: userId ? 'user' : 'department', userId, dimension: (kind ?? 'none') as string, dimensionKey: kind ? (t.classification?.ref ?? undefined) : undefined, metric };
  return { ...f, key: [f.period, f.scope, f.userId ?? '-', f.dimension, f.dimensionKey ?? '-', f.metric].join('|') };
}

type KpiModule = 'cs' | 'procurement' | 'it' | 'sustainability';
const KPI_LISTS: Record<KpiModule, readonly { code: string; unit: string; direction: string }[]> = { cs: CS_KPIS, procurement: PRC_KPIS, it: IT_KPIS, sustainability: SUS_KPIS };
/** The KPI codes a module sets monthly (or by its own period) targets for — the registry codes themselves. */
export function kpiCodesOf(source: KpiModule): string[] {
  return KPI_LISTS[source].map((k) => k.code);
}
/**
 * A KPI target of Customer Service, Procurement, IT or Sustainability: the measure is the KPI code, no classification.
 * Sustainability's «المواد المحولة عن المرادم (طن)» is entered in tons while its measure is kept in kilograms.
 */
export function kpiCell(source: KpiModule, kpiCode: string, period: string): ModuleCell {
  const k = KPI_LISTS[source].find((x) => x.code === kpiCode);
  return {
    source,
    period,
    measure: kpiCode,
    unit: (k?.unit ?? 'count') as TargetUnit,
    // Every list declares its KPIs' direction — Sustainability's too, all higher-is-better [SUS §3; INSIGHTS_PLAN §5 C16].
    direction: (k?.direction ?? 'higher') as TargetDirection,
    factor: kpiFactor(kpiCode),
  };
}
export function kpiFactor(kpiCode: string): number {
  return kpiCode === 'sus.tons_diverted' ? 1000 : 1;
}

/**
 * Every version of a KPI module's monthly targets as Customer Service, Procurement and IT list them: newest period first,
 * then the KPI code, then the newest version (the last 500).
 */
export async function kpiTargetRows(source: 'cs' | 'procurement' | 'it', kpiCode?: string) {
  const targets = (await moduleTargets(source, { measures: kpiCode ? [kpiCode] : kpiCodesOf(source) })).filter((t) => isPlainCell(t) && t.periodKind === 'monthly');
  const versions = await moduleHistories(targets);
  return targets
    .flatMap((t) => (versions.get(String(t._id)) ?? []).map((v) => ({ _id: v._id, kpiCode: t.measure, period: t.period, value: v.value, version: v.version, previousValue: v.previousValue, reason: v.reason, byName: v.byName ?? '', at: v.at })))
    .sort((a, b) => b.period.localeCompare(a.period) || a.kpiCode.localeCompare(b.kpiCode) || b.version - a.version)
    .slice(0, 500);
}

/** Marketing [MKT §4, §12.2]: the registry code `mkt.<metric>`; a project is the classification, a campaign and a platform are `scope`. */
export interface MarketingTargetFields {
  metricCode: string;
  period: string;
  scope: string;
  scopeId?: string | null;
  projectId?: string | null;
  platform?: string | null;
}
export function marketingCell(f: MarketingTargetFields, metric: { unit?: string | null; direction?: string | null } | undefined, projectLabel?: string): ModuleCell {
  const projectId = f.scope === 'project' ? f.scopeId : f.scope === 'campaign' ? f.projectId : null;
  return {
    source: 'marketing',
    period: f.period,
    measure: MKT_KPI_CODE(f.metricCode),
    unit: (metric?.unit === 'bp' || metric?.unit === 'halalas' ? metric.unit : 'count') as TargetUnit,
    direction: metric?.direction === 'lower' ? 'lower' : 'higher',
    classification: projectId ? { kind: 'project', ref: String(projectId), labelAr: projectLabel ?? '' } : null,
    scope: f.scope === 'campaign' || f.platform ? { ...(f.scope === 'campaign' && f.scopeId ? { campaignId: String(f.scopeId) } : {}), ...(f.platform ? { platform: f.platform } : {}) } : null,
  };
}
/** The Marketing fields of a target, or null when Marketing cannot show the cell. */
export function marketingFieldsOf(t: TargetDoc) {
  const s = (t.scope ?? {}) as Record<string, unknown>;
  if (t.siteId || s.userId || s.dimension || s.dimensionKey || t.periodKind !== 'monthly' || !t.measure.startsWith('mkt.')) return null;
  const kind = t.classification?.kind ?? null;
  if (kind && kind !== 'project') return null;
  const projectId = kind === 'project' ? (t.classification?.ref ?? null) : null;
  const campaignId = s.campaignId ? String(s.campaignId) : null;
  if (campaignId && !projectId) return null;
  const scope = campaignId ? 'campaign' : projectId ? 'project' : 'department';
  const scopeId = campaignId ?? projectId ?? undefined;
  const platform = s.platform ? String(s.platform) : undefined;
  const metricCode = t.measure.slice(4);
  return { metricCode, period: t.period, scope, scopeId, projectId: projectId ?? undefined, platform, key: [t.period, scope, scopeId ?? '-', platform || '-', metricCode].join('|') };
}
