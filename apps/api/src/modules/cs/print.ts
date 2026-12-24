import { CS_SHARE_KIND_AR, MKT_SEGMENT_AR, SCHEDULE_KIND_AR, SCHEDULE_STATUS_AR } from '@eayni/shared';
import {
  printDate,
  printDateTime,
  printDocument,
  printSar,
  registerPrintable,
  type PrintPair,
  type PrintSection,
} from '../../core/print/service';
import { logCustomerFileDownload, readCustomerFile } from './share.service';

/**
 * «ملف العميل» as a PDF [CS §6.3, §6.6; DECISIONS §27 Q3, §52 ط]: the customer file as Customer Service may share it,
 * read through `readCustomerFile` — the page's own reading of the policy `cs.sharePolicy` — so it opens for the page's
 * readers (the agent, the Customer Service manager, the executive; 404 for a bad or unknown id) and holds exactly the
 * kinds of data the caller may see there: basic data and contacts (only the name and number without `basic`), the agreed
 * contracts and their schedule (no file), the last invoice and its state, the requests and visits, the weights with
 * their total, the certificates, the complaints and the Sales log (date, method and employee only). Never: internal
 * notes, the other conversations, the share log or its recipients, other departments' discussions (CS §6.6). A kind
 * the caller may not see is absent; the last section names it, as the page's «بيانات غير متاحة لك» does, and a fixed
 * line tells every reader that the signed files and attachments are not in it. It is Customer Service's internal copy,
 * not a send to the customer (sends go through «إرسال للعميل» and their own log row). A print is a download of the
 * customer's data: one «download» row per kind printed in the share log, marked as a print, and a sensitive audit entry.
 */
const SCOPE_AR = 'لخدمة العملاء — حسب سياسة المشاركة — للاستخدام الداخلي';
const FILES_AR =
  'الملفات الموقعة والمرفقات (العقود والفواتير والشهادات) ليست جزءاً من هذه النسخة؛ تُنزَّل من ملف العميل لمن تتيحها له سياسة المشاركة.';
const kg = (v: number | null | undefined) => (typeof v === 'number' ? v.toLocaleString('en-US') : '');
const label = <K extends string>(map: Record<K, string>, k: unknown) => (k ? (map[k as K] ?? String(k)) : '');
/** The transfer rows of «طلبات الجمع» carry the Operations visit they show (QA owner FLW-15). */
type VisitOf = { visitNumber?: string | null; visitTypeAr?: string | null; visitReason?: string | null };

registerPrintable({
  kind: 'cs.customer-file',
  resource: 'cs.customers',
  permission: { resource: 'cs.customers', action: 'view' },
  sensitive: true,
  async build(req, id) {
    const f = await readCustomerFile(req, id);
    const c = f.customer;
    const full = f.basic ? f.customer : null;
    const d = f.data;
    const pairs: PrintPair[] = [
      ['النسخة', SCOPE_AR],
      ['اسم العميل', c.nameAr],
      ['نوع العميل', c.kind === 'individual' ? 'فرد' : 'شركة أو جهة'],
      ['الشريحة', label(MKT_SEGMENT_AR, c.segment)],
      ...((full
        ? [
            ['رقم الجوال', full.phone],
            ['البريد الإلكتروني', full.email],
            ['المنطقة', full.region],
            ['المدينة', full.city],
            ['النشاط', full.activity],
            ['الموظف المسؤول عن الملف', full.ownerName],
          ]
        : []) as PrintPair[]),
    ];
    const sections: PrintSection[] = [];
    if (full)
      sections.push({
        title: 'المسؤولون المعنيون',
        table: {
          head: ['#', 'الاسم', 'المسمى الوظيفي', 'رقم الجوال', 'البريد الإلكتروني'],
          rows: full.contacts.map((p, i) => [i + 1, p.nameAr, p.jobTitle, p.phone, p.email]),
        },
        empty: 'لا يوجد مسؤولون مسجلون',
      });
    if (d.contracts) {
      sections.push({
        title: CS_SHARE_KIND_AR.contract,
        table: {
          head: ['#', 'رقم العقد', 'نوع العقد', 'تاريخ البداية', 'تاريخ النهاية', 'الحالة'],
          rows: d.contracts.map((k, i) => [
            i + 1,
            k.code ?? k.number,
            k.contractType,
            printDate(k.startDate),
            printDate(k.endDate),
            k.stateAr,
          ]),
        },
        empty: 'لا توجد عقود',
      });
      sections.push({
        title: 'مواعيد تنفيذ العقود',
        table: {
          head: ['#', 'رقم العقد', 'الموعد', 'النوع', 'الحالة', 'تاريخ التنفيذ'],
          rows: d.contracts
            .flatMap((k) => k.schedule.map((s) => ({ ...s, contract: k.code ?? k.number })))
            .map((s, i) => [
              i + 1,
              s.contract,
              printDate(s.plannedAt),
              label(SCHEDULE_KIND_AR, s.kind),
              label(SCHEDULE_STATUS_AR, s.status),
              printDate(s.doneAt),
            ]),
        },
      });
    }
    if (d.lastInvoice !== undefined)
      sections.push({
        title: CS_SHARE_KIND_AR.invoice,
        pairs: d.lastInvoice
          ? [
              ['رقم الفاتورة', d.lastInvoice.number],
              ['تاريخ الإصدار', printDate(d.lastInvoice.issueDateTime)],
              ['تاريخ الاستحقاق', printDate(d.lastInvoice.dueDate)],
              ['الإجمالي', printSar(d.lastInvoice.totalHalalas)],
              ['حالة التحصيل', d.lastInvoice.collectionStateAr],
            ]
          : [],
        empty: 'لا توجد فواتير',
      });
    if (d.requests)
      sections.push({
        title: CS_SHARE_KIND_AR.requests,
        table: {
          head: ['#', 'الرقم', 'النوع', 'الموضوع', 'الحالة', 'موعد الزيارة', 'التنفيذ', 'الوزن (كجم)'],
          rows: d.requests.map((r, i) => {
            const v = r as VisitOf;
            return [
              i + 1,
              v.visitNumber ? `${r.number}\nزيارة ${v.visitTypeAr ?? ''} ${v.visitNumber}` : r.number,
              r.typeAr,
              r.title,
              v.visitReason ? `${r.stateAr}\nالسبب: ${v.visitReason}` : r.stateAr,
              printDateTime(r.visitAt),
              printDate(r.completedAt),
              kg(r.weightKg),
            ];
          }),
        },
        empty: 'لا توجد طلبات',
      });
    if (d.weights)
      sections.push({
        title: CS_SHARE_KIND_AR.weights,
        pairs: [['الإجمالي', `${kg(d.weights.totalKg)} كجم`]],
        table: {
          head: ['#', 'التاريخ', 'المصدر', 'الوزن (كجم)', 'المواد'],
          rows: d.weights.rows.map((w, i) => [
            i + 1,
            printDate(w.receivedOn),
            w.sourceLabel || w.number,
            kg(w.totalKg),
            w.lines.map((l) => `${l.materialName} ${kg(l.weightKg)}`).join('، '),
          ]),
        },
      });
    if (d.certificates)
      sections.push({
        title: CS_SHARE_KIND_AR.certificates,
        table: {
          head: ['#', 'النوع', 'الرقم', 'تاريخ الإصدار'],
          rows: d.certificates.map((x, i) => [
            i + 1,
            x.kindAr,
            (x as { code?: string | null }).code ?? x.number,
            printDate(x.issuedAt),
          ]),
        },
        empty: 'لا توجد شهادات',
      });
    if (d.complaints)
      sections.push({
        title: CS_SHARE_KIND_AR.complaints,
        table: {
          head: ['#', 'الرقم', 'الموضوع', 'الحالة', 'تاريخ الاستلام', 'شكوى متكررة'],
          rows: d.complaints.map((x, i) => [
            i + 1,
            x.number,
            x.subject,
            x.stateAr,
            printDateTime(x.receivedAt),
            !!x.repeatedComplaint,
          ]),
        },
        empty: 'لا توجد شكاوى',
      });
    if (d.salesLog)
      sections.push({
        title: CS_SHARE_KIND_AR.sales_log,
        table: {
          head: ['#', 'التاريخ', 'الوسيلة', 'الموظف'],
          rows: d.salesLog.map((l, i) => [i + 1, printDateTime(l.at), l.methodAr, l.authorName]),
        },
        empty: 'لا يوجد تواصل مسجل',
      });
    sections.push({ title: 'الملفات والمرفقات', text: FILES_AR });
    sections.push({ title: 'غير مشمول حسب سياسة المشاركة', list: f.hidden.map((k) => CS_SHARE_KIND_AR[k]) });
    const html = await printDocument(req, { title: 'ملف العميل', code: c.number, pairs, sections });
    await logCustomerFileDownload(req, id, f);
    return { html, resourceId: String(c._id) };
  },
});
