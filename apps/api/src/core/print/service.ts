import type { Action } from '@eayni/shared';
import type { AuthedRequest } from '../http/context';
import { badRequest } from '../http/errors';
import { formatHijri, riyadhDate } from '../dates/businessDays';
import { BRAND_LOCKUP } from '../templates/brandLogo';
import { escapeHtml, htmlDocument } from '../templates/render';
import { getSetting } from '../settings/service';
import type { LayoutBlock } from '../export/service';

/**
 * «تنزيل PDF» for every document that is printed or sent [DECISIONS §52 ط; §1 item 11]. The server-side Chromium renderer
 * is not configured, so a document's PDF is its printable RTL page, served inert (`sendHtml`), that the browser saves as
 * PDF. Each owning module registers its documents here (as it registers its exports in `core/export`): the route
 * `GET /api/v1/print/:kind/:id` checks the record's own permission, then the module's builder reads the record through the
 * module's own read function — the same access checks as the record's page — and lays it out with `printPage`.
 */
export interface PrintableOutput {
  html: string;
  /** The record the audit entry names; the route writes one «download» entry per print. */
  resourceId?: string;
}

export interface Printable {
  kind: string;
  /** The resource the audit entry names (and that `permission` is usually on). */
  resource: string;
  /** resource × action checked before the builder runs, as on the record's own GET route; omitted when the builder's
   * read function makes the whole decision (a record read by its people rather than by a grant). */
  permission?: { resource: string; action: Action };
  /** Personal or financial data (HR, salaries): the print is audited as a sensitive download (golden rule 4). */
  sensitive?: boolean;
  build: (req: AuthedRequest, id: string) => Promise<PrintableOutput>;
}

const registry = new Map<string, Printable>();
export function registerPrintable(p: Printable): void {
  registry.set(p.kind, p);
}
export function getPrintable(kind: string): Printable {
  const p = registry.get(kind);
  if (!p) throw badRequest(`مستند غير معروف للطباعة: ${kind}`);
  return p;
}
export function listPrintables(): string[] {
  return [...registry.keys()].sort();
}

// ---- The one layout ---------------------------------------------------------------------------------------------
export type PrintValue = string | number | boolean | Date | null | undefined;
/** A label and its value; an empty value prints nothing (never a placeholder — DECISIONS §52 «every owner value stays empty»). */
export type PrintPair = [string, PrintValue];
export interface PrintTable {
  head: string[];
  rows: PrintValue[][];
  /** Lines under the rows (totals), in bold. */
  foot?: PrintValue[][];
}
export interface PrintSection {
  title: string;
  /** A paragraph; line breaks are kept. */
  text?: string | null;
  pairs?: PrintPair[];
  table?: PrintTable;
  list?: string[];
  /** Printed when the section has nothing else. */
  empty?: string;
}
export interface PrintSpec {
  /** «محضر اجتماع», «سند قبض», … */
  title: string;
  /** The official code or number. */
  code?: string | null;
  /** A ribbon at the top when the document is not final: «مسودة», «ملغى», … */
  ribbon?: string | null;
  pairs?: PrintPair[];
  sections?: PrintSection[];
  /** Fixed-layout blocks (`core/export` `LayoutBlock`, the sheet of a report laid out like its template), after the sections. */
  blocks?: LayoutBlock[];
  /** Signature lines at the end («المدير المباشر», «الموظف», …): empty lines to sign by hand. */
  signatures?: string[];
  /** The organisation's name from the settings (`general.organizationNameAr`); empty prints nothing. */
  organizationNameAr?: string | null;
}

const dateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Riyadh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** A day (Gregorian, Riyadh) with its Hijri date. */
export function printDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  const x = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(x.getTime())) return String(d);
  return `${riyadhDate(x)} (${formatHijri(x)})`;
}
/** A moment in Riyadh time, Gregorian. */
export function printDateTime(d: Date | string | null | undefined): string {
  if (!d) return '';
  const x = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(x.getTime())) return String(d);
  return dateTime.format(x).replace(',', '');
}
/** Halalas as riyals with two decimals (golden rule: money is integer halalas, converted only for display). */
export function printSar(halalas: number | null | undefined): string {
  if (typeof halalas !== 'number') return '';
  return `${(halalas / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

function value(v: PrintValue): string {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) return escapeHtml(printDateTime(v));
  if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
  return escapeHtml(String(v)).replace(/\n/g, '<br>');
}
const filled = (pairs: PrintPair[] = []) =>
  pairs.filter(([, v]) => v !== null && v !== undefined && v !== '');
function pairsHtml(pairs: PrintPair[] = []): string {
  const rows = filled(pairs);
  if (!rows.length) return '';
  return `<table class="pairs">${rows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${value(v)}</td></tr>`).join('')}</table>`;
}
function tableHtml(t: PrintTable): string {
  return `<table class="grid"><thead><tr>${t.head.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${t.rows
    .map((r) => `<tr>${r.map((c) => `<td>${value(c)}</td>`).join('')}</tr>`)
    .join('')}${(t.foot ?? [])
    .map((r) => `<tr class="total">${r.map((c) => `<td>${value(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}
function sectionHtml(s: PrintSection): string {
  const parts = [
    s.text ? `<p>${value(s.text)}</p>` : '',
    pairsHtml(s.pairs),
    s.table && s.table.rows.length ? tableHtml(s.table) : '',
    s.list?.length ? `<ul>${s.list.map((x) => `<li>${value(x)}</li>`).join('')}</ul>` : '',
  ].join('');
  const body = parts || (s.empty ? `<p class="muted">${escapeHtml(s.empty)}</p>` : '');
  return body ? `<section><h3>${escapeHtml(s.title)}</h3>${body}</section>` : '';
}

/** A fixed-layout block as its Excel sheet lays it: a title, «label: value» lines, a two-row header when a column groups
 * others, the rows and the totals in bold. */
function blockHtml(b: LayoutBlock): string {
  const grouped = b.columns.some((c) => c.children?.length);
  const top = b.columns
    .map((c) =>
      c.children?.length
        ? `<th colspan="${c.children.length}">${escapeHtml(c.labelAr)}</th>`
        : `<th${grouped ? ' rowspan="2"' : ''}>${escapeHtml(c.labelAr)}</th>`,
    )
    .join('');
  const sub = grouped
    ? `<tr>${b.columns.flatMap((c) => (c.children ?? []).map((x) => `<th>${escapeHtml(x)}</th>`)).join('')}</tr>`
    : '';
  const cell = (v: unknown) => (v instanceof Date ? escapeHtml(printDateTime(v)) : value(v as PrintValue));
  const body = b.rows.map((r) => `<tr>${r.map((v) => `<td>${cell(v)}</td>`).join('')}</tr>`).join('');
  const foot = (b.totals ?? [])
    .map((r) => `<tr class="total">${r.map((v) => `<td>${cell(v)}</td>`).join('')}</tr>`)
    .join('');
  return `<section>${b.title ? `<h3>${escapeHtml(b.title)}</h3>` : ''}${pairsHtml(b.head ?? [])}<table class="grid"><thead><tr>${top}</tr>${sub}</thead><tbody>${body}${foot}</tbody></table></section>`;
}

/** Screen only: how the page becomes a PDF (it disappears when printed). */
export const PRINT_HINT_AR =
  'لتنزيل المستند بصيغة PDF: اختر «طباعة» من المتصفح (Ctrl+P، أو «مشاركة › طباعة» في الجوال) ثم «حفظ بصيغة PDF».';

const STYLE = `<style>
@page{size:A4;margin:14mm}
body{margin:24px auto;max-width:820px;font-size:14px}
.hint{background:#eef6ff;border:1px solid #bcd6f5;color:#1e3a5f;padding:8px 12px;border-radius:6px;margin-bottom:16px;font-size:13px}
.head{text-align:center;margin-bottom:12px}.head img{height:44px;width:auto}
.head .org{margin:6px 0 0;font-weight:bold}
h1{font-size:20px;text-align:center;margin:8px 0 2px}
.code{text-align:center;color:#333;margin:0 0 12px;direction:ltr;unicode-bidi:plaintext}
.ribbon{border:2px solid #b91c1c;color:#b91c1c;text-align:center;font-weight:bold;padding:4px;margin:8px 0}
h3{font-size:15px;margin:18px 0 6px;border-bottom:1px solid #ddd;padding-bottom:3px}
table.pairs th{width:32%;background:#f6f6f6;font-weight:normal;color:#333}
table.grid th{background:#f0f0f0}
tr.total td{font-weight:bold}
.muted{color:#666}
.sign{display:flex;flex-wrap:wrap;gap:24px;margin-top:40px}.sign div{flex:1 1 180px;border-top:1px solid #444;padding-top:6px;text-align:center}
.printed{margin-top:28px;color:#666;font-size:11px;text-align:center}
@media print{.hint{display:none}body{margin:0;max-width:none}section,table{break-inside:auto}tr{break-inside:avoid}}
</style>`;

/**
 * The printable page of a document: the cooperative's logo, the organisation's name, the title and code, the record's
 * fields, its sections and tables, signature lines and the print time. Every value is escaped (review E10); the page has
 * no script and loads nothing (`HTML_SECURITY_HEADERS`). RTL Arabic, A4.
 */
export function printPage(spec: PrintSpec, printedBy?: string | null): string {
  const body = `${STYLE}<div class="hint">${escapeHtml(PRINT_HINT_AR)}</div>
<header class="head"><img src="${BRAND_LOCKUP.dataUri}" alt="${escapeHtml(BRAND_LOCKUP.altAr)}">${spec.organizationNameAr ? `<p class="org">${escapeHtml(spec.organizationNameAr)}</p>` : ''}</header>
<h1>${escapeHtml(spec.title)}</h1>${spec.code ? `<p class="code">${escapeHtml(spec.code)}</p>` : ''}
${spec.ribbon ? `<div class="ribbon">${escapeHtml(spec.ribbon)}</div>` : ''}
${pairsHtml(spec.pairs)}
${(spec.sections ?? []).map(sectionHtml).join('\n')}
${(spec.blocks ?? []).map(blockHtml).join('\n')}
${spec.signatures?.length ? `<div class="sign">${spec.signatures.map((s) => `<div>${escapeHtml(s)}</div>`).join('')}</div>` : ''}
<p class="printed">طُبع في ${escapeHtml(printDateTime(new Date()))}${printedBy ? ` — ${escapeHtml(printedBy)}` : ''}</p>`;
  // `htmlDocument` writes the title as given: escaped here (review, DECISIONS §52 ط).
  return htmlDocument(body, escapeHtml(spec.code ? `${spec.code} — ${spec.title}` : spec.title));
}

/** `printPage` with the organisation's name from the settings and the reader who prints it. */
export async function printDocument(
  req: AuthedRequest,
  spec: Omit<PrintSpec, 'organizationNameAr'>,
): Promise<string> {
  const org = await getSetting('general.organizationNameAr');
  return printPage({ ...spec, organizationNameAr: org }, req.auth.user.displayNameAr);
}

/** The same page for an answer that is not the document (refused, not found): the reason, in the new tab. */
export function printRefusal(message: string): string {
  return htmlDocument(
    `${STYLE}<h1>${escapeHtml('تعذّر فتح المستند')}</h1><p style="text-align:center">${escapeHtml(message)}</p>`,
    'تعذّر فتح المستند',
  );
}
