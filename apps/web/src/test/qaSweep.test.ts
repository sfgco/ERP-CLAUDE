import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

/**
 * The QA sweep `pnpm check:qa` (scripts/qa-sweep.mjs; docs/QA_SWEEP_2026-12.md; DECISIONS §50): its rules for what a
 * page shows and what the API answers. If a rule drifts so that a translation key, an English UI word or a refused
 * write that went through would pass unseen, this fails.
 */
const repo = fileURLToPath(new URL('../../../../', import.meta.url));
interface Keys {
  keys: Set<string>;
  top: Set<string>;
}
interface Route {
  method: string;
  path: string;
  resource: string | null;
  action: string | null;
}
interface ClassifyApi {
  KINDS: Record<string, { severity: string; ar: string }>;
  flattenKeys(locale: unknown): Keys & { codeRoots: Set<string> };
  findRawKeys(text: string, keys: Keys, o?: { tech?: boolean }): string[];
  findLatin(
    text: string,
    o?: { ltr?: boolean; rawKeys?: string[] },
  ): { english: string[]; enums: string[]; other: string[] };
  findBadValues(text: string): string[];
  findRawIds(text: string): string[];
  looksLikeJson(text: string, o?: { code?: boolean }): boolean;
  pieceFindings(
    piece: { t: string; code?: boolean; tech?: boolean; ltr?: boolean; attr?: string },
    keys: Keys,
  ): { findings: { kind: string; token: string }[]; other: string[] };
  pageShapeFindings(
    scan: { hasMain: boolean; mainTextLength: number; media: number; spinners?: number },
    o?: { expectMain?: boolean },
  ): { kind: string; detail: string }[];
  isProbeCandidate(c: {
    tag: string;
    type?: string | null;
    inForm?: boolean;
    inShell?: boolean;
    disabled?: boolean;
    selected?: boolean;
    label?: string;
    href?: string | null;
    role?: string | null;
    groupRole?: string | null;
    pressed?: string | null;
    ariaSelected?: string | null;
    ariaChecked?: string | null;
    ariaCurrent?: string | null;
  }): boolean;
  isChosenOption(c: {
    role?: string | null;
    groupRole?: string | null;
    pressed?: string | null;
    ariaSelected?: string | null;
    ariaChecked?: string | null;
    ariaCurrent?: string | null;
  }): boolean;
  probeVerdict(r: {
    requests?: number;
    urlChanged?: boolean;
    dialogs?: number;
    mutations?: number;
    downloads?: number;
    popups?: number;
    fileChoosers?: number;
    nativeDialogs?: number;
  }): string | null;
  grantsFrom(p: { resource: string; actions: string[] }[]): {
    size: number;
    has(resource: string, action: string): boolean;
  };
  classifyGrantedGet(r: { status: number; granted?: boolean }): string | null;
  classifyBrowserResponse(r: { status: number; path: string; fromMenu: boolean }): string | null;
  classifyGet(r: { status: number; hasParam: boolean }): string | null;
  classifyMutation(r: { status: number }): string | null;
  guardFor(route: Route, gets: Route[]): Route | null;
  firstIdFrom(body: unknown): string | null;
  listOf(path: string): { list: string; param: string } | null;
  paramValue(name: string, now?: Date): string;
  normalizeMessage(text: string): string;
}
interface ReportApi {
  group(findings: Record<string, unknown>[]): {
    kind: string;
    where: string;
    detail: string;
    severity: string;
    accounts: string[];
    widths: number[];
    count: number;
  }[];
  counts(groups: unknown[]): { total: number; bySeverity: Record<string, number> };
  toMarkdown(report: unknown): string;
}
const load = <T>(file: string): Promise<T> => import(/* @vite-ignore */ join(repo, 'scripts/qa-sweep', file));

describe('check:qa — what a page shows', () => {
  it('finds a translation key shown as text, and not an e-mail, a domain, a file name or a number', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    const keys = c.flattenKeys(ar);
    expect(keys.keys.has('statusPage.forbiddenTitle')).toBe(true);
    expect(c.findRawKeys('المصدر: tasks.sources.x', keys)).toEqual(['tasks.sources.x']); // a missing key of a known section
    expect(c.findRawKeys('statusPage.forbiddenTitle', keys)).toEqual(['statusPage.forbiddenTitle']);
    for (const text of [
      'sara@eayni.local',
      'eayni.local',
      'تقرير.pdf',
      'report.final.xlsx',
      'النسخة 1.2.3',
      'www.example.com',
      'foo.bar', // not a section of the locale
    ])
      expect(c.findRawKeys(text, keys), text).toEqual([]);
  });

  it('sorts Latin words: English UI words and internal values are reported, acronyms and codes are not', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.findLatin('زر Save هنا').english).toEqual(['Save']);
    expect(c.findLatin('الحالة in_progress').enums).toEqual(['in_progress']);
    expect(c.findLatin('الحالة waitingReview').enums).toEqual(['waitingReview']);
    const none = c.findLatin(
      'رمز QR وملف PDF و IBAN و ZATCA والطلب CSR-2026-00001 من sara@eayni.local بوزن 12 kg',
    );
    expect(none).toEqual({ english: [], enums: [], other: [] });
    expect(c.findLatin('Dell Latitude 5420').other).toEqual(['Latitude']); // sample data: triaged by hand
    // Inside dir="ltr" (a code, a number) only internal values count.
    expect(c.findLatin('Loading', { ltr: true })).toEqual({ english: [], enums: [], other: [] });
    expect(c.findLatin('in_progress', { ltr: true }).enums).toEqual(['in_progress']);
    // A raw key is reported once, as a key, not again as Latin words.
    expect(c.findLatin('tasks.sources.x', { rawKeys: ['tasks.sources.x'] })).toEqual({
      english: [],
      enums: [],
      other: [],
    });
  });

  it('finds broken values as whole words only', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.findBadValues('التاريخ: Invalid Date')).toEqual(['Invalid Date']);
    expect(c.findBadValues('المبلغ NaN ر.س')).toEqual(['NaN']);
    expect(c.findBadValues('undefined — null — [object Object]').sort()).toEqual(
      ['[object Object]', 'null', 'undefined'].sort(),
    );
    expect(c.findBadValues('Nullable annulled')).toEqual([]);
  });

  it('finds an unfilled interpolation, a raw timestamp and an epoch, but not an identity number', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.findBadValues('{{count}} طلب')).toEqual(['{{count}}']);
    expect(c.findBadValues('أُرسل 2026-12-23T10:00:00.000Z')).toEqual(['2026-12-23T10:00:00.000Z']);
    expect(c.findBadValues('الموعد 2026-12-23T07:30')).toEqual(['2026-12-23T07:30']);
    expect(c.findBadValues('1734912000000')).toEqual(['1734912000000']); // milliseconds, 2024
    expect(c.findBadValues('تاريخ الإنشاء 1734912000')).toEqual(['1734912000']); // seconds beside a date word
    expect(c.findBadValues('رقم الهوية 1734912000')).toEqual([]); // ten digits starting with 1: an identity number
    expect(c.findBadValues('التاريخ 2026-12-23')).toEqual([]); // a formatted day is fine
    expect(c.findBadValues('المبلغ 150000 ر.س')).toEqual([]); // halalas are not told apart (recorded in DECISIONS)
  });
});

describe('check:qa — the shape of a page', () => {
  it('a page without <main>, an empty <main>, and a spinner still turning; icons are not content', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.pageShapeFindings({ hasMain: false, mainTextLength: 0, media: 0 }).map((f) => f.kind)).toEqual([
      'blank',
    ]);
    // The sign-in pages have no <main>.
    expect(
      c.pageShapeFindings({ hasMain: false, mainTextLength: 0, media: 0 }, { expectMain: false }),
    ).toEqual([]);
    expect(c.pageShapeFindings({ hasMain: true, mainTextLength: 0, media: 0 })[0].kind).toBe('blank');
    expect(c.pageShapeFindings({ hasMain: true, mainTextLength: 0, media: 1 })).toEqual([]); // a table, a chart
    expect(
      c.pageShapeFindings({ hasMain: true, mainTextLength: 40, media: 0, spinners: 1 }).map((f) => f.kind),
    ).toEqual(['stuck-spinner']);
    expect(c.KINDS['stuck-spinner'].severity).toBe('medium');
  });
});

describe('check:qa — the click probe', () => {
  it('presses only harmless buttons: no submit, nothing in a form or the shell, no destructive or sending label', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    const b = (o: Record<string, unknown> = {}) => ({
      tag: 'button',
      type: null,
      label: 'عرض التفاصيل',
      ...o,
    });
    expect(c.isProbeCandidate(b())).toBe(true);
    expect(c.isProbeCandidate(b({ type: 'button' }))).toBe(true);
    expect(c.isProbeCandidate(b({ type: 'submit' }))).toBe(false);
    expect(c.isProbeCandidate(b({ inForm: true }))).toBe(false);
    expect(c.isProbeCandidate(b({ inShell: true }))).toBe(false);
    expect(c.isProbeCandidate(b({ disabled: true }))).toBe(false);
    for (const label of [
      'حذف',
      'إلغاء الطلب',
      'رفض',
      'اعتماد',
      'إرسال',
      'تسجيل الخروج',
      'حفظ',
      'تصدير Excel',
    ])
      expect(c.isProbeCandidate(b({ label })), label).toBe(false);
    expect(c.isProbeCandidate({ tag: 'a', href: '#', label: 'المزيد' })).toBe(true);
    expect(c.isProbeCandidate({ tag: 'a', href: null, label: 'المزيد' })).toBe(true);
    expect(c.isProbeCandidate({ tag: 'a', href: '/tasks', label: 'المهام' })).toBe(false); // a real link is walked
    // Run 2: the chosen tab, segment, toggle or radio is not pressed — pressing it again changes nothing by design.
    expect(c.isProbeCandidate(b({ label: 'الكل', selected: true }))).toBe(false);
    expect(c.isProbeCandidate(b({ label: 'الكل', selected: false }))).toBe(true);
    // Issuing is an action like sending (run 2 pressed «إصدار شهادة», which asks to confirm first).
    expect(c.isProbeCandidate(b({ label: 'إصدار شهادة' }))).toBe(false);
    // …but only the whole word: a version list («الإصدار 3 — النسخ», «إصدارات») is read-only and stays a candidate.
    expect(c.isProbeCandidate(b({ label: 'الإصدار 3 — النسخ' }))).toBe(true);
    expect(c.isProbeCandidate(b({ label: 'إصدارات المشروع' }))).toBe(true);
  });

  it('skips the chosen option of a set only; a lone pressed toggle is pressed, since pressing it should switch it off', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    // Chosen options of a set: a selected tab, a checked radio, a pressed segment in a group (Segmented), aria-current.
    expect(c.isChosenOption({ role: 'tab', ariaSelected: 'true' })).toBe(true);
    expect(c.isChosenOption({ role: 'radio', ariaChecked: 'true', groupRole: 'radiogroup' })).toBe(true);
    expect(c.isChosenOption({ pressed: 'true', groupRole: 'group' })).toBe(true);
    expect(c.isChosenOption({ pressed: 'true', groupRole: 'tablist' })).toBe(true);
    expect(c.isChosenOption({ ariaCurrent: 'page' })).toBe(true);
    // Not chosen, or a toggle: an unselected tab, a lone pressed tile, a checked checkbox or switch, aria-current=false.
    expect(c.isChosenOption({ role: 'tab', ariaSelected: 'false' })).toBe(false);
    expect(c.isChosenOption({ pressed: 'true', groupRole: null })).toBe(false);
    expect(c.isChosenOption({ role: 'checkbox', ariaChecked: 'true' })).toBe(false);
    expect(c.isChosenOption({ role: 'switch', ariaChecked: 'true', groupRole: 'group' })).toBe(false);
    expect(c.isChosenOption({ ariaCurrent: 'false' })).toBe(false);
    expect(c.isChosenOption({})).toBe(false);
    // isProbeCandidate reads the raw attributes when `selected` isn't given.
    const raw = { tag: 'button', type: 'button', label: 'نشطة' };
    expect(c.isProbeCandidate({ ...raw, pressed: 'true', groupRole: 'group' })).toBe(false);
    expect(c.isProbeCandidate({ ...raw, pressed: 'true', groupRole: null })).toBe(true);
    expect(c.isProbeCandidate({ ...raw, role: 'checkbox', ariaChecked: 'true' })).toBe(true);
  });

  it('a press that changed nothing within the wait is a dead button; any reaction is not', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.probeVerdict({})).toBe('dead-button');
    expect(c.KINDS['dead-button'].severity).toBe('medium');
    for (const r of [
      { requests: 1 },
      { urlChanged: true },
      { dialogs: 1 },
      { mutations: 3 },
      { downloads: 1 },
      { popups: 1 },
      { fileChoosers: 1 }, // «إرفاق ملف» opens the hidden file input (run 2's 14 false alarms)
      { nativeDialogs: 1 }, // a `window.confirm` before an action
    ])
      expect(c.probeVerdict(r), JSON.stringify(r)).toBeNull();
  });
});

describe('check:qa — machine text and states', () => {
  it('leaves JSON shown on purpose alone, and finds a database id shown instead of a name', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.looksLikeJson('{"rep":null,"manager":null}')).toBe(true);
    expect(c.looksLikeJson('[1, 2]')).toBe(true);
    expect(c.looksLikeJson('المسؤول: null')).toBe(false);
    // Only what parses is JSON: these are read as any other text, so «[object Object]» and «{{count}}» are reported.
    for (const text of ['[object Object]', '{{count}} طلب', '[مسودة] عقد', '{ "a": 1'])
      expect(c.looksLikeJson(text), text).toBe(false);
    expect(c.findBadValues('[object Object]')).toEqual(['[object Object]']);
    // Inside <code>, any JSON value (a setting's default «null») is data.
    expect(c.looksLikeJson('null', { code: true })).toBe(true);
    expect(c.looksLikeJson('null')).toBe(false);
    expect(c.findRawIds('المستلم 6b2b0713b4e3acca40376aca')).toEqual(['6b2b0713b4e3acca40376aca']);
    expect(c.findRawIds('CSR-2026-00001 و 12345')).toEqual([]);
  });

  it('a technical code shown beside its Arabic name (TechCode) is not a leak, but a broken value or a key in it is (QA ADM-1, ADM-2)', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    const keys = c.flattenKeys(ar);
    const kinds = (piece: Parameters<ClassifyApi['pieceFindings']>[0]) =>
      c.pieceFindings(piece, keys).findings.map((f) => `${f.kind}:${f.token}`);
    // The codes the locale names start with these: a code shown on purpose is not a translation key.
    for (const root of ['hr', 'cs', 'sales', 'ticket']) expect(keys.codeRoots.has(root), root).toBe(true);
    expect(keys.codeRoots.has('admin')).toBe(false);
    // In a TechCode: its words, internal values and database ids are the code itself.
    for (const t of [
      'hr.employees',
      'cs.transfer.created',
      'business_development',
      'update',
      'cs_transfer 6b2b0713b4e3acca40376aca',
    ])
      expect(kinds({ t, code: true, ltr: true, tech: true }), t).toEqual([]);
    // The same text outside a TechCode is reported as before.
    expect(kinds({ t: 'hr.employees' })).toEqual(['raw-key:hr.employees']);
    expect(kinds({ t: 'business_development', ltr: true })).toEqual(['enum-value:business_development']);
    expect(kinds({ t: 'المستلم 6b2b0713b4e3acca40376aca' })).toEqual(['raw-id:6b2b0713b4e3acca40376aca']);
    // Inside a TechCode a broken value and a key of the interface are still reported.
    expect(kinds({ t: 'undefined', code: true, tech: true })).toEqual(['bad-value:undefined']);
    expect(kinds({ t: '[object Object]', code: true, tech: true })).toEqual(['bad-value:[object Object]']);
    expect(kinds({ t: 'NaN', code: true, tech: true })).toEqual(['bad-value:NaN']);
    expect(kinds({ t: 'admin.audit.title', code: true, tech: true })).toEqual(['raw-key:admin.audit.title']);
    expect(kinds({ t: 'common.somethingMissing', code: true, tech: true })).toEqual([
      'raw-key:common.somethingMissing',
    ]);
    // JSON stays data, read for nothing.
    expect(kinds({ t: '["a","b"]' })).toEqual([]);
    expect(kinds({ t: 'null', code: true })).toEqual([]);
  });

  it('reports interface states left in English (asset «working», a stage «submitted»)', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.findLatin('الحالة working').english).toEqual(['working']);
    expect(c.findLatin('submitted — accepted').english).toEqual(['submitted', 'accepted']);
  });
});

describe('check:qa — what the API answers', () => {
  it('a page load: 5xx and 404 always, 403 only behind a page of the account’s own menu, 401 except the session check', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.classifyBrowserResponse({ status: 500, path: '/api/v1/x', fromMenu: false })).toBe('api-5xx');
    expect(c.classifyBrowserResponse({ status: 404, path: '/api/v1/x', fromMenu: false })).toBe('api-404');
    expect(c.classifyBrowserResponse({ status: 403, path: '/api/v1/x', fromMenu: true })).toBe(
      'api-403-menu',
    );
    expect(c.classifyBrowserResponse({ status: 403, path: '/api/v1/x', fromMenu: false })).toBeNull();
    expect(c.classifyBrowserResponse({ status: 401, path: '/api/v1/auth/me', fromMenu: true })).toBeNull();
    expect(c.classifyBrowserResponse({ status: 401, path: '/api/v1/x', fromMenu: true })).toBe('api-401');
  });

  it('a GET: never 5xx or 401; 404 only for a record id; 403 and 400 are answers', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.classifyGet({ status: 200, hasParam: false })).toBeNull();
    expect(c.classifyGet({ status: 403, hasParam: false })).toBeNull();
    expect(c.classifyGet({ status: 400, hasParam: false })).toBeNull();
    expect(c.classifyGet({ status: 404, hasParam: true })).toBeNull();
    expect(c.classifyGet({ status: 404, hasParam: false })).toBe('get-404');
    expect(c.classifyGet({ status: 502, hasParam: true })).toBe('get-5xx');
    expect(c.classifyGet({ status: 401, hasParam: false })).toBe('get-401');
    expect(c.classifyGet({ status: 0, hasParam: false })).toBe('get-timeout');
  });

  it('a write by an account refused the read: only 401/403 pass; a 2xx is critical', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.classifyMutation({ status: 403 })).toBeNull();
    expect(c.classifyMutation({ status: 401 })).toBeNull();
    expect(c.classifyMutation({ status: 201 })).toBe('mutation-allowed');
    expect(c.KINDS['mutation-allowed'].severity).toBe('critical');
    expect(c.classifyMutation({ status: 500 })).toBe('mutation-5xx');
    expect(c.classifyMutation({ status: 400 })).toBe('mutation-validation-first');
    expect(c.classifyMutation({ status: 404 })).toBe('mutation-not-reached'); // the permission was not tested
    expect(c.classifyMutation({ status: 409 })).toBe('mutation-other');
    expect(c.classifyMutation({ status: 0 })).toBe('write-timeout');
    expect(c.KINDS['write-timeout'].ar).toContain('إجراء');
  });

  it('against the grants of /auth/me: a 403 with the grant is triaged, a 200 without it is a hole', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    const g = c.grantsFrom([{ resource: 'tasks', actions: ['view', 'edit'] }]);
    expect(g.has('tasks', 'edit')).toBe(true);
    expect(g.has('tasks', 'approve')).toBe(false);
    expect(g.has('hr.employees', 'view')).toBe(false);
    expect(c.classifyGrantedGet({ status: 403, granted: true })).toBe('get-403-granted');
    expect(c.classifyGrantedGet({ status: 200, granted: false })).toBe('get-200-ungranted');
    expect(c.KINDS['get-200-ungranted'].severity).toBe('high');
    expect(c.classifyGrantedGet({ status: 200, granted: true })).toBeNull();
    expect(c.classifyGrantedGet({ status: 403, granted: false })).toBeNull();
    expect(c.classifyGrantedGet({ status: 200 })).toBeNull(); // a route without authorize()
  });

  it('the read that guards a write: the same resource first, then the same path, then the longest parent', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    const g = (path: string, resource: string | null = null): Route => ({
      method: 'GET',
      path,
      resource,
      action: resource ? 'view' : null,
    });
    const gets = [g('/api/v1/a', 'a'), g('/api/v1/a/:id', 'a'), g('/api/v1/b'), g('/api/v1/b/:id')];
    const w = (method: string, path: string, resource: string | null = null): Route => ({
      method,
      path,
      resource,
      action: 'edit',
    });
    expect(c.guardFor(w('PATCH', '/api/v1/a/:id', 'a'), gets)?.path).toBe('/api/v1/a/:id');
    expect(c.guardFor(w('POST', '/api/v1/a', 'a'), gets)?.path).toBe('/api/v1/a');
    expect(c.guardFor(w('POST', '/api/v1/b/:id/close'), gets)?.path).toBe('/api/v1/b/:id');
    expect(c.guardFor(w('POST', '/api/v1/c'), gets)).toBeNull();
  });

  it('a record id from a list answer, the list of a record route, and the values put in other params', async () => {
    const c = await load<ClassifyApi>('classify.mjs');
    expect(c.firstIdFrom([{ _id: 'a1' }])).toBe('a1');
    expect(c.firstIdFrom({ total: 2, items: [{ id: 'b2' }] })).toBe('b2');
    expect(c.firstIdFrom({ rows: [] })).toBeNull();
    expect(c.listOf('/api/v1/x/y/:id/z')).toEqual({ list: '/api/v1/x/y', param: 'id' });
    expect(c.listOf('/api/v1/x')).toBeNull();
    const at = new Date('2026-12-23T00:00:00Z');
    expect(c.paramValue('id', at)).toMatch(/^[0-9a-f]{24}$/);
    expect(c.paramValue('employeeId', at)).toMatch(/^[0-9a-f]{24}$/);
    expect(c.paramValue('year', at)).toBe('2026');
    expect(c.paramValue('period', at)).toBe('2026-12');
    expect(c.paramValue('type', at)).toBe('x');
    expect(c.normalizeMessage('Error at http://localhost:5200/a 12 6b288d20c50625a1844ee872')).toBe(
      'Error at <url> # <id>',
    );
  });
});

describe('check:qa — the report', () => {
  it('one cause is one row, with every account and width that saw it, the most severe first', async () => {
    const r = await load<ReportApi>('report.mjs');
    const groups = r.group([
      { kind: 'console-error', area: 'ops', where: '/ops', detail: 'x', account: 'a', width: 1280 },
      {
        kind: 'api-5xx',
        area: 'ops',
        where: '/ops',
        detail: 'GET /api/v1/ops/home → 500',
        account: 'a',
        width: 1280,
      },
      {
        kind: 'api-5xx',
        area: 'ops',
        where: '/ops',
        detail: 'GET /api/v1/ops/home → 500',
        account: 'b',
        width: 375,
      },
      { kind: 'mutation-allowed', area: 'ops', where: 'POST /api/v1/ops/x', detail: '201', account: 'c' },
    ]);
    expect(groups.map((g) => g.kind)).toEqual(['mutation-allowed', 'api-5xx', 'console-error']);
    expect(groups[1]).toMatchObject({
      severity: 'high',
      accounts: ['a', 'b'],
      widths: [375, 1280],
      count: 2,
    });
    expect(r.counts(groups)).toMatchObject({
      total: 3,
      bySeverity: { critical: 1, high: 1, medium: 0, low: 1 },
    });
    const md = r.toMarkdown({
      baseUrl: 'http://localhost:5200',
      startedAt: 's',
      finishedAt: 'f',
      accounts: [{ email: 'a', signature: 'employee · ops', signedIn: true, pages: 3 }],
      stats: { pages: 3, gets: 10, mutations: 2 },
      groups,
    });
    expect(md).toContain('المشاكل (بعد الدمج): 3');
    expect(md).toContain('حرجة 1');
    expect(md).toContain('`POST /api/v1/ops/x`');
  });

  it('the keys of one kind on one page are one row, listing them', async () => {
    const r = await load<ReportApi>('report.mjs');
    const groups = r.group([
      {
        kind: 'raw-key',
        area: 'finance',
        where: '/finance/x',
        token: 'fin.a',
        context: 'fin.a',
        account: 'a',
        width: 1280,
      },
      {
        kind: 'raw-key',
        area: 'finance',
        where: '/finance/x',
        token: 'fin.b',
        context: 'fin.b',
        account: 'b',
        width: 375,
      },
      {
        kind: 'raw-key',
        area: 'finance',
        where: '/finance/y',
        token: 'fin.a',
        context: 'fin.a',
        account: 'a',
        width: 1280,
      },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.find((g) => g.where === '/finance/x')).toMatchObject({
      detail: 'fin.a، fin.b — «fin.a»',
      accounts: ['a', 'b'],
    });
  });
});
