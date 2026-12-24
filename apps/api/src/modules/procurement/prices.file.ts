import type ExcelJS from 'exceljs';
import type { PrcPlacement, PrcPriceKind } from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import { norm } from './prices.service';
import { TooLargeError, openWorkbook } from './prices.xlsx';

/**
 * Reading «ملف الأسعار» [DECISIONS §51]: an Excel or CSV file shaped like the owner's «Quotation Price» — the external
 * and the internal containers, the delivery rates and the crane rates, on one sheet or several, one under the other or
 * side by side. Tables are found by their header words, not by a fixed cell, and every column says what it was read as,
 * so a person sees in the preview what the file was understood to mean. Nothing is saved here.
 */
const LIMITS = { rows: 3000, columns: 60 };
const TOO_LONG = `الملف أكبر من ${LIMITS.rows} صف`;
export type Cell = string | number | null;
export interface Grid {
  sheet: string;
  rows: Cell[][];
}

// ---- The file -----------------------------------------------------------------------------------------------------------
/** A formula the file keeps no result for: a price written so is an error, never «no price». */
const NO_RESULT = '\u0000formula';
const blank = (v: Cell) => v === null || v === NO_RESULT;
/** What Excel writes in a cell whose formula failed. */
const EXCEL_ERROR =
  /^#(REF!|DIV\/0!|N\/A|NAME\?|VALUE!|NUM!|NULL!|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|UNKNOWN!|BUSY!|GETTING_DATA)$/;
/** Longer than any field of the list; what is over it is refused by the field's own limit. */
const MAX_TEXT = 2000;
function cellOf(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return v.slice(0, MAX_TEXT).trim() || null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v)
      return (
        v.richText
          .map((r) => r.text)
          .join('')
          .slice(0, MAX_TEXT)
          .trim() || null
      );
    if ('error' in v) return String(v.error);
    if ('formula' in v || 'sharedFormula' in v)
      return v.result === undefined ? NO_RESULT : cellOf(v.result as ExcelJS.CellValue);
    if ('text' in v) return cellOf(v.text as ExcelJS.CellValue);
    return null;
  }
  return String(v);
}
function decodeText(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // Excel on Windows saves «CSV» in the Arabic code page.
    return new TextDecoder('windows-1256').decode(buf);
  }
}
/** RFC 4180 with the separator Excel used (comma, semicolon or tab), quoted cells included. */
export function parseCsv(text: string): Cell[][] {
  const s = text.replace(/^\uFEFF/, '');
  const first = s.slice(0, s.search(/[\r\n]|$/));
  const separator = [',', ';', '\t']
    .map((c) => ({ c, n: first.split(c).length }))
    .sort((a, b) => b.n - a.n)[0]!.c;
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell.trim() || null);
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (ch === separator) endCell();
    else if (ch === '\n') endRow();
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) endRow();
  return rows;
}
export async function readGrids(fileBase64: string, fileName: string): Promise<Grid[]> {
  const buf = Buffer.from(fileBase64, 'base64');
  const bad = (message: string) => badRequest(message, [{ path: 'fileBase64', message }]);
  if (!buf.length) throw bad('الملف فارغ');
  let grids: Grid[];
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    let wb: ExcelJS.Workbook;
    try {
      wb = await openWorkbook(buf);
    } catch (err) {
      throw bad(
        err instanceof TooLargeError
          ? 'محتوى الملف أكبر من المقبول؛ احفظ جدول الأسعار وحده في ملف جديد'
          : 'تعذّرت قراءة ملف Excel؛ افتحه واحفظه بصيغة xlsx ثم أعد المحاولة',
      );
    }
    grids = wb.worksheets
      .filter((ws) => ws.state === 'visible')
      .map((ws) => {
        const rows: Cell[][] = [];
        // Rows with a value only: a border drawn far below the table does not make the file long.
        ws.eachRow((r, n) => {
          const cells: Cell[] = [];
          for (let c = 1; c <= Math.min(r.cellCount, LIMITS.columns); c++)
            cells.push(cellOf(r.getCell(c).value));
          if (cells.every(blank)) return;
          if (n > LIMITS.rows) throw bad(TOO_LONG);
          rows[n - 1] = cells;
        });
        return { sheet: ws.name, rows: Array.from(rows, (r) => r ?? []) };
      });
  } else if (buf[0] === 0xd0 && buf[1] === 0xcf) {
    throw bad('هذا ملف Excel قديم (xls)؛ احفظه بصيغة xlsx أو CSV ثم أعد المحاولة');
  } else {
    const text = decodeText(buf);
    if (text.includes('\u0000')) throw bad('الملف ليس Excel ولا CSV');
    const rows = parseCsv(text);
    // Empty lines under the table do not make the file long.
    while (rows.length && rows.at(-1)!.every(blank)) rows.pop();
    grids = [{ sheet: fileName.replace(/\.[^.]*$/, '') || 'CSV', rows }];
  }
  if (grids.some((g) => g.rows.length > LIMITS.rows)) throw bad(TOO_LONG);
  return grids;
}

// ---- Numbers ------------------------------------------------------------------------------------------------------------
/** «1,234.75», «٨٧٠ ريال», 4321.5 → halalas; null: not an amount. A part of a halala is rounded half up. */
export function toHalalas(v: Cell): number | null {
  if (v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.floor(v * 100 + 0.5 + 1e-7) : null;
  const s = norm(v)
    .replace(/ر\.?\s?س\.?|ريال( سعودي)?|sar|﷼/g, '')
    .replace(/٫/g, '.')
    .replace(/٬/g, ',')
    .replace(/[\s\u00a0]/g, '');
  // A comma separates thousands. «12,50» is 12.50 to one person and 1,250 to another: refused, so nobody guesses a price.
  if (!/^-?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(s)) return null;
  return Math.floor(Number(s.replace(/,/g, '')) * 100 + 0.5 + 1e-7);
}

// ---- Tables -------------------------------------------------------------------------------------------------------------
type Role =
  | 'internal'
  | 'code'
  | 'name'
  | 'price'
  | 'markup'
  | 'net'
  | 'vat'
  | 'total'
  | 'note'
  | 'vehicle'
  | 'from'
  | 'to'
  | 'city';
export const ROLE_AR: Record<Role, string> = {
  internal: 'الرقم الداخلي',
  code: 'رقم المنتج',
  name: 'النوع',
  price: 'السعر',
  markup: 'النسبة (للمقارنة)',
  net: 'السعر قبل الضريبة (للمقارنة)',
  vat: 'الضريبة (للمقارنة)',
  total: 'السعر مع الضريبة (للمقارنة)',
  note: 'الملاحظة',
  vehicle: 'نوع السيارة',
  from: 'من',
  to: 'إلى',
  city: 'المدينة',
};
/** What a header says, or null when it is none we know («عمود1» included). */
export function roleOf(cell: Cell): Role | null {
  if (typeof cell !== 'string' || cell.length > 60) return null;
  const h = norm(cell)
    .replace(/[:*()«»"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const has = (...words: string[]) => words.some((w) => h.includes(w));
  if (h === 'الرقم الداخلي') return 'internal';
  if (/^(رقم|كود|رمز) (المنتج|الصنف|الحاويه)$/.test(h) || h === 'الكود' || h === 'رقم المنتج/الصنف')
    return 'code';
  if (has('نوع السياره', 'نوع الشاحنه', 'نوع المركبه') || /^(السياره|الشاحنه|المركبه)$/.test(h))
    return 'vehicle';
  if (/^من( مدينه)?$/.test(h) || h === 'مدينه الانطلاق') return 'from';
  if (/^الي( مدينه)?$/.test(h) || h === 'مدينه الوصول') return 'to';
  if (h === 'المدينه' || h === 'مدينه') return 'city';
  if (/^(النوع|الصنف|اسم المنتج|اسم الصنف|المنتج|الوصف|البيان|نوع الحاويه|الحاويه)$/.test(h)) return 'name';
  if (has('ملاحظ', 'المتوفر', 'التوفر', 'الكميه')) return 'note';
  if (has('شامل', 'مع الضريبه', 'بعد الضريبه', 'مع ضريبه')) return 'total';
  if (h.startsWith('السعر') || h.startsWith('سعر') || has('التكلفه')) {
    if (/[+٪%]/.test(h) || has('بعد النسبه', 'مع النسبه', 'سعر البيع')) return 'net';
    return 'price';
  }
  if (has('ضريبه', 'القيمه المضافه')) return 'vat';
  if (h.startsWith('الاجمالي') || h === 'المجموع') return 'total';
  if (/^[+]?\s?[٪%]?\s?\d+(\.\d+)?\s?[٪%]?$/.test(h) && /[٪%]/.test(h))
    return h.replace(/\D/g, '') === '15' ? 'vat' : 'markup';
  if (h.startsWith('النسبه') || has('الربح', 'هامش')) return 'markup';
  return null;
}
interface Table {
  sheet: string;
  kind: PrcPriceKind;
  placement?: PrcPlacement;
  headerRow: number;
  start: number;
  end: number;
  roles: Map<Role, number>;
  columns: { header: string; as: string | null }[];
  /** The vehicle and the origin written once over several routes. */
  carried?: { vehicle: string; from: string };
}
/** The section a line of text opens: «الحاويات الداخلية», «التوصيل», «الرافعات». An item's name («حاوية خارجية…») is not one. */
function sectionOf(textCell: string): { kind: PrcPriceKind; placement?: PrcPlacement } | null {
  const h = norm(textCell);
  if (h.length > 60) return null;
  if (/رافع|كرين/.test(h)) return { kind: 'crane' };
  if (/توصيل|النقل/.test(h)) return { kind: 'delivery' };
  if (/حاويات|القائمه|قائمه|^خارجي|^داخلي|^الخارجي|^الداخلي/.test(h)) {
    if (/داخلي/.test(h)) return { kind: 'container', placement: 'indoor' };
    if (/خارجي/.test(h)) return { kind: 'container', placement: 'outdoor' };
    return { kind: 'container' };
  }
  return null;
}
/** A run of header cells makes a table when it names a thing and its price. */
function tableOf(roles: Map<Role, number>): PrcPriceKind | null {
  if (!roles.has('price')) return null;
  if (roles.has('from') && roles.has('to')) return 'delivery';
  if (roles.has('name')) return 'container';
  if (roles.has('city')) return 'crane';
  return null;
}
/** The columns that name a thing: one of another table's, or a second one, starts a new table with no gap between them. */
const STARTS: Partial<Record<Role, PrcPriceKind>> = {
  code: 'container',
  name: 'container',
  vehicle: 'delivery',
  city: 'crane',
};
/** Every header on a row: the runs of filled cells, a run split where the next table starts. */
function headersIn(
  row: Cell[],
): { start: number; end: number; roles: Map<Role, number>; columns: Table['columns'] }[] {
  const out: ReturnType<typeof headersIn> = [];
  let cur: ReturnType<typeof headersIn>[number] | null = null;
  const close = () => {
    if (cur && tableOf(cur.roles)) out.push(cur);
    cur = null;
  };
  for (let c = 0; c <= row.length; c++) {
    const cell = row[c] ?? null;
    if (cell === null) {
      close();
      continue;
    }
    let role = roleOf(cell);
    const done: PrcPriceKind | null = cur ? tableOf(cur.roles) : null;
    if (done && role && STARTS[role] && (cur!.roles.has(role) || STARTS[role] !== done)) close();
    // «السعر قبل الضريبة» after «السعر» is a computed column, not a second price.
    if (role === 'price' && cur?.roles.has('price') && norm(String(cell)).includes('قبل الضريبه'))
      role = 'net';
    cur ??= { start: c, end: c, roles: new Map(), columns: [] };
    cur.end = c;
    if (role && !cur.roles.has(role)) cur.roles.set(role, c);
    cur.columns.push({ header: String(cell), as: role && cur.roles.get(role) === c ? ROLE_AR[role] : null });
  }
  return out;
}

export interface ParsedRow {
  sheet: string;
  row: number;
  kind: PrcPriceKind;
  placement?: PrcPlacement;
  internalNumber: string;
  productCode: string;
  nameAr: string;
  note: string;
  vehicleType: string;
  fromPlace: string;
  toPlace: string;
  city: string;
  /** null: the cell is empty — «ما يُباع لين يتحدد سعره». */
  priceHalalas: number | null;
  /** The file's own computed columns, compared with the system's. */
  computed: { column: string; role: 'markup' | 'net' | 'vat' | 'total'; halalas: number }[];
  errors: string[];
}
export interface ParsedFile {
  rows: ParsedRow[];
  skipped: { sheet: string; row: number; text: string; reason: string }[];
  tables: { sheet: string; row: number; titleAr: string; columns: Table['columns'] }[];
}
const TITLE: Record<PrcPriceKind, string> = { container: 'الحاويات', delivery: 'التوصيل', crane: 'الرافعات' };
const titleOf = (t: { kind: PrcPriceKind; placement?: PrcPlacement }) =>
  t.placement ? `${TITLE.container} ${t.placement === 'outdoor' ? 'الخارجية' : 'الداخلية'}` : TITLE[t.kind];
const said = (v: Cell) => (blank(v) ? '' : String(v).replace(/\s+/g, ' ').trim());

export function parseGrids(grids: Grid[]): ParsedFile {
  const out: ParsedFile = { rows: [], skipped: [], tables: [] };
  for (const { sheet, rows } of grids) {
    let open: Table[] = [];
    /** The last section title seen per column, for the next header under it. */
    let titles: { col: number; section: NonNullable<ReturnType<typeof sectionOf>>; row: number }[] = [];
    rows.forEach((row, n) => {
      const headers = headersIn(row);
      if (headers.length) {
        // A header closes the tables above it on the same columns and leaves a table beside it open.
        open = open.filter((t) => !headers.some((h) => h.start <= t.end && h.end >= t.start));
        for (const h of headers) {
          const above = titles
            .filter((x) => x.col <= h.end && (x.col >= h.start || headers.length === 1))
            .sort((a, b) => b.row - a.row);
          const kind =
            above[0]?.section.kind === 'crane' && h.roles.has('city') ? 'crane' : tableOf(h.roles)!;
          const same = above.filter((x) => x.section.kind === kind);
          const named = (same.find((x) => x.section.placement) ?? same[0])?.section ?? sectionOf(sheet);
          const t: Table = {
            sheet,
            kind,
            placement:
              kind === 'container' ? (named?.kind === 'container' ? named.placement : undefined) : undefined,
            headerRow: n + 1,
            start: h.start,
            end: h.end,
            roles: h.roles,
            columns: h.columns,
          };
          fixTotals(t, row);
          open.push(t);
          out.tables.push({ sheet, row: n + 1, titleAr: titleOf(t), columns: t.columns });
        }
        titles = [];
        return;
      }
      const texts = row.map((v, c) => ({ v, c })).filter((x) => x.v !== null);
      if (!texts.length) return;
      const claimed = new Set<number>();
      for (const t of open) {
        const inside = texts.filter((x) => x.c >= t.start && x.c <= t.end);
        inside.forEach((x) => claimed.add(x.c));
        if (!inside.length) continue;
        if (inside.length === 1 && typeof inside[0]!.v === 'string') {
          const section = sectionOf(inside[0]!.v);
          if (section) {
            // «الحاويات الداخلية» in the middle of the table: the rows under it belong to that list.
            if (section.kind === 'container' && t.kind === 'container' && section.placement)
              t.placement = section.placement;
            titles.push({ col: inside[0]!.c, section, row: n });
            continue;
          }
        }
        readRow(t, row, n + 1, out);
      }
      for (const x of texts) {
        if (claimed.has(x.c) || typeof x.v !== 'string') continue;
        const section = sectionOf(x.v);
        if (section) titles.push({ col: x.c, section, row: n });
      }
    });
  }
  return out;
}
/** «الإجمالي» before «السعر مع الضريبة» is the price with the markup, not the last figure. */
function fixTotals(t: Table, header: Cell[]) {
  const c = t.roles.get('total');
  if (c === undefined || t.roles.has('net') || !/^(الاجمالي|المجموع)$/.test(norm(said(header[c] ?? null))))
    return;
  for (let i = t.start; i <= t.end; i++) {
    if (i === c || roleOf(header[i] ?? null) !== 'total') continue;
    t.roles.set('net', c);
    t.roles.set('total', i);
    t.columns[c - t.start]!.as = ROLE_AR.net;
    t.columns[i - t.start]!.as = ROLE_AR.total;
    return;
  }
}
function readRow(t: Table, row: Cell[], n: number, out: ParsedFile) {
  const at = (role: Role): Cell => (t.roles.has(role) ? (row[t.roles.get(role)!] ?? null) : null);
  const str = (role: Role) => said(at(role));
  const priceCell = at('price');
  const priceHalalas = toHalalas(priceCell);
  const route = { vehicle: str('vehicle'), from: str('from'), to: str('to') };
  if (t.kind === 'delivery' && route.to) {
    route.vehicle ||= t.carried?.vehicle ?? '';
    route.from ||= t.carried?.from ?? '';
    t.carried = { vehicle: route.vehicle, from: route.from };
  }
  const things =
    t.kind === 'container'
      ? [str('name')]
      : t.kind === 'delivery'
        ? [route.vehicle, route.from, route.to]
        : [str('city')];
  const whole = row
    .slice(t.start, t.end + 1)
    .map(said)
    .filter(Boolean)
    .join(' | ');
  const skip = (reason: string) =>
    out.skipped.push({ sheet: t.sheet, row: n, text: whole.slice(0, 200), reason });
  if (!whole && blank(priceCell)) return; // formulas waiting for a row nobody filled
  if (things.every((x) => !x))
    return skip(priceHalalas === null ? 'سطر بلا اسم ولا سعر' : 'سعر بلا اسم صنف: لا يُضاف حتى يُعرف صنفه');
  if (t.kind !== 'delivery' && /^(الاجمالي|المجموع)$/.test(norm(things[0]!))) return skip('سطر مجموع');
  // One long sentence and nothing else is a remark under the table, not an item waiting for its price.
  if (
    priceCell === null &&
    row.slice(t.start, t.end + 1).filter((v) => v !== null).length === 1 &&
    things[0]!.length > 60
  )
    return skip('سطر ملاحظة: اكتبها في إعدادات المشتريات إن كانت عامة على القائمة');
  const errors: string[] = [];
  if (priceCell === NO_RESULT)
    errors.push('السعر معادلة بلا ناتج محفوظ؛ اكتب الرقم أو افتح الملف في Excel واحفظه');
  else if (priceCell !== null && priceHalalas === null) errors.push(`السعر «${said(priceCell)}» ليس رقماً`);
  for (const role of ['internal', 'code', 'name', 'note', 'vehicle', 'from', 'to', 'city'] as const)
    if (EXCEL_ERROR.test(str(role))) errors.push(`${ROLE_AR[role]}: «${str(role)}» خطأ في معادلة Excel`);
  if (priceHalalas !== null && priceHalalas <= 0) errors.push('السعر أكبر من صفر');
  if (t.kind === 'delivery' && things.some((x) => !x))
    errors.push('نوع السيارة ومدينة الانطلاق ومدينة الوصول كلها مطلوبة');
  if (t.kind === 'container' && !t.placement)
    errors.push('لم يُعرف هل الصنف في القائمة الخارجية أو الداخلية؛ اكتب عنوان القائمة فوق الجدول');
  const computed = (['markup', 'net', 'vat', 'total'] as const).flatMap((role) => {
    const halalas = toHalalas(at(role));
    return halalas === null
      ? []
      : [{ role, halalas, column: t.columns[t.roles.get(role)! - t.start]!.header }];
  });
  out.rows.push({
    sheet: t.sheet,
    row: n,
    kind: t.kind,
    placement: t.placement,
    internalNumber: str('internal').toUpperCase(),
    productCode: t.kind === 'container' ? str('code').replace(/^[—–-]+$/, '') : '',
    nameAr: t.kind === 'container' ? str('name') : '',
    note: t.kind === 'container' ? str('note') : '',
    vehicleType: t.kind === 'delivery' ? route.vehicle : '',
    fromPlace: t.kind === 'delivery' ? route.from : '',
    toPlace: t.kind === 'delivery' ? route.to : '',
    city: t.kind === 'crane' ? str('city') : '',
    priceHalalas,
    computed,
    errors,
  });
}
