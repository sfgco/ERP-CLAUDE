import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APPROVED_ATTACHMENT_CATEGORIES, APPROVED_ATTACHMENT_CATEGORY_AR } from '@eayni/shared';
import ar from '../locales/ar/common.json';
import { visibleGroups, type NavContext } from '../shared/layout/portalNav';

/**
 * BD-r part 2 [DECISIONS §35 «BD-r part 2»]: «المرفقات الإدارية المعتمدة» in the Governance menu for whom the API says has
 * something to read, in BD's for BD and the executive; one page, opened on a category by its URL; every department on the
 * boards with «لا توجد مستهدفات». The API decides; the menu only follows its answer.
 */
const ctx = (meta: NavContext['meta'], department: string | null = 'sales'): NavContext => ({
  can: () => false,
  scope: () => undefined,
  hasRole: () => false,
  department,
  employee: true,
  team: false,
  teamInbox: 0,
  meta,
});
const items = (c: NavContext, code: string) =>
  visibleGroups(c)
    .find((g) => g.code === code)
    ?.items.map((i) => i.to) ?? [];
const gov = { member: false, manager: false, executive: false, reader: false, targetsReader: false };
const bd = { member: false, manager: false, executive: false, reader: false, door: false };
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('BD-r د — where «المرفقات الإدارية المعتمدة» is found', () => {
  it('an employee finds it in the Governance group once something is shared with their department, and only then', () => {
    expect(items(ctx({ governance: { ...gov, attachments: true } }), 'governance')).toEqual([
      '/governance/attachments',
    ]);
    expect(items(ctx({ governance: { ...gov, attachments: false } }), 'governance')).toEqual([]);
  });

  it('Business Development finds it in its own group', () => {
    expect(items(ctx({ bd: { ...bd, member: true, reader: true } }, 'business_development'), 'bd')).toContain(
      '/bd/attachments',
    );
    expect(items(ctx({ bd }), 'bd')).not.toContain('/bd/attachments');
  });

  it("one page from both menus, opening straight on a category; the reviewer's five categories and the policy's two, in Arabic", () => {
    const router = read('../router.tsx');
    for (const p of [
      "path: '/governance/attachments'",
      "path: '/governance/attachments/:id'",
      "path: '/bd/attachments'",
      "path: '/bd/attachments/:id'",
    ])
      expect(router).toContain(p);
    expect(read('../pages/governance/AttachmentsPage.tsx')).toContain("sp.get('category')");
    expect([...APPROVED_ATTACHMENT_CATEGORIES]).toEqual([
      'regulations',
      'policies',
      'bylaws',
      'financial_statements',
      'surveys',
      'procedures',
      'manuals',
    ]);
    const labels = ar.approvedAttachments.categories as Record<string, string>;
    for (const c of APPROVED_ATTACHMENT_CATEGORIES)
      expect(labels[c], c).toBe(APPROVED_ATTACHMENT_CATEGORY_AR[c]);
    expect(Object.values(labels)).toEqual([
      'اللوائح',
      'السياسات',
      'اللائحة الأساسية للجمعية',
      'القوائم المالية',
      'الاستبيانات',
      'الإجراءات',
      'الأدلة',
    ]);
  });
});

describe('BD-r هـ — «لا توجد مستهدفات» on the boards and the analysis', () => {
  it('the label is written once per screen and both boards draw the departments table', () => {
    expect(ar.gov.dash.noTargets).toBe('لا توجد مستهدفات');
    expect(ar.bd.analysis.noTargets).toBe('لا توجد مستهدفات');
    expect(read('../pages/governance/HomePage.tsx')).toContain('<DepartmentsAchievement');
    expect(read('../pages/bd/HomePage.tsx')).toContain('<DepartmentsAchievement');
    expect(read('../pages/bd/AnalysisPage.tsx')).toContain("t('bd.analysis.noTargets')");
  });
});
