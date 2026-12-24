import { badRequest, notFound } from '../../core/http/errors';
import {
  printDate,
  printDocument,
  printSar,
  registerPrintable,
  type PrintSpec,
  type PrintValue,
} from '../../core/print/service';
import { getIssuedReport } from './issuedReports';
import { monthlyReport, type MonthlyReportData } from './monthlyReport';

/**
 * «التقرير الشهري» of Sustainability as a PDF [SUS §4, §14; DECISIONS §26, §47 NUM2, §52 ط], laid out like its Excel
 * file (the six items, a line per material, the total): the live report of a month — `monthlyReport`, the department and
 * the executive — with no official code, and an issued copy — `getIssuedReport` — with its code and its state, its
 * figures as they were issued. The annual report already has its own printable page.
 */
type Row = MonthlyReportData['rows'][number];
const value = (r: Row, v: number | null): PrintValue =>
  v === null ? '—' : r.unit === 'halalas' ? printSar(v) : v;
const pct = (bp: number | null) => (bp === null ? '—' : `${(bp / 100).toFixed(1)}%`);

function monthlySpec(
  r: MonthlyReportData,
  code: string | null,
  ribbon: string | null,
): Omit<PrintSpec, 'organizationNameAr'> {
  const lines: PrintValue[][] = [];
  for (const row of r.rows) {
    const evidence = [...row.evidenceLinks.map((e) => e.labelAr), row.evidence.current?.text]
      .filter(Boolean)
      .join('، ');
    const first: PrintValue[] = [
      row.labelAr,
      row.target === null ? '—' : value(row, row.target),
      value(row, row.actual),
      pct(row.achievementBp),
    ];
    const tail: PrintValue[] = [evidence || '—', row.note.current?.text ?? ''];
    const materials = row.materials?.length ? row.materials : null;
    if (!materials)
      lines.push([
        ...first,
        '—',
        '—',
        row.revenueHalalas === null ? '—' : printSar(row.revenueHalalas),
        ...tail,
      ]);
    else
      materials.forEach((m, i) =>
        lines.push([
          ...(i === 0 ? first : ['', '', '', '']),
          m.materialName,
          m.kg,
          i === 0 && row.revenueHalalas !== null ? printSar(row.revenueHalalas) : '—',
          ...(i === 0 ? tail : ['', '']),
        ]),
      );
  }
  const totalKg = r.rows
    .filter((x) => x.unit === 'kg' || x.key === 'awareness')
    .reduce((s, x) => s + (x.materials ?? []).reduce((a, m) => a + m.kg, 0), 0);
  const revenue = r.rows.find((x) => x.key === 'revenue')?.actual ?? null;
  return {
    title: 'التقرير الشهري لقسم التنمية المستدامة والشراكات',
    code,
    ribbon,
    pairs: [
      ['السنة', r.year],
      ['الشهر', r.month],
      ['الفترة', `${printDate(r.from)} — ${printDate(r.to)}`],
      ['المسؤول', r.responsible.join('، ')],
    ],
    sections: [
      {
        title: 'البنود',
        table: {
          head: [
            'البند',
            'المستهدف الشهري',
            'المحقق الفعلي',
            'نسبة الإنجاز',
            'نوع المادة',
            'الوزن (كجم)',
            'الإيراد',
            'موقع الشاهد',
            'ملاحظات',
          ],
          rows: lines,
          foot: [['الإجمالي', '', '', '', '', totalKg, revenue === null ? '—' : printSar(revenue), '', '']],
        },
      },
    ],
  };
}

registerPrintable({
  kind: 'sustainability.monthly',
  resource: 'sustainability.reports',
  permission: { resource: 'sustainability.reports', action: 'view' },
  async build(req, period) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw notFound('الفترة غير صحيحة');
    const r = await monthlyReport(req, { period });
    const issued = r.issued.current?.code ?? null;
    const ribbon = issued ? `عرض حي — النسخة المصدرة لهذه الفترة: ${issued}` : 'عرض حي — بلا رقم رسمي';
    return {
      html: await printDocument(req, monthlySpec(r, null, ribbon)),
      resourceId: `monthly:${r.period}`,
    };
  },
});

registerPrintable({
  kind: 'sustainability.monthly-issued',
  resource: 'sustainability.reports',
  permission: { resource: 'sustainability.reports', action: 'view' },
  async build(req, id) {
    const copy = await getIssuedReport(req, id);
    if (copy.kind !== 'monthly') throw badRequest('للتقرير السنوي صفحة طباعة خاصة به');
    const ribbon =
      copy.state === 'issued'
        ? null
        : copy.state === 'superseded' && copy.supersededByCode
          ? `${copy.stateAr} ${copy.supersededByCode}`
          : [copy.stateAr, copy.cancelReason].filter(Boolean).join(' — ');
    const html = await printDocument(
      req,
      monthlySpec(copy.report as unknown as MonthlyReportData, copy.code, ribbon),
    );
    return { html, resourceId: copy._id };
  },
});
