import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MKT_BUILTIN_METRICS, MKT_EXPENSE_STATE_AR, MKT_REPORTS, MKT_TICKET_STATE_AR, NOTIFICATION_TITLES_AR, NOTIFICATION_TYPES, NUMBER_PREFIXES, SETTING_DEFINITIONS } from '@eayni/shared';
import { webBadgeLabel } from '../../test/webLocale';

/**
 * MKT §15.2 hygiene «نظام إشعارات للطلبات والاعتمادات والمواعيد والمهام» [MKT §17 «نظام إشعارات واعتمادات»]: every
 * notification Marketing M1 relies on has a type in the registry, an Arabic title, a badge label in the web locale, and
 * at least one place in the API that emits it. A pure source check (no database), so a type renamed in one place only
 * fails here. The same file pins the lists the spec gives verbatim (KPIs of §4, fields of §12.1, reports of §5).
 */
const M1: [string, string][] = [
  ['marketing.plan.awaiting_approval', 'خطة بانتظار اعتماد الإدارة العليا [MKT §2.1]'],
  ['marketing.plan.decided', 'اعتماد الخطة أو إعادتها [MKT §2.1]'],
  ['marketing.project.assigned', 'إسناد مشروع [MKT §14]'],
  ['marketing.campaign.report_due', 'تقرير تحليلي مستحق خلال 7 أيام [MKT §2.6]'],
  ['marketing.campaign.report_overdue', 'تأخر التقرير التحليلي [MKT §2.6]'],
  ['marketing.target.changed', 'تعديل مستهدف [MKT §4]'],
  ['calendar.shared_event.created', 'ظهور المناسبة للأقسام المشاركة [MKT §9]'],
  ['calendar.shared_event.prep_due', 'تاريخ بدء التجهيز [MKT §9]'],
  ['meeting.reminder', 'إرسال إشعارات قبل موعد المناسبة [MKT §9]'],
  ['task.assigned', 'توجيه مهمة إلى موظف [MKT §11]'],
  ['task.due_soon', 'إشعار قبل موعد التسليم [MKT §11]'],
  ['task.overdue', 'إشعار عند التأخير [MKT §11]'],
  ['document.expiring', 'اقتراب انتهاء عقد تعاون [MKT §7.1]'],
  ['sales.marketing_notice', 'فعالية مبيعات تحتاج التسويق [SAL §9]'],
  // M2 [MKT §8.2, §10.2, §15.2]
  ['marketing.request.review', 'طلب موظف بانتظار مدير التسويق (DECISIONS §25 Q6)'],
  ['marketing.expense.awaiting_finance', 'إشعار إلى قسم المالية لمراجعة الطلب [MKT §8.2.2]'],
  ['marketing.expense.updated', 'ظهور حالة الطلب لقسم التسويق [MKT §8.2.4]'],
  ['marketing.procurement.incoming', 'رفع التذكرة إلى قسم المشتريات [MKT §10.2.1]'],
  ['marketing.procurement.awaiting_finance', 'تحويل عروض الأسعار إلى المالية [MKT §10.2.3]'],
  ['marketing.procurement.updated', 'إشعار المشتريات بالموافقة المالية [MKT §10.2.4]'],
  ['marketing.procurement.delivered', 'إشعار مقدم الطلب بإتمام التسليم [MKT §10.2.7]'],
];

const API_SRC = join(__dirname, '..', '..');
const WEB_LOCALE = join(API_SRC, '..', '..', 'web', 'src', 'locales', 'ar', 'common.json');
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(readFileSync(p, 'utf8'));
  }
  return out;
}

describe('Marketing M1 notifications and verbatim lists [MKT §4, §5, §12.1, §15.2]', () => {
  const code = sources(API_SRC).join('\n');
  const locale = JSON.parse(readFileSync(WEB_LOCALE, 'utf8')) as { notifications: { types: Record<string, unknown> }; mkt: Record<string, Record<string, string>> };

  it.each(M1)('%s — %s: registered, titled in Arabic, labelled in the web, emitted by the API', (type) => {
    expect(NOTIFICATION_TYPES as readonly string[]).toContain(type);
    expect(NOTIFICATION_TITLES_AR[type as (typeof NOTIFICATION_TYPES)[number]]).toMatch(/[؀-ۿ]/);
    expect(webBadgeLabel(locale.notifications.types, type), `web badge label for ${type}`).toMatch(/[؀-ۿ]/);
    expect(code.includes(`'${type}'`), `no API code emits ${type}`).toBe(true);
  });

  it('the ten KPIs of MKT §4 carry the spec names', () => {
    const kpi = MKT_BUILTIN_METRICS.filter((m) => m.kpi).map((m) => m.nameAr);
    for (const name of ['تكلفة اكتساب العميل (CAC)', 'التحميلات الجديدة', 'التحويل من تحميل إلى أول طلب', 'معدل التفاعل', 'العملاء المحتملون من الشركات', 'عدد المنشورات', 'عدد الصور', 'عدد الفيديوهات', 'عدد الريلز', 'نسبة الالتزام بخطة المحتوى'])
      expect(kpi, name).toContain(name);
    expect(MKT_BUILTIN_METRICS.find((m) => m.code === 'download_to_first_order')!.specTarget).toBe(3000); // «30% فأعلى»
    expect(MKT_BUILTIN_METRICS.find((m) => m.code === 'engagement_rate')!.specTarget).toBe(300); // «3% فأعلى»
  });

  it('the countable optional fields of MKT §12.1 are offered in the analysis form, in the spec order', () => {
    expect(MKT_BUILTIN_METRICS.filter((m) => m.analysis).map((m) => m.nameAr)).toEqual(['عدد المنشورات', 'عدد الصور', 'عدد الفيديوهات', 'عدد الريلز', 'عدد المشاهدات', 'عدد الإعجابات', 'عدد التعليقات', 'عدد المشاركات', 'عدد مرات الحفظ', 'عدد الزيارات', 'عدد الإضافات', 'عدد العملاء المحتملين', 'عدد العملاء من الترويج']);
  });

  it('the nine reports of MKT §5 are listed; the M1 ones are registered as export resources', () => {
    expect(MKT_REPORTS.map((r) => r.labelAr)).toEqual(['الخطة التسويقية السنوية', 'تقويم المحتوى الشهري', 'تقرير أداء شهري لكل حملة', 'تقرير أداء لكل منصة تسويقية', 'تقرير المصروفات والميزانية', 'تقرير التحميلات والعملاء الجدد والطلبات الناتجة عن الحملات', 'تقرير المحتوى المنشور حسب النوع والمنصة', 'تقرير مقارنة المستهدف بالنتائج الفعلية', 'تقرير العملاء المحتملين المحولين إلى قسم المبيعات']);
    for (const r of MKT_REPORTS.filter((x) => x.slice === 'M1' || x.slice === 'M2')) expect(code.includes(`'${r.resource}'`), r.resource).toBe(true);
  });

  it('the lists and labels the spec gives verbatim', () => {
    expect(SETTING_DEFINITIONS['marketing.platforms'].default).toEqual(['Instagram', 'X', 'TikTok', 'Snapchat']);
    // Operations joins by the owner's note «التقويم المشترك» (DECISIONS §52 هـ).
    expect(SETTING_DEFINITIONS['marketing.sharedCalendarDepartments'].default).toEqual(['marketing', 'sales', 'sustainability', 'ops']);
    expect(SETTING_DEFINITIONS['marketing.campaignReportDays'].default).toBe(7);
    expect(Object.values(locale.mkt.projectStates)).toEqual(['مخطط', 'قيد التنفيذ', 'متوقف', 'مكتمل', 'ملغي']);
    expect(Object.values(locale.mkt.segments)).toEqual(['الأسر والأفراد', 'المجمعات السكنية', 'المدارس والجامعات', 'المطاعم', 'الشركات والمصانع']);
    expect([NUMBER_PREFIXES.mktProject, NUMBER_PREFIXES.mktCampaign, NUMBER_PREFIXES.mktPlan]).toEqual(['MKP', 'CMP', 'MPL']);
    // MKT §8.2 «الحالات المقترحة» (+ «يحتاج استكمال بيانات», DECISIONS §25 Q3) and MKT §10.2 «الحالات», in the spec's words.
    expect(Object.values(locale.mkt.expenseStates)).toEqual(['جديد', 'بانتظار اعتماد المالية', 'يحتاج استكمال بيانات', 'معتمد', 'مرفوض', 'قيد الصرف', 'تم الصرف', 'ملغي']);
    expect(Object.values(locale.mkt.ticketStates)).toEqual(['جديد', 'قيد المراجعة', 'بانتظار اعتماد المالية', 'معتمد', 'قيد التنفيذ', 'قيد المعالجة', 'تم التسليم', 'مرفوض', 'ملغي']);
    expect(Object.values(MKT_EXPENSE_STATE_AR)).toEqual(Object.values(locale.mkt.expenseStates));
    expect(Object.values(MKT_TICKET_STATE_AR)).toEqual(Object.values(locale.mkt.ticketStates));
    expect([NUMBER_PREFIXES.financialRequest, NUMBER_PREFIXES.purchaseRequest]).toEqual(['FRQ', 'PRQ']);
  });
});
