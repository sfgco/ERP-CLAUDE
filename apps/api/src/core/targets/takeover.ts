import { MKT_BUILTIN_METRICS } from '@eayni/shared';
import { withTransaction } from '../../db';
import { nextNumber } from '../numbering/service';
import { Department } from '../org/model';
import { SalesTargetVersion } from '../../modules/sales/management.model';
import { PriceItem } from '../../modules/sales/pricing.model';
import { CsTarget } from '../../modules/cs/model';
import { PrcTarget } from '../../modules/procurement/kpi.model';
import { ItTarget } from '../../modules/it/security.model';
import { MktMetric, MktProject, MktTarget } from '../../modules/marketing/model';
import { SusTarget } from '../../modules/sustainability/model';
import { Target, TargetVersion } from './model';
import { kpiCell, marketingCell, moduleKey, periodShape, salesCell, toStored, type ModuleCell, type ModuleSource } from './modules';

/**
 * The one-time takeover of the six modules' own target collections into the one target store [GOV §1.4; answer a;
 * plan §3 «their existing rows are carried over once»; §15 g6; DECISIONS §34 Q16]. Every row of `salestargetversions`,
 * `cstargets`, `prctargets`, `ittargets`, `mkttargets` and `sustargets` becomes a version of the cell it belongs to — all
 * versions in order, withdrawals kept, with their reason, editor and time; Sustainability's tons become kilograms. A cell
 * already in the store (Governance or the module wrote it since) is left alone, so running it again adds nothing. The old
 * collections are only read here; nothing writes them any more.
 */
interface OldVersion {
  value: number;
  version: number;
  withdrawn?: boolean | null;
  reason?: string | null;
  byUserId: unknown;
  byName?: string | null;
  at?: Date | null;
}
export type TakeoverResult = Record<ModuleSource, { cells: number; versions: number }>;

async function departmentIds(): Promise<Map<string, string>> {
  const rows = await Department.find({ code: { $in: ['sales', 'cs', 'procurement', 'it', 'marketing', 'sustainability'] }, deletedAt: null }).select('code').lean();
  return new Map(rows.map((d) => [String(d.code), String(d._id)]));
}

/** One cell: the target with its last values and every version, in one transaction; the versions carried (0: already there). */
async function carry(cell: ModuleCell, rows: OldVersion[], departmentId: string | null, present: Set<string>): Promise<number> {
  const key = moduleKey(cell);
  if (present.has(key) || !rows.length) return 0;
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const factor = cell.factor ?? 1;
  const bounds = (v: number) => (cell.direction === 'lower' ? { minValue: null, maxValue: toStored(v, factor) } : { minValue: toStored(v, factor), maxValue: null });
  const first = asc[0];
  const last = asc[asc.length - 1];
  try {
    await withTransaction(async (session) => {
      const { year, periodKind } = periodShape(cell.period);
      const number = await nextNumber('target', session ?? undefined);
      const [t] = await Target.create(
        [
          {
            number,
            source: cell.source,
            year,
            periodKind,
            period: cell.period,
            siteId: null,
            departmentId,
            departmentCode: cell.source,
            classification: cell.classification ?? undefined,
            measure: cell.measure,
            unit: cell.unit,
            direction: cell.direction,
            ...bounds(last.value),
            developmentActions: '',
            scope: cell.scope ?? undefined,
            key,
            version: asc.length,
            withdrawn: !!last.withdrawn,
            updatedBy: last.byUserId,
            updatedByName: last.byName ?? '',
            // The record's dates are the history's, not the takeover's.
            createdAt: first.at ?? new Date(),
            updatedAt: last.at ?? new Date(),
          },
        ],
        { session, timestamps: false },
      );
      await TargetVersion.create(
        asc.map((v, i) => {
          const prev = i > 0 ? bounds(asc[i - 1].value) : null;
          return {
            targetId: t._id,
            key,
            version: i + 1,
            ...bounds(v.value),
            developmentActions: '',
            withdrawn: !!v.withdrawn,
            previousMin: prev?.minValue ?? null,
            previousMax: prev?.maxValue ?? null,
            reason: v.reason ?? '',
            byUserId: v.byUserId,
            byName: v.byName ?? undefined,
            byRole: 'module',
            at: v.at ?? new Date(),
          };
        }),
        { session, ordered: true },
      );
    });
  } catch (err) {
    // Another process carried (or wrote) the same cell at the same moment: it is there, once.
    if ((err as { code?: number }).code === 11000) return 0;
    throw err;
  }
  present.add(key);
  return asc.length;
}

async function presentKeys(cells: ModuleCell[]): Promise<Set<string>> {
  const keys = cells.map(moduleKey);
  if (!keys.length) return new Set();
  return new Set((await Target.find({ key: { $in: keys } }).select('key').lean()).map((t) => t.key));
}

function groupBy<T>(rows: T[], keyOf: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(keyOf(r), [...(out.get(keyOf(r)) ?? []), r]);
  return out;
}

async function carryAll(groups: { cell: ModuleCell; rows: OldVersion[]; departmentId: string | null }[]) {
  const present = await presentKeys(groups.map((g) => g.cell));
  let cells = 0;
  let versions = 0;
  for (const g of groups) {
    const n = await carry(g.cell, g.rows, g.departmentId, present);
    if (n) {
      cells++;
      versions += n;
    }
  }
  return { cells, versions };
}

/** Idempotent: run at API start-up (`ensureBaseline`) and at the end of the seed. */
export async function takeOverModuleTargets(): Promise<TakeoverResult> {
  const depts = await departmentIds();
  const out = {} as TakeoverResult;

  // Sales [SAL §11.1]: one cell per old key; a material keeps its price-list name as the classification's label.
  const sales = await SalesTargetVersion.find({}).lean();
  const materialIds = [...new Set(sales.filter((r) => r.dimension === 'material' && r.dimensionKey).map((r) => String(r.dimensionKey)))].filter((id) => /^[0-9a-f]{24}$/i.test(id));
  const materials = new Map((await PriceItem.find({ _id: { $in: materialIds } }).select('nameAr').lean()).map((p) => [String(p._id), String(p.nameAr ?? '')]));
  out.sales = await carryAll(
    [...groupBy(sales, (r) => r.key).values()].map((rows) => {
      const r = rows[0];
      const cell = salesCell({ period: r.period, scope: r.scope, userId: r.userId ? String(r.userId) : undefined, dimension: r.dimension, dimensionKey: r.dimensionKey, metric: r.metric }, r.dimensionKey ? materials.get(String(r.dimensionKey)) : undefined);
      return { cell, rows: rows as OldVersion[], departmentId: depts.get('sales') ?? (r.departmentId ? String(r.departmentId) : null) };
    }),
  );

  // Customer Service, Procurement, IT and Sustainability: one cell per KPI and period.
  const kpiModules = [
    ['cs', CsTarget],
    ['procurement', PrcTarget],
    ['it', ItTarget],
    ['sustainability', SusTarget],
  ] as const;
  for (const [source, model] of kpiModules) {
    const rows = (await (model as typeof CsTarget).find({}).lean()) as unknown as (OldVersion & { kpiCode: string; period: string })[];
    out[source] = await carryAll(
      [...groupBy(rows, (r) => `${r.kpiCode}|${r.period}`).values()].map((g) => ({ cell: kpiCell(source, g[0].kpiCode, g[0].period), rows: g, departmentId: depts.get(source) ?? null })),
    );
  }

  // Marketing [MKT §4, §12.2]: the metric's unit and direction; a project (a campaign's too) is the classification.
  const mkt = await MktTarget.find({}).lean();
  const defs = new Map<string, { unit?: string | null; direction?: string | null }>(MKT_BUILTIN_METRICS.map((m) => [m.code, m]));
  for (const m of await MktMetric.find({}).select('code unit direction').lean()) defs.set(String(m.code), m as { unit?: string | null; direction?: string | null });
  const projects = new Map((await MktProject.find({ _id: { $in: mkt.map((r) => r.projectId ?? (r.scope === 'project' ? r.scopeId : null)).filter(Boolean) } }).select('nameAr').lean()).map((p) => [String(p._id), String(p.nameAr ?? '')]));
  out.marketing = await carryAll(
    [...groupBy(mkt, (r) => r.key).values()].map((rows) => {
      const r = rows[0];
      const projectId = r.projectId ? String(r.projectId) : r.scope === 'project' && r.scopeId ? String(r.scopeId) : null;
      const cell = marketingCell(
        { metricCode: r.metricCode, period: r.period, scope: r.scope, scopeId: r.scopeId ? String(r.scopeId) : null, projectId, platform: r.platform ?? null },
        defs.get(r.metricCode),
        projectId ? projects.get(projectId) : undefined,
      );
      return { cell, rows: rows as OldVersion[], departmentId: depts.get('marketing') ?? null };
    }),
  );
  return out;
}
