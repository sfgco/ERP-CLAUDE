import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import '../i18n';
import ar from '../locales/ar/common.json';
import { DateInput, Dialog, Field, FormActions, Input, PageHeader, Table, Td } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { Tabs } from '@/shared/ui/Tabs';
import {
  CARD_PRIMARY_COLUMNS,
  PHONE_BELOW_PX,
  PHONE_QUERY,
  activeFilterCount,
  cardLayout,
  isStatusLabel,
  rowPlan,
  textOf,
} from '@/shared/ui/mobile';

/**
 * M1 «المكوّنات المشتركة للجوال» [CLAUDE.md golden rule 9; DECISIONS §46 M1]: the shared components fit a phone below
 * the `md` width and stay as they were from it up. The web tests run without a DOM: the choices are checked on the pure
 * helpers, the markup on a server render, and the phone styles on their source. The pages themselves were compared in a
 * headless browser at 375 and 1280 px (the desktop screenshots identical to main's).
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const t = (k: string) => k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)?.[p], ar);

describe('M1 — one breakpoint', () => {
  it('a phone is below Tailwind md (768px); the stylesheet and the components use that one width', () => {
    expect(PHONE_BELOW_PX).toBe(768);
    expect(PHONE_QUERY).toBe('(width < 48rem)');
    const css = read('styles.css');
    expect(css).toContain('@media screen and (width < 48rem)');
    expect(css).not.toMatch(/width < 40rem|max-width: 639px/);
    for (const f of [
      'shared/ui/index.tsx',
      'shared/ui/Tabs.tsx',
      'shared/ui/FilterBar.tsx',
      'shared/files/FileUploader.tsx',
    ])
      expect(read(f), f).not.toMatch(/\bmax-sm:|\bmax-lg:/);
  });
});

describe('M1 point 1 — a table row is a card on a phone', () => {
  it('the first three titled columns show; the rest wait for «عرض التفاصيل»', () => {
    expect(CARD_PRIMARY_COLUMNS).toBe(3);
    const l = cardLayout(['#', 'الدورة', 'الجهة', 'التاريخ', 'الحالة', 'المشاركون']);
    expect(l.roles).toEqual(['title', 'primary', 'primary', 'detail', 'detail', 'detail']);
  });

  it('one column left over is shown too: a button that hides a single value is not worth a tap', () => {
    expect(cardLayout(['أ', 'ب', 'ج', 'د']).roles).toEqual(['title', 'primary', 'primary', 'primary']);
  });

  it('untitled columns stay without a label: a leading checkbox on the first line, buttons as actions', () => {
    const l = cardLayout(['', 'الرقم', 'النوع', 'الحالة', 'الموقع', 'الجهة', '']);
    expect(l.roles).toEqual(['lead', 'title', 'primary', 'primary', 'detail', 'detail', 'action']);
    expect(cardLayout(['الاسم', 'إجراءات'], { actionsLabel: 'إجراءات' }).roles).toEqual(['title', 'action']);
  });

  it('a page may name the columns it wants on the card', () => {
    const l = cardLayout(['#', 'الدورة', 'الجهة', 'التاريخ', 'الحالة', 'المشاركون'], { primary: [1, 4] });
    expect(l.roles).toEqual(['detail', 'title', 'detail', 'detail', 'primary', 'detail']);
  });

  it('a row: labels on primary and detail cells, the toggle after the last cell the card shows (M4)', () => {
    const l = cardLayout(['#', 'الدورة', 'الجهة', 'التاريخ', 'الحالة']);
    const plan = rowPlan(
      [1, 1, 1, 1, 1].map(() => ({ span: 1, managed: true })),
      l,
    );
    expect(plan.map((p) => p.label)).toEqual(['', 'الدورة', 'الجهة', 'التاريخ', 'الحالة']);
    expect(plan.map((p) => p.toggle)).toEqual([false, false, true, false, false]);
    // A raw <td> is shown as it is and never carries the toggle.
    const raw = rowPlan(
      [true, true, true, false, true].map((managed) => ({ span: 1, managed })),
      l,
    );
    expect(raw.map((p) => p.toggle)).toEqual([false, false, true, false, false]);
    // Only raw cells shown: the first shared detail cell carries it.
    const lone = rowPlan(
      [false, false, false, true, true].map((managed) => ({ span: 1, managed })),
      l,
    );
    expect(lone.map((p) => p.toggle)).toEqual([false, false, false, true, false]);
  });

  it('a merged cell: a total line shows whole; a lone merged cell is one message, not a card', () => {
    const l = cardLayout(['أ', 'ب', 'ج', 'د', 'هـ', 'المبلغ']);
    const total = rowPlan(
      [
        { span: 5, managed: true },
        { span: 1, managed: true },
      ],
      l,
    );
    expect(total.map((p) => [p.column, p.role, p.label, p.toggle])).toEqual([
      [0, 'whole', '', false],
      [5, 'whole', 'المبلغ', false],
    ]);
    expect(rowPlan([{ span: 6, managed: true }], l)[0].role).toBe('message');
  });

  it('a heading given as markup still names its column', () => {
    expect(textOf(h('span', null, 'الحالة', h('b', null, ' 2')))).toBe('الحالة 2');
    expect(textOf(['أ', 1, null, false])).toBe('أ1');
    expect(textOf(7)).toBe('7');
    // A heading component that takes its words as a prop (review note 5): label, then title, then aria-label.
    const SortHeader = (_: { label?: string; title?: string; 'aria-label'?: string }) => null;
    expect(textOf(h(SortHeader, { label: 'المبلغ' }))).toBe('المبلغ');
    expect(textOf(h(SortHeader, { title: 'التاريخ' }))).toBe('التاريخ');
    expect(textOf(h(SortHeader, { 'aria-label': 'الرقم' }))).toBe('الرقم');
    expect(textOf(h('span', null, h(SortHeader, { label: 'الجهة' })))).toBe('الجهة');
    expect(textOf(h('span', { title: 'بديل' }, ''))).toBe('بديل');
    expect(textOf(h(SortHeader, {}))).toBe('');
    // So such a heading is a titled column, not a lead without a label.
    expect(cardLayout(['#', textOf(h(SortHeader, { label: 'المبلغ' }))]).roles).toEqual(['title', 'primary']);
    // And a heading whose words are drawn inside a component is read from the rendered table.
    const ui = read('shared/ui/index.tsx');
    expect(ui).toContain("const texts = Array.from(headRow.current.cells, (c) => c.textContent ?? '');");
  });

  it('a status column stays on the card by default: «الحالة» or «حالة …», never «تاريخ الإحالة»', () => {
    const words = { status: 'الحالة', word: 'حالة' };
    for (const l of ['الحالة', 'حالة', 'حالة الطلب', ' حالة العقد '])
      expect(isStatusLabel(l, words), l).toBe(true);
    for (const l of ['تاريخ الإحالة', 'الموقع الحالي', 'حالات', '', 'المبلغ'])
      expect(isStatusLabel(l, words), l).toBe(false);
    const isStatus = (l: string) => isStatusLabel(l, words);
    // HR training: the course's state was hidden behind «عرض التفاصيل».
    const training = cardLayout(
      ['#', 'الدورة', 'الجهة المقدمة', 'التاريخ', 'الحالة', 'المشاركون', 'التكلفة'],
      {
        isStatus,
      },
    );
    expect(training.roles).toEqual(['title', 'primary', 'primary', 'detail', 'primary', 'detail', 'detail']);
    // A page's own `primary` still decides alone.
    expect(cardLayout(['#', 'الاسم', 'الحالة', 'أ', 'ب'], { isStatus, primary: [0, 1] }).roles[2]).toBe(
      'detail',
    );
    expect(t('table.statusWord')).toBe('حالة');
    expect(t('common.status')).toBe('الحالة');
    expect(read('shared/ui/index.tsx')).toContain(
      'isStatus: (l) => isStatusLabel(l, { status, word: statusWord })',
    );
  });

  it('touch targets inside a card: links and buttons 44px, the checkbox cell 44px and ticking its box', () => {
    const css = read('styles.css');
    expect(css).toMatch(
      /@layer components \{\s*@media screen and \(width < 48rem\) \{\s*\.ui-table > tbody > tr > td a\[href\],\s*\.ui-table > tbody > tr > td button \{\s*display: inline-flex;\s*min-width: 2\.75rem;\s*min-height: 2\.75rem;/,
    );
    expect(css).toMatch(
      /td\[data-col='lead'\] \{\s*display: flex;[^}]*min-width: 2\.75rem;\s*min-height: 2\.75rem;/,
    );
    const ui = read('shared/ui/index.tsx');
    expect(ui).toContain("if (e.defaultPrevented || e.target !== td || td.dataset.col !== 'lead') return;");
    expect(ui).toContain('if (!window.matchMedia?.(PHONE_QUERY).matches) return;');
  });

  it('desktop markup is the table it was; the phone styles hide details and keep the toggle cell off the desktop', () => {
    const html = renderToStaticMarkup(
      h(Table, { head: ['#', 'الاسم'], children: h('tr', null, h(Td, null, '1'), h(Td, null, 'س')) }),
    );
    expect(html).toContain(
      '<div class="overflow-x-auto"><table class="w-full min-w-[560px] text-sm ui-table">',
    );
    expect(html).toContain('<td class="ui-td px-3 py-2.5 align-middle text-slate-800">1</td>');
    expect(html).not.toContain('ui-td-toggle');
    const scroll = renderToStaticMarkup(h(Table, { head: ['#'], cards: false, children: null }));
    expect(scroll).toContain(
      '<div class="-mx-4 overflow-x-auto sm:mx-0"><table class="w-full min-w-[560px] text-sm">',
    );
    const css = read('styles.css');
    expect(css).toMatch(/\.ui-td-toggle \{\s*display: none;/);
    expect(css).toContain(".ui-table > tbody > tr:not([data-expanded]) > td[data-col='detail']");
    expect(css).toContain('content: attr(data-label);');
    const ui = read('shared/ui/index.tsx');
    expect(ui).toContain('aria-expanded={expanded}');
    expect(ui).toContain('{expanded ? ctx.hide : ctx.show}');
    expect(ui).toContain('min-h-11');
    expect(t('table.showDetails')).toBe('عرض التفاصيل');
    expect(t('table.hideDetails')).toBe('إخفاء التفاصيل');
  });
});

describe('M1 point 2 — the filters fold behind «تصفية» on a phone', () => {
  it('counts the filters that are set: not the page, the sort, empty values or defaults', () => {
    const p = new URLSearchParams(
      'status=active&q=&page=3&sort=name&tag=a&tag=b&followUpDue=false&source=web',
    );
    expect(activeFilterCount(p, { ignore: ['sort'] })).toBe(3);
    expect(activeFilterCount({ status: '', region: 'r', mine: true, kinds: [], off: false, n: null })).toBe(
      2,
    );
    expect(activeFilterCount({ view: 'all', status: 'open' }, { defaults: { view: 'all' } })).toBe(1);
  });

  it("desktop keeps the page's element and classes; the sheet parts exist only below md", () => {
    const html = renderToStaticMarkup(
      h(FilterBar, {
        as: 'form',
        className: 'mb-3 grid grid-cols-2 gap-2',
        active: 2,
        children: h('select', null),
      }),
    );
    expect(html).toMatch(/<form id="[^"]+" class="mb-3 grid grid-cols-2 gap-2 ui-filter-bar">/);
    expect(html).toContain('ui-filter-bar-head flex items-center justify-between gap-2 py-2 md:hidden');
    expect(html).toContain('<div class="mb-3 flex flex-wrap items-center gap-2 md:hidden">');
    expect(html).toContain('>2</span>');
    const css = read('styles.css');
    expect(css).toMatch(/\.ui-filter-bar:not\(\.ui-filter-bar-open\) \{\s*display: none;/);
    expect(css).toMatch(/\.ui-filter-bar-open \{\s*position: fixed;/);
    for (const k of ['open', 'title', 'show', 'clear']) expect(t(`filters.${k}`), k).toMatch(/[؀-ۿ]/);
    expect(read('pages/sales/CustomersPage.tsx')).toContain('<FilterBar');
    // Closed, the row carries no dialog role.
    expect(html).not.toMatch(/role="dialog"|aria-modal/);
  });

  it('the sheet gives the focus back to «تصفية» and closes when the screen grows to md (review note 6)', () => {
    const src = read('shared/ui/FilterBar.tsx');
    expect(src).toContain(
      "trigger.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });",
    );
    expect(src).toContain("phone?.addEventListener?.('change', onWidth);");
    expect(src).toContain("phone?.removeEventListener?.('change', onWidth);");
    expect(src).toContain('if (!phone?.matches) setOpen(false);');
    // The dialog role and aria-modal exist only while the sheet is open.
    expect(src).toContain("role: open ? 'dialog' : undefined,");
    expect(src).toContain("'aria-modal': open || undefined,");
  });
});

describe('M1 point 3 — headers, full-screen dialogs, tabs that scroll inside themselves', () => {
  it("the page header's actions take their own row on a phone, unchanged from md up", () => {
    const html = renderToStaticMarkup(h(PageHeader, { title: 'ع', actions: h('button', null, 'ب') }));
    expect(html).toContain(
      'flex flex-wrap items-center gap-2 max-md:w-full max-md:[&amp;&gt;a]:grow max-md:[&amp;&gt;button]:grow',
    );
  });

  it('a dialog fills the screen below md, with a 44px «إغلاق»; from md up the centred box it was', () => {
    const html = renderToStaticMarkup(
      h(Dialog, { open: true, onClose: () => {}, title: 'عنوان', children: 'محتوى' }),
    );
    expect(html).toContain('md:items-center md:p-4');
    expect(html).toContain('flex h-dvh w-full flex-col bg-white');
    expect(html).toContain(
      'md:block md:h-auto md:max-h-[92dvh] md:max-w-lg md:overflow-y-auto md:rounded-2xl md:p-5 md:shadow-xl',
    );
    expect(html).toMatch(/aria-label="إغلاق" class="inline-flex size-11 [^"]*md:hidden"/);
    expect(html).toContain('pt-[max(0.25rem,env(safe-area-inset-top))]');
    expect(html).toContain(
      'ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 md:contents',
    );
    expect(read('shared/ui/index.tsx')).toContain(
      "if (e.key !== 'Escape' || openDialogs[openDialogs.length - 1] !== me) return;",
    );
  });

  it("tabs: the hand-drawn bar's look, scrolling sideways inside the row, 44px on a phone", () => {
    const html = renderToStaticMarkup(
      h(Tabs, {
        items: [
          { key: 'a', label: 'أ' },
          { key: 'b', label: 'ب' },
        ],
        value: 'a',
        onChange: () => {},
      }),
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain(
      'flex min-w-0 max-w-full gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 max-md:overscroll-x-contain mb-4',
    );
    expect(html).toContain('aria-selected="true" tabindex="0"');
    expect(html).toContain('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium max-md:min-h-11');
    expect(read('shared/ui/Tabs.tsx')).toContain('row.scrollBy({ left: delta })');
    expect(read('pages/hr/TrainingPage.tsx')).toContain(
      '<Tabs items={tabs} value={tab} onChange={setTab} />',
    );
  });
});

describe('M1 point 4 — forms: one column, the buttons fixed at the bottom', () => {
  it('FormActions is the old row from md up; a sticky bar of the dialog or of the page below it', () => {
    expect(renderToStaticMarkup(h(FormActions, null, 'x'))).toBe(
      '<div class="ui-form-actions flex justify-end gap-2 ui-form-actions-page">x</div>',
    );
    const inDialog = renderToStaticMarkup(
      h(Dialog, { open: true, onClose: () => {}, title: 'ع', children: h(FormActions, { children: null }) }),
    );
    expect(inDialog).toContain('ui-form-actions flex justify-end gap-2 ui-form-actions-dialog');
    const css = read('styles.css');
    expect(css).toMatch(/\.ui-form-actions \{\s*position: sticky;/);
    expect(css).toContain('bottom: calc(3.5rem + 1px + env(safe-area-inset-bottom));');
    // In a dialog the bar sits below the body's bottom padding: no strip of the form under it (review note 3).
    expect(css).toMatch(/\.ui-form-actions-dialog \{\s*bottom: calc\(-1 \* var\(--ui-dialog-pb, 0px\)\);/);
    for (const f of [
      'pages/finance/_ui.tsx',
      'pages/tickets/NewTicketDialog.tsx',
      'pages/requests/NewRequestDialog.tsx',
    ])
      expect(read(f), f).toContain('<FormActions>');
  });

  it('a Field marks itself, and a grid of fields is one column on a phone', () => {
    expect(renderToStaticMarkup(h(Field, { label: 'L', children: h(Input) }))).toContain(
      '<label class="ui-field block space-y-1.5">',
    );
    expect(read('styles.css')).toMatch(/\.grid:has\(> \.ui-field\) > \* \{\s*grid-column: 1 \/ -1;/);
  });
});

describe('M1 point 5 — date fields', () => {
  it('DateInput: the native picker, 44px, left to right; min and max pass through', () => {
    const html = renderToStaticMarkup(h(DateInput, { min: '2026-01-01', max: '2026-12-31' }));
    expect(html).toContain('type="date"');
    expect(html).toContain('dir="ltr"');
    expect(html).toContain('min="2026-01-01"');
    expect(html).toContain('max="2026-12-31"');
    expect(html).toMatch(/class="[^"]*min-h-11[^"]*ui-date/);
    expect(renderToStaticMarkup(h(DateInput, { type: 'datetime-local' }))).toContain('type="datetime-local"');
  });

  it('the shared Input marks every date type; plain inputs are untouched', () => {
    expect(renderToStaticMarkup(h(Input, { type: 'date' }))).toContain('ui-date');
    expect(renderToStaticMarkup(h(Input, { type: 'time' }))).toContain('ui-date');
    expect(renderToStaticMarkup(h(Input, { type: 'text' }))).not.toContain('ui-date');
    expect(read('styles.css')).toMatch(/\.ui-date \{\s*direction: ltr;/);
  });
});

describe('M1 point 6 — the camera on a phone', () => {
  it('the picker never forces the camera except for field photos; a phone-only «التقاط صورة» opens it', () => {
    const src = read('shared/files/FileUploader.tsx');
    expect(src).toContain("{...(camera ? { capture: 'environment' as const } : {})}");
    expect(src).toContain('capture="environment"');
    expect(src).toMatch(/accept=\{IMAGE_MIME_TYPES\.join\(','\)\}\s*capture="environment"/);
    expect(src).toMatch(/className="me-2 inline-flex min-h-11 [^"]*md:hidden"/);
    expect(t('files.takePhoto')).toBe('التقاط صورة');
  });
});

describe('M1 point 7 — touch targets of 44px', () => {
  it("the shell's phone controls: menu, close, search, bell, calendar switch, the drawer's rows", () => {
    const shell = read('shared/layout/AppShell.tsx');
    // Below md only: from md up (the tablet's drawer too) every control keeps its size.
    expect(shell).toContain(
      'className="rounded-md p-2 text-slate-600 lg:hidden max-md:inline-flex max-md:size-11 max-md:shrink-0 max-md:items-center max-md:justify-center max-md:p-0"',
    );
    expect(shell).toContain(
      'className="rounded-md p-1 text-slate-500 lg:hidden max-md:inline-flex max-md:size-11 max-md:shrink-0 max-md:items-center max-md:justify-center max-md:p-0"',
    );
    expect(shell).toContain("'rounded-md px-2.5 py-1.5 max-md:min-h-11'");
    expect(shell).toContain('max-md:inline-flex max-md:size-11');
    expect(shell).toContain("const touch = onClose ? 'max-md:min-h-11' : '';");
    const search = read('shared/layout/HeaderSearch.tsx');
    expect(search.match(/inline-flex size-11/g)?.length).toBe(3);
  });
});

describe('M1 — every new word is in the Arabic file, none in the components', () => {
  it('no Arabic text in the new components; their keys exist', () => {
    for (const f of ['shared/ui/Tabs.tsx', 'shared/ui/FilterBar.tsx', 'shared/ui/mobile.ts']) {
      const code = read(f).replace(/\/\*\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/['"`][^'"`]*[؀-ۿ][^'"`]*['"`]/);
    }
    const keys = [...read('shared/ui/FilterBar.tsx').matchAll(/t\('([a-zA-Z.]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(3);
    for (const k of keys) expect(typeof t(k), k).toBe('string');
  });
});
