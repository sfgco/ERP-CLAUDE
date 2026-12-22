import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FILTER_CARD, TAP } from '@/pages/governance/_ui';
import { complianceCardColumns } from '@/pages/governance/CompliancePage';
import { FACTS, deptCardColumns } from '@/pages/governance/HubPages';
import * as bdUi from '@/pages/bd/_ui';
import { GROWTH } from '@/pages/bd/growth';
import { PLANS, RECOMMENDATIONS, RISKS } from '@/pages/bd/registers';

/**
 * M8 «الحوكمة والرقابة وتطوير الأعمال» [CLAUDE.md golden rule 9; GOV §4; BD §1.7; DECISIONS §46 M8]: the pages under
 * `pages/governance/` and `pages/bd/`, fitted to a phone below the `md` width and unchanged from it up. As in M1 and M2
 * the web tests run without a DOM: the choices are locked on the pages' source, whose layout is ignored (`flat`), so a
 * Prettier pass cannot break them.
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const gov = (f: string) => read(`pages/governance/${f}`);
const bd = (f: string) => read(`pages/bd/${f}`);
const flat = (src: string) => src.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
const has = (src: string, snippet: string, msg?: string) => expect(flat(src), msg).toContain(flat(snippet));
const lacks = (src: string, snippet: string, msg?: string) =>
  expect(flat(src), msg).not.toContain(flat(snippet));
const count = (src: string, snippet: string) => flat(src).split(flat(snippet)).length - 1;

const GOV_FILES = [
  'AttachmentsPage.tsx',
  'CompliancePage.tsx',
  'HomePage.tsx',
  'HubPages.tsx',
  'LettersPages.tsx',
  'LibraryPage.tsx',
  'LogPage.tsx',
  'NotesPages.tsx',
  'NoticesPages.tsx',
  'SettingsPage.tsx',
  'StalePage.tsx',
  'TargetsPages.tsx',
  'TasksPages.tsx',
  'TeamBoard.tsx',
  '_ui.tsx',
];
const BD_FILES = [
  'AnalysisPage.tsx',
  'DoorPages.tsx',
  'HomePage.tsx',
  'ProjectsPages.tsx',
  'RegisterPages.tsx',
  'TasksPage.tsx',
  '_ui.tsx',
  'growth.tsx',
  'insights.tsx',
  'registers.tsx',
];

describe('M8 — the phone classes change nothing from md up', () => {
  it('every helper class is a phone-only class (max-md:), and TAP is 44 by 44', () => {
    for (const cls of [TAP, FILTER_CARD])
      for (const p of cls.split(/\s+/)) expect(p, cls).toMatch(/^max-md:/);
    expect(TAP).toContain('max-md:min-h-11');
    expect(TAP).toContain('max-md:min-w-11');
  });

  it("Business Development reuses Governance's helpers, one look on both oversight screens", () => {
    expect(bdUi.TAP).toBe(TAP);
    expect(bdUi.FILTER_CARD).toBe(FILTER_CARD);
    // Nothing unused is carried: no SheetLabel and no TAP_ROW (the review of 2026-12-23).
    expect('SheetLabel' in bdUi).toBe(false);
    expect('TAP_ROW' in bdUi).toBe(false);
  });

  it('no page of the slice uses a breakpoint other than md for its phone layout', () => {
    for (const f of GOV_FILES) expect(gov(f), f).not.toMatch(/\bmax-sm:|\bmax-lg:/);
    for (const f of BD_FILES) expect(bd(f), f).not.toMatch(/\bmax-sm:|\bmax-lg:/);
  });
});

describe('M8 — the list pages fold their filters behind «تصفية»', () => {
  const lists: [string, string][] = [
    [gov('TasksPages.tsx'), 'governance tasks'],
    [gov('NotesPages.tsx'), 'notes'],
    [gov('NoticesPages.tsx'), 'notices'],
    [gov('TargetsPages.tsx'), 'targets'],
    [gov('LettersPages.tsx'), 'letters'],
    [gov('AttachmentsPage.tsx'), 'approved attachments'],
    [gov('LogPage.tsx'), 'governance log'],
    [gov('HubPages.tsx'), 'governance employees'],
    [gov('TeamBoard.tsx'), 'team members'],
    [bd('ProjectsPages.tsx'), 'bd projects'],
    [bd('RegisterPages.tsx'), 'bd registers'],
    [bd('DoorPages.tsx'), 'bd employees'],
    [bd('insights.tsx'), 'bd log'],
    [bd('growth.tsx'), 'archive files'],
  ];
  it('each list wraps its filters in FilterBar with a count and a way to clear them', () => {
    for (const [src, name] of lists) {
      has(src, "import { FilterBar } from '@/shared/ui/FilterBar';", name);
      has(src, '<FilterBar', name);
      has(src, 'active={activeFilterCount(', name);
      has(src, 'onClear={', name);
    }
  });

  it('a card that only holds filters steps aside on a phone; a card with exports or counts stays', () => {
    for (const f of [
      'TasksPages.tsx',
      'NotesPages.tsx',
      'NoticesPages.tsx',
      'TargetsPages.tsx',
      'LettersPages.tsx',
      'AttachmentsPage.tsx',
      'HubPages.tsx',
      'TeamBoard.tsx',
    ])
      has(gov(f), '<Card className={FILTER_CARD}>', f);
    has(bd('DoorPages.tsx'), '<Card className={FILTER_CARD}>');
    // The log keeps its export row in the card, the projects and the registers their counts.
    lacks(gov('LogPage.tsx'), 'className={FILTER_CARD}');
    lacks(bd('insights.tsx'), 'className={FILTER_CARD}');
    lacks(bd('ProjectsPages.tsx'), 'className={FILTER_CARD}');
    lacks(bd('RegisterPages.tsx'), 'className={FILTER_CARD}');
  });

  it('«مستهدفاتي» is the page, not a filter: not counted, kept by «مسح التصفية»', () => {
    has(gov('TargetsPages.tsx'), "active={activeFilterCount(sp, { ignore: ['mine'] })}");
    has(gov('TargetsPages.tsx'), "onClear={() => setSp(sp.get('mine') === 'true' ? { mine: 'true' } : {})}");
  });

  it('a search box typed but not yet sent is emptied by «مسح التصفية»', () => {
    // Uncontrolled boxes take the address's value again (a key), controlled ones are reset with the address.
    for (const f of ['TasksPages.tsx', 'NotesPages.tsx', 'NoticesPages.tsx', 'LettersPages.tsx'])
      has(gov(f), '<Input key={', f);
    for (const f of ['LogPage.tsx', 'HubPages.tsx', 'TeamBoard.tsx']) has(gov(f), "setText('');", f);
    has(gov('AttachmentsPage.tsx'), "setQ('');");
    for (const f of ['ProjectsPages.tsx', 'RegisterPages.tsx'])
      has(bd(f), "<Input key={sp.get('q') ?? ''}", f);
  });

  it("the boards' period pickers and a list with one control are not folded", () => {
    lacks(gov('HomePage.tsx'), '<FilterBar');
    lacks(gov('CompliancePage.tsx'), '<FilterBar');
    lacks(bd('AnalysisPage.tsx'), '<FilterBar');
    // «تأكيد الوفورات» has one control (its state).
    has(bd('insights.tsx'), "<Field label={t('bd.savings.state')}>");
  });
});

describe('M8 — the save rows that end a form or a dialog are FormActions', () => {
  it('the new-record forms keep their place from md up (start-aligned) and stick to the bottom on a phone', () => {
    for (const f of ['TasksPages.tsx', 'NotesPages.tsx', 'NoticesPages.tsx', 'TargetsPages.tsx']) {
      has(gov(f), '<FormActions className="mt-4 md:justify-start">', f);
      has(gov(f), '<Button variant="secondary" className="max-md:w-full">', f);
    }
    has(gov('LettersPages.tsx'), '<FormActions className="mt-4 flex-wrap md:justify-start">');
    for (const f of ['ProjectsPages.tsx', 'RegisterPages.tsx'])
      has(bd(f), '<FormActions className="mt-4 md:justify-start">', f);
    has(bd('TasksPage.tsx'), '<FormActions className="mt-3 md:justify-start">');
  });

  it("the four dialogs of the approved attachments, a letter's return, a note action and a saving's decision", () => {
    expect(count(gov('AttachmentsPage.tsx'), '<FormActions className="flex-wrap md:justify-start">')).toBe(4);
    has(gov('LettersPages.tsx'), '<FormActions className="md:justify-start">');
    has(gov('NotesPages.tsx'), '<FormActions className="flex-wrap md:justify-start">');
    has(bd('insights.tsx'), '<FormActions className="flex-wrap md:justify-start">');
  });

  it('no hand-made save row with a cancel is left in the forms of the slice', () => {
    for (const f of GOV_FILES) lacks(gov(f), `<div className="mt-4 flex gap-2"><Button loading={`, f);
    for (const f of BD_FILES) lacks(bd(f), `<div className="mt-4 flex gap-2"><Button loading={`, f);
    for (const f of ['AttachmentsPage.tsx'])
      lacks(gov(f), `<div className="flex flex-wrap gap-2"><Button loading={save.isPending}`, f);
  });
});

describe('M8 — phone cards name the columns oversight reads', () => {
  it("the departments' boards show the headcount and the late counts", () => {
    const late = FACTS.flatMap((f, i) => (f === 'headcount' || /Late$/.test(f) ? [i] : []));
    expect(deptCardColumns(1)).toEqual([0, ...late.map((i) => i + 1)]);
    expect(deptCardColumns(2)).toEqual([0, ...late.map((i) => i + 2)]);
    has(gov('HubPages.tsx'), '<Table primary={deptCardColumns(1)}');
    has(bd('DoorPages.tsx'), '<Table primary={deptCardColumns(2)}');
  });

  it('the compliance boards show what a reader should notice', () => {
    // The warnings stay on the card too: the team board names them among its figures (GOV-r (b)).
    expect(complianceCardColumns(['headcount', 'tasksDone', 'tasksLate', 'notesOpen', 'warnings'])).toEqual([
      0, 1, 3, 4, 5,
    ]);
    has(gov('CompliancePage.tsx'), '<Table primary={complianceCardColumns(COLS)}');
    has(gov('TeamBoard.tsx'), 'primary={complianceCardColumns(COLS)}');
  });

  it("the employees keep their status and the late counts (and BD's attendance days)", () => {
    has(
      gov('HubPages.tsx'),
      '<Table primary={[0, 1, 3, ...EMP_FACTS.flatMap((f, i) => (/Late|Days$/.test(f) ? [i + 4] : []))]}',
    );
  });

  it('the lists name their card columns against their headings', () => {
    has(
      gov('TasksPages.tsx'),
      "<Table primary={[0, 1, 2, 5, 6]} head={[t('gov.fields.number'), t('gov.fields.title'), t('gov.fields.department'), t('gov.fields.assignees'), t('gov.fields.assignedAt'), t('gov.fields.dueDate'), t('gov.fields.status')]}>",
    );
    has(gov('NotesPages.tsx'), "<Table primary={[0, 1, 2, 3, 4, 5, 6]} head={[t('gov.notes.number')");
    has(
      gov('TargetsPages.tsx'),
      "<Table primary={[0, 1, 2, 3, 7, 8, 10]} head={[t('gov.targets.number'), t('gov.targets.measure'), t('gov.targets.period'), t('gov.targets.department'), t('gov.targets.site'), t('gov.targets.min'), t('gov.targets.max'), t('gov.targets.actual'), t('gov.targets.achievement'), t('gov.targets.gap'), t('gov.targets.status')]}>",
    );
    has(
      gov('TargetsPages.tsx'),
      "<Table primary={[0, 1, 2, 3, 4, 5]} head={[t('gov.targets.version'), t('gov.targets.min'), t('gov.targets.max'), t('gov.targets.reason'), t('gov.targets.by'), t('gov.targets.at')]}>",
    );
    has(
      gov('LogPage.tsx'),
      "<Table primary={[0, 1, 2, 3, 5]} head={[t('gov.log.type'), t('gov.log.number'), t('gov.log.titleCol'), t('gov.hub.department'), t('gov.log.people'), t('gov.log.state')",
    );
    has(gov('AttachmentsPage.tsx'), 'primary={[0, 1, 3, 5]}');
    has(
      bd('ProjectsPages.tsx'),
      "<Table primary={[0, 1, 2, 5, 6]} head={[t('bd.projects.number'), t('bd.projects.name'), t('bd.door.department'), t('bd.projects.responsible'), t('bd.projects.schedule'), t('bd.projects.progress'), t('bd.projects.state')]}>",
    );
    has(
      bd('TasksPage.tsx'),
      "<Table primary={[0, 1, 4, 5, 6]} head={[t('bd.tasks.number'), t('bd.tasks.title'), t('bd.tasks.source'), t('bd.door.department'), t('bd.tasks.assignee'), t('bd.tasks.due'), t('bd.tasks.status')]}>",
    );
    has(
      bd('insights.tsx'),
      "<Table primary={[0, 1, 2, 3, 4]} head={[t('bd.alerts.at'), t('bd.alerts.department'), t('bd.alerts.reason'), t('bd.alerts.period'), t('bd.alerts.message')]}>",
    );
    has(bd('insights.tsx'), "<Table primary={[0, 1, 2, 3, 4]} head={[t('bd.log.at')");
    has(bd('AnalysisPage.tsx'), "<Table primary={[0, 1, 2, 6, 7]} head={[t('bd.door.department')");
    has(bd('AnalysisPage.tsx'), "<Table primary={[0, 1, 2, 3, 4]} head={[t('gov.targets.number')");
  });

  it("BD's registers name theirs: the number, then the columns, then the state", () => {
    has(bd('RegisterPages.tsx'), '<Table primary={cfg.cardColumns}');
    for (const cfg of [PLANS, RISKS, RECOMMENDATIONS, GROWTH]) {
      const last = cfg.columns.length + 1;
      expect(cfg.cardColumns, cfg.name).toBeDefined();
      expect(cfg.cardColumns![0], cfg.name).toBe(0);
      expect(cfg.cardColumns, cfg.name).toContain(last); // the state stays on the card
      for (const i of cfg.cardColumns!) expect(i, cfg.name).toBeLessThanOrEqual(last);
      // No card keeps a details button for a single value (the review of 2026-12-23).
      expect(last + 1 - new Set(cfg.cardColumns).size, cfg.name).not.toBe(1);
    }
  });
});

describe('M8 — 44px targets outside the table cards', () => {
  it('the links the phone audit measured, and the others outside running text', () => {
    has(gov('LibraryPage.tsx'), 'className={`text-sm text-brand-700 hover:underline ${TAP}`}'); // «إدارة المرفقات»
    expect(count(gov('HubPages.tsx'), 'className={`text-brand-700 hover:underline ${TAP}`}')).toBe(2); // a department's two links
    expect(count(gov('StalePage.tsx'), '${TAP}`}')).toBe(2);
    has(
      gov('AttachmentsPage.tsx'),
      'className={`text-sm text-brand-700 hover:underline ${TAP}`} to={`${base}/attachments`}',
    ); // «رجوع»
    has(
      gov('NoticesPages.tsx'),
      'className={`mt-3 inline-block text-sm text-brand-700 hover:underline ${TAP}`}',
    );
    has(
      bd('insights.tsx'),
      'className={`inline-block text-sm text-emerald-700 hover:underline ${TAP}`} to="/bd/targets"',
    ); // «مستهدفات المؤشرات»
    has(bd('AnalysisPage.tsx'), 'className={`text-brand-700 hover:underline ${TAP}`} to="/bd/departments"');
    has(
      bd('DoorPages.tsx'),
      'className={`text-brand-700 hover:underline ${TAP}`} to={`/bd/employees?departmentId=',
    );
    has(
      bd('RegisterPages.tsx'),
      'className={`text-brand-700 hover:underline ${TAP}`} to={recordLink(type, String(id))',
    );
  });

  it("a record number that is a link, the file list's download and a plan activity's buttons", () => {
    has(gov('_ui.tsx'), '<Link to={to} className={`${cls} text-brand-700 hover:underline ${TAP}`}>');
    has(gov('_ui.tsx'), 'className="min-h-9 px-3 py-1 max-md:min-h-11"');
    // A 36px class on a button in a table card beats the card's 44px rule (utilities over components): raised on a phone.
    has(bd('registers.tsx'), 'className="min-h-9 px-2 py-1 max-md:min-h-11 max-md:px-3"');
    has(
      bd('registers.tsx'),
      'className="min-h-9 rounded border border-slate-300 px-2 text-sm max-md:min-h-11 max-md:w-full"',
    );
  });
});
