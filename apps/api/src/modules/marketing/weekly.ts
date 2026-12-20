import { MKT_BUILTIN_METRICS, type KpiDayRange, type WeeklyFigureUnit } from '@eayni/shared';
import { dayRangeBounds } from '../../core/kpi/compare';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { builtinCardLink, campaignsExecutedBetween, publishedContentCounts } from './analysis.service';
import { leadsToSalesBetween } from './growth.service';
import { paidSpend } from './requests.service';

/**
 * «الملخص الأسبوعي» of Marketing [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30, «I9 built — part 3b»]. Marketing's cards are
 * monthly cells [MKT §12.2], and a typed or imported number has no day, so only the figures with a week of their own are
 * read — each through the function its card uses, over the week's Riyadh days, for the whole department:
 * - the campaigns running in the week («عدد الحملات المنفذة»);
 * - the pieces published through the system («عدد المنشورات», «الصور», «الفيديوهات», «الريلز» — the cards' source «محسوب»);
 * - the leads referred to Sales («العملاء المحتملون من الشركات», of «مؤشرات الأداء»);
 * - what Finance paid on Marketing's expenses («المصروفات التسويقية», Finance's figure — golden rule 5).
 * The whole-month figures (views, interactions, downloads, orders, the rates, the plans' adherence, CAC) are left out of
 * the weekly comparison. Names, units and directions are the built-in metrics' (Q20); each line opens its card's list for
 * the month the week ends in.
 */
const WEEKLY_CODES = [
  'campaigns_executed',
  'posts',
  'photos',
  'videos',
  'reels',
  'b2b_leads',
  'spend',
] as const;
type WeeklyCode = (typeof WEEKLY_CODES)[number];

export async function weeklyFigures(days: KpiDayRange): Promise<SummaryFigureInput[]> {
  const { from, to } = dayRangeBounds(days);
  const department = { projectIds: null };
  const [content, campaigns, leads, spend] = await Promise.all([
    publishedContentCounts(from, to),
    campaignsExecutedBetween(days.from, days.to, department),
    leadsToSalesBetween(from, to, department),
    paidSpend(from, to, department),
  ]);
  const values: Record<WeeklyCode, number> = {
    campaigns_executed: campaigns,
    posts: content.posts ?? 0,
    photos: content.photos ?? 0,
    videos: content.videos ?? 0,
    reels: content.reels ?? 0,
    b2b_leads: leads,
    spend,
  };
  const month = days.to.slice(0, 7);
  return WEEKLY_CODES.map((code) => {
    const m = MKT_BUILTIN_METRICS.find((x) => x.code === code)!;
    return {
      key: code,
      labelAr: m.nameAr,
      unit: m.unit as WeeklyFigureUnit,
      value: values[code],
      direction: m.direction,
      link: builtinCardLink(code, month),
    };
  });
}
