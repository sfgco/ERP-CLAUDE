import { describe, expect, it } from 'vitest';
import { TARGET_SOURCES } from '@eayni/shared';
import { registerKpiDefinitions, registerKpiReader } from '../../core/kpi/registry';
import { MODULE_SOURCES, currentModuleValue, setModuleTarget } from '../../core/targets/modules';
import { Target } from '../../core/targets/model';
import { govApi as api, govSetup } from '../../test/govFixtures';

/**
 * GOV-a — Operations in the one target store [GOV §1.4, §1.5; DECISIONS §44 «GOV-a»]: «ops» is a source of measures beside
 * the six modules; its manager's targets are kept in the store, and Governance reads the actual through the reader
 * Operations registers (its measures come with OR6). The measure below is a test stand-in, not one of Operations'.
 */
const month = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 7);
const MEASURE = 'ops.test_only_count';

describe('GOV-a — Operations as a source of measures', () => {
  it('the store takes Operations’ cells; Governance reads their actual through Operations’ reader, and «لا يوجد مصدر» without one', async () => {
    expect(TARGET_SOURCES).toContain('ops');
    expect(MODULE_SOURCES).toContain('ops');
    const fx = await govSetup();
    registerKpiDefinitions([
      { code: MEASURE, nameAr: 'مقياس تشغيل تجريبي', unit: 'count', direction: 'higher', module: 'ops' },
    ]);

    // A cell written by Operations' own role, in Operations' department, with a version and a reason.
    const cell = {
      source: 'ops' as const,
      period: month,
      measure: MEASURE,
      unit: 'count' as const,
      direction: 'higher' as const,
    };
    const { target } = await setModuleTarget(
      cell,
      12,
      { userId: String(fx.u.rashed._id), name: 'راشد' },
      'مستهدف الشهر',
      { expectedVersion: null },
    );
    const stored = await Target.findById(target._id).lean();
    expect(stored).toMatchObject({ source: 'ops', measure: MEASURE, minValue: 12 });
    expect(String(stored?.departmentId)).toBe(String(fx.dept.ops._id));
    expect(await currentModuleValue(cell)).toBe(12);

    // OR6 registers Operations' reader at start: a code it does not compute has no actual yet, and nothing is computed.
    const before = await api(fx.t.ziad).get(`/governance/targets/${target._id}`);
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body).toMatchObject({ actual: null, status: 'no_data' });

    // Operations registers its month reader: the same target now shows the module's actual.
    registerKpiReader('ops', async (m) => ({ [MEASURE]: { actual: m === month ? 9 : null } }));
    const after = await api(fx.t.ziad).get(`/governance/targets/${target._id}`);
    expect(after.body).toMatchObject({ actual: 9, achievementBp: 7500 });
  });
});
