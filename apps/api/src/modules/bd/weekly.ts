import type { KpiDayRange } from '@eayni/shared';
import { dayRangeBounds } from '../../core/kpi/compare';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { bdKpisBetween } from './kpi';
import { BdGrowth, BdImprovement, BdProject, BdRecommendation, BdRisk } from './model';

/**
 * «الملخص الأسبوعي» of Business Development [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30, «I9 built — part 3b»]: BD's own work.
 * - The eight KPIs of «مؤشرات الأداء» [BD §6] over the week, by the page's own functions, with BD_KPIS' directions (Q20);
 *   «نسبة تحسن أداء الإدارات» is read against a whole period's targets (Q35) and is left out.
 * - The records BD opened or moved in the week: development projects started and completed, development and growth
 *   opportunities recorded, growth opportunities handed to their owners, recommendations and risks recorded — counts on
 *   BD's own registers, grey (no KPI reports them).
 * Not read here: the other departments' figures of the board (each is in its own department's summary), the targets by
 * department (a target has a month, a quarter or a year, never a week), Legal's anything (DECISIONS §33 d), and any name.
 */
export async function weeklyFigures(days: KpiDayRange): Promise<SummaryFigureInput[]> {
  const { from, to } = dayRangeBounds(days);
  const during = { $gte: from, $lt: to };
  const live = { deletedAt: null };
  const [
    kpis,
    projectsNew,
    projectsCompleted,
    improvementsNew,
    growthNew,
    growthHandedOver,
    recommendationsNew,
    risksNew,
  ] = await Promise.all([
    bdKpisBetween(days),
    BdProject.countDocuments({ ...live, createdAt: during }),
    BdProject.countDocuments({ ...live, state: 'completed', completedAt: during }),
    BdImprovement.countDocuments({ ...live, createdAt: during }),
    BdGrowth.countDocuments({ ...live, createdAt: during }),
    BdGrowth.countDocuments({ ...live, 'handover.at': during }),
    BdRecommendation.countDocuments({ ...live, createdAt: during }),
    BdRisk.countDocuments({ ...live, createdAt: during }),
  ]);
  const period = encodeURIComponent(days.to.slice(0, 7));
  const count = (key: string, labelAr: string, value: number, link: string): SummaryFigureInput => ({
    key,
    labelAr,
    unit: 'count',
    value,
    link,
  });
  return [
    ...kpis.map((k) => ({
      key: k.code,
      labelAr: k.nameAr,
      unit: k.unit,
      value: k.actual,
      direction: k.direction,
      link: `/bd/kpi?period=${period}`,
    })),
    count('projectsNew', 'المشاريع التطويرية الجديدة', projectsNew, '/bd/projects'),
    count(
      'projectsCompleted',
      'المشاريع التطويرية المكتملة',
      projectsCompleted,
      '/bd/projects?state=completed',
    ),
    count('improvementsNew', 'فرص التطوير المسجلة', improvementsNew, '/bd/improvements'),
    count('growthNew', 'فرص النمو المسجلة', growthNew, '/bd/growth'),
    count(
      'growthHandedOver',
      'فرص النمو المسلّمة لأصحابها',
      growthHandedOver,
      '/bd/growth?state=handed_over',
    ),
    count('recommendationsNew', 'التوصيات المسجلة', recommendationsNew, '/bd/recommendations'),
    count('risksNew', 'المخاطر والتحديات المسجلة', risksNew, '/bd/risks'),
  ];
}
