import {
  FIN_APPROVER_ROLE_AR,
  FIN_CASE_FLAG_AR,
  FIN_PAYMENT_STATE_AR,
  type FinCaseKind,
  type FinRequestState,
} from '@eayni/shared';
import { notFound } from '../../core/http/errors';
import {
  printDate,
  printDateTime,
  printDocument,
  printSar,
  registerPrintable,
  type PrintSection,
} from '../../core/print/service';
import { getCase } from './cases.service';
import { getReceipt } from './receipts.service';
import { getRequest } from './requests.service';
import { getStatement } from './statements.service';

/**
 * Finance's documents as PDF [FIN §3, §4, §5, §7, §11; DECISIONS §29, §30, §52 ط], each read through its module's own
 * read function, so it opens for the readers of its page and shows what they see there:
 * - «الطلب المالي» (FIN §3) — the department's side and Finance; Finance's figures only once Finance decided (golden rule 5);
 * - «كشف الفواتير» (FIN §4) — the department's statement with its invoices and their computed count and total;
 * - «سند القبض» (FIN §7) — Finance and the executive only, audited as a sensitive download;
 * - «ورقة مراجعة المالية» (FIN §5, §11) — the review page over any source, under the source's own number.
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

// ---- «ورقة مراجعة المالية» [FIN §5, §11, §12; DECISIONS §29 Q2–Q4, §52 ط] ------------------------------------------
/**
 * «سجل ملف المالية» in the review page's words (`fin.review.events.*` of the web's translation file — the test holds them
 * equal); a step on the source is in the source's log.
 */
export const CASE_EVENT_AR: Record<string, string> = {
  taken: 'استلام المراجعة',
  figures_entered: 'إدخال أرقام المالية',
  figures_corrected: 'تصحيح أرقام المالية',
  recommended: 'توصية للإدارة التنفيذية',
  payment: 'تسجيل سداد',
  payment_reversed: 'عكس سداد',
  closed_with_source: 'إغلاق تلقائي مع المصدر',
};
/** A decision on the approval line, as the page names it (`fin.review.decisions.*`, held equal by the test). */
export const DECISION_AR: Record<string, string> = {
  approved: 'اعتماد',
  rejected: 'رفض',
  returned: 'إعادة إلى المراجعة',
  recommended: 'توصية مدير المالية',
};
const FLAG_AR = FIN_CASE_FLAG_AR as Record<string, string>;
const APPROVER_AR = FIN_APPROVER_ROLE_AR as Record<string, string>;

/**
 * The review sheet is final once Finance's file has ended [FIN §5]: «مدفوع» or «مغلق», or «معتمد» on an «اعتماد فقط» file
 * (Finance approves and the money moves elsewhere — DECISIONS §29 Q2). Every other state — the review still open, a
 * payable file approved and not yet paid, a rejected or cancelled one — prints the FIN §5 state as the ribbon.
 */
export function reviewSheetRibbon(c: {
  finState: FinRequestState;
  finStateAr: string;
  kind: FinCaseKind | string;
}): string | null {
  const final =
    c.finState === 'paid' ||
    c.finState === 'closed' ||
    (c.kind === 'approval_only' && c.finState === 'approved');
  return final ? null : c.finStateAr;
}

/**
 * «ورقة مراجعة المالية» — Finance's file over one source record, as `/finance/review/:sourceType/:id` shows it. The id is
 * `<sourceType>:<sourceId>`, the page's own address in one segment (as «مقارنة عروض الأسعار» does): neither a source code
 * nor an ObjectId has a colon. The file is read by `getCase`, the page's own GET, so it opens for the same readers
 * (Finance and the executive; payroll and settlements for the Finance roles only) with the same refusals (403 outside
 * Finance, 404 for a record the source does not show), and it prints what the page shows to that reader: the source's
 * number, facts, files and log; Finance's figures, classification, approval line, completion requests, payments and log.
 * What the page hides (HR amounts from the executive, bank details, the reader's buttons) is not in what `getCase` returns.
 */
registerPrintable({
  kind: 'finance.case',
  resource: 'finance.cases',
  sensitive: true,
  async build(req, id) {
    const at = id.indexOf(':');
    if (at <= 0 || at === id.length - 1) throw notFound('ملف المالية غير موجود');
    const c = await getCase(req, id.slice(0, at), id.slice(at + 1));
    const name = (list: { code: string; nameAr: string }[], code: string) =>
      list.find((x) => x.code === code)?.nameAr ?? code;
    const centre = (cid: string | null) =>
      cid ? (c.lists.costCentres.find((x) => x._id === cid)?.nameAr ?? null) : null;
    const differs =
      !!c.figures &&
      typeof c.sourceAmountHalalas === 'number' &&
      c.figures.totalHalalas !== c.sourceAmountHalalas;
    const L = c.ledger;
    const closing = !c.closedAt
      ? null
      : c.closedWithSource
        ? `أُغلق ملف المالية تلقائياً في ${printDateTime(c.closedAt)} لانتهاء مصدره («${c.closedWithSource.sourceStateAr}»)؛ اعتماد المالية باقٍ ولا خطوة عليه للمالية.`
        : `أُغلق الطلب وأُرشف في ${printDateTime(c.closedAt)} — لا تُسجَّل عليه مدفوعات ولا تعديلات.`;
    const figuresText =
      c.figuresFrom === 'source'
        ? 'أرقام هذا السجل من القسم المصدر ولا تُدخلها المالية.'
        : c.figures
          ? null
          : c.finState === 'sent'
            ? 'تُدخل أرقام المالية بعد «بدء المراجعة».'
            : 'لم تُدخل أرقام المالية.';
    const log = (rows: { at: Date | string | null; labelAr: string; byName: string; note: string }[]) => ({
      head: ['التاريخ', 'الإجراء', 'بواسطة', 'الملاحظة'],
      rows: rows.map((e) => [printDateTime(e.at), e.labelAr, e.byName, e.note]),
    });
    // «المدفوعات» as the page's card: only on a payable file once approved, and never for a reader it hides them from.
    const payments: PrintSection = { title: 'المدفوعات' };
    if (L.paymentState) {
      payments.pairs = [
        ['المدفوع', printSar(c.paidHalalas)],
        ['المتبقي', printSar(c.remainingHalalas)],
        ['حالة الدفع', FIN_PAYMENT_STATE_AR[L.paymentState]],
        ['تاريخ الاستحقاق', printDate(c.dueDate)],
        ['تاريخ آخر سداد', printDate(L.lastPaidAt)],
        ['تُسدَّد من العهدة', L.custody?.number],
      ];
      payments.table = {
        head: [
          'رقم السداد',
          'المبلغ',
          'تاريخ السداد الفعلي',
          'طريقة الدفع',
          'رقم المرجع',
          'حساب الدفع',
          'سجّله',
          'ملاحظة',
        ],
        rows: L.payments.map((p) => [
          p.number,
          printSar(p.amountHalalas),
          printDate(p.paidAt),
          p.methodAr,
          p.reference,
          p.payingAccountAr,
          p.byName,
          [
            p.kind === 'reversal' ? `عكس للسداد ${p.reverses?.number ?? ''}` : '',
            p.reversedBy ? `معكوس بالسطر ${p.reversedBy}` : '',
            p.adopted ? 'مسجّل من صفحة المصدر' : '',
            p.advanceReason ? `دفعة مقدمة للمورد: ${p.advanceReason}` : '',
            p.reverses?.reason || p.note,
          ]
            .filter(Boolean)
            .join(' — '),
        ]),
      };
    }
    // Signature lines by role [FIN §12]. Once decided, the approver's line names the role of the step that decided (the
    // last approval or rejection on the file), so a later change of the matrix never relabels a decided sheet; before
    // that, the role the matrix names now. A payable file adds the line of whoever records the payment — paying is a
    // separate duty from approving — unless it was rejected or cancelled.
    const decided = [...c.approvalSteps]
      .reverse()
      .find((s) => s.decision === 'approved' || s.decision === 'rejected');
    const approverAr = (decided?.role ? APPROVER_AR[decided.role] : '') || c.authority.roleAr;
    const signatures = [
      'مراجع المالية',
      approverAr ? `المعتمد (${approverAr})` : 'المعتمد',
      ...(c.kind === 'payable' && c.finState !== 'rejected' && c.finState !== 'cancelled'
        ? ['منفّذ الصرف — المالية']
        : []),
    ];
    const html = await printDocument(req, {
      title: 'ورقة مراجعة المالية',
      code: c.number,
      ribbon: reviewSheetRibbon(c),
      pairs: [
        ['المصدر', c.sourceTypeAr],
        ['القسم', c.departmentAr],
        ['الموضوع', c.title],
        ['حالة المالية', c.finStateAr],
        ['الحالة لدى القسم', c.stateAr !== c.finStateAr ? c.stateAr : null],
        ['نوع المعالجة', c.kindAr],
        ['تاريخ الوصول', printDateTime(c.receivedAt)],
        ['المراجع', c.reviewerName],
        ['موعد إنجاز المراجعة', printDateTime(c.reviewDueAt)],
        ['صاحب الصلاحية', c.authority.roleAr],
        ['المبلغ المعتمد', printSar(c.approvedHalalas)],
        ['تاريخ الاعتماد', printDateTime(c.approvedAt)],
        ['التنبيهات', c.flags.map((f) => FLAG_AR[f] ?? f).join('، ')],
      ],
      sections: [
        {
          title: 'قرارات الاعتماد',
          table: {
            head: ['التاريخ', 'القرار', 'بواسطة', 'الملاحظة'],
            rows: c.approvalSteps.map((s) => [
              printDateTime(s.at),
              DECISION_AR[s.decision] ?? s.decision,
              s.byName,
              s.note,
            ]),
          },
        },
        {
          title: 'بيانات القسم',
          pairs: [
            ...c.facts.map((f): [string, string] => [f.labelAr, f.value]),
            [
              'المورد في السجل الموحد',
              c.supplier ? `${c.supplier.name}${c.supplier.vatRegistered ? '' : ' — بلا رقم ضريبي'}` : null,
            ],
          ],
        },
        { title: 'المرفقات', list: c.attachments.map((a) => a.labelAr) },
        {
          title: 'أرقام المالية والتصنيف',
          text: figuresText,
          pairs:
            c.figuresFrom === 'source'
              ? [['الإجمالي', printSar(c.figures?.totalHalalas ?? c.sourceAmountHalalas)]]
              : [
                  ['الإجمالي حسب القسم', printSar(c.sourceAmountHalalas)],
                  ['المبلغ قبل الضريبة', printSar(c.figures?.netHalalas)],
                  ['قيمة الضريبة', printSar(c.figures?.vatHalalas)],
                  ['الإجمالي حسب المالية', printSar(c.figures?.totalHalalas)],
                  ['أدخلها', c.figures?.enteredByName],
                  ['وقت الإدخال', printDateTime(c.figures?.at)],
                  ['سبب اختلاف الإجمالي عن أرقام القسم', differs ? c.figures?.differenceReason : null],
                ],
          table: {
            head: [
              '#',
              'نوع المصروف',
              'التصنيف الضريبي',
              'مركز التكلفة',
              'البيان',
              'قبل الضريبة',
              'الضريبة',
              'الاسترداد',
            ],
            rows: c.lines.map((l, i) => [
              i + 1,
              name(c.lists.expenseTypes, l.expenseTypeCode),
              name(c.lists.taxCategories, l.taxCategory),
              centre(l.costCentreId),
              l.description,
              printSar(l.netHalalas),
              printSar(l.vatHalalas),
              l.vatHalalas > 0 ? (l.vatRecoverable ? 'قابلة للاسترداد' : 'غير قابلة للاسترداد') : null,
            ]),
            foot: [
              [
                '',
                '',
                '',
                '',
                'الإجمالي',
                printSar(c.figures?.netHalalas),
                printSar(c.figures?.vatHalalas),
                '',
              ],
            ],
          },
        },
        { title: 'الإغلاق', text: closing },
        payments,
        {
          title: 'طلبات الاستكمال',
          table: {
            head: ['التاريخ', 'النوع', 'بواسطة', 'النص'],
            rows: c.completions.map((x) => [
              printDateTime(x.at),
              x.kind === 'request' ? 'طلب استكمال من المالية' : 'رد القسم',
              x.byName,
              x.text,
            ]),
          },
        },
        { title: 'سجل الطلب', table: log(c.sourceLog) },
        {
          title: 'سجل ملف المالية',
          table: log(
            c.events
              .filter((e) => !e.type.startsWith('step:'))
              .map((e) => ({ ...e, labelAr: CASE_EVENT_AR[e.type] ?? e.type })),
          ),
        },
      ],
      signatures,
    });
    return { html, resourceId: c._id };
  },
});
