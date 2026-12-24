import { printDateTime, printDocument, registerPrintable } from '../../core/print/service';
import { getRequest } from './service';

/**
 * «الطلب القانوني» as a PDF [LEG §1–§3; DECISIONS §33, §52 ط]: read through `getRequest`, so it opens only for the
 * request's circle (its department's sender, the internal legal officer — answer d: not the executive nor the system
 * admin) and shows exactly what that reader sees on the screen (reply tokens masked for everyone but the officer).
 * Legal correspondence is confidential: every print is audited as a sensitive download.
 */
registerPrintable({
  kind: 'legal.request',
  resource: 'legal.requests',
  sensitive: true,
  async build(req, id) {
    const d = await getRequest(req, id);
    const files = (xs: { fileName: string }[]) => xs.map((x) => x.fileName).filter(Boolean);
    const replies = d.messages.filter((m) => m.kind === 'representative_reply' || m.kind === 'officer_reply');
    const html = await printDocument(req, {
      title: 'طلب قانوني',
      code: d.number,
      ribbon: d.state === 'completed' ? null : d.stateAr,
      pairs: [
        ['العنوان', d.title],
        ['نوع الطلب', d.typeOther ? `${d.typeAr} — ${d.typeOther}` : d.typeAr],
        ['الأولوية', d.priorityAr],
        ['القسم', d.departmentNameAr],
        ['مقدم الطلب', d.requesterNameAr],
        ['تاريخ الإرسال', printDateTime(d.sentAt)],
        ['النسخة', d.version > 1 ? d.version : null],
        ['الحالة', d.stateAr],
        ['عدد الردود', d.replyCount],
        ['تاريخ الاكتمال', printDateTime(d.completedAt)],
      ],
      sections: [
        { title: 'تفاصيل الطلب', text: d.details },
        { title: 'المرفقات', list: files(d.attachments) },
        {
          title: 'الردود',
          table: {
            head: ['#', 'التاريخ', 'من', 'الموضوع', 'النص'],
            rows: replies.map((m, i) => [
              i + 1,
              printDateTime(m.at),
              m.byNameAr || m.from,
              m.subject,
              m.bodyText,
            ]),
          },
          empty: 'لا توجد ردود بعد',
        },
      ],
    });
    return { html, resourceId: d._id };
  },
});
