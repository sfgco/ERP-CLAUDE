import { SUS_KPIS, type KpiDayRange, type SusKpiCode } from '@eayni/shared';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { initiativeRevenue } from '../finance/reads';
import { summarize } from './weights.service';
import {
  awarenessInitiativesBetween,
  communityEventsBetween,
  communityPartnershipsBetween,
} from './monthlyReport';
import { grantsValueBetween } from './grants.service';

/**
 * «الملخص الأسبوعي» of Sustainability [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30, «I9 built — part 3b»]. The KPI cards are kept
 * per whole month, quarter or year [SUS §3] and compared once the period is complete (I4), so only the KPIs whose figure
 * has a day of its own are read for the week — each through the function its card uses, over the week's Riyadh days:
 * - the kilograms received from the department's own sources («المواد المحولة عن المرادم», the one weights store,
 *   Operations' function — the card shows them in tons);
 * - the initiatives closed «تم الإنجاز» («التوعية والمبادرات», whose card says «المبادرات المنجزة في الشهر»);
 * - the shared-calendar events the department is responsible for («الفعاليات المجتمعية»);
 * - the agreements and MoUs signed («الشراكات المجتمعية»);
 * - Finance's register for initiatives («إيرادات المبادرات», Finance's figure — golden rule 5);
 * - the grants accepted («قيمة المنح والدعم المستقطب», by the award letter's date).
 * Left out: the avoided emissions (an impact factor is in force per month), the active partnerships (a count «الآن») and
 * the awareness beneficiaries (typed per quarter). The directions are SUS_KPIS' (Q20).
 */
const kpi = (code: SusKpiCode) => SUS_KPIS.find((k) => k.code === code)!;

export async function weeklyFigures(days: KpiDayRange): Promise<SummaryFigureInput[]> {
  const { from, to } = days;
  const [weights, initiatives, events, partnerships, revenue, grants] = await Promise.all([
    summarize({ from, to, groupBy: 'material' }),
    awarenessInitiativesBetween(from, to),
    communityEventsBetween(from, to),
    communityPartnershipsBetween(from, to),
    initiativeRevenue(from, to),
    grantsValueBetween(from, to),
  ]);
  const month = to.slice(0, 7);
  const row = (
    code: SusKpiCode,
    key: string,
    labelAr: string,
    value: number,
    link: string,
  ): SummaryFigureInput => ({
    key,
    labelAr,
    unit: kpi(code).unit,
    value,
    direction: kpi(code).direction,
    link,
  });
  return [
    row(
      'sus.tons_diverted',
      'weightsKg',
      'المواد المحولة عن المرادم',
      weights.totalKg,
      `/sustainability/reports?from=${from}&to=${to}&groupBy=material`,
    ),
    row(
      'sus.awareness_initiatives',
      'initiativesDone',
      'المبادرات المنجزة',
      initiatives,
      `/sustainability/monthly-report?period=${month}`,
    ),
    row('sus.community_events', 'communityEvents', 'الفعاليات المجتمعية', events, '/calendar/shared'),
    row(
      'sus.community_partnerships',
      'agreementsSigned',
      'الشراكات المجتمعية',
      partnerships,
      `/sustainability/monthly-report?period=${month}`,
    ),
    row(
      'sus.initiative_revenue',
      'initiativeRevenue',
      'إيرادات المبادرات',
      revenue.totalHalalas,
      `/sustainability/revenue?period=${month}`,
    ),
    row(
      'sus.grants_value',
      'grantsAccepted',
      'قيمة المنح والدعم المستقطب',
      grants,
      `/sustainability/grants?state=accepted&year=${to.slice(0, 4)}`,
    ),
  ];
}
