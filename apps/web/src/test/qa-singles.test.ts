import { describe, expect, it } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIMEZONE } from '@eayni/shared';
import '../i18n';
import { PreferencesProvider } from '@/lib/preferences';
import { isoDatesInText } from '@/lib/dates';
import { LogList as SusLogList } from '@/pages/sustainability/_ui';
import { LogList as OpsLogList } from '@/pages/ops/_ui';
import { vehicleEventNote, visitEventNote } from '@/pages/ops/_data';
import { HistoryList } from '@/pages/marketing/ProjectPage';
import { ItSystemsPage } from '@/pages/it/InfraPages';
import { CustomerSearch } from '@/pages/cs/CustomerPicker';

/**
 * QA-e — the four single rows of docs/QA_SWEEP_2026-12.md: SUS-2 (raw timestamps in the logs), IT-2 (the «أنظمة حرجة»
 * tile did nothing), PRC-1 (the chosen view known by its colour only) and CS-1 (a short customer search answered nothing).
 */

const webSrc = fileURLToPath(new URL('..', import.meta.url));
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}
const pages = walk(join(webSrc, 'pages'));
const read = (p: string) => readFileSync(join(webSrc, p), 'utf8');
const rel = (p: string) => relative(webSrc, p);

function render(
  el: ReactElement,
  opts: { path?: string; at?: string; data?: [readonly unknown[], unknown][] } = {},
): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [key, value] of opts.data ?? []) qc.setQueryData(key, value);
  return renderToStaticMarkup(
    h(
      QueryClientProvider,
      { client: qc },
      h(
        PreferencesProvider,
        null,
        h(
          MemoryRouter,
          { initialEntries: [opts.at ?? '/'] },
          h(Routes, null, h(Route, { path: opts.path ?? '/', element: el })),
        ),
      ),
    ),
  );
}

/** The page's `formatDateTime` on the Gregorian calendar (the default): Riyadh time, Arabic words, Latin digits. */
const fmt = (d: string) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(d));
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

describe('QA-e SUS-2 — the logs show an appointment in the app’s date format, never as a raw timestamp [SUS §6.2; OPS §2.3, §2.4; MKT-06; SAL §7.4]', () => {
  it('the one helper formats every ISO instant in a text and leaves the rest of it', () => {
    const f = (d: string) => `[${new Date(d).toISOString()}]`;
    expect(isoDatesInText('السبب — الموعد: 2026-12-13T06:00:00.000Z — الوزن المستلم: 5 كجم', f)).toBe(
      'السبب — الموعد: [2026-12-13T06:00:00.000Z] — الوزن المستلم: 5 كجم',
    );
    expect(isoDatesInText('2026-12-13T06:00:00.000Z — 2026-12-13T08:30:00.000Z', f)).toBe(
      '[2026-12-13T06:00:00.000Z] — [2026-12-13T08:30:00.000Z]',
    );
    expect(isoDatesInText('زيارة 2026-12-13T09:00:00+03:00', f)).toBe('زيارة [2026-12-13T06:00:00.000Z]');
    expect(isoDatesInText('الطلب OPS-2026-00001: مجدول — 2026-12-13', f)).toBe(
      'الطلب OPS-2026-00001: مجدول — 2026-12-13',
    );
    // Riyadh time: 06:00 UTC is 9:00 in the morning.
    expect(fmt('2026-12-13T06:00:00.000Z')).toContain('9:00');
  });

  it('Sustainability: an old note is shown formatted, a new row’s date field as «الموعد: …»', () => {
    const html = render(
      h(SusLogList, {
        items: [
          {
            _id: '1',
            type: 'ops_schedule',
            from: 'قيد المراجعة',
            to: 'مجدول',
            note: 'الموعد: 2026-12-13T06:00:00.000Z',
            fields: [],
            byName: 'ماجد',
            at: '2026-12-10T07:00:00.000Z',
          },
          {
            _id: '2',
            type: 'ops_schedule',
            from: 'مؤجل',
            to: 'مجدول',
            note: '',
            fields: [],
            scheduledAt: '2026-12-14T07:30:00.000Z',
            byName: 'ماجد',
            at: '2026-12-11T07:00:00.000Z',
          },
        ],
      }),
    );
    expect(html).not.toMatch(ISO);
    expect(html).toContain(`الموعد: ${fmt('2026-12-13T06:00:00.000Z')}`);
    expect(html).toContain(`الموعد: ${fmt('2026-12-14T07:30:00.000Z')}`);
  });

  it('Operations: the visit and vehicle logs build their words from the date fields; the list formats an old row’s text', () => {
    const f = (d: string) => `F(${d})`;
    expect(
      visitEventNote(
        {
          _id: '1',
          type: 'created',
          from: null,
          to: null,
          note: 'الطلب SRQ-1: مجدول',
          scheduledStart: 'A',
          byName: '',
          at: '',
        },
        f,
      ),
    ).toBe('الموعد: F(A) — الطلب SRQ-1: مجدول');
    expect(
      visitEventNote(
        {
          _id: '2',
          type: 'reschedule',
          from: 'مؤجلة',
          to: 'مجدولة',
          note: 'طلب الجهة',
          previousStart: 'A',
          scheduledStart: 'B',
          byName: '',
          at: '',
        },
        f,
      ),
    ).toBe('مؤجلة ← مجدولة — F(A) ← F(B) — طلب الجهة');
    expect(
      vehicleEventNote(
        {
          type: 'booked',
          from: null,
          to: null,
          note: 'VIS-1',
          bookedFrom: 'A',
          bookedTo: 'B',
          byName: '',
          at: '',
        },
        f,
      ),
    ).toBe('F(A) — F(B) — VIS-1');
    // A row written before the fix keeps its text; the list shows the timestamps in it formatted.
    const old = vehicleEventNote(
      {
        type: 'booked',
        from: null,
        to: '2026-12-13T06:00:00.000Z — 2026-12-13T08:00:00.000Z',
        note: 'VIS-1',
        byName: '',
        at: '',
      },
      f,
    );
    const html = render(
      h(OpsLogList, {
        items: [
          { at: '2026-12-10T07:00:00.000Z', byName: 'خالد', labelAr: 'حجز', note: old },
          {
            at: '2026-12-10T07:00:00.000Z',
            byName: 'خالد',
            labelAr: 'إعادة جدولة',
            note: '2026-12-13T06:00:00.000Z ← 2026-12-15T06:00:00.000Z',
          },
          {
            at: '2026-12-10T07:00:00.000Z',
            byName: 'ماجد',
            labelAr: 'مجدول',
            note: '',
            scheduledAt: '2026-12-16T06:00:00.000Z',
          },
        ],
      }),
    );
    expect(html).not.toMatch(ISO);
    expect(html).toContain(`${fmt('2026-12-13T06:00:00.000Z')} — ${fmt('2026-12-13T08:00:00.000Z')} — VIS-1`);
    expect(html).toContain(`${fmt('2026-12-13T06:00:00.000Z')} ← ${fmt('2026-12-15T06:00:00.000Z')}`);
    expect(html).toContain(`الموعد: ${fmt('2026-12-16T06:00:00.000Z')}`);
    for (const f of ['pages/ops/VisitsPages.tsx', 'pages/ops/VehiclesPages.tsx'])
      expect(read(f), f).toMatch(/note: (visit|vehicle)EventNote\(e, formatDateTime\)/);
  });

  it('Marketing: the project log shows the publish time from its field, and an old note formatted', () => {
    const html = render(
      h(HistoryList, {
        items: [
          {
            _id: '1',
            recordType: 'content',
            type: 'content_scheduled',
            note: 'ريلز: طريقة الفرز — 2026-12-13T06:00:00.000Z',
            byName: 'هند',
            at: '2026-12-10T07:00:00.000Z',
          },
          {
            _id: '2',
            recordType: 'content',
            type: 'content_scheduled',
            note: 'ريلز: طريقة الفرز',
            scheduledAt: '2026-12-14T06:00:00.000Z',
            byName: 'هند',
            at: '2026-12-11T07:00:00.000Z',
          },
        ],
      }),
    );
    expect(html).not.toMatch(ISO);
    expect(html).toContain(`ريلز: طريقة الفرز — ${fmt('2026-12-13T06:00:00.000Z')}`);
    expect(html).toContain(`موعد النشر: ${fmt('2026-12-14T06:00:00.000Z')}`);
  });

  it('Sales: the contract log formats «إضافة موعد» from its date, and the timestamp of an old note', () => {
    const src = read('pages/sales/pricing/ContractsPage.tsx');
    expect(src).toContain('isoDatesInText(e.note, formatDateTime)');
    expect(src).toContain('formatDateTime(e.data.plannedAt)');
  });
});

describe('QA-e IT-2 — «أنظمة حرجة» filters the systems list [IT §7.5]', () => {
  const card = (id: string, nameAr: string, critical: boolean, state: 'up' | 'down') => ({
    _id: id.repeat(24),
    nameAr,
    kindCode: 'erp',
    kindAr: 'نظام',
    ownerUserId: null,
    ownerName: '',
    contractId: null,
    contractNumber: '',
    hosting: '',
    hostAssetId: null,
    hostAssetNumber: '',
    locations: [],
    version: '',
    critical,
    notes: '',
    state,
    stateAr: state === 'up' ? 'يعمل' : 'متوقف',
    openOutages: [],
    lastUpdate: null,
  });
  const data: [readonly unknown[], unknown][] = [
    [
      ['it', 'systems', '', ''],
      {
        canEdit: false,
        counts: { total: 3, down: 1, critical: 2 },
        kinds: [{ code: 'erp', labelAr: 'نظام' }],
        items: [
          card('a', 'نظام الرواتب', true, 'up'),
          card('b', 'موقع الجمعية', false, 'up'),
          card('c', 'بوابة الدفع', true, 'down'),
        ],
      },
    ],
  ];
  const tile = (html: string, label: string) =>
    html.match(new RegExp(`<button[^>]*aria-pressed="(true|false)"[^>]*><div[^>]*>${label}<`))?.[1];

  it('pressed, it lists the critical systems only and says so; «كل الأنظمة» is no longer pressed', () => {
    const html = render(h(ItSystemsPage), { path: '/it/systems', at: '/it/systems?critical=true', data });
    expect(html).toContain('نظام الرواتب');
    expect(html).toContain('بوابة الدفع');
    expect(html).not.toContain('موقع الجمعية');
    expect(tile(html, 'أنظمة حرجة')).toBe('true');
    expect(tile(html, 'كل الأنظمة')).toBe('false');
  });

  it('not pressed, every system is listed and «كل الأنظمة» is the pressed tile', () => {
    const html = render(h(ItSystemsPage), { path: '/it/systems', at: '/it/systems', data });
    expect(html).toContain('موقع الجمعية');
    expect(tile(html, 'أنظمة حرجة')).toBe('false');
    expect(tile(html, 'كل الأنظمة')).toBe('true');
  });

  it('no page draws a tile or a button that does nothing', () => {
    expect(
      pages.filter((p) => /on(Click)?: \(\) => undefined/.test(readFileSync(p, 'utf8'))).map(rel),
    ).toEqual([]);
  });
});

// ---- PRC-1: a toggle drawn as `variant={… ? 'primary' : 'secondary'}` says which option is chosen -------------------
/** The opening tags of `<Button …>` in a source file (attributes may span lines and hold arrow functions). */
function buttonTags(src: string): string[] {
  const out: string[] = [];
  for (let i = src.indexOf('<Button'); i !== -1; i = src.indexOf('<Button', i + 1)) {
    if (!/[\s>]/.test(src[i + 7] ?? '')) continue;
    let depth = 0;
    let quote = '';
    let j = i + 7;
    for (; j < src.length; j++) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || (depth > 0 && (ch === "'" || ch === '`'))) quote = ch;
      else if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    out.push(src.slice(i, j + 1));
  }
  return out;
}
/** The expression of a tag's `variant={…}`, or null. */
function variantOf(tag: string): string | null {
  const at = tag.indexOf('variant={');
  if (at === -1) return null;
  let depth = 1;
  let j = at + 9;
  for (; j < tag.length && depth; j++) {
    if (tag[j] === '{') depth++;
    else if (tag[j] === '}') depth--;
  }
  return tag
    .slice(at + 9, j - 1)
    .replace(/\s+/g, ' ')
    .trim();
}
const CHOSEN_STYLE = /\?\s*'(primary|danger)'\s*:\s*'secondary'$/;
/**
 * Buttons styled by a condition that are actions, not options of a set: the main action of a list of actions stands out
 * («إكمال», «اعتماد», «إغلاق»), or a due step is highlighted. Nothing is chosen there, so nothing is pressed.
 */
const ACTIONS: [string, string][] = [
  ['pages/cs/ConversationPage.tsx', "a.code === 'complete' || a.code === 'close'"],
  ['pages/cs/TransfersPages.tsx', "a.code === 'complete' || a.code === 'close'"],
  ['pages/finance/ReviewPage.tsx', "a.step === 'approve'"],
  ['pages/it/SecurityPages.tsx', "a === 'close'"],
  ['pages/sustainability/PartnershipsPages.tsx', 'p.reviewDue'],
  ['pages/hr/DisciplinePage.tsx', "c === 'reject' || c === 'withdraw' || c === 'court_cancel'"],
];
const isAction = (file: string, expr: string) =>
  ACTIONS.some(([f, start]) => f === file && expr.startsWith(start));

describe('QA-e PRC-1 — the chosen option of a set is announced, not shown by its colour only [PRC §7; FIN §2; IT §7.5; BD §1.7; SUS §2.2; LEG §2; CS §6.4]', () => {
  const styled = pages.flatMap((p) =>
    buttonTags(readFileSync(p, 'utf8'))
      .map((tag) => ({ file: rel(p), tag, expr: variantOf(tag) }))
      .filter((x): x is { file: string; tag: string; expr: string } => !!x.expr && CHOSEN_STYLE.test(x.expr)),
  );

  it('the scan sees the toggles it guards (the button rows of the row, and the actions it leaves)', () => {
    const files = new Set(styled.map((x) => x.file));
    for (const f of [
      'pages/procurement/SupplyPages.tsx',
      'pages/procurement/ToFinancePage.tsx',
      'pages/procurement/InvoicesPages.tsx',
      'pages/finance/InvoicesPages.tsx',
      'pages/it/SecurityPages.tsx',
      'pages/bd/TasksPage.tsx',
      'pages/legal/InboundPages.tsx',
    ])
      expect(files.has(f), f).toBe(true);
    for (const [f, start] of ACTIONS)
      expect(
        styled.some((x) => x.file === f && x.expr.startsWith(start)),
        `${f}: ${start}`,
      ).toBe(true);
  });

  it('every button styled as chosen carries aria-pressed (or aria-selected in a tab list)', () => {
    const silent = styled
      .filter((x) => !isAction(x.file, x.expr) && !/aria-(pressed|selected)=/.test(x.tag))
      .map((x) => `${x.file}: ${x.expr}`);
    expect(silent).toEqual([]);
  });

  it('the small switches of a form use the shared Segmented; the IT tiles are pressed buttons', () => {
    for (const f of [
      'pages/procurement/_ui.tsx',
      'pages/finance/ReceiptsPages.tsx',
      'pages/it/AssetsPages.tsx',
    ]) {
      const src = read(f);
      expect(src, f).toContain("from '@/shared/ui/Segmented'");
      expect(src, f).toContain('<Segmented');
    }
    expect(read('pages/it/InfraPages.tsx')).toMatch(
      /type="button"\s+aria-pressed=\{x\.active\}\s+onClick=\{x\.on\}/,
    );
  });
});

describe('QA-e CS-1 — a customer search shorter than two letters is answered [CS §6.6]', () => {
  const hint = 'اكتب حرفين على الأقل';
  const search = (initial: string) => render(h(CustomerSearch, { onPick: () => undefined, initial }));

  it('one letter asked for: «اكتب حرفين على الأقل» in a status line; two letters or nothing asked: no hint', () => {
    expect(search('ع')).toContain(`<p role="status" class="text-xs text-slate-500 empty:hidden">${hint}</p>`);
    expect(search('')).toContain('<p role="status" class="text-xs text-slate-500 empty:hidden"></p>');
    expect(search('عبدالله')).not.toContain(hint);
  });

  it('«بحث» and Enter both ask, so an empty box or one letter is answered too', () => {
    const src = read('pages/cs/CustomerPicker.tsx');
    expect(src).toContain('<Button type="button" variant="secondary" onClick={search}>');
    expect(src).toContain("e.key === 'Enter' && (e.preventDefault(), search())");
    expect(src).toContain("{asked && q.length < 2 ? t('cs.customer.minChars') : ''}");
  });
});
