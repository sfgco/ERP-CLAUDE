import { describe, expect, it, vi } from 'vitest';
import type * as ReactModule from 'react';
import type * as QueryModule from '@tanstack/react-query';
import type * as I18nModule from 'react-i18next';
import { createElement as h, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CS_LOG_AR,
  MKT_CAMPAIGN_STATES,
  MKT_EXPENSE_ACTIONS,
  MKT_PLAN_ITEM_STATUSES,
  MKT_PROJECT_STATES,
  MKT_REQUEST_LOG_AR,
  MKT_TICKET_ACTIONS,
  SUS_LOG_AR,
  SCHEDULE_STATUSES,
  TIMEZONE,
  updateContractSchema,
} from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { riyadhToday } from '@/lib/dates';
import { PreferencesProvider } from '@/lib/preferences';
import { isoDatesInText } from '@/lib/dates';
import { LogList as SusLogList } from '@/pages/sustainability/_ui';
import { LogList as OpsLogList } from '@/pages/ops/_ui';
import { vehicleEventNote, visitEventNote } from '@/pages/ops/_data';
import { HistoryList } from '@/pages/marketing/ProjectPage';
import { ItOutagesPage, ItSystemsPage } from '@/pages/it/InfraPages';
import { CustomerSearch } from '@/pages/cs/CustomerPicker';
import { contractEventNote } from '@/pages/sales/pricing/_data';

/**
 * CS-1's behaviour test calls `CustomerSearch` as a function and works its handlers the way a person does (type, click
 * «بحث», press Enter), with no DOM in this test environment: while `harness.on` is set, `useState` keeps its slots
 * here, `useQuery` records what it was asked and `useTranslation` reads the app's i18n. Otherwise each is the real hook.
 */
const harness = vi.hoisted(() => ({
  on: false,
  slots: [] as unknown[],
  at: 0,
  queries: [] as { queryKey: unknown; enabled?: boolean }[],
}));
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof ReactModule>();
  const useState = ((init: unknown) => {
    if (!harness.on) return real.useState(init);
    const i = harness.at++;
    if (!(i in harness.slots))
      harness.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
    const set = (v: unknown) => {
      harness.slots[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(harness.slots[i]) : v;
    };
    return [harness.slots[i], set];
  }) as typeof real.useState;
  return { ...real, default: { ...real, useState }, useState };
});
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const real = await importOriginal<typeof QueryModule>();
  const useQuery = ((o: { queryKey: unknown; enabled?: boolean }) => {
    if (!harness.on) return real.useQuery(o as never);
    harness.queries.push({ queryKey: o.queryKey, enabled: o.enabled });
    return { isFetching: false, data: undefined };
  }) as typeof real.useQuery;
  return { ...real, useQuery };
});
vi.mock('react-i18next', async (importOriginal) => {
  const real = await importOriginal<typeof I18nModule>();
  const i18next = (await import('i18next')).default;
  const useTranslation = ((...args: Parameters<typeof real.useTranslation>) =>
    harness.on
      ? { t: i18next.t.bind(i18next), i18n: i18next }
      : real.useTranslation(...args)) as typeof real.useTranslation;
  return { ...real, useTranslation };
});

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
    const at = '2026-12-13T09:00:00+03:00';
    expect(
      contractEventNote(
        { _id: '1', type: 'schedule_added', note: 'زيارة', data: { plannedAt: at }, at },
        fmt,
      ),
    ).toBe(`زيارة ${fmt(at)}`);
    expect(contractEventNote({ _id: '2', type: 'schedule_added', note: `زيارة ${at}`, at }, fmt)).toBe(
      `زيارة ${fmt(at)}`,
    );
    expect(read('pages/sales/pricing/ContractsPage.tsx')).toContain(
      'const note = contractEventNote(e, formatDateTime);',
    );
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

  // ---- The behaviour: render, type, click «بحث» or press Enter, render again -------------------------------------
  type El = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
  const all = (node: ReactNode, out: El[] = []): El[] => {
    if (Array.isArray(node)) for (const n of node) all(n, out);
    else if (isValidElement(node)) {
      out.push(node as El);
      all((node as El).props.children, out);
    }
    return out;
  };
  const text = (node: ReactNode): string =>
    Array.isArray(node)
      ? node.map(text).join('')
      : typeof node === 'string' || typeof node === 'number'
        ? String(node)
        : isValidElement(node)
          ? text((node as El).props.children)
          : '';
  function screen() {
    harness.at = 0;
    harness.queries = [];
    const tree = (CustomerSearch as (p: { onPick: () => void; initial?: string }) => ReactNode)({
      onPick: () => undefined,
    });
    const els = all(tree);
    const input = els.find((e) => e.props['aria-label'] === 'البحث عن عميل')!;
    const button = els.find(
      (e) => typeof e.props.onClick === 'function' && text(e.props.children) === 'بحث',
    )!;
    const status = els.find((e) => e.type === 'p' && e.props.role === 'status')!;
    return { input, button, hint: text(status.props.children), query: harness.queries.at(-1)! };
  }
  const session = (run: () => void) => {
    harness.on = true;
    harness.slots = [];
    try {
      run();
    } finally {
      harness.on = false;
    }
  };

  it('type one letter and click «بحث»: the hint appears and nothing is searched; two letters search', () => {
    session(() => {
      let s = screen();
      expect(s.hint).toBe('');
      (s.input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'ع' } });
      s = screen();
      expect(s.hint).toBe(''); // typing alone asks nothing yet
      (s.button.props.onClick as () => void)();
      s = screen();
      expect(s.hint).toBe(hint);
      expect(s.query.enabled).toBe(false);
      (s.input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'عب' } });
      (screen().button.props.onClick as () => void)();
      s = screen();
      expect(s.hint).toBe('');
      expect(s.query).toEqual({ queryKey: ['cs', 'customers', 'search', 'عب'], enabled: true });
    });
  });

  it('press Enter with one letter, or click «بحث» with an empty box: the hint appears', () => {
    session(() => {
      let s = screen();
      (s.input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: ' ع ' } });
      const preventDefault = vi.fn();
      (screen().input.props.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({
        key: 'Enter',
        preventDefault,
      });
      s = screen();
      expect(preventDefault).toHaveBeenCalled();
      expect(s.hint).toBe(hint);
    });
    session(() => {
      (screen().button.props.onClick as () => void)();
      expect(screen().hint).toBe(hint);
    });
  });
});

// ---- QA-e follow-up: the bugs found while fixing the four rows («كل خلل تلقاه أصلحه») ------------------------------
const named = (path: string, codes: readonly string[]) => {
  const map = path
    .split('.')
    .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], ar) as
    Record<string, unknown> | undefined;
  return codes.filter((c) => typeof map?.[c] !== 'string' || !String(map[c]).trim());
};

describe('QA-e follow-up — every type the Marketing log writes has an Arabic name [MKT §15.5]', () => {
  // The writers of `MktEvent`: the module's `logEvent` (service.ts) and the files that import it.
  const mktDir = join(webSrc, '..', '..', 'api', 'src', 'modules', 'marketing');
  const writers = readdirSync(mktDir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => ({ f, s: readFileSync(join(mktDir, f), 'utf8') }))
    .filter(
      ({ f, s }) => f === 'service.ts' || /import \{[^}]*\blogEvent\b[^}]*\} from '\.\/service'/.test(s),
    );
  /** The argument text of each `logEvent(…)` call (not its definition). */
  const calls = writers.flatMap(({ s }) =>
    [...s.matchAll(/(?<!function )\blogEvent\(/g)].map((m) => {
      let depth = 1;
      let j = m.index + m[0].length;
      for (; j < s.length && depth; j++) depth += s[j] === '(' ? 1 : s[j] === ')' ? -1 : 0;
      return s.slice(m.index + m[0].length, j - 1);
    }),
  );
  /** Every code a call can write as its `type`: the literals it results in (a compared operand is not one). */
  const written = new Set<string>();
  for (const call of calls) {
    const expr = /\btype: ([\s\S]+?)(?:, [a-zA-Z]+\??:|\s*\}\s*(?:,|$))/.exec(call)?.[1].trim() ?? '';
    // The request workflows log their transition code (`type: code`).
    if (expr === 'code') for (const c of [...MKT_EXPENSE_ACTIONS, ...MKT_TICKET_ACTIONS]) written.add(c);
    for (const m of expr.matchAll(/(?<![!=]==\s*)'([a-z_]+)'/g)) written.add(m[1]);
  }

  it('the scan reads the writers and their codes', () => {
    expect(writers.map((w) => w.f).sort()).toEqual([
      'analysis.service.ts',
      'growth.service.ts',
      'plans.service.ts',
      'requests.service.ts',
      'service.ts',
      'social.service.ts',
    ]);
    for (const c of [
      'created',
      'content_scheduled',
      'publish_failed',
      'tracking_enabled',
      'tracking_disabled',
      'asset_version',
      'submitted',
      'returned',
      'finance_approve',
    ])
      expect(written.has(c), c).toBe(true);
    expect(written.has('submit') && written.has('mark_paid') && written.has('deliver')).toBe(true); // `type: code` (the request actions)
    expect(written.has('approve')).toBe(false); // a compared operand (`code === 'approve' ? …`), not a type
  });
  it('`mkt.history.types` names every one of them', () => {
    expect(named('mkt.history.types', [...written])).toEqual([]);
  });
  it('`mkt.requests.log` names every type an expense or a ticket writes', () => {
    expect(
      named('mkt.requests.log', [
        'created',
        'updated',
        'quote_added',
        'receipt_confirmed',
        ...MKT_EXPENSE_ACTIONS,
        ...MKT_TICKET_ACTIONS,
      ]),
    ).toEqual([]);
  });
  it('a type with no name reads «غير معروف», never the code', () => {
    const html = render(
      h(HistoryList, {
        items: [
          {
            _id: '1',
            recordType: 'project',
            type: 'some_future_type',
            byName: 'هند',
            at: '2026-12-10T07:00:00.000Z',
          },
        ],
      }),
    );
    expect(html).toContain('غير معروف');
    expect(html).not.toContain('some_future_type');
    for (const f of ['pages/marketing/ProjectPage.tsx', 'pages/marketing/RequestsPages.tsx'])
      expect(read(f), f).not.toContain('defaultValue: e.type');
  });
});

describe('QA-e follow-up — the Sales contract log reads in Arabic, its moves with «←» [SAL §7.4]', () => {
  const row = (type: string, note?: string, data?: Record<string, unknown>) => ({
    _id: '1',
    type,
    note,
    data,
    at: '2026-12-10T07:00:00.000Z',
  });
  it('«تحديث موعد»: the statuses by name, the note after them; an old «planned → done — …» row reads the same', () => {
    expect(
      contractEventNote(row('schedule_status', 'تم الاستلام', { from: 'planned', status: 'done' }), fmt),
    ).toBe('مخطط ← تم — تم الاستلام');
    expect(contractEventNote(row('schedule_status', 'planned → done — تم الاستلام'), fmt)).toBe(
      'مخطط ← تم — تم الاستلام',
    );
    expect(contractEventNote(row('schedule_status', 'planned → missed'), fmt)).toBe('مخطط ← لم يتم');
    expect(
      contractEventNote(
        row('schedule_status', 'زيارة التشغيل VIS-1', { from: 'planned', status: 'done' }),
        fmt,
      ),
    ).toBe('مخطط ← تم — زيارة التشغيل VIS-1');
    expect(named('sales.contracts.scheduleStatuses', SCHEDULE_STATUSES)).toEqual([]);
  });
  it('«تعديل»: the fields by name, from the data or an old row’s keys; every field the API accepts is named', () => {
    expect(contractEventNote(row('updated', undefined, { fields: ['notes', 'endDate'] }), fmt)).toBe(
      'الملاحظات، تاريخ النهاية',
    );
    expect(contractEventNote(row('updated', 'startDate, endDate, items'), fmt)).toBe(
      'تاريخ البداية، تاريخ النهاية، المواد أو الخدمات',
    );
    expect(named('sales.contracts.fieldNames', Object.keys(updateContractSchema.shape))).toEqual([]);
  });
  it('«تنبيه قرب الانتهاء»: the days left in words, also for an old «88d» row', () => {
    expect(contractEventNote(row('expiring_alert', undefined, { daysLeft: 88 }), fmt)).toBe(
      'ينتهي خلال 88 يومًا',
    );
    expect(contractEventNote(row('expiring_alert', '88d'), fmt)).toBe('ينتهي خلال 88 يومًا');
  });
  it('no contract log row shows an English code or a «→»', () => {
    for (const r of [
      row('schedule_status', 'planned → done — تم'),
      row('updated', 'contractType, notes'),
      row('expiring_alert', '5d'),
    ])
      expect(contractEventNote(r, fmt)).not.toMatch(/[A-Za-z]|→/);
  });
});

describe('QA-e follow-up — «هذا الشهر» on the outages page is a real filter [IT §7.6]', () => {
  const monthFirst = `${riyadhToday().slice(0, 8)}01`;
  const page = (at: string, from: string) =>
    render(h(ItOutagesPage), {
      path: '/it/outages',
      at,
      data: [
        [
          ['it', 'outages', '', from],
          { canEdit: false, counts: { ongoing: 1, thisMonth: 4 }, kinds: [], items: [] },
        ],
      ],
    });
  const tile = (html: string, label: string) =>
    html.match(new RegExp(`<button[^>]*aria-pressed="(true|false)"[^>]*><div[^>]*>${label}<`))?.[1];
  it('pressed with `from` on the first day of the Riyadh month, not pressed without it', () => {
    expect(tile(page(`/it/outages?from=${monthFirst}`, monthFirst), 'هذا الشهر')).toBe('true');
    expect(tile(page('/it/outages', ''), 'هذا الشهر')).toBe('false');
  });
  it('a click toggles the filter on the API’s own `from`', () => {
    const src = read('pages/it/InfraPages.tsx');
    expect(src).toContain("on: () => set('from', from === monthFirst ? '' : monthFirst)");
    expect(src).toContain("queryKey: ['it', 'outages', state, from]");
  });
});

// ---- QA-e review nits ------------------------------------------------------------------------------------------------
describe('QA-e review — the remarks of the independent review', () => {
  it('an ISO instant with any fraction length is formatted (six digits, as other systems write it)', () => {
    const f = (d: string) => `[${new Date(d).toISOString()}]`;
    expect(isoDatesInText('الموعد: 2026-12-13T06:00:00.123456Z', f)).toBe(
      'الموعد: [2026-12-13T06:00:00.123Z]',
    );
    expect(isoDatesInText('2026-12-13T06:00:00.5Z', f)).toBe('[2026-12-13T06:00:00.500Z]');
  });

  it('the project log shows a state move with «←» and the state by its name, «غير معروف» for an unknown one', () => {
    const html = render(
      h(HistoryList, {
        items: [
          {
            _id: '1',
            recordType: 'project',
            type: 'state_changed',
            from: 'planned',
            to: 'in_progress',
            byName: 'هند',
            at: '2026-12-10T07:00:00.000Z',
          },
          {
            _id: '2',
            recordType: 'plan',
            type: 'item_status',
            from: 'planned',
            to: 'some_future_status',
            byName: 'هند',
            at: '2026-12-10T07:00:00.000Z',
          },
        ],
      }),
    );
    expect(html).toContain('تغيير الحالة ← قيد التنفيذ');
    expect(html).toContain('تحديث بند ← غير معروف');
    expect(html).not.toMatch(/→|in_progress|some_future_status/);
    expect(
      named('mkt.history.values', [...MKT_PROJECT_STATES, ...MKT_CAMPAIGN_STATES, ...MKT_PLAN_ITEM_STATUSES]),
    ).toEqual([]);
  });

  it('the names other modules’ pages read from Sustainability, Customer Service and Marketing are the modules’ own words', () => {
    // The Operations request page, the IT page of a transfer and the Procurement and Finance pages of a Marketing
    // request name each row through these maps; each is the module's page dictionary, word for word.
    expect(SUS_LOG_AR).toEqual(ar.sus.log);
    expect(CS_LOG_AR).toEqual(ar.cs.log);
    expect(MKT_REQUEST_LOG_AR).toEqual(ar.mkt.requests.log);
  });
});
