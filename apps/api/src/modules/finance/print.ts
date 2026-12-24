import { notFound } from '../../core/http/errors';
import {
  printDate,
  printDateTime,
  printDocument,
  printSar,
  registerPrintable,
} from '../../core/print/service';
import { getReceipt } from './receipts.service';
import { getRequest } from './requests.service';
import { getStatement } from './statements.service';

/**
 * Finance's documents as PDF [FIN §3, §4, §7; DECISIONS §29, §30, §52 ط], each read through its module's own read
 * function, so it opens for the readers of its page and shows what they see there:
 * - «الطلب المالي» (FIN §3) — the department's side and Finance; Finance's figures only once Finance decided (golden rule 5);
 * - «كشف الفواتير» (FIN §4) — the department's statement with its invoices and their computed count and total;
 * - «سند القبض» (FIN §7) — Finance and the executive only, audited as a sensitive download.
 */
const pct = (bp: number | null | undefined) => (typeof bp === 'number' ? `${bp / 100}%` : null);

registerPrintable({
  kind: 'finance.request',
  resource: 'finance.requests',
  async build(req, id) {
    const d = await getRequest(req, id);
    const party =
      d.payee?.kind === 'employee' ? d.payee.name : d.supplier.name || d.supplier.proposed?.name || '';
    // A draft, a rejected or a cancelled request says so at the top and has no approval line [FIN §5].
    const notFinal = ['draft', 'rejected', 'cancelled'].includes(d.state);
    const html = await printDocument(req, {
      title: 'طلب مالي',
      code: d.number,
      ribbon: notFinal ? d.stateAr : null,
      pairs: [
        ['القسم', d.departmentAr],
        ['مقدم الطلب', d.requesterName],
        ['تاريخ الإرسال', printDateTime(d.sentAt)],
        ['نوع الطلب', d.typeAr],
        ['المورد / المستفيد', party],
        ['رقم فاتورة المورد', d.supplierInvoiceNumber],
        ['تاريخ الفاتورة', printDate(d.invoiceDate)],
        ['تاريخ الاستحقاق', printDate(d.dueDate)],
        ['المبلغ قبل الضريبة', printSar(d.claimed.netHalalas)],
        ['نسبة الضريبة', pct(d.claimed.vatRateBp)],
        ['مبلغ الضريبة', printSar(d.claimed.vatHalalas)],
        ['الإجمالي', printSar(d.claimed.totalHalalas)],
        [
          'المشروع أو العقد',
          d.projectRef ? [d.projectRef.typeAr, d.projectRef.label].filter(Boolean).join(' — ') : null,
        ],
        ['مركز التكلفة', d.costCentreAr],
        ['الأولوية', d.priorityAr],
        ['الكشف', d.statementNumber],
        ['الحالة', d.stateAr],
      ],
      sections: [
        { title: 'الوصف', text: d.description },
        { title: 'ملاحظات', text: d.notes },
        {
          title: 'المرفقات',
          list: d.attachments.map((a) => [a.kindAr, a.fileName].filter(Boolean).join(' — ')),
        },
        {
          title: 'أرقام المالية',
          pairs: [
            ['المراجع', d.finance.reviewerName],
            ['الإجمالي المعتمد من المالية', printSar(d.finance.totalHalalas)],
            ['المبلغ المعتمد', printSar(d.finance.approvedHalalas)],
            ['تاريخ الاعتماد', printDate(d.finance.approvedAt)],
            ['المدفوع', d.finance.approvedAt ? printSar(d.finance.paidHalalas) : null],
            ['آخر دفعة', printDate(d.finance.lastPaidAt)],
          ],
        },
        {
          title: 'سجل الإجراءات',
          table: {
            head: ['التاريخ', 'الإجراء', 'الحالة بعده', 'بواسطة', 'الملاحظة'],
            rows: d.log.map((l) => [printDateTime(l.at), l.labelAr, l.toStateAr, l.byName, l.note]),
          },
        },
      ],
      signatures: notFinal ? ['مدير القسم'] : ['مدير القسم', 'المراجعة المالية', 'الاعتماد'],
    });
    return { html, resourceId: d._id };
  },
});

registerPrintable({
  kind: 'finance.statement',
  resource: 'finance.statements',
  async build(req, id) {
    const s = await getStatement(req, id);
    if (!s) throw notFound('الكشف غير موجود');
    const html = await printDocument(req, {
      title: 'كشف الفواتير',
      code: s.number,
      ribbon: s.state === 'draft' ? s.stateAr : null,
      pairs: [
        ['القسم', s.departmentAr],
        ['الفترة', `${s.periodAr}: ${s.from} — ${s.to}`],
        ['أعدّه', s.uploaderName],
        ['أرسله', s.sentByName],
        ['تاريخ الإرسال', printDateTime(s.sentAt)],
        ['عدد الفواتير', s.count],
        ['إجمالي الكشف', printSar(s.totalHalalas)],
        ['الحالة', s.stateAr],
        ['ملف الكشف', s.file?.fileName],
        ['لا توجد فواتير في الفترة', s.declaredEmpty ? 'نعم' : null],
      ],
      sections: [
        {
          title: 'الفواتير',
          table: {
            head: ['#', 'رقم الطلب', 'المورد', 'رقم الفاتورة', 'تاريخها', 'الإجمالي'],
            rows: (s.members ?? []).map((m, i) => [
              i + 1,
              m.number,
              m.supplierName,
              m.supplierInvoiceNumber,
              printDate(m.invoiceDate),
              printSar(m.totalHalalas),
            ]),
            foot: [['', '', '', '', 'الإجمالي', printSar(s.totalHalalas)]],
          },
          empty: 'لا توجد فواتير في الكشف',
        },
        { title: 'ملاحظات', text: s.notes },
      ],
      signatures: ['مدير القسم', 'المالية'],
    });
    return { html, resourceId: s._id };
  },
});

registerPrintable({
  kind: 'finance.receipt',
  resource: 'finance.receipts',
  sensitive: true,
  async build(req, id) {
    const r = await getReceipt(req, id);
    const reversal = r.kind === 'reversal';
    const html = await printDocument(req, {
      title: reversal ? 'قيد عكس سند قبض' : 'سند قبض',
      code: r.number,
      ribbon: r.reversedBy ? `معكوس بالقيد ${r.reversedBy}` : null,
      pairs: [
        ['النوع', r.kindAr],
        ['استلمنا من', r.payerName],
        ['المبلغ', printSar(r.amountHalalas)],
        ['تاريخ الاستلام', printDate(r.receivedAt)],
        ['طريقة الدفع', r.methodAr],
        ['المرجع', r.reference],
        ['الحساب', r.accountAr],
        ['يعكس السند', r.reverses?.number],
        ['سبب العكس', r.reverses?.reason],
        ['الجهة المانحة', r.donation?.donorName],
        ['الغرض', r.donation?.purpose],
        ['المبادرة', r.donation?.initiativeLabel],
        ['سجّله', r.byName],
        ['وقت التسجيل', printDateTime(r.at)],
      ],
      sections: [
        {
          title: 'التوزيع على الفواتير',
          table: {
            head: ['#', 'الفاتورة', 'رقمها في البرنامج المحاسبي', 'المبلغ'],
            rows: (r.allocations ?? []).map((a, i) => [
              i + 1,
              a.number,
              a.externalNumber,
              printSar(a.amountHalalas),
            ]),
          },
        },
        { title: 'ملاحظات', text: r.adoptedAr ? null : r.notes },
      ],
      signatures: ['المستلم', 'المالية'],
    });
    return { html, resourceId: String(r._id) };
  },
});
