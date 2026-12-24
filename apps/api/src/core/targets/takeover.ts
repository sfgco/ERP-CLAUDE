import { MKT_BUILTIN_METRICS } from '@eayni/shared';
import { withTransaction, type Id } from '../../db';
import { nextNumber } from '../numbering/service';
import { Department } from '../org/model';
import { legacySalesTargetRows } from '../../modules/sales/legacyTargets';
import { legacyKpiTargetRows as legacyCsTargets } from '../../modules/cs/legacyTargets';
import { legacyKpiTargetRows as legacyPrcTargets } from '../../modules/procurement/legacyTargets';
import { legacyKpiTargetRows as legacyItTargets } from '../../modules/it/legacyTargets';
import { legacyKpiTargetRows as legacySusTargets } from '../../modules/sustainability/legacyTargets';
import { legacyMarketingTargetRows } from '../../modules/marketing/legacyTargets';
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
  byUserId: Id;
  byName?: string | null;
  at?: Date | null;
}
/** The six modules that had targets of their own before the one store; Operations never had any (GOV-a). */
export type TakeoverResult = Record<Exclude<ModuleSource, 'ops'>, { cells: number; versions: number }>;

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
  // Each module reads its own old rows (CLAUDE.md «Architecture»: never another module's model).
  const { rows: sales, materialNames: materials } = await legacySalesTargetRows();
  out.sales = await carryAll(
    [...groupBy(sales, (r) => r.key).values()].map((rows) => {
      const r = rows[0];
      const cell = salesCell({ period: r.period, scope: r.scope, userId: r.userId ? String(r.userId) : undefined, dimension: r.dimension, dimensionKey: r.dimensionKey, metric: r.metric }, r.dimensionKey ? materials.get(String(r.dimensionKey)) : undefined);
      return { cell, rows: rows as OldVersion[], departmentId: depts.get('sales') ?? (r.departmentId ? String(r.departmentId) : null) };
    }),
  );

  // Customer Service, Procurement, IT and Sustainability: one cell per KPI and period.
  const kpiModules = [
    ['cs', legacyCsTargets],
    ['procurement', legacyPrcTargets],
    ['it', legacyItTargets],
    ['sustainability', legacySusTargets],
  ] as const;
  for (const [source, read] of kpiModules) {
    const rows = (await read()) as unknown as (OldVersion & { kpiCode: string; period: string })[];
    out[source] = await carryAll(
      [...groupBy(rows, (r) => `${r.kpiCode}|${r.period}`).values()].map((g) => ({ cell: kpiCell(source, g[0].kpiCode, g[0].period), rows: g, departmentId: depts.get(source) ?? null })),
    );
  }

  // Marketing [MKT §4, §12.2]: the metric's unit and direction; a project (a campaign's too) is the classification.
  const { rows: mkt, metricDefs, projectNames: projects } = await legacyMarketingTargetRows();
  const defs = new Map<string, { unit?: string | null; direction?: string | null }>(MKT_BUILTIN_METRICS.map((m) => [m.code, m]));
  for (const [code, d] of metricDefs) defs.set(code, d);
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
