import { printDate, printDateTime, printDocument, registerPrintable } from '../print/service';
import { getMinutes } from './minutes.service';

/**
 * «محضر الاجتماع» as a PDF [EP §13; DECISIONS §47 NUM2, §52 ط]: read through `getMinutes`, so it opens for exactly the
 * people who read the minutes (M8 — a draft for its organizer and the department's manager, issued minutes for their
 * readers). Minutes not approved carry their state at the top and no code.
 */
registerPrintable({
  kind: 'calendar.minutes',
  resource: 'calendar.minutes',
  permission: { resource: 'calendar.minutes', action: 'view' },
  async build(req, id) {
    const m = await getMinutes(req, id);
    const ribbon =
      m.state === 'approved'
        ? null
        : m.state === 'superseded' && m.supersededByCode
          ? `${m.stateAr} (${m.supersededByCode})`
          : m.code
            ? m.stateAr
            : `${m.stateAr} — يصدر الرقم عند الاعتماد`;
    const html = await printDocument(req, {
      title: 'محضر اجتماع',
      code: m.code,
      ribbon,
      pairs: [
        ['عنوان الاجتماع', m.title],
        ['القسم', m.departmentNameAr],
        ['موعد الاجتماع', printDateTime(m.meetingAt)],
        ['رقم الموعد في التقويم', m.eventNumber],
        ['منظم الاجتماع', m.organizerName],
        ['الحالة', m.stateAr],
        ['اعتمده', m.approvedByName],
        ['تاريخ الاعتماد', printDate(m.approvedAt)],
        ['يعدّل المحضر', m.amendsCode],
        ['سبب التعديل', m.amendmentReason],
        ['سبب الإلغاء', m.cancelReason],
      ],
      sections: [
        {
          title: 'الحضور',
          table: {
            head: ['#', 'الاسم', 'الحضور'],
            rows: m.attendees.map((a, i) => [i + 1, a.nameAr, a.present ? 'حاضر' : 'غائب']),
          },
          empty: 'لم يُسجَّل الحضور',
        },
        { title: 'جدول الأعمال', list: m.agenda, empty: '—' },
        { title: 'ملخص النقاش', text: m.summary, empty: '—' },
        { title: 'القرارات', list: m.decisions, empty: '—' },
        {
          title: 'المهام والمتابعة',
          table: {
            head: ['#', 'المهمة', 'المسؤول', 'تاريخ الاستحقاق'],
            rows: m.actionItems.map((a, i) => [i + 1, a.text, a.ownerNameAr, a.dueDate]),
          },
          empty: '—',
        },
        { title: 'المرفقات', list: m.attachments.map((a) => a.fileName) },
      ],
      signatures: ['منظم الاجتماع', 'مدير القسم'],
    });
    return { html, resourceId: m._id };
  },
});
