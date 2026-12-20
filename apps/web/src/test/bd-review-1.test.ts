import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { groupByDepartment, type Assignee } from '@/pages/tasks/_data';
import {
  departmentNames,
  sharedEventsPath,
  sharedItemDepartmentIds,
} from '@/pages/calendar/sharedDepartments';

/**
 * BD-r part 1, web side [DECISIONS §35 BD-r (a)–(c)]: the board's people across the organisation for Business
 * Development and Governance and Oversight, «القسم» in «التقويم المشترك», and «مساحة التعاون». The API decides who is
 * listed and what is read; these check that the screens ask it and show its answer. Names are invented.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const locale = JSON.parse(read('../locales/ar/common.json')) as {
  nav: Record<string, unknown> & { portal: Record<string, string> };
  discussions: Record<string, string>;
  tasks: Record<string, string>;
  calendar: Record<string, string>;
};

const person = (id: string, departmentId?: string): Assignee => ({
  _id: `e-${id}`,
  userId: `u-${id}`,
  fullNameAr: id,
  employeeNumber: id,
  departmentId: departmentId as string,
  directReport: false,
  status: 'active',
  openTasks: 0,
  lateTasks: 0,
});

describe('BD-r (a) — the board’s people', () => {
  it('an organisation-wide list is grouped by department, in Arabic order, those without a known department last', () => {
    const groups = groupByDepartment(
      [person('ريم', 'd-sales'), person('راشد', 'd-ops'), person('ماجد', 'd-sales'), person('بلا', 'd-gone')],
      [
        { _id: 'd-sales', nameAr: 'المبيعات' },
        { _id: 'd-ops', nameAr: 'التشغيل' },
      ],
    );
    expect(groups.map((g) => g.nameAr)).toEqual(['التشغيل', 'المبيعات', '']);
    expect(groups[1].people.map((p) => p.fullNameAr)).toEqual(['ريم', 'ماجد']);
    expect(groups[2].people.map((p) => p.fullNameAr)).toEqual(['بلا']);
  });

  it('the board, «إسناد مهمة» and «إعادة الإسناد» list whom the API answers, grouped when it is the organisation', () => {
    const data = read('../pages/tasks/_data.ts');
    expect(data).toContain("get<{ items: Assignee[]; scope: string }>('/hr/team/assignees')");
    const board = read('../pages/tasks/BoardPage.tsx');
    expect(board).toContain("const wide = assignees.data?.scope === 'organization';");
    expect(board).toContain('groupByDepartment(people, departments.data?.items)');
    expect(board).toContain(
      '{wide && <p className="-mt-1 mb-3 text-xs text-slate-500">{t(\'tasks.organizationWideHint\')}</p>}',
    );
    // The workload stays the department's own team.
    expect(board).toContain('{(team.data?.items ?? [])');
    const dialog = read('../pages/tasks/AssignTaskDialog.tsx');
    expect(dialog).toContain('const team = useAssignees(open);');
    expect(dialog).toContain("wide ? 'tasks.assigneeHintOrganization' : 'tasks.assigneeHint'");
    const task = read('../pages/tasks/TaskDialog.tsx');
    expect(task).toContain('const team = useAssignees(managerScope && !!id);');
    expect(task).toContain("team.data?.scope === 'organization'");
  });

  it('every new label is in the ar locale', () => {
    for (const key of ['assigneeHintOrganization', 'noDepartment', 'organizationWideHint'])
      expect(typeof locale.tasks[key], key).toBe('string');
    expect(locale.tasks.organizationWideHint).toContain('كل موظفي المنشأة النشطين');
  });
});

describe('BD-r (b) — «القسم» in «التقويم المشترك»', () => {
  it('an item’s departments: MKT §9’s, the rules’ and the module’s, once each, named from the org structure', () => {
    expect(sharedItemDepartmentIds({ departmentIds: ['a', 'b'], ruleDepartmentIds: ['b', 'c'] })).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(sharedItemDepartmentIds({})).toEqual([]);
    const list = [
      { _id: 'a', nameAr: 'التسويق' },
      { _id: 'c', nameAr: 'المشتريات' },
    ];
    expect(departmentNames(['c', 'a', 'x'], list)).toEqual(['التسويق', 'المشتريات']);
    expect(departmentNames(['a'], undefined)).toEqual([]);
  });

  it('the filter goes to the server as `departmentId`, only when one is chosen', () => {
    const from = new Date('2026-12-01T00:00:00.000Z');
    const to = new Date('2026-12-31T00:00:00.000Z');
    const all = new URL(sharedEventsPath(from, to), 'http://x');
    expect(all.pathname).toBe('/calendar/events');
    expect(all.searchParams.get('shared')).toBe('true');
    expect(all.searchParams.get('from')).toBe(from.toISOString());
    expect(all.searchParams.has('departmentId')).toBe(false);
    const one = new URL(sharedEventsPath(from, to, '0123456789abcdef01234567'), 'http://x');
    expect(one.searchParams.get('departmentId')).toBe('0123456789abcdef01234567');
    const page = read('../pages/marketing/SharedCalendarPage.tsx');
    expect(page).toContain('sharedEventsPath(from, to, department)');
    expect(page).toContain("aria-label={t('calendar.departmentFilter')}");
    expect(page).toContain("subtitle={`${cal.title} · ${chosen ?? t('calendar.allDepartments')}`}");
    expect(locale.calendar.departmentFilter).toBe('القسم');
    expect(locale.calendar.allDepartments).toBe('كل الأقسام');
  });
});

describe('BD-r (c) — «مساحة التعاون»', () => {
  it('the menu, the old menu label and the page title say «مساحة التعاون»; nothing says «النقاشات (مساحة التعاون)» any more', () => {
    expect(locale.nav.portal.discussions).toBe('مساحة التعاون');
    expect(locale.nav.discussions).toBe('مساحة التعاون');
    expect(locale.discussions.title).toBe('مساحة التعاون');
    expect(read('../locales/ar/common.json')).not.toContain('النقاشات (مساحة التعاون)');
    // The route stays.
    expect(read('../shared/layout/portalNav.ts')).toContain("to: '/discussions',");
  });
});
