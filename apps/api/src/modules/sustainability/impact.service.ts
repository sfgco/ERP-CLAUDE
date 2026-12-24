import { DEFAULT_SUS_INDICATORS, SUS_KPIS, susMonthSchema, type KpiComparison, type KpiComparisonWindow, type KpiDayRange, type SetSusTargetInput, type SusImpactFactorInput, type SusIndicatorInput, type SusKpiCode } from '@eayni/shared';
import { compareKpi, completedPeriodWindow, freshness, shiftMonthPeriod } from '../../core/kpi/compare';
import { badRequest, forbidden } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { achievementBp, kpiStatus, periodBounds, periodDays, periodsBetween, riyadhPeriod } from '../../core/kpi/service';
import { withTransaction } from '../../db';
import { perm, riyadhDay, wide } from './access';
import { SusDestruction, SusImpactFactor, SusIndicator, SusInitiative, type SusFactorDoc } from './model';
import { currentModuleValue, isPlainCell, kpiCell, kpiCodesOf, kpiFactor, moduleHistories, moduleTarget, moduleTargets, moduleValue, setModuleTarget } from '../../core/targets/modules';
import { assertMaterials, listMaterials, logEvent } from './service';
import { canReadWeights, monthlyMaterialKg } from './weights.service';
import type { Types } from 'mongoose';

/**
 * Impact [SUS §2.1, §11] and KPIs [SUS §3]. Impact value = tons of a material in a month × the factor in force.
 * Factors are append-only versions with source, methodology, unit and effective date, edited by the authorized role
 * (`sustainability.impact:edit`). **No factor value is seeded** (DECISIONS §26 Q4): a month without a factor shows no
 * figure. Targets are «حسب الخطة»: versions entered by the manager, none seeded.
 */

// ------------------------------------------------------------------------------------------------
// Indicators and factors
// ------------------------------------------------------------------------------------------------
async function indicatorsReady(): Promise<void> {
  if (await SusIndicator.exists({})) return;
  for (const [i, d] of DEFAULT_SUS_INDICATORS.entries()) await SusIndicator.updateOne({ code: d.code }, { $setOnInsert: { code: d.code, nameAr: d.nameAr, active: true, order: i } }, { upsert: true });
}
export const ensureSustainabilityIndicators = indicatorsReady;
export async function listIndicators() {
  await indicatorsReady();
  return (await SusIndicator.find().sort({ order: 1, nameAr: 1 }).lean()).map((i) => ({ code: i.code, nameAr: i.nameAr, unit: i.unit ?? '', active: i.active }));
}
export async function saveIndicator(req: AuthedRequest, input: SusIndicatorInput) {
  await indicatorsReady();
  const before = await SusIndicator.findOne({ code: input.code }).lean();
  // The unit of an indicator that already has factors is the unit of those factors: it is not changed under them.
  if (before && input.unit !== undefined && (before.unit ?? '') !== input.unit && (await SusImpactFactor.exists({ indicatorCode: input.code })))
    throw badRequest('لا تُغيَّر وحدة مؤشر له معاملات مسجلة', [{ path: 'unit', message: 'الوحدة مرتبطة بالمعاملات المسجلة' }]);
  await SusIndicator.updateOne({ code: input.code }, { $set: { nameAr: input.nameAr, active: input.active, ...(input.unit !== undefined ? { unit: input.unit } : {}) }, $setOnInsert: { order: await SusIndicator.countDocuments() } }, { upsert: true });
  await recordAudit(actorFrom(req), { action: before ? 'update' : 'create', resource: 'sustainability.impact', resourceId: `indicator:${input.code}`, before: before ? { nameAr: before.nameAr, unit: before.unit, active: before.active } : undefined, after: input });
  return { items: await listIndicators() };
}

const factorCard = (f: SusFactorDoc & { _id: Types.ObjectId }) => ({
  _id: String(f._id),
  materialCode: f.materialCode,
  indicatorCode: f.indicatorCode,
  value: f.value,
  unit: f.unit,
  source: f.source,
  methodology: f.methodology,
  effectiveFrom: f.effectiveFrom,
  version: f.version,
  previousValue: f.previousValue ?? null,
  reason: f.reason ?? '',
  byName: f.byName ?? '',
  at: f.at,
});
/** The factor in force on a day: the latest effective date not after it; among equals, the latest version. */
function inForce<T extends { effectiveFrom: string; version: number }>(versions: T[], day: string): T | null {
  let best: T | null = null;
  for (const v of versions) {
    if (v.effectiveFrom > day) continue;
    if (!best || v.effectiveFrom > best.effectiveFrom || (v.effectiveFrom === best.effectiveFrom && v.version > best.version)) best = v;
  }
  return best;
}
async function factorVersions() {
  const rows = await SusImpactFactor.find().sort({ version: 1 }).lean();
  const by = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) by.set(`${r.materialCode}|${r.indicatorCode}`, [...(by.get(`${r.materialCode}|${r.indicatorCode}`) ?? []), r]);
  return by;
}

export async function impactSetup(req: AuthedRequest) {
  if (!(await perm(req, 'sustainability.impact', 'view'))) throw forbidden();
  const today = riyadhDay(new Date());
  const versions = await factorVersions();
  const [materials, indicators] = await Promise.all([listMaterials(), listIndicators()]);
  return {
    materials,
    indicators,
    // One cell per material × indicator: the factor in force today (or none), the next one if dated ahead, and the history.
    factors: materials.flatMap((m) =>
      indicators.map((i) => {
        const all = versions.get(`${m.code}|${i.code}`) ?? [];
        const current = inForce(all, today);
        return { materialCode: m.code, indicatorCode: i.code, current: current ? factorCard(current) : null, history: all.map(factorCard).reverse() };
      }),
    ),
    can: { edit: await wide(req, 'sustainability.impact', 'edit'), editLists: await wide(req, 'sustainability.lists', 'edit') },
  };
}

export async function setFactor(req: AuthedRequest, input: SusImpactFactorInput) {
  await assertMaterials([input.materialCode], 'materialCode');
  await indicatorsReady();
  const indicator = await SusIndicator.findOne({ code: input.indicatorCode, active: true });
  if (!indicator) throw badRequest('المؤشر ليس من القائمة', [{ path: 'indicatorCode', message: 'اختر من مؤشرات الأثر' }]);
  // «مع توضيح وحدة القياس المستخدمة»: one unit per indicator, so its figures can be added across materials.
  if (indicator.unit && indicator.unit !== input.unit) throw badRequest(`وحدة هذا المؤشر «${indicator.unit}»`, [{ path: 'unit', message: `استخدم الوحدة «${indicator.unit}» أو عدّل وحدة المؤشر أولاً` }]);
  const last = await SusImpactFactor.findOne({ materialCode: input.materialCode, indicatorCode: input.indicatorCode }).sort({ version: -1 }).lean();
  if (last && !input.reason?.trim()) throw badRequest('اكتب سبب تعديل المعامل', [{ path: 'reason', message: 'سبب التعديل مطلوب' }]);
  const doc = await withTransaction(async (session) => {
    if (!indicator.unit) await SusIndicator.updateOne({ _id: indicator._id }, { $set: { unit: input.unit } }, { session });
    const [f] = await SusImpactFactor.create(
      [{ ...input, reason: input.reason?.trim() || undefined, version: (last?.version ?? 0) + 1, previousValue: last?.value, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }],
      { session },
    );
    await logEvent(req, { recordType: 'impact_factor', recordId: f._id, type: last ? 'factor_changed' : 'factor_set', note: `${input.materialCode} × ${input.indicatorCode}: ${last ? `${last.value} ← ` : ''}${input.value} ${input.unit}` }, session);
    await recordAudit(actorFrom(req), { action: last ? 'update' : 'create', resource: 'sustainability.impact', resourceId: String(f._id), before: last ? { value: last.value, effectiveFrom: last.effectiveFrom } : undefined, after: { ...input, version: f.version } }, session);
    return f;
  });
  return factorCard(doc.toObject());
}

// ------------------------------------------------------------------------------------------------
// Monthly totals × factors [SUS §11]
// ------------------------------------------------------------------------------------------------
const lastDayOf = (period: string): string => riyadhDay(new Date(periodBounds(period).to.getTime() - 1));

/**
 * Per month and material: kilograms, tons, and per indicator the impact value with the factor that produced it — or
 * `value: null` when no factor was in force («لم يُعتمد معامل الأثر»). Never a default factor.
 */
export async function computeImpact(fromPeriod: string, toPeriod: string) {
  const periods = periodsBetween(fromPeriod, toPeriod);
  const [kgBy, versions, materials, indicators] = await Promise.all([monthlyMaterialKg(fromPeriod, toPeriod), factorVersions(), listMaterials(), listIndicators()]);
  const name = new Map(materials.map((m) => [m.code, m.nameAr]));
  const months = periods.map((period) => {
    const day = lastDayOf(period);
    const rows = [...(kgBy.get(period)?.entries() ?? [])].map(([materialCode, kg]) => ({
      materialCode,
      materialName: name.get(materialCode) ?? materialCode,
      kg,
      impact: indicators
        .filter((i) => i.active)
        .map((i) => {
          const f = inForce(versions.get(`${materialCode}|${i.code}`) ?? [], day);
          return { indicatorCode: i.code, value: f ? (kg / 1000) * f.value : null, factor: f ? { value: f.value, unit: f.unit, source: f.source, methodology: f.methodology, effectiveFrom: f.effectiveFrom, version: f.version } : null };
        }),
    }));
    return { period, totalKg: rows.reduce((s, r) => s + r.kg, 0), materials: rows.sort((a, b) => b.kg - a.kg) };
  });
  // Totals per indicator: the sum of the materials that have a factor; `missing` names the materials left out.
  const totals = indicators
    .filter((i) => i.active)
    .map((i) => {
      let value = 0;
      let any = false;
      const missing = new Set<string>();
      for (const m of months)
        for (const r of m.materials) {
          const cell = r.impact.find((x) => x.indicatorCode === i.code);
          if (cell?.value === null || cell === undefined) missing.add(r.materialName);
          else {
            value += cell.value;
            any = true;
          }
        }
      return { indicatorCode: i.code, nameAr: i.nameAr, unit: i.unit, value: any ? value : null, missingMaterials: [...missing] };
    });
  return { from: fromPeriod, to: toPeriod, months, totals, totalKg: months.reduce((s, m) => s + m.totalKg, 0), indicators };
}
export async function impactSummary(req: AuthedRequest, q: { from?: string; to?: string }) {
  if (!(await canReadWeights(req))) throw forbidden();
  const to = q.to ?? riyadhPeriod();
  const from = q.from ?? `${to.slice(0, 4)}-01`;
  if (from > to) throw badRequest('بداية الفترة بعد نهايتها');
  return computeImpact(from, to);
}

// ------------------------------------------------------------------------------------------------
// KPI targets and the dashboard [SUS §3, §14]
// ------------------------------------------------------------------------------------------------
const KPI = new Map(SUS_KPIS.map((k) => [k.code as string, k]));
/** Months (`YYYY-MM`) a KPI period covers: a month, a quarter `YYYY-Qn` or a year. */
export function kpiPeriodMonths(period: string): { from: string; to: string } {
  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  if (q) return { from: `${q[1]}-${String((Number(q[2]) - 1) * 3 + 1).padStart(2, '0')}`, to: `${q[1]}-${String(Number(q[2]) * 3).padStart(2, '0')}` };
  if (/^\d{4}$/.test(period)) return { from: `${period}-01`, to: `${period}-12` };
  return { from: period, to: period };
}
export function kpiPeriodOf(kind: 'month' | 'quarter' | 'year', month: string): string {
  if (kind === 'month') return month;
  if (kind === 'year') return month.slice(0, 4);
  return `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5)) / 3)}`;
}
/**
 * Does a period match the KPI's own periodicity (a month, a quarter or a year)? A month goes through the shared strict
 * month schema — month 13 and 00 are not months (DECISIONS §38.1; INSIGHTS_PLAN §5 C11: the comparison reads these periods).
 */
function periodFits(code: string, period: string): boolean {
  const kind = KPI.get(code)?.period;
  return kind === 'month' ? susMonthSchema.safeParse(period).success : kind === 'quarter' ? /^\d{4}-Q[1-4]$/.test(period) : /^\d{4}$/.test(period);
}
function assertPeriodShape(code: string, period: string) {
  const kind = KPI.get(code)?.period;
  if (!periodFits(code, period)) throw badRequest('فترة المستهدف لا تطابق دورية المؤشر', [{ path: 'period', message: kind === 'month' ? 'شهري: YYYY-MM' : kind === 'quarter' ? 'ربع سنوي: YYYY-Q1' : 'سنوي: YYYY' }]);
}

export async function listTargets(req: AuthedRequest, q: { kpiCode?: string; year?: number }) {
  if (!(await perm(req, 'sustainability.kpi', 'view'))) throw forbidden();
  // The one target store [GOV §1.4; answer a]; «المواد المحولة عن المرادم» is shown in tons as it was entered.
  const targets = (await moduleTargets('sustainability', { measures: q.kpiCode ? [q.kpiCode] : kpiCodesOf('sustainability'), periodPattern: q.year ? new RegExp(`^${q.year}`) : undefined })).filter((t) => isPlainCell(t) && periodFits(t.measure, t.period));
  const versions = await moduleHistories(targets, (t) => kpiFactor(t.measure));
  const rows = targets
    .flatMap((t) => (versions.get(String(t._id)) ?? []).map((v) => ({ t, v })))
    .sort((a, b) => b.t.period.localeCompare(a.t.period) || b.v.version - a.v.version)
    .slice(0, 1000);
  const latest = new Set<string>();
  return {
    items: rows.map(({ t, v }) => {
      const key = `${t.measure}|${t.period}`;
      const current = !latest.has(key);
      latest.add(key);
      return { _id: v._id, kpiCode: t.measure, kpiName: KPI.get(t.measure)?.nameAr ?? t.measure, period: t.period, value: v.value, version: v.version, previousValue: v.previousValue, reason: v.reason, byName: v.byName ?? '', at: v.at, current };
    }),
    kpis: SUS_KPIS,
    can: { edit: await wide(req, 'sustainability.kpi', 'edit') },
  };
}
/** Every edit is a new version with reason and editor (CLAUDE.md «KPI framework»), in the one target store [GOV §1.4]. */
export async function setTarget(req: AuthedRequest, input: SetSusTargetInput) {
  assertPeriodShape(input.kpiCode, input.period);
  const cell = kpiCell('sustainability', input.kpiCode, input.period);
  const last = await moduleTarget(cell);
  const lastValue = last ? moduleValue(last, cell.factor) : null;
  if (last && lastValue === input.value) throw badRequest('القيمة مطابقة للمستهدف الحالي');
  if (last && !input.reason?.trim()) throw badRequest('اكتب سبب تعديل المستهدف', [{ path: 'reason', message: 'سبب التعديل مطلوب' }]);
  return withTransaction(async (session) => {
    const { version: v } = await setModuleTarget(cell, input.value, { userId: String(req.auth.user._id), name: req.auth.user.displayNameAr }, input.reason?.trim() ?? '', { expectedVersion: last?.version ?? null, session });
    await recordAudit(actorFrom(req), { action: last ? 'update' : 'create', resource: 'sustainability.kpi', resourceId: v._id, before: last ? { value: lastValue } : undefined, after: { kpiCode: input.kpiCode, period: input.period, value: input.value, version: v.version } }, session);
    return { _id: v._id, version: v.version };
  });
}
/** The current target of a KPI period, in the unit the module shows (tons for «المواد المحولة عن المرادم»). */
export async function currentTarget(kpiCode: string, period: string): Promise<number | null> {
  return currentModuleValue(kpiCell('sustainability', kpiCode, period));
}

export interface KpiCard {
  code: SusKpiCode;
  nameAr: string;
  periodAr: string;
  period: string;
  /** In the unit shown: tons, the indicator's own unit, a count or halalas. */
  actual: number | null;
  unit: string;
  target: number | null;
  achievementBp: number | null;
  remaining: number | null;
  status: 'no_data' | 'no_target' | 'in_progress' | 'achieved' | 'exceeded' | 'below' | 'later';
  expectedNow: number | null;
  pace: 'ahead' | 'behind' | null;
  note?: string;
  drill?: string;
  /** «آخر إدخال» of a figure typed by an employee (DECISIONS §45 Q21); none for what the system counts. */
  enteredAt?: Date | null;
}
type Provider = (period: string) => Promise<{ actual: number | null; unit: string; note?: string; drill?: string; enteredAt?: Date | null }>;
const providers = new Map<string, Provider>();
/** Later slices plug in the figures of their KPIs (partnerships, grants, awareness). */
export function registerKpiProvider(code: SusKpiCode, fn: Provider): void {
  providers.set(code, fn);
}

async function card(k: (typeof SUS_KPIS)[number], month: string, now: Date): Promise<KpiCard> {
  const period = kpiPeriodOf(k.period, month);
  const { from, to } = kpiPeriodMonths(period);
  let actual: number | null = null;
  let unit = '';
  let note: string | undefined;
  let drill: string | undefined;
  let enteredAt: Date | null | undefined;
  let later = false;
  if (k.code === 'sus.tons_diverted') {
    const kg = [...(await monthlyMaterialKg(from, to)).values()].reduce((s, m) => s + [...m.values()].reduce((a, b) => a + b, 0), 0);
    actual = kg / 1000;
    unit = 'طن';
    // Q18: only what this module records, until the Operations module reports every receipt.
    note = 'من المبادرات والجهات';
    drill = `/sustainability/reports?from=${from}-01&to=${riyadhDay(new Date(periodBounds(to).to.getTime() - 1))}&groupBy=material`;
  } else if (k.code === 'sus.co2e_avoided') {
    const total = (await computeImpact(from, to)).totals.find((t) => t.indicatorCode === 'co2e_avoided');
    actual = total?.value ?? null;
    unit = total?.unit ?? '';
    note = total?.value === null || total === undefined ? 'لم يُعتمد معامل الأثر' : total.missingMaterials.length ? `بلا معامل: ${total.missingMaterials.join('، ')}` : undefined;
    drill = `/sustainability/impact?from=${from}&to=${to}`;
  } else {
    const p = providers.get(k.code);
    if (p) ({ actual, unit, note, drill, enteredAt } = await p(period));
    else later = true;
  }
  const target = await currentTarget(k.code, period);
  const open = now < periodBounds(to).to;
  // The KPI's declared direction [SUS §3; INSIGHTS_PLAN §5 C16] — every one is higher-is-better, said once in SUS_KPIS.
  const base = kpiStatus(actual, target, k.direction);
  // While the period is open and the target is not yet met the card says «قيد التنفيذ»; the final statuses apply after.
  const status: KpiCard['status'] = later ? 'later' : base === 'below' && open ? 'in_progress' : base;
  const elapsed = now >= periodBounds(to).to ? 1 : now <= periodBounds(from).from ? 0 : (now.getTime() - periodBounds(from).from.getTime()) / (periodBounds(to).to.getTime() - periodBounds(from).from.getTime());
  const expectedNow = actual !== null && target !== null ? target * elapsed : null;
  return {
    code: k.code,
    nameAr: k.nameAr,
    periodAr: k.periodAr,
    period,
    actual,
    unit,
    target,
    achievementBp: actual !== null ? achievementBp(Math.round(actual * 1000), target !== null ? Math.round(target * 1000) : null) : null,
    remaining: actual !== null && target !== null ? Math.max(0, target - actual) : null,
    status,
    expectedNow,
    pace: expectedNow === null || actual === null ? null : actual >= expectedNow ? 'ahead' : 'behind',
    note,
    drill,
    ...(enteredAt ? { enteredAt } : {}),
  };
}

export async function kpiCards(month: string, now = new Date()): Promise<KpiCard[]> {
  return Promise.all(SUS_KPIS.map((k) => card(k, month, now)));
}

/** The Riyadh days a KPI period covers, and the first month of the period of the same kind just before it. */
function periodSpan(kind: 'month' | 'quarter' | 'year', month: string): { days: KpiDayRange; previousMonth: string } {
  const { from, to } = kpiPeriodMonths(kpiPeriodOf(kind, month));
  const span = kind === 'month' ? 1 : kind === 'quarter' ? 3 : 12;
  return { days: { from: `${from}-01`, to: periodDays(to).to }, previousMonth: shiftMonthPeriod(from, -span) };
}

/**
 * The previous period of each KPI card [DECISIONS §45 Q1, Q20; SUS §3]: the period of the KPI's own kind before it — the
 * month, the quarter or the year — read with the same function. The figures are kept per whole period (monthly weights,
 * a quarter's typed beneficiaries, a year's grants), so a period is compared once complete (completedPeriodWindow) and
 * says so while it runs (`untilEnd`). The colour is the direction SUS_KPIS declares (C16).
 */
async function withPrevious(cards: KpiCard[], month: string, now: Date) {
  return Promise.all(
    SUS_KPIS.map(async (k, i) => {
      const c = cards[i];
      const span = periodSpan(k.period, month);
      const { window, untilEnd } = completedPeriodWindow(span.days, periodSpan(k.period, span.previousMonth).days, now);
      if (untilEnd) return { ...c, compare: null, untilEnd: true as const, window: null };
      const before = window ? await card(k, span.previousMonth, now) : null;
      const compare: KpiComparison | null = before ? compareKpi(c.actual, before.actual, { direction: k.direction, unit: k.unit }) : null;
      return { ...c, compare, window: window as KpiComparisonWindow | null };
    }),
  );
}

/** لوحة مؤشرات أداء للقسم [SUS §14]: the KPI cards of §3 for a month, the year's weights by month, and the queues. */
export async function dashboard(req: AuthedRequest, q: { year?: number; month?: number }) {
  if (!(await perm(req, 'sustainability.dashboard', 'view'))) throw forbidden();
  const now = new Date();
  const current = riyadhPeriod(now);
  const year = q.year ?? Number(current.slice(0, 4));
  const month = `${year}-${String(q.month ?? (year === Number(current.slice(0, 4)) ? Number(current.slice(5)) : 12)).padStart(2, '0')}`;
  const [cards, impact, initiatives, destruction] = await Promise.all([
    kpiCards(month, now).then((c) => withPrevious(c, month, now)),
    computeImpact(`${year}-01`, `${year}-12`),
    SusInitiative.aggregate<{ _id: string; n: number }>([{ $match: { deletedAt: null } }, { $group: { _id: '$state', n: { $sum: 1 } } }]),
    SusDestruction.aggregate<{ _id: string; n: number }>([{ $match: { deletedAt: null } }, { $group: { _id: '$state', n: { $sum: 1 } } }]),
  ]);
  const byMaterial = new Map<string, { materialCode: string; materialName: string; kg: number }>();
  for (const m of impact.months) for (const r of m.materials) byMaterial.set(r.materialCode, { materialCode: r.materialCode, materialName: r.materialName, kg: (byMaterial.get(r.materialCode)?.kg ?? 0) + r.kg });
  const days = periodDays(month);
  return {
    year,
    month,
    // «آخر تحديث» is the server's read time; the window is the month's (each card carries its own period's window).
    ...freshness(completedPeriodWindow(days, periodDays(shiftMonthPeriod(month, -1)), now).window, now),
    cards,
    // The queues count what stands «الآن» (Q2 (a)).
    snapshotCards: ['initiatives', 'destruction'],
    months: impact.months.map((m) => ({ period: m.period, totalKg: m.totalKg, materials: m.materials.map((r) => ({ materialCode: r.materialCode, materialName: r.materialName, kg: r.kg })) })),
    yearTotalKg: impact.totalKg,
    byMaterial: [...byMaterial.values()].sort((a, b) => b.kg - a.kg),
    impactTotals: impact.totals,
    initiatives: Object.fromEntries(initiatives.map((i) => [i._id, i.n])),
    destruction: Object.fromEntries(destruction.map((i) => [i._id, i.n])),
    can: { setTargets: await wide(req, 'sustainability.kpi', 'edit') },
  };
}
