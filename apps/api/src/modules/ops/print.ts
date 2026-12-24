import { OPS_SOURCE_AR, type OpsVisitState } from '@eayni/shared';
import { notFound } from '../../core/http/errors';
import {
  printDate,
  printDateTime,
  printDocument,
  registerPrintable,
  type PrintSection,
  type PrintValue,
} from '../../core/print/service';
import { riyadhDay } from './access';
import { getIssuedReport } from './coding';
import { OpsJob } from './model';
import { monthlyReport, monthlyReportBlocks } from './monthlyReport';
import { getVisit } from './visits.service';

/**
 * «التقرير الشهري» of Operations as a PDF [OPS §5, §6; DECISIONS §43 Q10, §47 NUM2, §52 ط]: the same blocks as its Excel
 * file (`monthlyReportBlocks`) — the live month through `monthlyReport` (marked as the live draft, naming the month's
 * issued report), and an issued report through `getIssuedReport`, its frozen figures with its code and state. Both for
 * the readers of the report (`ops.reports` view: Operations' manager and the executive).
 */
registerPrintable({
  kind: 'ops.monthly',
  resource: 'ops.reports',
  async build(req, period) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw notFound('الفترة غير صحيحة');
    const r = await monthlyReport(req, { period });
    const issuedCode = r.issue.issued?.code ?? null;
    const html = await printDocument(req, {
      title: 'التقرير الشهري — التشغيل',
      ribbon: issuedCode
        ? `مسودة حية — التقرير الصادر للشهر: ${issuedCode}`
        : 'مسودة حية — ليس تقريراً رسمياً صادراً',
      blocks: monthlyReportBlocks(r, { draft: true, issuedCode }),
    });
    return { html, resourceId: `monthly:${r.period}` };
  },
});

registerPrintable({
  kind: 'ops.monthly-issued',
  resource: 'ops.reports',
  async build(req, id) {
    const r = await getIssuedReport(req, id);
    const html = await printDocument(req, {
      title: 'التقرير الشهري — التشغيل',
      code: r.code,
      ribbon: r.state === 'issued' ? null : r.stateAr,
      blocks: monthlyReportBlocks(r.report, {
        draft: false,
        code: r.code,
        stateAr: r.stateAr,
        issuedAt: riyadhDay(new Date(r.issuedAt)),
        issuedByName: r.issuedByName,
        amendsCode: r.amendsCode,
        amendmentReason: r.amendmentReason,
        amendedByCode: r.amendedByCode,
        cancelReason: r.state === 'cancelled' ? r.cancelReason : '',
      }),
    });
    return { html, resourceId: r._id };
  },
});

// ---- «تقرير الزيارة» and, for scrap, «محضر الاستلام» [OPS §2.2, §2.4; DECISIONS §28 O2, §52 و, §52 ط] ------------
type Visit = Awaited<ReturnType<typeof getVisit>>;
type Place = { lat?: number | null; lng?: number | null; denied?: boolean | null } | null | undefined;

/** The log's actions in the words of the visit page («سجل الزيارة», `ops.visits.event.*` — a test keeps them equal). */
export const VISIT_EVENT_AR: Record<string, string> = {
  created: 'إنشاء الزيارة',
  confirm: 'تأكيد الموعد',
  start: 'بدء الزيارة',
  photos: 'صور',
  findings: 'نتيجة المعاينة',
  notes: 'ملاحظات وتوصيات',
  weights: 'أوزان',
  finish: 'تمت',
  not_done: 'لم تتم',
  postpone: 'تأجيل',
  reschedule: 'إعادة جدولة',
  cancel: 'إلغاء',
  source_notice: 'تنبيه على الطلب',
  moved: 'نقل الزيارة',
  source_closed: 'إلغاء تلقائي مع إلغاء الطلب أو سحبه',
};
/** «مع توضيح سبب عدم التنفيذ أو التأجيل» [OPS §2.4], and the cancel's reason. */
const REASON_AR: Partial<Record<OpsVisitState, string>> = {
  not_done: 'سبب عدم التنفيذ',
  postponed: 'سبب التأجيل',
  cancelled: 'سبب الإلغاء',
};

const hourMinute = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Riyadh',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const kg = (n: number | null | undefined): string =>
  typeof n === 'number' ? `${n.toLocaleString('en-US')} كجم` : '';
const place = (l: Place): string =>
  !l ? '' : l.denied ? 'لم يُسمح بتحديد الموقع' : l.lat != null && l.lng != null ? `${l.lat}, ${l.lng}` : '';
/** The words under a log row, as the page writes them (`visitEventNote`): the change, the appointment, the note. */
function eventNote(e: Visit['events'][number]): string {
  const when =
    e.previousStart && e.scheduledStart
      ? `${printDateTime(e.previousStart)} ← ${printDateTime(e.scheduledStart)}`
      : e.scheduledStart
        ? `الموعد: ${printDateTime(e.scheduledStart)}`
        : '';
  return [e.from && e.to ? `${e.from} ← ${e.to}` : '', when, e.note].filter(Boolean).join(' — ');
}
/** «نوع المواد المستلمة ووزنها»: receipt rows as the page lists them, a line per material (a corrected row says so). */
function weightRows(receipts: Visit['receipts']): PrintValue[][] {
  return receipts.flatMap((r) =>
    r.lines.map((l, i) => [
      i === 0 ? r.number : '',
      i === 0 ? printDate(r.receivedOn) : '',
      l.materialName,
      kg(l.weightKg),
      i === 0 && r.corrected ? 'صُحّح' : '',
    ]),
  );
}

/**
 * «تقرير الزيارة» [OPS §2.4 «بيانات الزيارة»], read through `getVisit` — the visit page's own read: the Operations desk
 * and manager, the executive (all-scope readers) and the visit's people (its assignees, its team's members and leader);
 * anyone else gets the page's 404. It prints what that page shows the reader: the visit's data, the result, the notes
 * and recommendations, the photos as a count per field (the files stay in the visit's record), the weights and the log;
 * never the visit's discussions, the price agreed with Sales (the page does not show it) nor the request's own data,
 * except the request's kind and service for those who may open the request (the page's link «فتح الطلب»).
 *
 * A scrap visit whose receipt is recorded — the actual weight in the one weights store or «محضر الاستلام والتسليم» —
 * carries the section «محضر الاستلام» [OPS §2.2 step 7] in the same document (one record, one page, one button) and is
 * titled «تقرير الزيارة ومحضر الاستلام»; its table lists the current receipt rows only, the corrected ones after it.
 * A visit that is not «تمت» is printed under a ribbon with its state.
 * Signature lines by role. «مؤقت حتى اعتماد المالك» (DECISIONS §52 ط).
 */
registerPrintable({
  kind: 'ops.visit',
  resource: 'ops.visits',
  async build(req, id) {
    const v = await getVisit(req, id);
    const job = await OpsJob.findById(v.jobId).select('serviceType serviceAr').lean();
    const scrap = v.sourceType === 'sales_request' && job?.serviceType === 'scrap';
    const receipt = scrap && (v.receipts.length > 0 || !!v.receiptReportAttachmentId);
    const findings = (v.findings ?? {}) as {
      result?: string;
      materialType?: string;
      estimatedWeightKg?: number;
    };
    // The receipt to sign lists the current rows only, so its table adds up to its total (the visit's `totalKg` leaves
    // corrected rows out); the rows corrected later follow in their own list, as the page still shows them.
    const current = v.receipts.filter((r) => !r.corrected);
    const corrected = v.receipts.filter((r) => r.corrected);
    const weightsTable = (receipts: Visit['receipts']) => ({
      head: ['رقم السجل', 'تاريخ الاستلام', 'المادة', 'الوزن الفعلي', 'ملاحظة'],
      rows: weightRows(receipts),
      foot: [['الإجمالي', '', '', kg(v.totalKg), '']] as PrintValue[][],
    });
    const photos = v.photoFields
      .filter((f) => f.attachmentIds.length)
      .map((f) => `${f.labelAr} — عدد الصور: ${f.attachmentIds.length}`);
    const files = [
      ...(v.receiptReportAttachmentId && !receipt ? ['محضر الاستلام والتسليم — مرفق في سجل الزيارة'] : []),
      ...(v.proofAttachmentId ? ['إثبات الاستلام — مرفق في سجل الزيارة'] : []),
    ];
    const lastReceipt = current.length ? current[current.length - 1] : null;
    const sections: PrintSection[] = [
      {
        title: 'النتيجة والملاحظات',
        pairs: [
          ['نتيجة المعاينة', findings.result],
          ['نوع المادة', findings.materialType],
          ['الوزن التقديري', kg(findings.estimatedWeightKg)],
          ['ملاحظات الموظف', v.notes],
          ['توصيات الموظف', v.recommendations],
        ],
      },
      { title: v.photoTitleAr, list: [...photos, ...files], empty: 'لا توجد صور' },
      receipt
        ? {
            title: 'محضر الاستلام',
            pairs: [
              ['رقم الطلب', v.sourceNumber],
              ['الجهة المسلِّمة', v.beneficiaryName],
              ['تاريخ الاستلام', printDate(lastReceipt?.receivedOn ?? v.finishedAt)],
              ['الوزن الفعلي الإجمالي', current.length ? kg(v.totalKg) : null],
              ['محضر الاستلام والتسليم الموقَّع', v.receiptReportAttachmentId ? 'مرفق في سجل الزيارة' : null],
            ],
            table: weightsTable(current),
          }
        : { title: 'نوع المواد المستلمة ووزنها', table: weightsTable(v.receipts) },
      {
        title: 'سجلات أوزان صُحّحت (لا تدخل في الإجمالي)',
        list: receipt
          ? corrected.map(
              (r) =>
                `${r.number} — ${r.lines.map((l) => `${l.materialName}: ${kg(l.weightKg)}`).join('، ')} — صُحّح`,
            )
          : [],
      },
      {
        title: 'سجل الزيارة',
        table: {
          head: ['التاريخ', 'الإجراء', 'التفاصيل', 'بواسطة'],
          rows: v.events.map((e) => [
            printDateTime(e.at),
            VISIT_EVENT_AR[e.type] ?? e.type,
            eventNote(e),
            e.byName,
          ]),
        },
      },
    ];
    const html = await printDocument(req, {
      title: receipt ? 'تقرير الزيارة ومحضر الاستلام' : 'تقرير الزيارة',
      code: v.number,
      ribbon: v.state === 'done' ? null : `الزيارة ${v.stateAr} — ليس تقريراً نهائياً`,
      pairs: [
        ['نوع الزيارة', v.typeAr],
        ['حالة الزيارة', v.late ? `${v.stateAr} — متأخرة` : v.stateAr],
        [REASON_AR[v.state] ?? 'السبب', v.reason],
        ['آخر زيارة للطلب', v.final ? 'نعم' : null],
        // The request's kind and service as the page's «فتح الطلب» shows them to those who may open it; its number for all
        // (the visit's own log names it).
        [
          'الطلب المرتبط',
          [v.can.openJob ? OPS_SOURCE_AR[v.sourceType] : '', v.sourceNumber].filter(Boolean).join(' '),
        ],
        ['نوع الخدمة', v.can.openJob ? job?.serviceAr : null],
        ['القسم المحيل', v.departmentAr],
        ['الجهة', v.beneficiaryName],
        ['مسؤول التواصل', v.contact.name],
        ['جوال التواصل', v.contact.phone],
        ['المنطقة والمدينة', [v.region, v.city].filter(Boolean).join(' — ')],
        ['العنوان', v.address],
        ['الموقع على الخريطة', place({ lat: v.lat, lng: v.lng }) || v.locationUrl],
        ['تاريخ الزيارة', printDate(v.scheduledStart)],
        [
          'وقت الزيارة',
          `${hourMinute.format(new Date(v.scheduledStart))} — ${hourMinute.format(new Date(v.scheduledEnd))}`,
        ],
        [
          'الموظف أو الفريق المسؤول',
          [v.teamName, ...v.assignees.map((a) => a.fullNameAr)].filter(Boolean).join('، '),
        ],
        ['المركبة', v.vehicle ? [v.vehicle.plate, v.vehicle.typeLabel].filter(Boolean).join(' — ') : null],
        ['بدء الزيارة', printDateTime(v.startedAt)],
        ['الموقع عند البدء', place(v.startLocation as Place)],
        ['انتهاء الزيارة', printDateTime(v.finishedAt)],
        ['الموقع عند الإنهاء', place(v.finishLocation as Place)],
      ],
      sections,
      signatures: receipt
        ? ['المستلم — الموظف الميداني', 'المسلِّم — مندوب الجهة', 'مكتب التشغيل']
        : ['الموظف الميداني', 'مندوب الجهة', 'مكتب التشغيل'],
    });
    return { html, resourceId: v._id };
  },
});
