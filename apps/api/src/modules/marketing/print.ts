import { MKT_PLAN_ITEM_STATUS_AR, type MktPlanItemStatus } from '@eayni/shared';
import { printDate, printDateTime, printDocument, registerPrintable } from '../../core/print/service';
import { getPlan } from './plans.service';

/**
 * «الخطة السنوية / التقويم الشهري للمحتوى» as a PDF [MKT §2; DECISIONS §25, §52 ط]: the plan submitted to and approved by
 * the top management, with its items — read through `getPlan` (`marketing.plans` view and the plan's own rules). A plan
 * not approved, or replaced by a newer version, says so at the top.
 */
registerPrintable({
  kind: 'marketing.plan',
  resource: 'marketing.plans',
  permission: { resource: 'marketing.plans', action: 'view' },
  async build(req, id) {
    const p = await getPlan(req, id);
    const ribbon = !p.current
      ? `${p.stateAr} — استُبدلت بنسخة أحدث`
      : p.state === 'approved'
        ? null
        : p.stateAr;
    const html = await printDocument(req, {
      title: p.kindAr || 'خطة التسويق',
      code: p.number,
      ribbon,
      pairs: [
        ['العنوان', p.title],
        ['السنة', p.year],
        ['الشهر', p.month],
        ['النسخة', p.version > 1 ? p.version : null],
        ['أعدّها', p.authorName],
        ['تاريخ الرفع', printDateTime(p.submittedAt)],
        ['قرار الإدارة', p.decidedByName],
        ['تاريخ القرار', printDate(p.decidedAt)],
        ['سبب القرار', p.decisionReason],
        ['الحالة', p.stateAr],
      ],
      sections: [
        {
          title: 'البنود',
          table: {
            head: [
              '#',
              'التاريخ',
              'البند',
              'المنصة',
              'نوع المحتوى',
              'المشروع',
              'الحملة',
              'المسؤول',
              'الحالة',
            ],
            rows: p.items.map((x, i) => [
              i + 1,
              printDate(x.date),
              x.title,
              x.platform,
              x.contentTypeAr,
              x.projectName,
              x.campaignName,
              x.ownerName,
              x.overdue
                ? `${MKT_PLAN_ITEM_STATUS_AR[x.status as MktPlanItemStatus] ?? x.status} (متأخر)`
                : (MKT_PLAN_ITEM_STATUS_AR[x.status as MktPlanItemStatus] ?? x.status),
            ]),
          },
          empty: 'لا توجد بنود',
        },
      ],
      signatures: ['مدير التسويق', 'الإدارة العليا'],
    });
    return { html, resourceId: p._id };
  },
});
