/**
 * The pure rules of the QA sweep `pnpm check:qa` (scripts/qa-sweep.mjs; docs/QA_SWEEP_2026-12.md; DECISIONS §47):
 * what counts as a problem in a page's visible text and in an API answer. No browser, no server — unit-tested in
 * apps/web/src/test/qaSweep.test.ts.
 *
 * Severities: «حرجة» (critical) — a refused action that went through, a page that cannot be shown; «عالية» (high) — a
 * server error, a menu item the role cannot open, a translation key or a broken value shown to the user; «متوسطة»
 * (medium) — a call the page makes and the role is refused, an unexpected «not found», an English UI word; «منخفضة»
 * (low) — a console error, validation answered before the permission check, a missing static file.
 */

export const SEVERITY = { critical: 'حرجة', high: 'عالية', medium: 'متوسطة', low: 'منخفضة' };
export const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low'];

/** Arabic name and severity of every kind of finding. */
export const KINDS = {
  'route-error': { severity: 'critical', ar: 'الصفحة ما تنعرض («تعذر عرض هذه الصفحة»)' },
  'mutation-allowed': { severity: 'critical', ar: 'إجراء مسموح لحساب ممنوع من قراءة المورد' },
  blank: { severity: 'high', ar: 'صفحة فاضية' },
  'page-error': { severity: 'high', ar: 'خطأ JavaScript غير معالج في الصفحة' },
  'api-5xx': { severity: 'high', ar: 'خطأ خادم (5xx) في طلب تطلبه الصفحة' },
  'api-401': { severity: 'high', ar: 'الخادم رد 401 لحساب داخل' },
  'get-5xx': { severity: 'high', ar: 'مسار قراءة يرد خطأ خادم (5xx)' },
  'get-401': { severity: 'high', ar: 'مسار قراءة يرد 401 لحساب داخل' },
  'mutation-5xx': { severity: 'high', ar: 'إجراء يرد خطأ خادم (5xx) لحساب ممنوع' },
  'menu-forbidden': { severity: 'high', ar: 'عنصر في القائمة يفتح صفحة ممنوعة أو غير موجودة' },
  'raw-key': { severity: 'high', ar: 'مفتاح ترجمة ظاهر كنص' },
  'bad-value': { severity: 'high', ar: 'قيمة مكسورة ظاهرة (Invalid Date / NaN / undefined / null)' },
  'api-403-menu': { severity: 'medium', ar: 'الصفحة من قائمة الحساب وتطلب مساراً يرفضه (403)' },
  'link-forbidden': { severity: 'medium', ar: 'رابط في صفحة يفتحها الحساب يوصل لصفحة ممنوعة عليه' },
  'read-past-list': { severity: 'medium', ar: 'سجل يُقرأ (200) من حساب ممنوع من قائمته (403) — للفرز' },
  'api-404': { severity: 'medium', ar: '404 غير متوقع في طلب تطلبه الصفحة' },
  'get-404': { severity: 'medium', ar: 'مسار قراءة ثابت (بدون رقم سجل) يرد 404' },
  'get-timeout': { severity: 'medium', ar: 'مسار قراءة ما رد خلال المهلة' },
  'english-ui': { severity: 'medium', ar: 'كلمة إنجليزية في نص الواجهة' },
  'enum-value': { severity: 'medium', ar: 'قيمة داخلية (enum) ظاهرة بدل اسمها العربي' },
  'raw-id': { severity: 'medium', ar: 'رقم داخلي (معرّف قاعدة البيانات) ظاهر بدل الاسم' },
  'mutation-validation-first': {
    severity: 'low',
    ar: 'التحقق من البيانات قبل الصلاحية لحساب ممنوع (400/422)',
  },
  'mutation-other': { severity: 'low', ar: 'رد غير متوقع لإجراء من حساب ممنوع' },
  'console-error': { severity: 'low', ar: 'خطأ في console المتصفح' },
  'asset-404': { severity: 'low', ar: 'ملف ثابت ما انوجد' },
  'other-latin': { severity: 'low', ar: 'نص لاتيني آخر (غالباً بيانات العينة — للفرز اليدوي)' },
};

// ---------- the translation keys ----------
/** Every dotted key of the Arabic locale (`tasks.sources.x`), and its first segments. */
export function flattenKeys(locale) {
  const keys = new Set();
  const walk = (o, prefix) => {
    if (o && typeof o === 'object' && !Array.isArray(o))
      for (const [k, v] of Object.entries(o)) walk(v, prefix ? `${prefix}.${k}` : k);
    else if (prefix) keys.add(prefix);
  };
  walk(locale, '');
  return { keys, top: new Set(Object.keys(locale ?? {})) };
}

const FILE_EXT =
  /\.(pdf|xlsx?|csv|png|jpe?g|webp|gif|heic|svg|docx?|pptx?|zip|json|txt|xml|html?|js|mjs|ts|tsx|css|md)$/i;
const DOMAIN_END = /\.(local|com|sa|net|org|io|gov|edu|med|app|dev|ai|info|me)$/i;

/**
 * Dotted identifiers in a text that look like an i18n key: a key of the locale, or a dotted lower-camel path whose
 * first segment is one of the locale's top-level sections (a key that was never added). Emails, URLs, file names,
 * domains and numbers are not keys.
 */
export function findRawKeys(text, { keys, top }) {
  const out = [];
  const re = /(?<![\w@./:-])([a-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)(?![\w@/-]|\.[A-Za-z0-9_])/g;
  for (const m of String(text).matchAll(re)) {
    const token = m[1];
    if (FILE_EXT.test(token) || DOMAIN_END.test(token)) continue;
    if (/^\d|\.\d+$/.test(token) && !keys.has(token)) continue;
    const near = text.slice(Math.max(0, m.index - 1), m.index + token.length + 1);
    if (near.includes('@')) continue;
    if (keys.has(token) || top.has(token.split('.')[0])) out.push(token);
  }
  return [...new Set(out)];
}

// ---------- the Latin text ----------
/**
 * Latin words the app shows on purpose: acronyms, product and platform names, units. A word on this list is never
 * reported; everything else Latin is reported as an English UI word (from the dictionary below), an internal value
 * (`in_progress`, `waitingReview`), or other Latin text (most often the sample data — triaged by hand).
 */
export const LATIN_ALLOW = new Set(
  (
    'QR PDF Excel CSV XLSX XLS IBAN VAT ZATCA Fatoora GOSI Qiwa Muqeem Absher SAR KPI KPIs CO2e CO₂e ID IT API APIs ' +
    'URL OAuth PKCE SMS OTP TOTP MFA WhatsApp Instagram Snapchat TikTok LinkedIn YouTube Facebook Twitter X Microsoft ' +
    'Google Maps Outlook Teams Office Qoyod iPhone iOS Android PWA HTTP HTTPS JSON UUID XML CR B2B B2C CSR GPS Wi Fi ' +
    'WiFi SSL VPN CCTV UPS HDD SSD RAM CPU OS Windows macOS Linux Zoom SharePoint OneDrive Azure AWS S3 SES SSO ' +
    'kg km cm mm m² m2 ml L GB TB MB KB Mbps AM PM ISO RFC JS SN PO RFQ ERP CRM HR SLA ESG SDG SDGs UN NGO MoU ' +
    'Eayni Gmail Hotmail Apple Samsung Dell HP Lenovo Cisco Huawei Epson Canon Brother Asus Acer Toshiba Zebra ' +
    'Visa Mastercard mada STC Mobily Zain Aramex SMSA DHL FedEx Salla Zid Odoo SAP Oracle ERPNext Nafath Etimad ' +
    'Monsha2at Balady Najiz Tawakkalna Ehsan'
  )
    .split(/\s+/)
    .map((w) => w.toLowerCase()),
);

/** English words of a UI (buttons, labels, states, messages) — a Latin word from here in the interface is a leak. */
export const UI_WORDS = new Set(
  (
    'save cancel loading error submit search delete edit next previous prev close yes no status name date total ' +
    'page of view details new add remove back home settings logout login sign password email upload download export ' +
    'import filter filters clear all none select open closed pending approved rejected draft active inactive true ' +
    'false unknown required invalid success failed failure warning info title description notes note amount ' +
    'confirm ok apply reset refresh retry more less show hide create update updated created send sent reply type ' +
    'priority high medium low due today yesterday tomorrow week month year day days hours minutes untitled empty ' +
    'nothing found results result loading… unauthorized forbidden denied welcome dashboard report reports tasks ' +
    'task calendar notifications profile user users role roles department departments employee employees customer ' +
    'customers request requests ticket tickets attachment attachments file files comment comments assign assigned ' +
    'assignee approve reject done completed cancelled canceled overdue late progress state submitted accept ' +
    'accepted declined decline posted post working broken damaged available reserved delivered returned ' +
    'scheduled confirmed postponed system manual imported computed paid unpaid partial'
  ).split(/\s+/),
);

const EMAIL = /[\w.+-]+@[\w.-]+\.\w+/g;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const FILE_NAME = /\S+\.(pdf|xlsx?|csv|png|jpe?g|webp|gif|heic|svg|docx?|zip|txt)\b/gi;
/** A reference number or code: «CSR-2026-00001», «HRQ-ADV-1», «SN-48213», «E-1024», «A4». */
const CODE = /\b[A-Z][A-Z0-9]*(?:[-_/][A-Z0-9]+)+\b|\b[A-Z]{1,4}\d+[A-Z0-9]*\b/g;

/**
 * The Latin words of a visible text, sorted into three bins. `ltr` says the text sits inside a `dir="ltr"` element
 * (an e-mail, a number, a code): only internal values are reported there.
 */
export function findLatin(text, { ltr = false, rawKeys = [] } = {}) {
  let s = String(text);
  for (const k of rawKeys) s = s.split(k).join(' ');
  s = s.replace(EMAIL, ' ').replace(URL_RE, ' ').replace(FILE_NAME, ' ').replace(CODE, ' ');
  const english = new Set();
  const enums = new Set();
  const other = new Set();
  for (const m of s.matchAll(/[A-Za-z][A-Za-z0-9_]*(?:['’-][A-Za-z]+)*/g)) {
    const w = m[0];
    const lower = w.toLowerCase();
    if (w.length < 2) continue;
    if (LATIN_ALLOW.has(lower)) continue;
    if (/^[a-z]+(?:_[a-z0-9]+)+$/.test(w) || /^[a-z]+(?:[A-Z][a-z0-9]+)+$/.test(w)) {
      enums.add(w);
      continue;
    }
    if (ltr) continue;
    if (UI_WORDS.has(lower)) english.add(w);
    else other.add(w);
  }
  return { english: [...english], enums: [...enums], other: [...other] };
}

/**
 * Text that is data in a machine format — a JSON value shown on purpose (the system admin's settings): not read for
 * keys, internal values, Latin words or «null».
 */
export function looksLikeJson(text) {
  return /^\s*[[{]/.test(String(text)) && /["\]}:]/.test(String(text));
}

/** A database id shown as text instead of a name (24 hexadecimal characters). */
export function findRawIds(text) {
  return [...new Set([...String(text).matchAll(/(?<![0-9a-f])[0-9a-f]{24}(?![0-9a-f])/gi)].map((m) => m[0]))];
}

/** Broken values shown as text: «Invalid Date», «NaN», «undefined», «null», «[object Object]», «Infinity». */
export function findBadValues(text) {
  const out = new Set();
  const re = /\b(Invalid Date|NaN|undefined|null|Infinity)\b|\[object Object\]/g;
  for (const m of String(text).matchAll(re)) out.add(m[0]);
  return [...out];
}

// ---------- API answers ----------
/** A URL path that addresses one record: a 24-hex id segment, or a numbered document (`CSR-2026-00001`). */
export function addressesRecord(path) {
  return /\/[0-9a-f]{24}(?:\/|$)/i.test(path) || /\/[A-Z]{2,5}-\d{4}-\d+(?:\/|$)/.test(path);
}

/**
 * An API answer seen while a page loads: the finding kind, or null. `fromMenu` — the page is in the account's own
 * menu, so a 403 behind it is a broken widget, not the expected refusal of a page the role may not open.
 */
export function classifyBrowserResponse({ status, path, fromMenu }) {
  if (status >= 500) return 'api-5xx';
  if (status === 401) return /\/auth\/(me|logout)$/.test(path) ? null : 'api-401';
  if (status === 403) return fromMenu ? 'api-403-menu' : null;
  if (status === 404) return 'api-404';
  return null;
}

/** A GET of the API sweep: null when the answer is acceptable (2xx, 3xx, 403, 400 for a missing query, 404 for a record id). */
export function classifyGet({ status, hasParam }) {
  if (status === 0) return 'get-timeout';
  if (status >= 500) return 'get-5xx';
  if (status === 401) return 'get-401';
  if (status === 404) return hasParam ? null : 'get-404';
  return null;
}

/** A write sent by an account refused the matching read: it must be refused too (401/403), never done or a 5xx. */
export function classifyMutation({ status }) {
  if (status === 401 || status === 403) return null;
  if (status >= 200 && status < 300) return 'mutation-allowed';
  if (status >= 500) return 'mutation-5xx';
  if (status === 400 || status === 422) return 'mutation-validation-first';
  if (status === 0) return 'get-timeout';
  return 'mutation-other';
}

// ---------- routes ----------
const ID_PARAM = /(?:^id$|Id$|^cid$)/;
const UNKNOWN_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

/** The value put in a route's `:param` when no list gave a real one. */
export function paramValue(name, now = new Date()) {
  if (ID_PARAM.test(name)) return UNKNOWN_ID;
  if (name === 'year') return String(now.getUTCFullYear());
  if (name === 'period' || name === 'month') return now.toISOString().slice(0, 7);
  if (name === 'seq' || name === 'version') return '1';
  return 'x';
}

/** The GET whose answer guards a write: the same resource's read, else the same path's GET, else the longest parent. */
export function guardFor(route, gets) {
  if (route.resource) {
    const same = gets.find(
      (g) => g.resource === route.resource && g.action === 'view' && g.path === route.path,
    );
    if (same) return same;
    const byResource = gets
      .filter((g) => g.resource === route.resource && route.path.startsWith(g.path))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (byResource) return byResource;
  }
  return (
    gets
      .filter((g) => route.path === g.path || route.path.startsWith(g.path + '/'))
      .sort((a, b) => b.path.length - a.path.length)[0] ?? null
  );
}

/** The first record id in a list answer: a top-level array, or the first array of objects under any property. */
export function firstIdFrom(body) {
  const pick = (arr) => {
    for (const x of arr) if (x && typeof x === 'object' && (x._id || x.id)) return String(x._id ?? x.id);
    return null;
  };
  if (Array.isArray(body)) return pick(body);
  if (body && typeof body === 'object')
    for (const v of Object.values(body))
      if (Array.isArray(v)) {
        const id = pick(v);
        if (id) return id;
      }
  return null;
}

/** The parent list path of a route with an id: `/a/b/:id/c` → `/a/b` and the param name. */
export function listOf(path) {
  const m = /^(.*?)\/:([A-Za-z]+)(?:\/|$)/.exec(path);
  return m ? { list: m[1], param: m[2] } : null;
}

/** A console message without its changing parts (numbers, ids, addresses), so one cause is reported once. */
export function normalizeMessage(text) {
  return String(text)
    .replace(/https?:\/\/[^\s)]+/g, '<url>')
    .replace(/[0-9a-f]{24}/gi, '<id>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}
