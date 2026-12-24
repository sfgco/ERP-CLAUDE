import ExcelJS from 'exceljs';
import type { AuthedRequest, Authz } from '../http/context';
import { badRequest } from '../http/errors';

export interface ExportField {
  key: string;
  labelAr: string;
  /** Needs field-level permission; hidden from users without it. */
  sensitive?: boolean;
  /** How the web preview renders the column (review H7): dates in Riyadh time with the Hijri toggle, money in SAR. */
  kind?: 'date' | 'datetime' | 'money';
  format?: (value: unknown, row: Record<string, unknown>) => unknown;
}

/** A line under the rows (a total, a subtotal, a note): its label, and its values keyed by field. */
export interface ExportFooterRow {
  labelAr: string;
  values?: Record<string, unknown>;
}

export interface ExportResource {
  resource: string;
  labelAr: string;
  /** Permission resource checked with action 'export'. */
  permissionResource: string;
  /** The fixed columns. A reader that lists reports without asking the owner (Governance's hub) sees these. */
  fields: ExportField[];
  /**
   * The whole column list at the time of the request, in its order, when some columns come from a list the owner edits
   * (a column for each material — OPS §5, DECISIONS §44). It contains `fields`; without it the columns are `fields`.
   */
  liveFields?: () => Promise<ExportField[]>;
  query: (args: {
    filters: Record<string, unknown>;
    authz: Authz;
    userId: string;
    limit: number;
    /** The columns asked for. The export route sets it; an oversight reader may not. */
    fields?: string[];
    /**
     * Set when a read-only oversight department (Governance's hub — GOV §2; later Business Development) runs the report
     * for the whole organisation. The owning module decides what that reader sees; a module that scopes rows by the
     * caller's own roles reads it as its outside-reader view (Finance: as the executive). The export route never sets it.
     */
    reader?: 'oversight';
    /**
     * The caller, set by the export route: a resource whose rows hang on each record's own access check reads it from
     * here («سجل الترميز» gives a document's link only to one who may open it — DECISIONS §52 ز). An oversight run has none.
     */
    req?: AuthedRequest;
  }) => Promise<Record<string, unknown>[]>;
  /**
   * Lines under the rows, such as totals. The owner computes them over the whole filter, not over the rows of the file,
   * so a file cut at `limit` still carries the right totals; `rows` is how many rows the file holds.
   */
  footer?: (args: {
    filters: Record<string, unknown>;
    authz: Authz;
    userId: string;
    limit: number;
    rows: number;
    reader?: 'oversight';
  }) => Promise<ExportFooterRow[]>;
}

const registry = new Map<string, ExportResource>();
export function registerExportResource(r: ExportResource): void {
  registry.set(r.resource, r);
}
export function getExportResource(resource: string): ExportResource {
  const r = registry.get(resource);
  if (!r) throw badRequest(`مصدر تصدير غير معروف: ${resource}`);
  return r;
}
export function listExportResources() {
  return [...registry.values()].map((r) => ({
    resource: r.resource,
    labelAr: r.labelAr,
    fields: r.fields.map(({ key, labelAr, sensitive }) => ({ key, labelAr, sensitive: !!sensitive })),
  }));
}

/** The columns a resource offers now: its fixed ones, or the live list when some come from a list the owner edits. */
export async function fieldsOf(resource: ExportResource): Promise<ExportField[]> {
  return resource.liveFields ? resource.liveFields() : resource.fields;
}

/** Field-picker export (HR §4): only allow-listed fields, only the ones the caller may see. */
export async function buildRows(
  resource: ExportResource,
  fieldKeys: string[],
  rows: Record<string, unknown>[],
  hidden: Set<string>,
) {
  const offered = await fieldsOf(resource);
  const fields = fieldKeys.map((k) => {
    const f = offered.find((x) => x.key === k);
    if (!f) throw badRequest(`حقل غير مسموح: ${k}`);
    if (hidden.has(k)) throw badRequest(`ليست لديك صلاحية تصدير الحقل: ${f.labelAr}`);
    return f;
  });
  const header = fields.map((f) => f.labelAr);
  const columns = fields.map((f) => ({ key: f.key, labelAr: f.labelAr, kind: f.kind }));
  const data = rows.map((row) =>
    fields.map((f) => (f.format ? f.format(row[f.key], row) : (row[f.key] ?? ''))),
  );
  return { header, columns, data, fields };
}

/**
 * The footer lines laid under the chosen columns: each value under its own column, and the label in the first column
 * the line leaves empty — after the last column when it leaves none, so a number is never replaced by text.
 */
export function buildFooter(fieldKeys: string[], lines: ExportFooterRow[]): unknown[][] {
  return lines.map((line) => {
    const cells: unknown[] = fieldKeys.map((k) => line.values?.[k] ?? '');
    const free = cells.findIndex((v) => v === '');
    if (free === -1) cells.push(line.labelAr);
    else cells[free] = line.labelAr;
    return cells;
  });
}

export async function toXlsx(
  sheetName: string,
  header: string[],
  data: unknown[][],
  footer: unknown[][] = [],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName.slice(0, 31), { views: [{ rightToLeft: true }] });
  ws.addRow(header).font = { bold: true };
  for (const row of data)
    ws.addRow(
      row.map((v) => (v instanceof Date ? v : typeof v === 'object' && v !== null ? JSON.stringify(v) : v)),
    );
  // Totals and notes: bold, under the rows, their numbers numeric as the rows' are.
  for (const row of footer) ws.addRow(row).font = { bold: true };
  ws.columns.forEach((c) => {
    c.width = 22;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * A column of a fixed layout: a leaf, or a group whose label spans its children in a two-row header («تفاصيل المواد» over
 * «نوع المادة · الوزن · الإيراد»).
 */
export interface LayoutColumn {
  labelAr: string;
  children?: string[];
}
/** One block of a fixed-layout sheet: a title, «label: value» head lines, its header, its rows and its totals. */
export interface LayoutBlock {
  title?: string;
  head?: [string, string][];
  columns: LayoutColumn[];
  /** Values in leaf order — a group contributes one value per child. */
  rows: unknown[][];
  totals?: unknown[][];
}

/**
 * A sheet laid out like a printed report (DECISIONS §43 Q10, «التقرير الشهري»): head lines, a two-row header when a
 * column groups others, the rows, and the totals in bold — blocks one under the other with an empty line between.
 * The flat field-picker export (`toXlsx`) is unchanged; Sales' «تقرير أداء القسم» (§42) can use this one too.
 */
export async function toLayoutXlsx(sheetName: string, blocks: LayoutBlock[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName.slice(0, 31), { views: [{ rightToLeft: true }] });
  const cell = (v: unknown) =>
    v instanceof Date ? v : typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
  let width = 1;
  blocks.forEach((block, i) => {
    if (i > 0) ws.addRow([]);
    if (block.title) ws.addRow([block.title]).font = { bold: true, size: 13 };
    for (const [label, value] of block.head ?? []) {
      const r = ws.addRow([label, value]);
      r.getCell(1).font = { bold: true };
    }
    const leaves = block.columns.flatMap((c) => (c.children?.length ? c.children : [c.labelAr]));
    width = Math.max(width, leaves.length);
    const grouped = block.columns.some((c) => c.children?.length);
    const top = ws.addRow(
      block.columns.flatMap((c) =>
        c.children?.length ? [c.labelAr, ...c.children.slice(1).map(() => '')] : [c.labelAr],
      ),
    );
    top.font = { bold: true };
    if (grouped) {
      const sub = ws.addRow(block.columns.flatMap((c) => (c.children?.length ? c.children : [''])));
      sub.font = { bold: true };
      let col = 1;
      for (const c of block.columns) {
        const span = c.children?.length ?? 0;
        if (span > 1) ws.mergeCells(top.number, col, top.number, col + span - 1);
        if (!span) ws.mergeCells(top.number, col, sub.number, col);
        col += Math.max(1, span);
      }
    }
    for (const row of block.rows) ws.addRow(row.map(cell));
    for (const row of block.totals ?? []) ws.addRow(row.map(cell)).font = { bold: true };
  });
  for (let c = 1; c <= width; c++) ws.getColumn(c).width = 22;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
