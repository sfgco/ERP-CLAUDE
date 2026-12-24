import type { AuthedRequest } from '../../core/http/context';
import {
  printDate,
  printDateTime,
  printDocument,
  registerPrintable,
  type PrintSection,
} from '../../core/print/service';
import { getNotice, openMyNotice } from './notices.service';
import { getNote } from './notes.service';

/**
 * Governance's documents as PDF [GOV §1.7, §4; DECISIONS §34, §52 ط]: «التعميم / الإشعار» — Governance's copy with every
 * recipient's read state (Governance and the executive, as `getNotice` decides) and the recipient's own copy (as
 * `openMyNotice` decides: only someone it was delivered to; opening it marks it read, as on the screen) — and «الملاحظة
 * الرقابية» with its corrective actions (as `getNote` decides: Governance, the executive, the note's department).
 */
type DeskNotice = Awaited<ReturnType<typeof getNotice>>;
type MyNotice = Awaited<ReturnType<typeof openMyNotice>>;

const files = (f: { fileName: string }[]) => f.map((x) => x.fileName).filter(Boolean);

/** The recipient's copy: the notice itself. */
export function myNoticeSpec(n: MyNotice) {
  return {
    title: n.typeAr || 'إشعار',
    code: n.code ?? n.number,
    pairs: [
      ['الموضوع', n.title],
      ['الرقم', n.code ? n.number : null],
      ['تاريخ الإرسال', printDateTime(n.sentAt)],
      ['المرسل', n.sentByName],
      ['تاريخ القراءة', printDateTime(n.readAt)],
    ] as [string, string | null | undefined][],
    sections: [
      { title: 'النص', text: n.body },
      { title: 'المرفقات', list: files(n.files) },
    ] as PrintSection[],
  };
}

/** Governance's copy: the notice and «حالة القراءة» of every recipient. */
export function deskNoticeSpec(n: DeskNotice) {
  return {
    title: n.typeAr || 'إشعار',
    code: n.code ?? n.number,
    pairs: [
      ['الموضوع', n.title],
      ['الرقم', n.code ? n.number : null],
      ['المستلمون', [n.recipientKindAr, ...n.recipientDepartmentsAr].filter(Boolean).join(' — ')],
      ['تاريخ الإرسال', printDateTime(n.sentAt)],
      ['المرسل', n.sentByName],
      ['قرأه', `${n.readCount} من ${n.recipientCount}`],
    ] as [string, string | null | undefined][],
    sections: [
      { title: 'النص', text: n.body },
      { title: 'المرفقات', list: files(n.files) },
      {
        title: 'حالة القراءة',
        table: {
          head: ['#', 'الموظف', 'القسم', 'حالة القراءة', 'تاريخ ووقت القراءة'],
          rows: n.recipients.map((p, i) => [
            i + 1,
            p.nameAr,
            p.departmentNameAr,
            p.readAr,
            printDateTime(p.readAt),
          ]),
        },
      },
    ] as PrintSection[],
  };
}

const notice = async (req: AuthedRequest, id: string) => {
  const n = await getNotice(req, id);
  return { html: await printDocument(req, deskNoticeSpec(n)), resourceId: n._id };
};
const myNotice = async (req: AuthedRequest, id: string) => {
  const n = await openMyNotice(req, id);
  return { html: await printDocument(req, myNoticeSpec(n)), resourceId: n._id };
};
registerPrintable({ kind: 'governance.notice', resource: 'governance.notices', build: notice });
registerPrintable({ kind: 'governance.my-notice', resource: 'governance.notices', build: myNotice });

registerPrintable({
  kind: 'governance.note',
  resource: 'governance.notes',
  async build(req, id) {
    const n = await getNote(req, id);
    const html = await printDocument(req, {
      title: 'ملاحظة رقابية',
      code: n.number,
      ribbon: n.state === 'open' ? null : n.stateAr,
      pairs: [
        ['العنوان', n.title],
        ['النوع', n.kindAr],
        ['القسم', n.departmentNameAr],
        ['الموظف', n.employeeName],
        ['الحالة', n.stateAr],
        ['سجّلها', n.createdByName],
        ['تاريخ التسجيل', printDate(n.createdAt)],
        ['تاريخ الإغلاق', printDate(n.closedAt)],
        ['أغلقها', n.closedByName],
      ],
      sections: [
        { title: 'الوصف', text: n.description },
        {
          title: 'الإجراءات التصحيحية',
          table: {
            head: ['#', 'الإجراء المطلوب', 'المسؤول', 'الموعد', 'الحالة', 'الرد'],
            rows: n.actions.map((a) => [
              a.seq,
              a.required,
              a.responsibleName,
              a.deadline,
              a.late ? `${a.stateAr} (متأخر)` : a.stateAr,
              a.reply?.text ?? '',
            ]),
          },
          empty: 'لا توجد إجراءات',
        },
        { title: 'ملاحظة الإغلاق', text: n.closingNote },
        { title: 'المرفقات', list: files(n.files) },
      ],
      signatures: ['الحوكمة والرقابة', 'مدير القسم'],
    });
    return { html, resourceId: n._id };
  },
});
