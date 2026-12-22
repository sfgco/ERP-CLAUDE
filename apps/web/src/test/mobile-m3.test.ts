import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import '../i18n';
import ar from '../locales/ar/common.json';
import { cardLayout } from '@/shared/ui/mobile';
import { Segmented } from '@/shared/ui/Segmented';
import { PeriodNav } from '@/pages/calendar/PeriodNav';

/**
 * M3 «بوابة الموظف على الجوال» [CLAUDE.md golden rule 9; EP §4, §10, §13, §15; DECISIONS §46 M3]: the home page, My
 * Tasks, the notification centre and the calendars fit a phone below the `md` width and stay as they were from it up.
 * As in M1 the web tests run without a DOM: the shared pieces by a server render, the pages by their source. The pages
 * themselves were measured in a headless browser at 375, 390 and 1280 px (the desktop screenshots identical to main's).
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const t = (k: string) => k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)?.[p], ar);
/** Every class of a `className="…"` in a file, with its line. */
const classesOf = (src: string) =>
  [...src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)].flatMap((m) => (m[1] ?? m[2]).split(/\s+/));

const PAGES = [
  'pages/DashboardPage.tsx',
  'pages/NotificationsPage.tsx',
  'pages/tasks/TasksPage.tsx',
  'pages/tasks/BoardPage.tsx',
  'pages/tasks/TaskDialog.tsx',
  'pages/tasks/AssignTaskDialog.tsx',
  'pages/tasks/RelatedWork.tsx',
  'pages/tasks/Secondments.tsx',
  'pages/calendar/CalendarPage.tsx',
  'pages/calendar/EventDialog.tsx',
  'pages/marketing/CalendarGrid.tsx',
  'pages/marketing/SharedCalendarPage.tsx',
  'pages/news/NewsPage.tsx',
  'pages/news/NewsDetailPage.tsx',
  'pages/news/NewsEditorDialog.tsx',
  'pages/tickets/TicketsListPage.tsx',
  'pages/tickets/TicketDetailPage.tsx',
  'pages/reports/NewReportDialog.tsx',
];

describe('M3 — Segmented, the small view switch', () => {
  const html = renderToStaticMarkup(
    h(Segmented<'day' | 'week'>, {
      items: [
        { key: 'day', label: 'يوم' },
        { key: 'week', label: 'أسبوع' },
      ],
      value: 'week',
      onChange: () => {},
      label: 'طريقة العرض',
    }),
  );

  it('is a named group of buttons, the chosen one pressed', () => {
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="طريقة العرض"');
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html.match(/type="button"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-pressed="false"[^>]*>يوم</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>أسبوع</);
  });

  it("draws the pages' hand-made box from md up, and 44px options on a phone", () => {
    expect(html).toContain(
      'class="flex rounded-lg border border-slate-200 p-0.5 text-xs max-md:min-w-0 max-md:max-w-full max-md:overflow-x-auto max-md:text-sm"',
    );
    expect(html).toContain(
      'class="rounded-md px-2.5 py-1.5 max-md:min-h-11 max-md:flex-1 max-md:shrink-0 max-md:whitespace-nowrap max-md:px-3.5 bg-brand-700 text-white"',
    );
    expect(html).toContain(
      'class="rounded-md px-2.5 py-1.5 max-md:min-h-11 max-md:flex-1 max-md:shrink-0 max-md:whitespace-nowrap max-md:px-3.5 text-slate-600"',
    );
  });

  it('replaces the hand-drawn switches of the calendars, the board, the news and the tickets', () => {
    for (const f of [
      'pages/calendar/CalendarPage.tsx',
      'pages/tasks/BoardPage.tsx',
      'pages/marketing/CalendarGrid.tsx',
      'pages/news/NewsPage.tsx',
      'pages/tickets/TicketsListPage.tsx',
    ]) {
      const src = read(f);
      expect(src, f).toContain("from '@/shared/ui/Segmented'");
      expect(src, f).toContain('<Segmented');
      expect(src, f).not.toMatch(/['`]rounded-md px-2\.5 py-1\.5/);
    }
    expect(t('calendar.viewLabel')).toBe('طريقة العرض');
    expect(t('tasks.viewLabel')).toBe('طريقة العرض');
    expect(t('news.viewLabel')).toBe('طريقة العرض');
    expect(t('tickets.viewLabel')).toBe('طريقة العرض');
  });
});

describe('M3 — the calendars', () => {
  it('«السابق · اليوم · التالي» is one group, its buttons 44px on a phone only', () => {
    const html = renderToStaticMarkup(h(PeriodNav, { onMove: () => {} }));
    expect(html).toContain('role="group"');
    expect(html).toContain(`aria-label="${t('calendar.periodNav')}"`);
    expect(html).toContain(
      'class="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5"',
    );
    expect(html).toContain(`aria-label="${t('common.prev')}"`);
    expect(html).toContain(`aria-label="${t('common.next')}"`);
    expect(html.match(/rounded-md p-2 hover:bg-slate-100 max-md:inline-flex max-md:size-11/g)).toHaveLength(
      2,
    );
    expect(html).toContain(`class="px-2 text-sm max-md:min-h-11 max-md:px-3">${t('calendar.today')}<`);
    for (const f of ['pages/calendar/CalendarPage.tsx', 'pages/marketing/CalendarGrid.tsx'])
      expect(read(f), f).toContain('<PeriodNav onMove=');
  });

  it('a month is a list of its days below md (the one breakpoint), the grid from md up', () => {
    const page = read('pages/calendar/CalendarPage.tsx');
    expect(page).toContain('<div className="space-y-2 md:hidden">');
    expect(page).toContain('rounded-xl border border-slate-200 bg-slate-200 md:grid');
    expect(page).not.toMatch(/\bsm:(?:hidden|grid)(?=["\s])/);
    const grid = read('pages/marketing/CalendarGrid.tsx');
    expect(grid).toContain('<div className="space-y-2 md:hidden">');
    expect(grid).toContain(
      '<div className="hidden grid-cols-7 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 md:grid">',
    );
  });

  it('an item of the calendar is a 44px target on a phone', () => {
    expect(read('pages/calendar/CalendarPage.tsx')).toContain(
      'text-start text-xs hover:bg-slate-100 max-md:min-h-11',
    );
    expect(
      read('pages/marketing/SharedCalendarPage.tsx').match(
        /text-start text-xs hover:bg-\w+-100 max-md:min-h-11/g,
      ),
    ).toHaveLength(2);
  });
});

describe('M3 — My Tasks', () => {
  it("a task list's phone card keeps M1's default: the number heads it, the status always shows", () => {
    // A page's `primary` that leaves the first column out puts «عرض التفاصيل» above the card's heading, so the task
    // lists keep the default (DECISIONS §46 M3).
    const mine = ['#', 'المهمة', 'الأولوية', 'الاستحقاق', 'الحالة'];
    expect(cardLayout(mine, { isStatus: (l) => l === 'الحالة' }).roles).toEqual([
      'title',
      'primary',
      'primary',
      'primary',
      'primary',
    ]);
    for (const f of ['pages/tasks/TasksPage.tsx', 'pages/tasks/BoardPage.tsx'])
      expect(read(f), f).not.toContain('primary={');
  });

  it("the board's filters fold behind «تصفية», with a date field and a 44px «المتأخرة فقط»", () => {
    const src = read('pages/tasks/BoardPage.tsx');
    expect(src).toContain('<FilterBar');
    expect(src).toContain('className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"');
    expect(src).toContain('activeFilterCount({ assignee, priority, dueTo, status, overdue })');
    expect(src).toContain('<DateInput');
    expect(src).toContain('<label className="flex items-center gap-2 text-sm max-md:min-h-11">');
  });
});

describe('M3 — the notification centre', () => {
  it('the type groups fold behind «تصفية»; «غير المقروءة فقط» and «تعليم كمقروء» are 44px', () => {
    const src = read('pages/NotificationsPage.tsx');
    expect(src).toContain(
      '<FilterBar className="mb-3 flex flex-wrap gap-1" active={group ? 1 : 0} onClear={() => setGroup(\'\')}>',
    );
    expect(src).toContain('aria-pressed={group === g}');
    expect(src).toContain("'rounded-full px-3 py-1 text-xs max-md:min-h-11");
    expect(src).toContain('<label className="flex items-center gap-2 text-sm max-md:min-h-11">');
    expect(src).toContain('text-xs text-brand-700 hover:underline max-md:inline-flex max-md:min-h-11');
  });
});

describe('M3 — the home page', () => {
  it('«عرض الكل» and a list row are 44px targets on a phone', () => {
    const src = read('pages/DashboardPage.tsx');
    expect(src).toContain("const PHONE_LINK = 'max-md:inline-flex max-md:min-h-11 max-md:items-center';");
    expect(src).toContain("const PHONE_ROW = 'max-md:min-h-11 max-md:items-center';");
    expect(src).toContain('className={`text-sm text-brand-700 hover:underline ${PHONE_LINK}`}');
    expect(src.match(/\$\{PHONE_ROW\}/g)).toHaveLength(3);
  });
});

describe('M3 — news and tickets', () => {
  it('their filters fold behind «تصفية» and «رجوع» is a 44px target on a phone', () => {
    for (const f of ['pages/news/NewsPage.tsx', 'pages/tickets/TicketsListPage.tsx']) {
      const src = read(f);
      expect(src, f).toContain('<FilterBar');
      expect(src, f).toContain('className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"');
    }
    expect(read('pages/news/NewsPage.tsx')).toContain('active={activeFilterCount({ dept, kind, q })}');
    for (const f of ['pages/news/NewsDetailPage.tsx', 'pages/tickets/TicketDetailPage.tsx'])
      expect(read(f), f).toContain(
        'text-sm text-brand-700 hover:underline max-md:inline-flex max-md:min-h-11',
      );
  });
});

describe('M3 — forms and dates', () => {
  it('the dialogs keep their buttons in FormActions and their date fields in DateInput', () => {
    for (const f of [
      'pages/tasks/AssignTaskDialog.tsx',
      'pages/tasks/Secondments.tsx',
      'pages/calendar/CalendarPage.tsx',
      'pages/marketing/SharedCalendarPage.tsx',
      'pages/news/NewsDetailPage.tsx',
      'pages/news/NewsEditorDialog.tsx',
      'pages/tickets/TicketDetailPage.tsx',
    ])
      expect(read(f), f).toContain('<FormActions');
    for (const f of PAGES) {
      const src = read(f);
      expect(src, f).not.toMatch(/<Input\s+type="(?:date|datetime-local)"/);
      expect(src, f).not.toMatch(/<input[^>]*type="date/);
    }
  });
});

describe('M3 — the desktop is untouched', () => {
  it('every class these pages add for the phone is a max-md: class', () => {
    // The phone-only classes this slice uses; none of them may appear without the max-md: prefix.
    const phoneOnly = ['min-h-11', 'size-11', 'py-3', 'py-3.5', 'mt-4.5', 'mt-0', 'inline-block'];
    for (const f of PAGES) {
      const bare = classesOf(read(f)).filter((c) => phoneOnly.includes(c));
      // QuickPunch's «سجل الحضور» link was 44px everywhere before M3.
      const allowed = f === 'pages/DashboardPage.tsx' ? ['min-h-11'] : [];
      expect(
        bare.filter((c) => !allowed.includes(c)),
        f,
      ).toEqual([]);
    }
  });
});

describe('M3 — after the independent review (2026-12-23)', () => {
  // Source checks that ignore line breaks and spacing, so a Prettier pass cannot break them.
  const flat = (s: string) => s.replace(/\s+/g, '');
  const has = (f: string, snippet: string) => expect(flat(read(f)), f).toContain(flat(snippet));

  it('a wrapping row of filters does not wrap in the phone sheet, and its fields never shrink', () => {
    const css = flat(read('styles.css'));
    const rule = css.match(/\.ui-filter-bar-open\{grid-template-columns[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('flex-direction:column');
    expect(rule).toContain('flex-wrap:nowrap');
    expect(css).toMatch(/\.ui-filter-bar-open>\*\{grid-column:1\/-1;flex-shrink:0;\}/);
    // The notification centre's groups are the one `flex flex-wrap` FilterBar of the portal.
    has('pages/NotificationsPage.tsx', '<FilterBar className="mb-3 flex flex-wrap gap-1"');
  });

  it("the ticket's rating stars are 44px on a phone", () => {
    has(
      'pages/tickets/TicketDetailPage.tsx',
      'className="p-1 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"',
    );
  });

  it('«رفع تقرير» has FormActions and DateInput, and a 44px remove button for a photo', () => {
    const f = 'pages/reports/NewReportDialog.tsx';
    const src = read(f);
    expect(src).toContain('<FormActions>');
    expect(src).not.toMatch(/className="flex justify-end gap-2"/);
    expect(src).not.toMatch(/type="date"/);
    for (const field of ['eventDate', 'periodFrom', 'periodTo'])
      has(f, `<DateInput {...form.register('${field}'`);
    has(f, '<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">');
    expect(src).toMatch(/aria-label=\{t\('reports\.event\.removePhoto'[\s\S]*?max-md:size-11/);
  });

  it("the shared calendar's department filter is behind «تصفية», the period buttons in the header", () => {
    const f = 'pages/marketing/SharedCalendarPage.tsx';
    has(f, "import { FilterBar } from '@/shared/ui/FilterBar';");
    has(f, "active={department ? 1 : 0} onClear={() => setDepartment('')}");
    has(f, '<CalendarToolbar cal={cal} />');
    expect(flat(read(f)).indexOf('<CalendarToolbar')).toBeLessThan(flat(read(f)).indexOf('<FilterBar'));
  });

  it("the board's due-date box names itself in the phone sheet", () => {
    has(
      'pages/tasks/BoardPage.tsx',
      `<label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-slate-700 md:hidden">{t('tasks.dueBefore')}</span>
        <DateInput`,
    );
    expect(t('tasks.dueBefore')).toBe('تستحق قبل');
  });

  it('Segmented keeps the chosen option in view when its box scrolls, as Tabs does', () => {
    const src = flat(read('shared/ui/Segmented.tsx'));
    expect(src).toContain(flat(`row?.querySelector<HTMLElement>('[aria-pressed="true"]')`));
    expect(src).toContain(flat('if (delta) row.scrollBy({ left: delta });'));
    expect(src).toContain('ref={box}');
  });
});
