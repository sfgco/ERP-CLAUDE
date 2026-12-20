import { describe, expect, it } from 'vitest';
import { riyadhDate } from '../../core/dates/businessDays';
import { Department } from '../../core/org/model';
import { makeDepartment } from '../../test/helpers';
import { bdApi as api, bdSetup, type BdFx } from '../../test/bdFixtures';
import { achievementByDepartment } from '../governance/dashboards.service';

/**
 * BD-r هـ — the reviewer's note of 2026-12-20 [BD §1.2, §1.7; GOV §1.2; DECISIONS §35 «BD-r part 2»]: on BD's «التحليل
 * والتقارير» and on the performance boards (Governance's «لوحة متابعة الأداء» and BD's «لوحة الأداء»), Business Development
 * and Governance see every department of the organisation with its achievement; a department with no target in the period
 * appears with «لا توجد مستهدفات» (`noTargets`) instead of being hidden. The readers of each board stay as they were.
 * Invented data only.
 */
const year = Number(riyadhDate(new Date()).slice(0, 4));
const month = riyadhDate(new Date()).slice(0, 7);
const target = (fx: BdFx, extra: Record<string, unknown> = {}) => ({
  year,
  periodKind: 'monthly',
  period: month,
  departmentId: String(fx.dept.sales._id),
  measure: 'finance.revenue',
  minValue: 1_000_000,
  maxValue: 1_500_000,
  ...extra,
});
type Dept = {
  departmentId: string;
  departmentNameAr: string;
  targets: number;
  noTargets: boolean;
  achievementBp: number | null;
};
const byName = (rows: Dept[]) => Object.fromEntries(rows.map((d) => [d.departmentNameAr, d]));

async function withTargets() {
  const fx = await bdSetup();
  // A department switched off in the org chart is not one of the association's departments any more.
  const old = await makeDepartment('old_unit', 'وحدة سابقة');
  await Department.updateOne({ _id: old._id }, { $set: { active: false } });
  expect((await api(fx.t.raghad).post('/bd/targets', target(fx))).status).toBe(201);
  return fx;
}
const EVERY = ['التشغيل', 'الحوكمة والرقابة', 'المالية', 'المبيعات', 'تطوير الأعمال'];

describe('BD-r هـ — every department with its achievement; «لا توجد مستهدفات» rather than hidden', () => {
  it('«التحليل والتقارير»: every active department is listed; Sales with its target, the others marked as having none', async () => {
    const fx = await withTargets();
    const a = (await api(fx.t.nawaf).get(`/bd/analysis?period=${month}`)).body;
    expect(a.departments.map((d: Dept) => d.departmentNameAr).sort()).toEqual([...EVERY].sort());
    const d = byName(a.departments);
    expect(d['المبيعات']).toMatchObject({ targets: 1, noTargets: false });
    for (const n of ['التشغيل', 'الحوكمة والرقابة', 'المالية', 'تطوير الأعمال'])
      expect(d[n], n).toMatchObject({ targets: 0, noTargets: true, achievementBp: null });
    expect(d['وحدة سابقة']).toBeUndefined();
    // One department asked: present even with no target.
    const ops = (await api(fx.t.nawaf).get(`/bd/analysis?period=${month}&departmentId=${fx.dept.ops._id}`))
      .body;
    expect(ops.departments).toEqual([
      expect.objectContaining({ departmentNameAr: 'التشغيل', noTargets: true, targets: 0 }),
    ]);
    expect(ops.targets).toEqual([]);
  });

  it('«لوحة الأداء» of BD and «لوحة متابعة الأداء» of Governance list the same departments with the same marker', async () => {
    const fx = await withTargets();
    const bd = (await api(fx.t.raghad).get(`/bd/dashboard?period=${month}`)).body;
    const gov = (await api(fx.t.ziad).get(`/governance/dashboard?period=${month}`)).body;
    for (const [who, board] of [
      ['bd', bd],
      ['governance', gov],
    ] as const) {
      expect(board.departments.map((d: Dept) => d.departmentNameAr).sort(), who).toEqual([...EVERY].sort());
      const d = byName(board.departments);
      expect(d['المبيعات'], who).toMatchObject({ targets: 1, noTargets: false });
      expect(d['المالية'], who).toMatchObject({ targets: 0, noTargets: true });
    }
    // The executive reads both boards; the numbers are the same.
    const exec = (await api(fx.t.ceo).get(`/governance/dashboard?period=${month}`)).body;
    expect(exec.departments).toEqual(gov.departments);
  });

  it('the readers stay as they were: a department manager and an employee are still refused the boards and the analysis', async () => {
    const fx = await withTargets();
    for (const who of ['sultan', 'reem', 'hessa', 'admin'] as const) {
      expect((await api(fx.t[who]).get(`/bd/analysis?period=${month}`)).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/bd/dashboard?period=${month}`)).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/governance/dashboard?period=${month}`)).status, who).toBe(403);
    }
    // Governance's member reads Governance's board, not BD's; BD's member the other way round.
    expect((await api(fx.t.ziad).get('/bd/analysis')).status).toBe(403);
    expect((await api(fx.t.raghad).get('/governance/dashboard')).status).toBe(403);
    // The Sales manager still reads his own department's targets only (answer a).
    const mine = (await api(fx.t.sultan).get(`/governance/targets?period=${month}`)).body;
    expect(
      mine.items.every((t: { departmentId: string }) => t.departmentId === String(fx.dept.sales._id)),
    ).toBe(true);
  });
});

describe('BD-r هـ — achievementByDepartment', () => {
  it('counts each status, averages the achievement of the targets with an actual, adds the money gap and marks a department without targets', () => {
    const depts = [
      { _id: 'a'.repeat(24), code: 'sales', nameAr: 'المبيعات' },
      { _id: 'b'.repeat(24), code: 'ops', nameAr: 'التشغيل' },
    ];
    const rows = [
      {
        departmentId: 'a'.repeat(24),
        departmentCode: 'sales',
        departmentNameAr: 'المبيعات',
        status: 'below',
        achievementBp: 5000,
        gap: 50_000,
        unit: 'halalas',
      },
      {
        departmentId: 'a'.repeat(24),
        departmentCode: 'sales',
        departmentNameAr: 'المبيعات',
        status: 'exceeded',
        achievementBp: 12_000,
        gap: null,
        unit: 'halalas',
      },
      {
        departmentId: 'a'.repeat(24),
        departmentCode: 'sales',
        departmentNameAr: 'المبيعات',
        status: 'no_source',
        achievementBp: null,
        gap: null,
        unit: 'count',
      },
      // A module's own target whose department has no id yet is matched by its code.
      {
        departmentId: null,
        departmentCode: 'ops',
        departmentNameAr: 'التشغيل',
        status: 'achieved',
        achievementBp: 10_000,
        gap: 0,
        unit: 'count',
      },
      // A target of a department outside the active org chart is still counted, under its own name, after them.
      {
        departmentId: null,
        departmentCode: 'gone',
        departmentNameAr: 'gone',
        status: 'no_data',
        achievementBp: null,
        gap: null,
        unit: 'count',
      },
    ];
    const out = achievementByDepartment(rows, depts);
    expect(out.map((d) => d.departmentNameAr)).toEqual(['التشغيل', 'المبيعات', 'gone']);
    expect(out[1]).toMatchObject({
      targets: 3,
      below: 1,
      exceeded: 1,
      noActual: 1,
      achievementBp: 8500,
      moneyGap: 50_000,
      noTargets: false,
    });
    expect(out[0]).toMatchObject({ targets: 1, achieved: 1, achievementBp: 10_000, noTargets: false });
    expect(
      achievementByDepartment([], depts).every(
        (d) => d.noTargets && d.targets === 0 && d.achievementBp === null,
      ),
    ).toBe(true);
  });
});
