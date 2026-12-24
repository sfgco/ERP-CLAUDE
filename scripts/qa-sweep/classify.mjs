/**
 * The pure rules of the QA sweep `pnpm check:qa` (scripts/qa-sweep.mjs; docs/QA_SWEEP_2026-12.md; DECISIONS §50):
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
  'mutation-allowed': {
    severity: 'critical',
    ar: 'إجراء مسموح لحساب ممنوع (بلا صلاحية الإجراء، أو ممنوع من قراءة المورد)',
  },
  blank: { severity: 'high', ar: 'صفحة فاضية (بلا <main> أو بلا محتوى)' },
  'stuck-spinner': { severity: 'medium', ar: 'مؤشر تحميل باقٍ بعد انتهاء الانتظار' },
  'dead-button': { severity: 'medium', ar: 'زر ما يسوي شي (لا طلب ولا تنقّل ولا نافذة ولا تغيير في الصفحة)' },
  'page-error': { severity: 'high', ar: 'خطأ JavaScript غير معالج في الصفحة' },
  'api-5xx': { severity: 'high', ar: 'خطأ خادم (5xx) في طلب تطلبه الصفحة' },
  'api-401': { severity: 'high', ar: 'الخادم رد 401 لحساب داخل' },
  'get-5xx': { severity: 'high', ar: 'مسار قراءة يرد خطأ خادم (5xx)' },
  'get-401': { severity: 'high', ar: 'مسار قراءة يرد 401 لحساب داخل' },
  'mutation-5xx': { severity: 'high', ar: 'إجراء يرد خطأ خادم (5xx) لحساب ممنوع' },
  'mutation-not-reached': {
    severity: 'low',
    ar: 'إجراء رد 404 لحساب ممنوع قبل فحص الصلاحية (الصلاحية ما انفحصت)',
  },
  'menu-forbidden': { severity: 'high', ar: 'عنصر في القائمة يفتح صفحة ممنوعة أو غير موجودة' },
  'raw-key': { severity: 'high', ar: 'مفتاح ترجمة ظاهر كنص' },
  'bad-value': {
    severity: 'high',
    ar: 'قيمة مكسورة ظاهرة (Invalid Date / NaN / undefined / null / [object Object] / {{…}} / تاريخ خام)',
  },
  'get-200-ungranted': {
    severity: 'high',
    ar: 'مسار قراءة يرد 200 لحساب ما عنده صلاحية المورد (من /auth/me) — للفرز',
  },
  'api-403-menu': { severity: 'medium', ar: 'الصفحة من قائمة الحساب وتطلب مساراً يرفضه (403)' },
  'link-forbidden': { severity: 'medium', ar: 'رابط في صفحة يفتحها الحساب يوصل لصفحة ممنوعة عليه' },
  'read-past-list': { severity: 'medium', ar: 'سجل يُقرأ (200) من حساب ممنوع من قائمته (403) — للفرز' },
  'api-404': { severity: 'medium', ar: '404 غير متوقع في طلب تطلبه الصفحة' },
  'get-404': { severity: 'medium', ar: 'مسار قراءة ثابت (بدون رقم سجل) يرد 404' },
  'get-timeout': { severity: 'medium', ar: 'مسار قراءة ما رد خلال المهلة' },
  'write-timeout': { severity: 'medium', ar: 'إجراء (كتابة) ما رد خلال المهلة' },
  'get-403-granted': {
    severity: 'medium',
    ar: 'مسار قراءة يرد 403 لحساب عنده صلاحية المورد (قد يكون النطاق أو شرط في الخدمة) — للفرز',
  },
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
/**
 * The maps of the Arabic locale that name the app's own codes (QA ADM-1, ADM-2): permission and audit resources, their
 * departments, outbox event types and families. Their keys are codes (`hr.employees`, `cs.transfer.created`), not keys.
 */
const CODE_NAME_MAPS = [
  ['admin', 'audit', 'modules'],
  ['admin', 'audit', 'resourceNames'],
  ['admin', 'outbox', 'events'],
  ['admin', 'outbox', 'families'],
];

/**
 * Every dotted key of the Arabic locale (`tasks.sources.x`), its first segments, and the first segments of the codes the
 * locale names (`codeRoots`: `hr`, `cs`, `ticket`…) — a code shown on purpose starts with one of them.
 */
export function flattenKeys(locale) {
  const keys = new Set();
  const walk = (o, prefix) => {
    if (o && typeof o === 'object' && !Array.isArray(o))
      for (const [k, v] of Object.entries(o)) walk(v, prefix ? `${prefix}.${k}` : k);
    else if (prefix) keys.add(prefix);
  };
  walk(locale, '');
  const codeRoots = new Set();
  for (const path of CODE_NAME_MAPS) {
    const map = path.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), locale);
    for (const code of Object.keys(map ?? {})) codeRoots.add(code.split('.')[0]);
  }
  return { keys, top: new Set(Object.keys(locale ?? {})), codeRoots };
}

const FILE_EXT =
  /\.(pdf|xlsx?|csv|png|jpe?g|webp|gif|heic|svg|docx?|pptx?|zip|json|txt|xml|html?|js|mjs|ts|tsx|css|md)$/i;
const DOMAIN_END = /\.(local|com|sa|net|org|io|gov|edu|med|app|dev|ai|info|me)$/i;

/**
 * Dotted identifiers in a text that look like an i18n key: a key of the locale, or a dotted lower-camel path whose
 * first segment is one of the locale's top-level sections (a key that was never added). Emails, URLs, file names,
 * domains and numbers are not keys. In a technical code shown on purpose (`tech`, a `TechCode`), a token that starts
 * like one of the app's codes (`codeRoots`) is that code, not a key; one that starts like `admin.` or `common.` is a key.
 */
export function findRawKeys(text, { keys, top, codeRoots = new Set() }, { tech = false } = {}) {
  const out = [];
  const re = /(?<![\w@./:-])([a-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)(?![\w@/-]|\.[A-Za-z0-9_])/g;
  for (const m of String(text).matchAll(re)) {
    const token = m[1];
    if (FILE_EXT.test(token) || DOMAIN_END.test(token)) continue;
    if (/^\d|\.\d+$/.test(token) && !keys.has(token)) continue;
    const near = text.slice(Math.max(0, m.index - 1), m.index + token.length + 1);
    if (near.includes('@')) continue;
    if (tech && codeRoots.has(token.split('.')[0])) continue;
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
 * keys, internal values, Latin words or «null». Only text that **parses** as JSON counts: an object or an array
 * anywhere, and any JSON value (`null`, `"x"`, `12`) inside `<code>`/`<pre>` (`code`). «[object Object]»,
 * «{{count}} طلب» and «[مسودة] عقد» are not JSON and are read as any other text.
 */
export function looksLikeJson(text, { code = false } = {}) {
  const t = String(text).trim();
  if (!t) return false;
  if (!code && !/^[[{]/.test(t)) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

/** A database id shown as text instead of a name (24 hexadecimal characters). */
export function findRawIds(text) {
  return [...new Set([...String(text).matchAll(/(?<![0-9a-f])[0-9a-f]{24}(?![0-9a-f])/gi)].map((m) => m[0]))];
}

const DATE_LABEL = /تاريخ|التاريخ|الوقت|موعد|أنشئ|أُنشئ|آخر تحديث|منذ|بتاريخ|في يوم/;
/**
 * Broken values shown as text: «Invalid Date», «NaN», «undefined», «null», «[object Object]», «Infinity»; an
 * interpolation left unfilled («{{count}}»); a raw ISO timestamp («2026-12-23T10:00…», a date never formatted); an
 * epoch in milliseconds (13 digits, 2017–2036) anywhere, and in seconds (10 digits) only beside a date word, since a
 * Saudi identity number is ten digits starting with 1 or 2. Amounts left in halalas are **not** detected: «150000»
 * cannot be told apart from a real figure in text (the Finance tests own the conversion).
 */
export function findBadValues(text) {
  const s = String(text);
  const out = new Set();
  const re = /\b(Invalid Date|NaN|undefined|null|Infinity)\b|\[object Object\]|\{\{\s*[\w.]+\s*\}\}/g;
  for (const m of s.matchAll(re)) out.add(m[0]);
  for (const m of s.matchAll(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g))
    out.add(m[0]);
  for (const m of s.matchAll(/(?<!\d)1[5-9]\d{11}(?!\d)|(?<!\d)20[0-9]\d{10}(?!\d)/g)) out.add(m[0]);
  if (DATE_LABEL.test(s)) for (const m of s.matchAll(/(?<!\d)(?:1[5-9]|20)\d{8}(?!\d)/g)) out.add(m[0]);
  return [...out];
}

/**
 * The findings in one piece of what a page shows (a text or an attribute, from scanPage), and its other Latin words for
 * the hand triage. JSON shown on purpose is read for nothing. A technical code shown beside its Arabic name (`tech`: a
 * `TechCode`, marked `data-tech-code` — QA ADM-1, ADM-2, owner 2026-12-24) is still read for broken values
 * («undefined», «[object Object]»…) and for a translation key, but its Latin words and database ids are the code itself.
 */
export function pieceFindings(piece, localeKeys) {
  const findings = [];
  if (looksLikeJson(piece.t, { code: !!piece.code })) return { findings, other: [] };
  const tech = !!piece.tech;
  const rawKeys = findRawKeys(piece.t, localeKeys, { tech });
  for (const k of rawKeys) findings.push({ kind: 'raw-key', token: k });
  for (const v of findBadValues(tech ? piece.t.replace(/[0-9a-f]{24}/gi, ' ') : piece.t))
    findings.push({ kind: 'bad-value', token: v });
  if (tech) return { findings, other: [] };
  for (const id of findRawIds(piece.t)) findings.push({ kind: 'raw-id', token: id });
  const latin = findLatin(piece.t.replace(/[0-9a-f]{24}/gi, ' '), { ltr: piece.ltr, rawKeys });
  for (const w of latin.english) findings.push({ kind: 'english-ui', token: w });
  for (const w of latin.enums) findings.push({ kind: 'enum-value', token: w });
  return { findings, other: piece.attr ? [] : latin.other };
}

/**
 * What the shape of a page says, from scanPage: a page of the app without `<main>`, or whose `<main>` has no text and
 * no content element (a table, an image, a field, an svg of at least 48 px), is blank; a loading spinner still showing
 * after the wait is stuck. `expectMain` is false for the sign-in pages, which have no `<main>`.
 */
export function pageShapeFindings(
  { hasMain, mainTextLength, media, spinners = 0 },
  { expectMain = true } = {},
) {
  const out = [];
  if (expectMain && !hasMain) out.push({ kind: 'blank', detail: 'الصفحة بلا <main>' });
  else if (hasMain && mainTextLength < 3 && media === 0)
    out.push({ kind: 'blank', detail: 'محتوى <main> فاضي' });
  if (spinners > 0) out.push({ kind: 'stuck-spinner', detail: `${spinners} مؤشر تحميل بعد الانتظار` });
  return out;
}

// ---------- the click probe ----------
/**
 * Labels the click probe never presses: actions that delete, cancel, refuse, approve, send, sign out or change a
 * record's state. «إصدار» (issue a certificate) only as a whole word: «الإصدار ٣ — النسخ» (a version list) is read-only. The probe also aborts every non-GET API call while it clicks, so nothing is written even if a label
 * slips past this list.
 */
export const PROBE_SKIP =
  /حذف|إلغاء|الغاء|رفض|اعتماد|اعتمد|إرسال|ارسال|أرسل|(?:^|\s)إصدار(?=\s|$)|تسجيل الخروج|خروج|تأكيد|موافقة|قبول|نشر|أرشفة|استعادة|إعادة تعيين|تعطيل|تفعيل|إيقاف|إقفال|إغلاق|إنهاء|سداد|صرف|دفع|تحويل|إسناد|رفع|استيراد|تصدير|تنزيل|طباعة|مقروء|حفظ|تسجيل|إضافة|إنشاء|توليد|سحب|delete|cancel|logout|submit/i;

/**
 * Whether the probe may press an element: a visible, enabled `button` that is not `type=submit`, not inside a form,
 * not in the shared shell (menu, top bar), with a label outside PROBE_SKIP — or an `a` with no `href` or `href="#"`.
 * The option already chosen of a set of options (isChosenOption) is not pressed: pressing it again is meant to change
 * nothing. `selected` may be given directly (tests); else it is read from the raw attributes. `type` is the element's
 * `type` attribute (null when absent).
 */
export function isProbeCandidate(c) {
  const { tag, type, inForm, inShell, disabled, label, href } = c;
  const selected = c.selected ?? isChosenOption(c);
  if (disabled || inForm || inShell || selected) return false;
  if (PROBE_SKIP.test(String(label ?? ''))) return false;
  if (tag === 'a') return href === null || href === undefined || href === '' || href === '#';
  if (tag !== 'button') return false;
  return type !== 'submit'; // the `type` attribute: a button without one, outside a form, submits nothing
}

/**
 * Whether an element is the chosen option of a set, where pressing it again changes nothing by design: a selected
 * `tab`, a checked `radio` / `menuitemradio`, a pressed button inside a `group` / `tablist` / `radiogroup` /
 * `toolbar` (the shared `Segmented` is a `group`), or a link marked `aria-current`. A lone pressed or checked toggle
 * (a `switch`, a `checkbox`, a tile that clears its filter when pressed again) is not one: pressing it should switch
 * it off, so the probe presses it. Attribute values are strings as read from the DOM (null when absent).
 */
export function isChosenOption({ role, groupRole, pressed, ariaSelected, ariaChecked, ariaCurrent }) {
  if (role === 'tab' && ariaSelected === 'true') return true;
  if ((role === 'radio' || role === 'menuitemradio') && ariaChecked === 'true') return true;
  if (pressed === 'true' && ['group', 'tablist', 'radiogroup', 'toolbar'].includes(groupRole ?? ''))
    return true;
  return !!ariaCurrent && ariaCurrent !== 'false';
}

/**
 * A press that did nothing within the wait: no request, no new URL, no dialog or sheet, no download or tab, no DOM
 * change, no file picker (a button that opens a hidden `<input type="file">`) and no browser dialog (`confirm`).
 */
export function probeVerdict({
  requests = 0,
  urlChanged = false,
  dialogs = 0,
  mutations = 0,
  downloads = 0,
  popups = 0,
  fileChoosers = 0,
  nativeDialogs = 0,
}) {
  return requests ||
    urlChanged ||
    dialogs ||
    mutations ||
    downloads ||
    popups ||
    fileChoosers ||
    nativeDialogs
    ? null
    : 'dead-button';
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

/**
 * A write sent by an account without its grant (or refused the matching read): it must be refused (401/403), never
 * done or a 5xx. A 400/422 or a 404 answered first means the permission was never reached — the route is reported,
 * and its permission counts as **untested**, not as refused.
 */
export function classifyMutation({ status }) {
  if (status === 401 || status === 403) return null;
  if (status >= 200 && status < 300) return 'mutation-allowed';
  if (status >= 500) return 'mutation-5xx';
  if (status === 400 || status === 422) return 'mutation-validation-first';
  if (status === 404) return 'mutation-not-reached';
  if (status === 0) return 'write-timeout';
  return 'mutation-other';
}

/** The grants of `/auth/me` (`user.permissions`) as a lookup: `has(resource, action)`. */
export function grantsFrom(permissions) {
  const set = new Set();
  for (const p of permissions ?? []) for (const a of p.actions ?? []) set.add(`${p.resource}:${a}`);
  return { size: set.size, has: (resource, action) => set.has(`${resource}:${action}`) };
}

/**
 * A GET of a route that carries `authorize(resource, action)`, against the account's grants: a 403 with the grant is a
 * refusal to triage (the scope or a rule in the service may explain it), a 200 without it is a hole.
 */
export function classifyGrantedGet({ status, granted }) {
  if (granted === undefined) return null;
  if (granted && status === 403) return 'get-403-granted';
  if (!granted && status >= 200 && status < 300) return 'get-200-ungranted';
  return null;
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
