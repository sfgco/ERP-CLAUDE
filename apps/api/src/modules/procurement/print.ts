import { notFound } from '../../core/http/errors';
import {
  printDate,
  printDateTime,
  printDocument,
  printSar,
  registerPrintable,
} from '../../core/print/service';
import { getQuotes } from './quotes.service';
import { getRequest } from './requests.service';

/**
 * Procurement's documents as PDF [PRC §2–§4; DECISIONS §31, §50 FLW-4, §52 ط], each read through its module's own read
 * function, so it opens for the readers of its page and shows what they see there:
 * - «طلب الشراء» (PRC §2) — the department's side and Procurement, with the comparison of quotes the department reads
 *   (PRC §4, §9) and Finance's decision;
 * - «مقارنة عروض الأسعار والتوصية» (PRC §3) — Procurement's file of any source (a purchase request, a Sales request, a
 *   Marketing ticket), as its «العروض» tab shows it. The id is `<sourceType>:<sourceId>`.
 */
const yes = (b: boolean) => (b ? 'نعم' : '');

registerPrintable({
  kind: 'procurement.request',
  resource: 'procurement.requests',
  async build(req, id) {
    const d = await getRequest(req, id);
    // A draft, a rejected or a cancelled request says so at the top and has no Procurement line [PRC §4].
    const notFinal = ['draft', 'rejected', 'cancelled'].includes(d.state);
    const html = await printDocument(req, {
      title: 'طلب شراء',
      code: d.number,
      ribbon: notFinal ? d.stateAr : null,
      pairs: [
        ['القسم', d.departmentAr],
        ['مقدم الطلب', d.requesterName],
        ['تاريخ الإرسال', printDateTime(d.sentAt)],
        ['نوع الطلب', d.typeAr],
        ['الخدمة', d.salesServiceAr],
        ['تاريخ الاحتياج', printDate(d.neededBy)],
        ['الأولوية', d.priorityAr],
        ['الميزانية التقديرية', printSar(d.estimatedBudgetHalalas)],
        [
          'المشروع',
          d.projectRef ? [d.projectRef.typeAr, d.projectRef.label].filter(Boolean).join(' — ') : null,
        ],
        ['الحالة', d.stateAr],
      ],
      sections: [
        {
          title: 'البنود',
          table: {
            head: ['#', 'الوصف', 'الكمية', 'الوحدة', 'المواصفات'],
            rows: d.items.map((x, i) => [i + 1, x.description, x.quantity, x.unit, x.specifications]),
          },
        },
        { title: 'ملاحظات', text: d.notes },
        {
          title: 'مقارنة عروض الأسعار',
          table: {
            head: ['#', 'المورد', 'الإجمالي', 'مدة التوريد (يوم)', 'صلاحية العرض', 'الموصى به', 'المعتمد'],
            rows: d.comparison.map((q, i) => [
              i + 1,
              q.supplierName,
              printSar(q.totalHalalas),
              q.deliveryDays,
              printDate(q.validUntil),
              yes(q.recommended),
              yes(q.approved),
            ]),
          },
        },
        d.finance
          ? {
              title: 'قرار المالية',
              pairs: [
                ['تاريخ الإرسال للمالية', printDateTime(d.finance.sentAt)],
                ['المورد', d.finance.supplierName],
                ['المبلغ المعتمد', printSar(d.finance.approvedHalalas)],
                ['قرره', d.finance.decidedByName],
                ['تاريخ القرار', printDateTime(d.finance.decidedAt)],
                ['سبب الرفض', d.finance.rejectionReason],
              ],
            }
          : { title: 'قرار المالية' },
      ],
      signatures: notFinal ? ['مدير القسم'] : ['مدير القسم', 'المشتريات'],
    });
    return { html, resourceId: d._id };
  },
});

registerPrintable({
  kind: 'procurement.quotes',
  resource: 'procurement.quotes',
  async build(req, id) {
    const [sourceType, sourceId] = id.split(':');
    if (!sourceType || !sourceId) throw notFound('الطلب غير موجود');
    const f = await getQuotes(req, sourceType, sourceId);
    const active = f.quotes.filter((q) => q.active);
    const html = await printDocument(req, {
      title: 'مقارنة عروض الأسعار',
      code: f.number,
      pairs: [
        ['عدد العروض', f.rule.count],
        ['الحد الأدنى للعروض', f.rule.minQuotes],
        ['أقل من الحد الأدنى', f.rule.short ? 'نعم' : null],
      ],
      sections: [
        {
          title: 'العروض',
          table: {
            head: [
              '#',
              'المورد',
              'قبل الضريبة',
              'الضريبة',
              'الإجمالي',
              'مدة التوريد (يوم)',
              'الصلاحية',
              'الأقل',
              'الأسرع',
            ],
            rows: active.map((q, i) => [
              i + 1,
              q.proposed ? `${q.supplierName} (مقترح)` : q.supplierName,
              printSar(q.netHalalas),
              printSar(q.vatHalalas),
              printSar(q.totalHalalas),
              q.deliveryDays,
              q.expired ? `${printDate(q.validUntil)} (منتهٍ)` : printDate(q.validUntil),
              yes(q.lowest),
              yes(q.fastest),
            ]),
          },
          empty: 'لا توجد عروض',
        },
        f.recommendation
          ? {
              title: 'التوصية',
              pairs: [
                ['المورد الموصى به', f.recommendation.supplierName],
                ['الإجمالي', printSar(f.recommendation.totalHalalas)],
                ['السبب', f.recommendation.reason],
                ['المبرر', f.recommendation.justification],
                ['أوصى بها', f.recommendation.byName],
                ['التاريخ', printDateTime(f.recommendation.at)],
              ],
            }
          : { title: 'التوصية', empty: 'لم تُسجَّل توصية بعد' },
      ],
      signatures: ['المشتريات', 'مدير المشتريات'],
    });
    return { html, resourceId: `${f.sourceType}:${f.sourceId}` };
  },
});
