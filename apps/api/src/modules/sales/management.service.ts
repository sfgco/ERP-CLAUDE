import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import {
  OPEN_OPPORTUNITY_STAGES,
  OPEN_TASK_STATUSES,
  SALES_KPI_AR,
  SALES_SERVICE_TYPES,
  type CreateLibraryDocInput,
  type KpiComparison,
  type KpiDayRange,
  type KpiFreshness,
  type SalesAchievedQuery,
  type SalesDashboardQuery,
  type SalesKpiCode,
  type SalesKpiQuery,
  type SetSalesTargetInput,
} from '@eayni/shared';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type Authz, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { User } from '../../core/auth/model';
import { Task } from '../../core/tasks/model';
import { CalendarEvent } from '../../core/calendar/model';
import { riyadhDate } from '../../core/dates/businessDays';
import {
  achievementBp,
  periodDays,
  periodsBetween,
  riyadhPeriod,
  type KpiValue,
} from '../../core/kpi/service';
import { compareKpi, dayRangeBounds, freshness, previousWindow } from '../../core/kpi/compare';
import { kpiDefinition } from '../../core/kpi/registry';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { withTransaction } from '../../db';
import {
  assertSalesTarget,
  countCustomers,
  customerListFilter,
  permissionOn,
  salesDepartmentId,
  userNames,
} from '../crm/service';
import {
  anyInvoices,
  collectedInvoiceFacts,
  invoiceFacts,
  revenueFacts,
  invoiceListFilter,
  scopeFilter as invoiceScopeFilter,
} from '../finance/invoices.service';
import { revenueRows } from '../finance/revenue.service';
import { spentFacts } from '../finance/share';
import { Opportunity } from './model';
import { Quote } from './quotes.model';
import { MarketPrice, PriceItem } from './pricing.model';
import { opportunityListFilter } from './service';
import { quoteListFilter } from './quotes.service';
import { SalesLibraryDoc } from './management.model';
import { salesWindow, windowFacts, windowKpi, windowTarget, type SalesWindow } from './periods';
import type { TargetDoc } from '../../core/targets/model';
import {
  SALES_MEASURES,
  currentModuleValue,
  moduleHistories,
  moduleTarget,
  moduleTargets,
  moduleValue,
  moduleVersionById,
  salesCell,
  salesFieldsOf,
  setModuleTarget,
  withdrawModuleTarget,
  type ModuleVersion,
} from '../../core/targets/modules';

/**
 * Sales S4 — management and follow-up [SAL §17 المرحلة الرابعة]: monthly targets with versions (§11.1), the five KPIs and
 * the KPI board (§11, §11.2), the Sales dashboard (§13) with read-only budget cards (§8.3) and the documents library
 * (§8.2). Financial figures come from the Finance invoice register only (golden rule 5); nothing here is typed in.
 * Every dashboard card is computed with the same filter its list uses, and carries the link of that list.
 */

type Eff = { scope: string; departmentIds: string[] };
const authzOf = (resource: string, action: string, eff: Eff): Authz =>
  ({ resource, action, ...eff }) as Authz;

/** A list link with its filter (one number, one list). Every path here is a web route (/sales/…). */
const listLink = (path: string, params: Record<string, string | number | boolean | undefined | null>) =>
  `${path}${qs(params)}`;
const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
};

/** Kilograms in an invoice line: tons and kilograms count, other units (pieces, visits…) do not [SAL §11 «طن»]. */
function lineKg(l: { unit?: string | null; quantity?: number | null }): number {
  const q = l.quantity ?? 0;
  if (l.unit === 'ton') return Math.round(q * 1000);
  if (l.unit === 'kg') return Math.round(q);
  return 0;
}

// ------------------------------------------------------------------------------------------------
// Targets [SAL §11.1] — kept in the one target store [GOV §1.4; answer a; DECISIONS §34 Q16]
// ------------------------------------------------------------------------------------------------

async function targetEditPermission(req: AuthedRequest): Promise<{ eff: Eff; salesDept: string }> {
  const eff = await permissionOn(req, 'sales.targets', 'edit');
  if (!eff || eff.scope === 'own' || eff.scope === 'team')
    throw forbidden('تحديد المستهدفات من صلاحيات مدير المبيعات');
  const salesDept = await salesDepartmentId();
  if (eff.scope === 'department' && !eff.departmentIds.includes(salesDept)) throw forbidden();
  return { eff, salesDept };
}

type SalesFields = NonNullable<ReturnType<typeof salesFieldsOf>>;
/** One version as Sales has always shown it (the store's version id is the row's `_id`). */
function salesRow(t: TargetDoc, f: SalesFields, v: ModuleVersion) {
  return {
    _id: v._id,
    key: f.key,
    period: f.period,
    scope: f.scope,
    userId: f.userId,
    departmentId: t.departmentId ? String(t.departmentId) : undefined,
    dimension: f.dimension,
    dimensionKey: f.dimensionKey,
    metric: f.metric,
    /** Halalas (revenue) or kilograms (quantity). */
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
type SalesTargetRow = ReturnType<typeof salesRow>;

/** Set or change a monthly target: always a NEW version; a change needs a reason [SAL §11.1]. */
export async function setTarget(req: AuthedRequest, input: SetSalesTargetInput) {
  const { eff } = await targetEditPermission(req);
  if (input.scope === 'user') await assertSalesTarget(authzOf('sales.targets', 'edit', eff), input.userId!);
  const material =
    input.dimension === 'material' && input.dimensionKey
      ? (await PriceItem.findById(input.dimensionKey).select('nameAr').lean())?.nameAr
      : undefined;
  const cell = salesCell(input, material);
  const last = await moduleTarget(cell);
  if (last && !input.reason?.trim())
    throw badRequest('سبب التعديل مطلوب', [{ path: 'reason', message: 'اذكر سبب تعديل المستهدف' }]);
  if (last && !last.withdrawn && moduleValue(last) === input.value) throw badRequest('القيمة لم تتغير');
  const doc = await writeVersion(req, (session) =>
    setModuleTarget(cell, input.value, editorOf(req), input.reason?.trim() ?? '', {
      expectedVersion: last?.version ?? null,
      session,
    }),
  );
  if (input.scope === 'user' && input.userId !== String(req.auth.user._id))
    await notify({
      userIds: [input.userId!],
      type: 'sales.target.changed',
      bodyAr: `${input.period}: ${input.metric === 'quantity' ? `${(input.value / 1000).toLocaleString('ar-SA-u-nu-latn')} طن` : `${(input.value / 100).toLocaleString('ar-SA-u-nu-latn')} ر.س`}${input.reason ? ` — ${input.reason}` : ''}`,
      // «مؤشرات الأداء» is where a representative reads his target, with the date and the reason of its last change.
      link: `/sales/kpi?period=${input.period}`,
    });
  return doc;
}

/** Withdraw a target: a new version that keeps the old value and says why [SAL §11.1 «أي تعديل أو سحب»]. */
export async function withdrawTarget(req: AuthedRequest, versionId: string, reason: string) {
  await targetEditPermission(req);
  // An id that is not one answers as before (a cast error).
  if (!Types.ObjectId.isValid(versionId)) throw badRequest('معرّف غير صالح');
  const hit = await moduleVersionById(versionId);
  if (!hit || !salesFieldsOf(hit.target)) throw notFound();
  if (hit.target.withdrawn) throw conflict('المستهدف مسحوب مسبقًا');
  return writeVersion(req, (session) => withdrawModuleTarget(hit.target, editorOf(req), reason.trim(), { session }));
}

const editorOf = (req: AuthedRequest) => ({ userId: String(req.auth.user._id), name: req.auth.user.displayNameAr });

/** The store's write and the audit in one transaction; a concurrent second write is refused (409). */
async function writeVersion(
  req: AuthedRequest,
  write: (session: ClientSession | undefined) => Promise<{ target: TargetDoc; version: ModuleVersion }>,
): Promise<SalesTargetRow> {
  try {
    return await withTransaction(async (session) => {
      const res = await write(session);
      const v = salesRow(res.target, salesFieldsOf(res.target)!, res.version);
      await recordAudit(
        actorFrom(req),
        {
          action: v.withdrawn ? 'delete' : v.version > 1 ? 'update' : 'create',
          resource: 'sales.targets',
          resourceId: v._id,
          before: v.version > 1 ? { value: v.previousValue } : undefined,
          after: { key: v.key, value: v.value, version: v.version, withdrawn: v.withdrawn, reason: v.reason },
        },
        session,
      );
      return v;
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000 || (err instanceof AppError && err.status === 409))
      throw conflict('عدّل شخص آخر هذا المستهدف في الوقت نفسه، حدّث الصفحة');
    throw err;
  }
}

/** Current (latest, not withdrawn) target per cell for the given periods and filter, with every version. */
async function currentTargets(periods: string[], q: { departmentIds?: string[]; userId?: unknown }) {
  const extra: Record<string, unknown> = {};
  if (q.departmentIds) extra.departmentId = { $in: q.departmentIds.map((d) => new Types.ObjectId(d)) };
  if (q.userId) extra['scope.userId'] = new Types.ObjectId(String(q.userId));
  const cells = (await moduleTargets('sales', { measures: Object.values(SALES_MEASURES), periods, extra }))
    .map((t) => ({ t, f: salesFieldsOf(t) }))
    .filter((x): x is { t: TargetDoc; f: SalesFields } => !!x.f)
    .sort((a, b) => (a.f.key < b.f.key ? -1 : a.f.key > b.f.key ? 1 : 0));
  const versions = await moduleHistories(cells.map((x) => x.t));
  const all = cells.flatMap((x) => (versions.get(String(x.t._id)) ?? []).map((v) => salesRow(x.t, x.f, v)));
  const latest = cells
    .map((x) => all.find((r) => r.key === x.f.key))
    .filter((r): r is SalesTargetRow => !!r && !r.withdrawn && r.value !== null);
  return { latest, all };
}

/** Invoice facts of one period in the caller's scope: the lines the kilograms and the material figures are read from. */
async function periodFacts(req: AuthedRequest, eff: Eff, period: string) {
  const days = periodDays(period);
  return invoiceFacts(req, eff, { issuedFrom: days.from, issuedTo: days.to });
}
type Facts = Awaited<ReturnType<typeof periodFacts>>;

type TargetCell = {
  period: string;
  scope: string;
  userId?: unknown;
  dimension?: string | null;
  dimensionKey?: string | null;
  metric?: string | null;
};
/** A revenue cell — the department or one employee, one service or all — is a figure Finance's revenue function answers. */
const isRevenueCell = (t: { dimension?: string | null; metric?: string | null }) =>
  t.dimension !== 'material' && t.metric !== 'quantity';

/**
 * «المحقق» in riyals, one figure on every page [SAL §11, §11.1, §13; DECISIONS §30 Q4, §42]: Finance's one revenue function —
 * issued invoices less credit notes plus debit notes, before VAT, by issue date — asked with the cell's month, employee
 * and service. Sales adds nothing up itself, so «مؤشرات الأداء», «المستهدفات», «مؤشرات الموظفين», the reports and what
 * Governance reads cannot differ. One call answers each (period, employee, service) once.
 */
function revenueReader(req: AuthedRequest, eff: Eff) {
  const asked = new Map<string, Promise<number>>();
  // A month, or the Riyadh days of a longer period: revenue is additive by issue date, so a quarter is one question.
  return (
    span: string | { from: string; to: string },
    cell: { userId?: string; serviceType?: string } = {},
  ): Promise<number> => {
    const days = typeof span === 'string' ? periodDays(span) : span;
    const key = `${days.from}|${days.to}|${cell.userId ?? ''}|${cell.serviceType ?? ''}`;
    let hit = asked.get(key);
    if (!hit) {
      hit = revenueFacts(req, eff, {
        issuedFrom: days.from,
        issuedTo: days.to,
        ownerUserId: cell.userId,
        serviceType: cell.serviceType,
      }).then((r) => r.revenueHalalas);
      asked.set(key, hit);
    }
    return hit;
  };
}
type RevenueReader = ReturnType<typeof revenueReader>;

/**
 * Kilograms, or the revenue of one material, from invoice lines. Not changed by the one revenue figure: a credit or debit
 * note is not placed on a material, and whether a returned weight lowers the tons sold is decided nowhere [DECISIONS §42].
 */
function linesAchieved(facts: Facts, t: Omit<TargetCell, 'period'>): number {
  let total = 0;
  for (const inv of facts) {
    if (t.scope === 'user' && String(inv.salesOwnerUserId) !== String(t.userId)) continue;
    if (t.dimension === 'service' && inv.serviceType !== t.dimensionKey) continue;
    for (const l of inv.lines ?? []) {
      if (t.dimension === 'material' && String(l.itemId ?? '') !== t.dimensionKey) continue;
      total += t.metric === 'quantity' ? lineKg(l) : (l.lineTotalHalalas ?? 0);
    }
  }
  return total;
}

/** Achievement of one target cell: riyals from Finance's revenue function, kilograms and material figures from invoice lines. */
async function cellAchieved(revenue: RevenueReader, facts: () => Promise<Facts>, t: TargetCell): Promise<number> {
  if (!isRevenueCell(t)) return linesAchieved(await facts(), t);
  if (t.scope === 'user' && !t.userId) return 0;
  return revenue(t.period, {
    userId: t.scope === 'user' ? String(t.userId) : undefined,
    serviceType: t.dimension === 'service' && t.dimensionKey ? t.dimensionKey : undefined,
  });
}

/**
 * The actual of one Sales target cell for a month, computed exactly as «المستهدفات» of Sales computes it (Finance's revenue
 * before VAT — invoices less credit notes plus debit notes — or kilograms, by rep / service / material) — Governance reads
 * the same record and must show the same figure [GOV §1.5; answer a; SAL §11.1; DECISIONS §42]. Read over every Sales
 * invoice: the caller already reads the whole association.
 */
export async function salesCellActual(
  req: AuthedRequest,
  cell: { period: string; scope: string; userId?: string; dimension?: string | null; dimensionKey?: string | null; metric?: string | null },
): Promise<number> {
  const all: Eff = { scope: 'all', departmentIds: [] };
  return cellAchieved(revenueReader(req, all), () => periodFacts(req, all, cell.period), cell);
}

export async function listTargets(
  req: AuthedRequest,
  q: { period?: string; from?: string; to?: string; userId?: string },
) {
  const eff = await permissionOn(req, 'sales.targets', 'view');
  if (!eff) throw forbidden();
  const periods = q.from && q.to ? periodsBetween(q.from, q.to) : [q.period ?? riyadhPeriod()];
  const filter: { departmentIds?: string[]; userId?: unknown } = {};
  if (eff.scope === 'own' || eff.scope === 'team') {
    // A rep follows his own targets only [SAL §15 «متابعة المهام والمستهدفات الخاصة به»].
    filter.userId = req.auth.user._id;
  } else {
    if (eff.scope === 'department') filter.departmentIds = eff.departmentIds;
    if (q.userId) filter.userId = q.userId;
  }
  const { latest, all } = await currentTargets(periods, filter);
  // Finance data in the caller's own reach (null when he cannot read invoices): riyals from the one revenue function,
  // kilograms and material figures from the lines of the month's invoices, read once per month and only when asked.
  const invEff = await permissionOn(req, 'finance.invoices', 'view');
  const revenue = invEff ? revenueReader(req, invEff) : null;
  const factsByPeriod = new Map<string, Promise<Facts>>();
  const factsOf = (p: string) => {
    let hit = factsByPeriod.get(p);
    if (!hit && invEff) factsByPeriod.set(p, (hit = periodFacts(req, invEff, p)));
    return hit ?? Promise.resolve([] as Facts);
  };
  const names = await userNames([...all.map((r) => r.userId), ...all.map((r) => r.byUserId)]);
  const items = await Promise.all(
    latest.map(async (t) => {
      const achieved = revenue ? await cellAchieved(revenue, () => factsOf(t.period), t) : null;
      return {
        ...t,
        userName: t.userId ? names.get(String(t.userId)) : undefined,
        dimensionLabel:
          t.dimension === 'material' && t.dimensionKey
            ? ((await PriceItem.findById(t.dimensionKey).select('nameAr').lean())?.nameAr ?? t.dimensionKey)
            : undefined,
        achieved,
        // A figure in riyals opens the invoices and notes it is made of; kilograms and material figures have no such list.
        achievedLink:
          achieved !== null && isRevenueCell(t)
            ? achievedDocumentsLink({
                period: t.period,
                userId: t.scope === 'user' && t.userId ? String(t.userId) : undefined,
                serviceType: t.dimension === 'service' && t.dimensionKey ? t.dimensionKey : undefined,
              })
            : undefined,
        achievementBp: achieved === null ? null : achievementBp(achieved, t.value),
        met: achieved === null ? null : achieved >= t.value,
        history: all
          .filter((h) => h.key === t.key)
          .map((h) => ({ ...h, byName: h.byName ?? names.get(String(h.byUserId)) })),
      };
    }),
  );
  // Withdrawn keys stay visible in the history so nothing disappears silently.
  const withdrawn = [...new Set(all.filter((r) => r.withdrawn).map((r) => r.key))]
    .filter((k) => !latest.some((l) => l.key === k))
    .map((k) => all.filter((h) => h.key === k));
  return {
    periods,
    financeDataAvailable: await anyInvoices(),
    items: items.sort((a, b) => a.period.localeCompare(b.period) || a.scope.localeCompare(b.scope)),
    withdrawn,
  };
}

/** The store's cell of a month's target: an employee's or the department's, whole or of one service. */
const revenueCell = (
  period: string,
  scope: { userId?: string; serviceType?: string },
  metric: 'revenue' | 'quantity' = 'revenue',
) =>
  salesCell({
    period,
    scope: scope.userId ? 'user' : 'department',
    userId: scope.userId,
    dimension: scope.serviceType ? 'service' : 'none',
    dimensionKey: scope.serviceType,
    metric,
  });

export async function revenueTarget(
  period: string,
  scope: { userId?: string; serviceType?: string },
  metric: 'revenue' | 'quantity' = 'revenue',
): Promise<number | null> {
  return currentModuleValue(revenueCell(period, scope, metric));
}

/**
 * The target of a period — the department's or one employee's, whole or of one service: the sum of the months entered,
 * with how many of the period's months they are [SAL §11.1; DECISIONS §42 Q7 (a)]. No quarterly or yearly target exists.
 */
export const targetOver = (
  w: SalesWindow,
  scope: { userId?: string; serviceType?: string },
  metric: 'revenue' | 'quantity' = 'revenue',
  now = new Date(),
) => windowTarget(w, (month) => revenueTarget(month, scope, metric), now);

// ------------------------------------------------------------------------------------------------
// KPIs [SAL §11, §11.2]
// ------------------------------------------------------------------------------------------------
/** Average weekly market price per ton of each material between two instants (reports use any window). */
export async function marketAverageBetween(itemIds: string[], from: Date, to: Date) {
  // Weeks are Riyadh Sundays; a week that starts in the last six days of the previous month still covers this one.
  const fromWeek = riyadhDate(new Date(from.getTime() - 6 * 86_400_000));
  const toWeek = riyadhDate(new Date(to.getTime() - 1));
  const [rows, items] = await Promise.all([
    MarketPrice.find({ itemId: { $in: itemIds }, weekOf: { $gte: fromWeek, $lte: toWeek } }).lean(),
    PriceItem.find({ _id: { $in: itemIds } })
      .select('nameAr unit')
      .lean(),
  ]);
  const unitOf = new Map(items.map((i) => [String(i._id), i]));
  const out = new Map<string, number>();
  for (const id of itemIds) {
    const own = rows.filter((r) => String(r.itemId) === id);
    if (!own.length) continue;
    const avg = own.reduce((a, r) => a + r.priceHalalas, 0) / own.length;
    // Market prices are per the item's unit; «متوسط سعر الطن» compares per ton.
    out.set(id, Math.round(unitOf.get(id)?.unit === 'kg' ? avg * 1000 : avg));
  }
  return { averages: out, names: new Map(items.map((i) => [String(i._id), i.nameAr])) };
}

/** A card: its figure, the list it opens, and — for a collection figure — whether it is of the period or of every open invoice. */
export interface SalesBoardCard {
  value: number | null;
  link?: string;
  amountHalalas?: number | null;
  /** `period`: invoices issued in the period. `open`: everything not collected to date, whatever its month [DECISIONS §42 Q55]. */
  basis?: 'period' | 'open';
  /** A target over several months: how many of them have one [DECISIONS §42 Q7]. */
  monthsEntered?: number;
  months?: number;
  /** Against the same days of the previous period [DECISIONS §45 Q1, Q20]. */
  compare?: KpiComparison | null;
  /** «لقطة حالية» (Q2 (a)): the card counts what is open now and has no past value. */
  snapshot?: true;
}

export interface SalesKpiResult extends KpiFreshness {
  /** The period's key: `YYYY-MM`, `YYYY-Qn`, `YYYY`, or `YYYY-MM..YYYY-MM`. */
  period: string;
  window: ReturnType<typeof windowFacts>;
  scope: string;
  financeDataAvailable: boolean;
  kpis: (KpiValue & { compare?: KpiComparison | null })[];
  materials: {
    itemId: string | null;
    nameAr: string;
    kg: number;
    revenueHalalas: number;
    pricePerTonHalalas: number | null;
    marketPerTonHalalas: number | null;
  }[];
  /** Credit notes (negative) and debit notes of the month, before VAT: inside the revenue, outside every material figure. */
  notesHalalas: number | null;
  board: Record<string, SalesBoardCard>;
  /** The last version of the revenue targets the board shows: when it was set or changed, by whom and why [SAL §11.1]. */
  targetChange: {
    at: Date;
    reason: string | null;
    byName: string | null;
    version: number;
    withdrawn: boolean;
  } | null;
}

type SalesEff = Awaited<ReturnType<typeof permissionOn>>;
/**
 * The figures of the KPIs and of the board's period cards over a run of Riyadh days, with the caller's reach — one
 * function for the period shown and for the window it is compared with [DECISIONS §45 Q1], so the previous month of a
 * representative is his own too. Finance's figures are read through Finance's functions (golden rule 5).
 */
async function salesFigures(
  req: AuthedRequest,
  ctx: { invEff: SalesEff; quoteEff: SalesEff; custEff: SalesEff; oppEff: SalesEff; financeDataAvailable: boolean },
  days: KpiDayRange,
  scope: { userId?: string; serviceType?: string },
) {
  const { from, to } = dayRangeBounds(days);
  const invEff = ctx.financeDataAvailable ? ctx.invEff : null;
  const invQuery = { issuedFrom: days.from, issuedTo: days.to, ownerUserId: scope.userId, serviceType: scope.serviceType };
  // Quotes: one offer per chain (the newest version) sent in the period [SAL §11 «نسبة تحويل العروض»].
  const quoteQuery = { sentFrom: days.from, sentTo: days.to, ownerUserId: scope.userId, latest: true };
  const quoteFilter = ctx.quoteEff ? quoteListFilter(req, ctx.quoteEff, quoteQuery) : null;
  const custFilter = ctx.custEff
    ? customerListFilter(req.auth.user, authzOf('crm.customers', 'view', ctx.custEff), {
        createdFrom: days.from,
        createdTo: days.to,
        ownerUserId: scope.userId,
      })
    : null;
  const oppFilter = ctx.oppEff
    ? opportunityListFilter(req.auth.user, authzOf('sales.opportunities', 'view', ctx.oppEff), {
        createdFrom: days.from,
        createdTo: days.to,
        ownerUserId: scope.userId,
        serviceType: scope.serviceType,
      })
    : null;
  const [facts, revenueRead, collected, sent, accepted, rejected, newCustomers, opportunities] = await Promise.all([
    invEff ? invoiceFacts(req, invEff, invQuery) : null,
    // One revenue function for Finance and Sales (DECISIONS §30 Q4): before VAT, by issue date.
    invEff ? revenueFacts(req, invEff, invQuery) : null,
    // Collection days: invoices fully collected in the period, from issue to the last payment.
    invEff ? collectedInvoiceFacts(req, invEff, from, to, { ownerUserId: scope.userId, serviceType: scope.serviceType }) : null,
    quoteFilter ? Quote.countDocuments(quoteFilter) : 0,
    quoteFilter ? Quote.countDocuments({ ...quoteFilter, state: 'accepted' }) : 0,
    quoteFilter ? Quote.countDocuments({ ...quoteFilter, state: 'rejected' }) : 0,
    custFilter ? countCustomers(custFilter) : null,
    oppFilter ? Opportunity.countDocuments(oppFilter) : null,
  ]);
  const revenue = revenueRead ? revenueRead.revenueHalalas : null;
  const byMaterial = new Map<string, { itemId: string | null; nameAr: string; kg: number; amount: number }>();
  if (facts)
    for (const f of facts)
      for (const l of f.lines ?? []) {
        const kg = lineKg(l);
        if (!kg) continue;
        const k = l.itemId ? String(l.itemId) : `desc:${l.descriptionAr ?? ''}`;
        const m = byMaterial.get(k) ?? {
          itemId: l.itemId ? String(l.itemId) : null,
          nameAr: l.descriptionAr ?? '',
          kg: 0,
          amount: 0,
        };
        m.kg += kg;
        m.amount += l.lineTotalHalalas ?? 0;
        byMaterial.set(k, m);
      }
  const totalKg = facts ? [...byMaterial.values()].reduce((a, m) => a + m.kg, 0) : null;
  const tonAmount = [...byMaterial.values()].reduce((a, m) => a + m.amount, 0);
  const avgCollectionDays =
    collected && collected.length
      ? Math.round(
          (collected.reduce((a, c) => a + (c.lastPaidAt.getTime() - new Date(c.issueDateTime).getTime()), 0) /
            collected.length /
            86_400_000) *
            10,
        ) / 10
      : null;
  return {
    facts,
    revenue,
    byMaterial,
    totalKg,
    pricePerTon: totalKg ? Math.round((tonAmount * 1000) / totalKg) : null,
    avgCollectionDays,
    quoteQuery,
    sent,
    accepted,
    rejected,
    conversionBp: sent ? Math.round((accepted * 10_000) / sent) : null,
    newCustomers,
    opportunities,
  };
}
/**
 * The five SAL §11 KPIs plus the §11.2 board for one period — a month, a quarter, a year or a range of months — filtered by
 * employee and service [SAL §11.2 «الفلترة»; DECISIONS §42 Q5, Q6]. Revenue = Finance's revenue of the period, before VAT
 * (VAT is collected for ZATCA, not revenue — DECISIONS §20 S4); a quarter is the sum of its months.
 */
export async function salesKpis(
  req: AuthedRequest,
  q: SalesKpiQuery,
  now = new Date(),
): Promise<SalesKpiResult> {
  const eff = await permissionOn(req, 'sales.kpi', 'view');
  if (!eff) throw forbidden();
  const w = salesWindow(q, now);
  const { days, from, to } = w;
  const ownOnly = eff.scope === 'own' || eff.scope === 'team';
  const userId = ownOnly ? String(req.auth.user._id) : q.userId;
  const [invEff, quoteEff, custEff, oppEff, settings, financeDataAvailable] = await Promise.all([
    permissionOn(req, 'finance.invoices', 'view'),
    permissionOn(req, 'sales.quotes', 'view'),
    permissionOn(req, 'crm.customers', 'view'),
    permissionOn(req, 'sales.opportunities', 'view'),
    getSetting('sales.kpiTargets'),
    anyInvoices(),
  ]);

  // Finance data (read-only), quotes, customers and opportunities of the period — and of the window it is compared with
  // [DECISIONS §45 Q1]: the same days of the previous period, cut at today while the period runs.
  const ctx = { invEff, quoteEff, custEff, oppEff, financeDataAvailable };
  const scopeOf = { userId, serviceType: q.serviceType };
  const cmp = previousWindow(days.from, days.to, now);
  const [fig, previous] = await Promise.all([
    salesFigures(req, ctx, days, scopeOf),
    cmp ? salesFigures(req, ctx, cmp.previous, scopeOf) : null,
  ]);
  const current = cmp && cmp.current.to !== days.to ? await salesFigures(req, ctx, cmp.current, scopeOf) : fig;
  const { facts, revenue, byMaterial, totalKg, pricePerTon, avgCollectionDays, quoteQuery, sent, accepted, rejected, conversionBp } = fig;
  // Credit and debit notes are in the revenue and in no material figure: the difference is said beside the materials,
  // so the table and the card can be reconciled [DECISIONS §42 «not placed»].
  const notesHalalas =
    facts && revenue !== null ? revenue - facts.reduce((a, f) => a + (f.subtotalHalalas ?? 0), 0) : null;
  const ids = [...byMaterial.values()].map((m) => m.itemId).filter((x): x is string => !!x);
  const market = ids.length ? await marketAverageBetween(ids, from, to) : null;
  const materials = [...byMaterial.values()].map((m) => ({
    itemId: m.itemId,
    nameAr: (m.itemId && market?.names.get(m.itemId)) || m.nameAr,
    kg: m.kg,
    revenueHalalas: m.amount,
    pricePerTonHalalas: m.kg ? Math.round((m.amount * 1000) / m.kg) : null,
    marketPerTonHalalas: m.itemId ? (market?.averages.get(m.itemId) ?? null) : null,
  }));
  // Market target for the average price: the market averages weighted by the kilograms sold of each material.
  const weighted = materials.filter((m) => m.marketPerTonHalalas !== null && m.kg > 0);
  const marketTarget = weighted.length
    ? Math.round(
        weighted.reduce((a, m) => a + (m.marketPerTonHalalas as number) * m.kg, 0) /
          weighted.reduce((a, m) => a + m.kg, 0),
      )
    : null;
  /** One figure against its previous window; the direction is the KPI's declared one, grey when none (Q20). */
  const versus = (
    k: 'revenue' | 'totalKg' | 'conversionBp' | 'pricePerTon' | 'avgCollectionDays' | 'sent' | 'accepted' | 'rejected' | 'newCustomers' | 'opportunities',
    unit: string,
    direction?: 'higher' | 'lower',
  ) => (previous ? compareKpi(current[k], previous[k], { unit, direction }) : null);

  // Targets are monthly: a longer period is the sum of the months entered [SAL §11.1; DECISIONS §42 Q7].
  const [revTargetOver, qtyTargetOver] = await Promise.all([
    targetOver(w, { userId, serviceType: q.serviceType }, 'revenue', now),
    targetOver(w, { userId, serviceType: q.serviceType }, 'quantity', now),
  ]);
  const revTarget = revTargetOver.value;
  const qtyTarget = qtyTargetOver.value;
  const def = (
    code: SalesKpiCode,
    unit: KpiValue['unit'],
    direction: 'higher' | 'lower',
    cumulative = false,
  ) => ({
    code,
    nameAr: SALES_KPI_AR[code],
    unit,
    direction,
    cumulative,
  });
  // A representative's sales are on the board once, as «المبيعات المحققة» beside his target: no card titled
  // «إجمالي الإيرادات» is sent to him — the title reads as the department's total [SAL §15; DECISIONS §42 Q35, Q36].
  const kpis: SalesKpiResult['kpis'] = [
    ...(ownOnly
      ? []
      : [
          {
            ...windowKpi(
              def('sales.revenue', 'halalas', 'higher', true),
              revenue,
              revTarget,
              w,
              now,
              revTargetOver.expectedNow,
            ),
            compare: versus('revenue', 'halalas', 'higher'),
          },
        ]),
    {
      ...windowKpi(
        def('sales.tons_sold', 'kg', 'higher', true),
        totalKg,
        qtyTarget,
        w,
        now,
        qtyTargetOver.expectedNow,
      ),
      compare: versus('totalKg', 'kg', 'higher'),
    },
    {
      ...windowKpi(
        def('sales.quote_conversion', 'bp', 'higher'),
        conversionBp,
        settings.quoteConversionBp,
        w,
        now,
      ),
      compare: versus('conversionBp', 'bp', 'higher'),
    },
    {
      ...windowKpi(def('sales.avg_price_per_ton', 'halalas_per_ton', 'higher'), pricePerTon, marketTarget, w, now),
      compare: versus('pricePerTon', 'halalas_per_ton', 'higher'),
    },
    {
      ...windowKpi(
        def('sales.avg_collection_days', 'days', 'lower'),
        avgCollectionDays,
        settings.collectionDays,
        w,
        now,
      ),
      compare: versus('avgCollectionDays', 'days', 'lower'),
    },
  ];

  // The §11.2 board: every number with the list it opens.
  const unpaid =
    invEff && financeDataAvailable
      ? await invoiceFacts(req, invEff, { unpaid: true, ownerUserId: userId, serviceType: q.serviceType })
      : null;
  const remaining = revTarget !== null && revenue !== null ? Math.max(0, revTarget - revenue) : null;
  const owner = userId ? { ownerUserId: userId } : {};
  const svc = q.serviceType ? { serviceType: q.serviceType } : {};
  // The figure opens the documents it is made of — invoices, credit notes and debit notes [SAL §13 «الضغط على أي مؤشر»].
  const achievedLink = achievedDocumentsLink({ ...w.params, userId, serviceType: q.serviceType });
  // One employee's open tasks and scheduled visits and meetings, as the dashboard's employees table counts them: his own
  // for a representative, a member of Sales for the manager who picked one [SAL §13 رابعاً; DECISIONS §42 Q37].
  const member =
    !userId || ownOnly
      ? userId
      : (await User.exists({ _id: userId, departmentId: await salesDepartmentId(), deletedAt: null }))
        ? userId
        : undefined;
  const [openTasks, scheduledMeetings] = member
    ? await Promise.all([
        Task.countDocuments({ assigneeId: member, status: { $in: OPEN_TASK_STATUSES }, deletedAt: null }),
        CalendarEvent.countDocuments({
          deletedAt: null,
          type: { $in: ['meeting', 'visit'] },
          status: { $in: ['scheduled', 'rescheduled'] },
          startAt: { $gte: from, $lt: to },
          $or: [{ ownerId: member }, { participantIds: member }],
        }),
      ])
    : [null, null];
  // The last version of the target the board shows — set, changed or withdrawn — with its date and its reason. Over
  // several months it is the most recent change among the months' targets.
  const targetDocs = (
    await Promise.all(
      w.months.map((month) => moduleTarget(revenueCell(month, { userId, serviceType: q.serviceType }))),
    )
  ).filter((t): t is TargetDoc => !!t);
  const histories = targetDocs.length ? await moduleHistories(targetDocs) : null;
  const lastVersion = targetDocs
    .map((t) => histories?.get(String(t._id))?.[0])
    .filter((v): v is ModuleVersion => !!v)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0];
  const targetChange: SalesKpiResult['targetChange'] = lastVersion
    ? {
        at: lastVersion.at,
        reason: lastVersion.reason || null,
        byName:
          lastVersion.byName ?? (await userNames([lastVersion.byUserId])).get(String(lastVersion.byUserId)) ?? null,
        version: lastVersion.version,
        withdrawn: lastVersion.withdrawn,
      }
    : null;
  const board: SalesKpiResult['board'] = {
    // A representative's target is on this page: «المستهدفات» is the manager's list (several months open its comparison).
    monthlyTarget: {
      value: revTarget,
      monthsEntered: revTargetOver.monthsEntered,
      months: revTargetOver.months,
      ...(ownOnly ? {} : { link: listLink('/sales/targets', targetsListParams(w)) }),
    },
    achieved: { value: revenue, link: achievedLink, compare: versus('revenue', 'halalas', 'higher') },
    achievementBp: { value: revenue === null ? null : achievementBp(revenue, revTarget) },
    remaining: { value: remaining },
    newCustomers: {
      value: fig.newCustomers,
      link: listLink('/sales/customers', { createdFrom: days.from, createdTo: days.to, ...owner }),
      compare: versus('newCustomers', 'count'),
    },
    opportunities: {
      value: fig.opportunities,
      compare: versus('opportunities', 'count'),
      link: listLink('/sales/pipeline', {
        createdFrom: days.from,
        createdTo: days.to,
        view: 'table',
        ...owner,
        ...svc,
      }),
    },
    quotesSent: {
      value: sent,
      link: listLink('/sales/quotes', { ...quoteQuery, ownerUserId: userId }),
      compare: versus('sent', 'count'),
    },
    quotesAccepted: {
      value: accepted,
      link: listLink('/sales/quotes', { ...quoteQuery, state: 'accepted' }),
      compare: versus('accepted', 'count'),
    },
    quotesRejected: {
      value: rejected,
      link: listLink('/sales/quotes', { ...quoteQuery, state: 'rejected' }),
      compare: versus('rejected', 'count'),
    },
    ...(ownOnly
      ? {}
      : { revenue: { value: revenue, link: achievedLink, compare: versus('revenue', 'halalas', 'higher') } }),
    // Every invoice with a remainder, whatever month it was issued in: a receivable is followed until it is collected.
    unpaidInvoices: {
      value: unpaid ? unpaid.length : null,
      amountHalalas: unpaid ? unpaid.reduce((a, u) => a + (u.remainingHalalas ?? 0), 0) : null,
      link: listLink('/sales/invoices', { unpaid: true, ...owner, ...svc }),
      basis: 'open',
      snapshot: true,
    },
    avgCollectionDays: { value: avgCollectionDays, compare: versus('avgCollectionDays', 'days', 'lower') },
    ...(member
      ? {
          openTasks: { value: openTasks, link: listLink('/sales/tasks', { assigneeId: member }) },
          scheduledMeetings: { value: scheduledMeetings },
        }
      : {}),
  };
  return {
    period: w.key,
    window: windowFacts(w),
    ...freshness(cmp, new Date()),
    scope: eff.scope,
    financeDataAvailable: financeDataAvailable && !!invEff,
    kpis,
    materials,
    notesHalalas,
    board,
    targetChange,
  };
}

/** The web address of «مستندات المبيعات المحققة» for one period, employee and service (or the documents with no service). */
export const achievedDocumentsLink = (q: {
  period?: string;
  from?: string;
  to?: string;
  userId?: string;
  serviceType?: string;
  noService?: boolean;
}) =>
  listLink('/sales/achieved', {
    period: q.period,
    from: q.from,
    to: q.to,
    userId: q.userId,
    serviceType: q.serviceType,
    noService: q.noService ? 1 : undefined,
  });

/** «المستهدفات» of a period: its month, or the comparison of its months. */
const targetsListParams = (w: SalesWindow) =>
  w.months.length === 1 ? { period: w.months[0] } : { from: w.months[0], to: w.months[w.months.length - 1] };

/**
 * Finance's revenue of a window split by service type [DECISIONS §30 Q4, §42 Q8]: one answer per SAL §5 type, and what
 * carries no type as the whole less the named — so the rows add up to Finance's own total and nothing is counted twice.
 */
export async function revenueByService(
  req: AuthedRequest,
  eff: Eff,
  days: { from: string; to: string },
  q: { ownerUserId?: string } = {},
) {
  const ask = (serviceType?: string) =>
    revenueFacts(req, eff, {
      issuedFrom: days.from,
      issuedTo: days.to,
      ownerUserId: q.ownerUserId,
      serviceType,
    });
  const [whole, ...named] = await Promise.all([ask(), ...SALES_SERVICE_TYPES.map((k) => ask(k))]);
  const byType = new Map(SALES_SERVICE_TYPES.map((k, i) => [k as string, named[i]]));
  return {
    whole,
    byType,
    unspecified: {
      count: whole.count - named.reduce((a, r) => a + r.count, 0),
      revenueHalalas: whole.revenueHalalas - named.reduce((a, r) => a + r.revenueHalalas, 0),
    },
  };
}

/**
 * «مستندات المبيعات المحققة» [SAL §13 «الضغط على أي مؤشر لعرض التفاصيل»; DECISIONS §30 Q4, §42]: the documents one achieved
 * figure is made of — Finance's signed revenue rows (an invoice and a debit note count up, a credit note counts down),
 * before VAT, by issue date — in the caller's own reach on Finance's invoices, for one period, employee and service. The
 * net is Finance's revenue function itself, so the list under a figure adds up to it. A representative gets his own only.
 * `noService` lists what carries no service type: the row «غير محدد» of the performance report.
 */
export async function achievedDocuments(req: AuthedRequest, q: SalesAchievedQuery, now = new Date()) {
  const eff = await permissionOn(req, 'sales.kpi', 'view');
  if (!eff) throw forbidden();
  const w = salesWindow(q, now);
  const days = w.days;
  const noService = !!q.noService;
  const ownOnly = eff.scope === 'own' || eff.scope === 'team';
  const userId = ownOnly ? String(req.auth.user._id) : q.userId;
  const [invEff, financeDataAvailable, names] = await Promise.all([
    permissionOn(req, 'finance.invoices', 'view'),
    anyInvoices(),
    userNames(userId ? [userId] : []),
  ]);
  const head = {
    period: w.key,
    window: windowFacts(w),
    userId: userId ?? null,
    userName: userId ? (names.get(userId) ?? '') : null,
    serviceType: q.serviceType ?? null,
    noService,
    financeDataAvailable: financeDataAvailable && !!invEff,
  };
  if (!invEff || !financeDataAvailable) return { ...head, items: [], netHalalas: null };
  const [rows, net] = await Promise.all([
    revenueRows(
      { from: days.from, to: days.to },
      {
        scope: revenueDocumentsScope(req, invEff, {
          ownerUserId: userId,
          serviceType: q.serviceType,
          noService,
        }),
        other: false,
      },
    ),
    noService
      ? revenueByService(req, invEff, days, { ownerUserId: userId }).then((r) => r.unspecified)
      : revenueFacts(req, invEff, {
          issuedFrom: days.from,
          issuedTo: days.to,
          ownerUserId: userId,
          serviceType: q.serviceType,
        }),
  ]);
  return {
    ...head,
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      kindAr: r.kindAr,
      number: r.number,
      externalNumber: r.externalNumber,
      date: r.date,
      customerName: r.customerName,
      reference: r.reference,
      serviceAr: r.serviceAr,
      /** Before VAT, signed: a credit note is negative. */
      subtotalHalalas: r.subtotalHalalas,
      link: `/sales/invoices/${r.id}`,
    })),
    netHalalas: net.revenueHalalas,
  };
}

/**
 * The reach of Finance's revenue rows for a Sales reader: the caller's own scope on Finance's invoices, and beside it —
 * never instead of it — one employee and one service, or the documents that carry none of the SAL §5 service types.
 */
export function revenueDocumentsScope(
  req: AuthedRequest,
  eff: Eff,
  q: { ownerUserId?: string; serviceType?: string; noService?: boolean },
): QueryFilter<unknown> {
  return {
    $and: [
      invoiceScopeFilter(req, eff),
      ...(q.ownerUserId ? [{ salesOwnerUserId: new Types.ObjectId(q.ownerUserId) }] : []),
      ...(q.serviceType ? [{ serviceType: q.serviceType }] : []),
      ...(q.noService ? [{ serviceType: { $nin: [...SALES_SERVICE_TYPES] } }] : []),
    ],
  };
}

// ------------------------------------------------------------------------------------------------
// Dashboard [SAL §13] with read-only budget cards [SAL §8.3]
// ------------------------------------------------------------------------------------------------
const sumOf = (
  rows: { totalHalalas?: number | null }[] | null,
  k: 'totalHalalas' | 'remainingHalalas' | 'collectedHalalas',
) => (rows ? rows.reduce((a, r) => a + ((r as Record<string, number | undefined>)[k] ?? 0), 0) : null);

/**
 * The dashboard's own period cards over a run of Riyadh days — the deals won and lost, and the invoices issued with their
 * amount and what of it is collected — with the reader's reach and the same filters as the cards and the lists they open.
 * One function for the dashboard, the window it is compared with [DECISIONS §45 Q1] and «الملخص الأسبوعي».
 */
async function dealAndInvoiceFigures(
  req: AuthedRequest,
  ctx: { oppEff: SalesEff; invEff: SalesEff; financeDataAvailable: boolean },
  owner: { ownerUserId?: string },
  d: KpiDayRange,
  now: Date,
) {
  const opp = (extra: Record<string, unknown>) =>
    ctx.oppEff
      ? Opportunity.countDocuments(
          opportunityListFilter(
            req.auth.user,
            authzOf('sales.opportunities', 'view', ctx.oppEff),
            { ...owner, ...extra },
            now,
          ),
        )
      : Promise.resolve(null);
  const [won, lost, issued] = await Promise.all([
    opp({ stage: 'won', closedFrom: d.from, closedTo: d.to }),
    opp({ stage: 'lost', closedFrom: d.from, closedTo: d.to }),
    ctx.invEff && ctx.financeDataAvailable
      ? invoiceFacts(req, ctx.invEff, { ...owner, issuedFrom: d.from, issuedTo: d.to })
      : Promise.resolve(null),
  ]);
  return {
    won,
    lost,
    issued,
    invoicesAmount: sumOf(issued, 'totalHalalas'),
    paidAmount: sumOf(issued, 'collectedHalalas'),
  };
}

/** An id no user holds: a department reach then counts the department's records and no one's «own». */
const NO_ONE = new Types.ObjectId('000000000000000000000000');

/**
 * The Sales department as its manager reads it, for «الملخص الأسبوعي» — a job with no caller [INSIGHTS_PLAN §3.6;
 * DECISIONS §45 «I9 built — part 3a»]: the Sales manager's reach — `department` over the Sales department — on every
 * resource the dashboard reads; no Finance role, so the invoice register holds issued documents only, as for the manager;
 * and a user id no one holds, so nobody's own records are added to the department's.
 */
async function departmentReader(): Promise<{ req: AuthedRequest; eff: NonNullable<SalesEff> }> {
  const dept = await salesDepartmentId();
  const req = {
    auth: {
      user: { _id: NO_ONE, roles: [], departmentId: new Types.ObjectId(dept), displayNameAr: '' },
      roleCodes: [],
      ip: '',
      userAgent: 'weekly-summary',
      requestId: 'weekly-summary',
    },
  } as unknown as AuthedRequest;
  return { req, eff: { scope: 'department', departmentIds: [dept] } };
}

/**
 * The dashboard's period cards for one week — what «الملخص الأسبوعي» compares with the week before [INSIGHTS_PLAN §3.6;
 * DECISIONS §45 Q30, «I9 built — part 3a»]: the five KPIs of the strip, then the deals won and lost, the new customers, the
 * quotes sent, accepted and rejected, and the invoices issued and paid — read with `salesFigures` and
 * `dealAndInvoiceFigures`, the functions the cards are read with, at the department's reach. The KPIs keep the directions
 * of the KPI registry (Q20); the other cards declare none. A card shown twice on the page (the revenue, the collection
 * days) is said once. Finance's figures are read through Finance's functions (golden rule 5).
 */
export async function weeklyFigures(days: KpiDayRange, now = new Date()): Promise<SummaryFigureInput[]> {
  const { req, eff } = await departmentReader();
  const financeDataAvailable = await anyInvoices();
  const ctx = { invEff: eff, quoteEff: eff, custEff: eff, oppEff: eff, financeDataAvailable };
  const [f, deals] = await Promise.all([
    salesFigures(req, ctx, days, {}),
    dealAndInvoiceFigures(req, ctx, {}, days, now),
  ]);
  const { from, to } = days;
  const quotes = { sentFrom: from, sentTo: to, latest: true };
  const issued = { issuedFrom: from, issuedTo: to };
  const kpi = (code: SalesKpiCode, unit: SummaryFigureInput['unit'], value: number | null): SummaryFigureInput => ({
    key: code,
    labelAr: SALES_KPI_AR[code],
    unit,
    value,
    direction: kpiDefinition(code)?.direction ?? null,
    // The strip's own link: «مؤشرات الأداء» reads by month, so the week's figure opens the page.
    link: '/sales/kpi',
  });
  const card = (key: string, labelAr: string, unit: SummaryFigureInput['unit'], value: number | null, link: string): SummaryFigureInput => ({
    key,
    labelAr,
    unit,
    value,
    link,
  });
  return [
    kpi('sales.revenue', 'halalas', f.revenue),
    kpi('sales.tons_sold', 'kg', f.totalKg),
    kpi('sales.quote_conversion', 'bp', f.conversionBp),
    // Riyals per ton: the label says per ton.
    kpi('sales.avg_price_per_ton', 'halalas', f.pricePerTon),
    kpi('sales.avg_collection_days', 'days', f.avgCollectionDays),
    card('won', 'الصفقات الناجحة', 'count', deals.won, listLink('/sales/pipeline', { stage: 'won', closedFrom: from, closedTo: to, view: 'table' })),
    card('lost', 'الصفقات الخاسرة', 'count', deals.lost, listLink('/sales/pipeline', { stage: 'lost', closedFrom: from, closedTo: to, view: 'table' })),
    card('customersNew', 'العملاء الجدد', 'count', f.newCustomers, listLink('/sales/customers', { createdFrom: from, createdTo: to })),
    card('quotesSent', 'عروض الأسعار المرسلة', 'count', f.sent, listLink('/sales/quotes', quotes)),
    card('quotesAccepted', 'العروض المقبولة', 'count', f.accepted, listLink('/sales/quotes', { ...quotes, state: 'accepted' })),
    card('quotesRejected', 'العروض المرفوضة', 'count', f.rejected, listLink('/sales/quotes', { ...quotes, state: 'rejected' })),
    card('invoicesAmount', 'إجمالي الفواتير', 'halalas', deals.invoicesAmount, listLink('/sales/invoices', issued)),
    card('paidAmount', 'الفواتير المسددة', 'halalas', deals.paidAmount, listLink('/sales/invoices', { ...issued, collectionState: 'collected' })),
  ];
}

export async function salesDashboard(req: AuthedRequest, q: SalesDashboardQuery, now = new Date()) {
  const eff = await permissionOn(req, 'sales.dashboard', 'view');
  if (!eff) throw forbidden();
  // One period for every figure of the page: a month, a quarter, a year or a range of months [DECISIONS §42 Q5, Q6].
  const w = salesWindow(q, now);
  const { days, from, to } = w;
  const ownOnly = eff.scope === 'own' || eff.scope === 'team';
  const me = String(req.auth.user._id);
  const owner = ownOnly ? { ownerUserId: me } : {};
  const [custEff, oppEff, quoteEff, invEff, financeDataAvailable] = await Promise.all([
    permissionOn(req, 'crm.customers', 'view'),
    permissionOn(req, 'sales.opportunities', 'view'),
    permissionOn(req, 'sales.quotes', 'view'),
    permissionOn(req, 'finance.invoices', 'view'),
    anyInvoices(),
  ]);
  const kpi = await salesKpis(req, w.params, now);

  const card = async (
    count: () => Promise<number | null>,
    link: string,
    extra: Record<string, unknown> = {},
  ) => ({ value: await count(), link, ...extra });

  const cust = (extra: Record<string, unknown>) =>
    custEff
      ? countCustomers(
          customerListFilter(
            req.auth.user,
            authzOf('crm.customers', 'view', custEff),
            { ...owner, ...extra },
            now,
          ),
        )
      : Promise.resolve(null);
  const opp = (extra: Record<string, unknown>) =>
    oppEff
      ? Opportunity.countDocuments(
          opportunityListFilter(
            req.auth.user,
            authzOf('sales.opportunities', 'view', oppEff),
            { ...owner, ...extra },
            now,
          ),
        )
      : Promise.resolve(null);
  const quotes = (extra: Record<string, unknown>) =>
    quoteEff
      ? Quote.countDocuments(quoteListFilter(req, quoteEff, { ...owner, latest: true, ...extra }))
      : Promise.resolve(null);

  // The dashboard's own period cards against the same days of the previous period [DECISIONS §45 Q1] — the deals closed,
  // and the invoices issued and collected in the window — read with the same scoped filters as the cards. The board's
  // cards (sales, customers, quotes, collection days) carry their comparison from «مؤشرات الأداء».
  const inv = (query: Record<string, unknown>) =>
    invEff && financeDataAvailable
      ? invoiceFacts(req, invEff, { ...owner, ...query })
      : Promise.resolve(null);
  const sum = sumOf;
  const dashboardFigures = (d: KpiDayRange) =>
    dealAndInvoiceFigures(req, { oppEff, invEff, financeDataAvailable }, owner, d, now);
  const cmp = kpi.comparison;
  const [shownFigures, previousFigures] = await Promise.all([
    dashboardFigures(days),
    cmp ? dashboardFigures(cmp.previous) : null,
  ]);
  const currentFigures =
    cmp && cmp.current.to !== days.to ? await dashboardFigures(cmp.current) : shownFigures;
  const versus = (k: 'won' | 'lost' | 'invoicesAmount' | 'paidAmount', unit: string) =>
    previousFigures ? compareKpi(currentFigures[k], previousFigures[k], { unit }) : null;
  const snapshot = { snapshot: true as const };

  const openDeals = oppEff
    ? await Opportunity.find(
        opportunityListFilter(req.auth.user, authzOf('sales.opportunities', 'view', oppEff), {
          ...owner,
          open: true,
        }),
      )
        .select('expectedValueHalalas')
        .lean()
    : null;

  const salesGroup = {
    // «إجمالي الإيرادات» is the department's card: a representative's sales are «المبيعات المحققة» beside his target.
    ...(ownOnly ? {} : { revenue: kpi.board.revenue }),
    achieved: kpi.board.achieved,
    // A representative's target opens «مؤشرات الأداء», where its last change and its reason are.
    monthlyTarget: ownOnly
      ? { ...kpi.board.monthlyTarget, link: listLink('/sales/kpi', w.params) }
      : kpi.board.monthlyTarget,
    achievementBp: kpi.board.achievementBp,
    remaining: kpi.board.remaining,
    openDealsValue: {
      value: openDeals ? openDeals.reduce((a, o) => a + (o.expectedValueHalalas ?? 0), 0) : null,
      link: listLink('/sales/pipeline', { open: true, view: 'table', ...owner }),
      ...snapshot,
    },
    won: {
      value: shownFigures.won,
      link: listLink('/sales/pipeline', { stage: 'won', closedFrom: days.from, closedTo: days.to, view: 'table', ...owner }),
      compare: versus('won', 'count'),
    },
    lost: {
      value: shownFigures.lost,
      link: listLink('/sales/pipeline', { stage: 'lost', closedFrom: days.from, closedTo: days.to, view: 'table', ...owner }),
      compare: versus('lost', 'count'),
    },
  };
  const customersGroup = {
    total: await card(() => cust({}), `/sales/customers${qs(owner)}`, snapshot),
    new: await card(
      () => cust({ createdFrom: days.from, createdTo: days.to }),
      `/sales/customers${qs({ createdFrom: days.from, createdTo: days.to, ...owner })}`,
      { compare: kpi.board.newCustomers.compare ?? null },
    ),
    potential: await card(
      () => cust({ status: 'potential' }),
      `/sales/customers${qs({ status: 'potential', ...owner })}`,
      snapshot,
    ),
    active: await card(
      () => cust({ status: 'active' }),
      `/sales/customers${qs({ status: 'active', ...owner })}`,
      snapshot,
    ),
    followUpDue: await card(
      () => cust({ followUpDue: true }),
      `/sales/customers${qs({ followUpDue: true, ...owner })}`,
      snapshot,
    ),
    referredFromCs: await card(
      () => cust({ referredFromCs: true }),
      `/sales/customers${qs({ referredFromCs: true, ...owner })}`,
      snapshot,
    ),
  };
  const sentWindow = { sentFrom: days.from, sentTo: days.to };
  const opportunitiesGroup = {
    new: await card(
      () => opp({ stage: 'new' }),
      `/sales/pipeline${qs({ stage: 'new', view: 'table', ...owner })}`,
      snapshot,
    ),
    inProgress: await card(
      () => opp({ stage: 'in_progress' }),
      `/sales/pipeline${qs({ stage: 'in_progress', view: 'table', ...owner })}`,
      snapshot,
    ),
    quotesSent: await card(
      () => quotes(sentWindow),
      `/sales/quotes${qs({ ...sentWindow, latest: true, ...owner })}`,
      { compare: kpi.board.quotesSent.compare ?? null },
    ),
    quotesAccepted: await card(
      () => quotes({ ...sentWindow, state: 'accepted' }),
      `/sales/quotes${qs({ ...sentWindow, latest: true, state: 'accepted', ...owner })}`,
      { compare: kpi.board.quotesAccepted.compare ?? null },
    ),
    quotesRejected: await card(
      () => quotes({ ...sentWindow, state: 'rejected' }),
      `/sales/quotes${qs({ ...sentWindow, latest: true, state: 'rejected', ...owner })}`,
      { compare: kpi.board.quotesRejected.compare ?? null },
    ),
    followUpOverdue: await card(
      () => opp({ followUpDue: true }),
      `/sales/pipeline${qs({ followUpDue: true, view: 'table', ...owner })}`,
      snapshot,
    ),
  };

  // Collection [SAL §13 خامساً] — Finance data, read-only. Two scopes, each said on its card [DECISIONS §42 Q55 (a)]:
  // «إجمالي الفواتير» and «المسددة» are the invoices issued in the period; «غير المسددة» and «المتأخرة» are every invoice
  // with a remainder to date, whatever month it was issued in — a receivable is followed until it is collected.
  const issued = shownFigures.issued;
  const [unpaid, overdue] = await Promise.all([inv({ unpaid: true }), inv({ overdue: true })]);
  const issuedWindow = { issuedFrom: days.from, issuedTo: days.to };
  const collectionGroup = {
    invoices: {
      value: issued ? issued.length : null,
      amountHalalas: sum(issued, 'totalHalalas'),
      link: listLink('/sales/invoices', { ...issuedWindow, ...owner }),
      basis: 'period' as const,
      // On the amount: the card's money is what changes between two months.
      compare: versus('invoicesAmount', 'halalas'),
    },
    paid: {
      value: issued ? issued.filter((i) => i.collectionState === 'collected').length : null,
      amountHalalas: sum(issued, 'collectedHalalas'),
      link: listLink('/sales/invoices', { ...issuedWindow, collectionState: 'collected', ...owner }),
      basis: 'period' as const,
      compare: versus('paidAmount', 'halalas'),
    },
    unpaid: {
      value: unpaid ? unpaid.length : null,
      amountHalalas: sum(unpaid, 'remainingHalalas'),
      link: listLink('/sales/invoices', { unpaid: true, ...owner }),
      basis: 'open' as const,
      ...snapshot,
    },
    overdue: {
      value: overdue ? overdue.length : null,
      amountHalalas: sum(overdue, 'remainingHalalas'),
      link: listLink('/sales/invoices', { overdue: true, ...owner }),
      basis: 'open' as const,
      ...snapshot,
    },
    avgCollectionDays: kpi.board.avgCollectionDays,
  };

  // Employees [SAL §13 رابعاً]: the manager and the executive compare every Sales member. A representative gets no
  // such group: his one row repeated «مؤشرات الأداء», which is where his figures are [DECISIONS §42 Q37].
  const members = ownOnly
    ? []
    : await User.find({ departmentId: await salesDepartmentId(), status: 'active', deletedAt: null })
        .select('displayNameAr')
        .sort({ displayNameAr: 1 })
        .lean();
  // «المحقق» of each employee is the figure «مؤشرات الأداء» and «المستهدفات» show for him [DECISIONS §30 Q4, §42].
  const revenueOf = invEff && financeDataAvailable ? revenueReader(req, invEff) : null;
  const employees = await Promise.all(
    members.map(async (m) => {
      const uid = String(m._id);
      const target = await targetOver(w, { userId: uid }, 'revenue', now);
      const achieved = revenueOf ? await revenueOf(days, { userId: uid }) : null;
      const [openTasks, meetings] = await Promise.all([
        Task.countDocuments({ assigneeId: m._id, status: { $in: OPEN_TASK_STATUSES }, deletedAt: null }),
        CalendarEvent.countDocuments({
          deletedAt: null,
          type: { $in: ['meeting', 'visit'] },
          status: { $in: ['scheduled', 'rescheduled'] },
          startAt: { $gte: from, $lt: to },
          $or: [{ ownerId: m._id }, { participantIds: m._id }],
        }),
      ]);
      return {
        userId: uid,
        name: m.displayNameAr ?? '',
        target: target.value,
        targetMonthsEntered: target.monthsEntered,
        achieved,
        achievementBp: achieved === null ? null : achievementBp(achieved, target.value),
        openTasks,
        scheduledMeetings: meetings,
        links: {
          customers: `/sales/customers${qs({ ownerUserId: uid })}`,
          achieved: achievedDocumentsLink({ ...w.params, userId: uid }),
          invoices: `/sales/invoices${qs({ ...issuedWindow, ownerUserId: uid })}`,
          tasks: `/sales/tasks${qs({ assigneeId: uid })}`,
        },
      };
    }),
  );

  // Budget [SAL §8.3]: read-only from Finance. «المبالغ المصروفة» is what Finance paid of the department's approved
  // expenses in the period (its expense register — FIN §6; DECISIONS §29 Q19); budgets are not set in Finance yet.
  // The department's revenue and spending are for the manager and the executive [SAL §15 «الاطلاع على الإيرادات
  // والتقارير»]: nothing of the block is sent to a representative, so no screen has to hide it [DECISIONS §42 Q35].
  const budget = ownOnly
    ? undefined
    : {
        revenueHalalas: kpi.board.revenue.value,
        spentHalalas:
          (await spentFacts({ departmentId: await salesDepartmentId(), from: days.from, to: days.to }))
            ?.paidHalalas ?? null,
        remainingBudgetHalalas: null as number | null,
        budgetsAvailable: false,
      };
  return {
    period: w.key,
    window: windowFacts(w),
    computedAt: kpi.computedAt,
    comparison: kpi.comparison,
    scope: eff.scope,
    financeDataAvailable: financeDataAvailable && !!invEff,
    sales: salesGroup,
    customers: customersGroup,
    opportunities: opportunitiesGroup,
    ...(ownOnly ? {} : { employees }),
    collection: collectionGroup,
    ...(budget ? { budget } : {}),
    kpis: kpi.kpis,
  };
}

// ------------------------------------------------------------------------------------------------
// Documents library [SAL §8.2]
// ------------------------------------------------------------------------------------------------
async function libraryScope(req: AuthedRequest, action: 'view' | 'create' | 'edit' | 'delete') {
  const eff = await permissionOn(req, 'sales.library', action);
  if (!eff) throw forbidden();
  if (eff.scope === 'all') return { eff, filter: {} as QueryFilter<unknown> };
  return {
    eff,
    filter: {
      departmentId: { $in: eff.departmentIds.map((d) => new Types.ObjectId(d)) },
    } as QueryFilter<unknown>,
  };
}

export async function canAccessLibraryDoc(req: AuthedRequest, id: string): Promise<boolean> {
  try {
    const { filter } = await libraryScope(req, 'view');
    return !!(await SalesLibraryDoc.exists({ _id: id, deletedAt: null, ...filter }));
  } catch {
    return false;
  }
}

export async function listLibrary(req: AuthedRequest) {
  const { filter } = await libraryScope(req, 'view');
  const rows = await SalesLibraryDoc.find({ deletedAt: null, replacedById: null, ...filter })
    .sort({ category: 1, title: 1 })
    .lean();
  const canManage = !!(await permissionOn(req, 'sales.library', 'create'));
  // The version number counts the chain (each upload of a new version adds one), whatever the title became.
  return { items: rows.map((r) => ({ ...r, versions: r.version ?? 1 })), canManage };
}

export async function libraryHistory(req: AuthedRequest, id: string) {
  const { filter } = await libraryScope(req, 'view');
  const start = await SalesLibraryDoc.findOne({ _id: id, deletedAt: null, ...filter }).lean();
  if (!start) throw notFound();
  const chain = [start];
  let prev = start.previousId;
  while (prev && chain.length < 50) {
    const p = await SalesLibraryDoc.findById(prev).lean();
    if (!p) break;
    chain.push(p);
    prev = p.previousId;
  }
  return { items: chain };
}

export async function createLibraryDoc(req: AuthedRequest, input: CreateLibraryDocInput) {
  const { eff } = await libraryScope(req, 'create');
  const salesDept = await salesDepartmentId();
  if (eff.scope !== 'all' && !eff.departmentIds.includes(salesDept)) throw forbidden();
  const att = await Attachment.findById(input.attachmentId).select('mimeType uploadedBy').lean();
  if (!att) throw badRequest('الملف غير موجود');
  if (att.mimeType !== 'application/pdf')
    throw badRequest('الإجراءات والتعليمات تُرفع بصيغة PDF', [{ path: 'attachmentId', message: 'PDF فقط' }]);
  let previous: { _id: Types.ObjectId; version?: number | null } | null = null;
  if (input.replacesId) {
    previous = await SalesLibraryDoc.findOne({
      _id: input.replacesId,
      deletedAt: null,
      replacedById: null,
      departmentId: salesDept,
    })
      .select('version')
      .lean();
    if (!previous) throw conflict('المستند المراد استبداله غير موجود أو له نسخة أحدث');
  }
  const actor = actorFrom(req);
  return withTransaction(async (session) => {
    const [doc] = await SalesLibraryDoc.create(
      [
        {
          title: input.title,
          category: input.category,
          description: input.description,
          attachmentId: input.attachmentId,
          departmentId: salesDept,
          version: (previous?.version ?? 0) + 1,
          previousId: previous?._id,
          uploadedByUserId: req.auth.user._id,
          uploadedByName: req.auth.user.displayNameAr,
        },
      ],
      { session, ordered: true },
    );
    await claimAttachments(
      [input.attachmentId],
      'sales_library',
      String(doc._id),
      req.auth.user._id,
      session,
    );
    if (previous) {
      const r = await SalesLibraryDoc.updateOne(
        { _id: previous._id, replacedById: null },
        { $set: { replacedById: doc._id } },
        { session },
      );
      if (!r.modifiedCount) throw conflict('رُفعت نسخة أحدث في الوقت نفسه، حدّث الصفحة');
    }
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'sales.library',
        resourceId: String(doc._id),
        after: { title: input.title, category: input.category, version: doc.version },
      },
      session,
    );
    return doc.toObject();
  });
}

export async function deleteLibraryDoc(req: AuthedRequest, id: string) {
  const { filter } = await libraryScope(req, 'delete');
  const doc = await SalesLibraryDoc.findOneAndUpdate(
    { _id: id, deletedAt: null, replacedById: null, ...filter },
    { $set: { deletedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!doc) throw notFound();
  await recordAudit(actorFrom(req), {
    action: 'delete',
    resource: 'sales.library',
    resourceId: id,
    before: { title: doc.title, version: doc.version },
  });
}

export { invoiceListFilter };
export { OPEN_OPPORTUNITY_STAGES };
