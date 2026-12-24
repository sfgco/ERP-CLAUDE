import { notFound } from '../../core/http/errors';
import { printDocument, registerPrintable } from '../../core/print/service';
import { riyadhDay } from './access';
import { getIssuedReport } from './coding';
import { monthlyReport, monthlyReportBlocks } from './monthlyReport';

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
