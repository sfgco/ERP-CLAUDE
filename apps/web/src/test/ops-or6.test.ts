import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  OPS_APP_COUNT_SOURCES,
  OPS_MONTHLY_NOTE_SECTIONS,
  OPS_MONTHLY_SALES_ROWS,
  SETTING_DEFINITIONS,
} from '@eayni/shared';
import ar from '../locales/ar/common.json';
import { OPS_SETTING_KIND } from '../pages/ops/settingKinds';

/**
 * OR6, web side [OPS §5, §6; DECISIONS §44 N5]: «التقرير الشهري» in the Operations menu for whoever reads Operations'
 * reports, its route behind `ops.reports:view`, the template's headings and columns in the Arabic locale, and the two
 * settings of the report edited in «إعدادات التشغيل والفرق».
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
type Tree = Record<string, unknown>;
const at = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), ar as unknown);

describe('OR6 — «التقرير الشهري»', () => {
  it('is an entry of the Operations menu and a route behind the report right', () => {
    const nav = read('../shared/layout/portalNav.ts');
    expect(nav).toMatch(
      /to: '\/ops\/monthly-report',\s*label: 'nav\.opsMonthlyReport',\s*icon: FileBarChart,\s*show: \(c\) => c\.can\('ops\.reports', 'view'\)/,
    );
    expect(at('nav.opsMonthlyReport')).toBe('التقرير الشهري');
    expect(read('../router.tsx')).toMatch(
      /resource="ops\.reports" action="view" \/>,\s*children: \[\{ path: '\/ops\/monthly-report'/,
    );
  });

  it('names the template’s sections and columns in its words', () => {
    expect(at('ops.monthly.sections')).toEqual({
      satisfaction: 'رضاء العملاء',
      onTime: 'تنفيذ الطلبات في الوقت',
      sales: 'مبيعات السكراب والورق',
    });
    expect(at('ops.monthly.satisfaction.reviews')).toBe('إجمالي مراجعات العملاء');
    expect(at('ops.monthly.satisfaction.repeatedRate')).toBe('نسبة تكرار المراجعات السلبية');
    for (const [k, v] of Object.entries({
      total: 'إجمالي الطلبات',
      onTime: 'الطلبات المنفذة في الوقت',
      onTimeRate: 'نسبة الالتزام بالوقت',
      errors: 'عدد الأخطاء التشغيلية',
      errorRate: 'معدل الأخطاء',
    }))
      expect(at(`ops.monthly.blocks.${k}`), k).toBe(v);
    expect(at('ops.monthly.sales.unplaced')).toBe('غير محددة');
    expect(at('ops.monthly.sales.evidence')).toBe('موقع الشاهد');
    expect(at('ops.monthly.sales.bought')).toContain('وزن السكراب المشترى');
    for (const s of OPS_APP_COUNT_SOURCES) expect(at(`ops.monthly.sources.${s}`), s).toBeTruthy();
    for (const s of OPS_MONTHLY_NOTE_SECTIONS) expect(at(`ops.monthly.sections.${s}`), s).toBeTruthy();
    for (const r of OPS_MONTHLY_SALES_ROWS) expect(at(`ops.monthly.sales.${r}`), r).toBeTruthy();
    for (const e of ['visit_not_done', 'late', 'rejected', 'complaint'])
      expect(at(`ops.monthly.errors.${e}`), e).toBeTruthy();
    for (const f of ['yes', 'no', 'pending', 'unknown']) expect(at(`ops.monthly.facts.${f}`), f).toBeTruthy();
  });

  it('edits the areas and the paper items as their own kinds; the areas ship with the template’s eight, nothing under them', () => {
    expect(OPS_SETTING_KIND['ops.reportAreas']).toBe('areas');
    expect(OPS_SETTING_KIND['ops.reportPaperItems']).toBe('itemList');
    const areas = SETTING_DEFINITIONS['ops.reportAreas'].default;
    expect(areas.map((a) => a.nameAr)).toEqual([
      'الأحساء',
      'المدينة وينبع',
      'القصيم',
      'مكة وجدة',
      'الرياض',
      'الخبر',
      'الدمام',
      'الجنوب',
    ]);
    expect(areas.every((a) => a.active && (a.cities ?? []).length === 0)).toBe(true);
    expect(SETTING_DEFINITIONS['ops.reportPaperItems'].default).toEqual([]);
    expect(read('../pages/ops/SettingsPage.tsx')).toContain("opsSettingKind(row.key) === 'areas'");
  });
});
