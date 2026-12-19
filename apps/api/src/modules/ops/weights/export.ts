import { z } from 'zod';
import { OPS_RECEIPT_SOURCE_AR, listOpsReceiptsQuerySchema, type OpsReceiptSource } from '@eayni/shared';
import { badRequest } from '../../../core/http/errors';
import { registerExportResource, type ExportField, type ExportFooterRow } from '../../../core/export/service';
import { entityNames } from '../../sustainability/weightsPort';
import { listMaterials } from './materials';
import { WeightReceipt } from './model';
import { countedKg, receiptFilter, receiptTotals } from './service';

/**
 * The export of «التقرير اليومي لعمليات الاستلام والأوزان» [OPS §5, §6; SUS §10; DECISIONS §44 N6 — Q31, Q32, Q33]: what
 * the page `/ops/weights` shows, with the page's own filters, through the core export builder.
 *  - a row for each receipt, a column for each material of the one list, in kilograms as numbers;
 *  - the totals under the rows, in kilograms and in tons, and a subtotal for each source — read from the store over
 *    the whole filter, so they equal the page's cards whatever the file holds;
 *  - a corrected row only when asked for, with the column that says so, and never in a total;
 *  - the right that exists: `ops.reports:export` — the Operations manager and the executive.
 * It is the page's export, not an eighth report of [OPS §6]: its name is outside `ops.report.*`.
 */
export const OPS_DAILY_WEIGHTS_EXPORT = 'ops.weights.daily';

const filtersSchema = listOpsReceiptsQuerySchema
  .pick({ from: true, to: true, sourceType: true, region: true, materialCode: true })
  .extend({ includeCorrected: z.boolean().optional() });
type Filters = z.infer<typeof filtersSchema>;
function filtersOf(raw: Record<string, unknown>): Filters {
  const p = filtersSchema.safeParse(raw);
  if (!p.success) throw badRequest('فلاتر التقرير غير صحيحة');
  if (p.data.from && p.data.to && p.data.from > p.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return p.data;
}

const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const BEFORE: ExportField[] = [
  plain('receivedOn', 'تاريخ الاستلام'),
  plain('number', 'رقم سجل الوزن'),
  plain('source', 'مصدر الاستلام'),
  plain('sourceNumber', 'رقم الطلب'),
  plain('sourceLabel', 'اسم المبادرة أو الطلب'),
  plain('entity', 'اسم الجهة'),
  plain('region', 'المنطقة'),
];
const AFTER: ExportField[] = [
  plain('totalKg', 'الإجمالي (كجم)'),
  plain('by', 'سجّله'),
  { key: 'at', labelAr: 'وقت التسجيل', kind: 'datetime' },
  plain('notes', 'ملاحظات'),
  plain('corrected', 'صُحّح بسجل أحدث'),
  plain('correctionReason', 'سبب التصحيح'),
];
/** The column of a material: its code keeps the key steady when its name is edited. */
export const materialColumn = (code: string) => `m:${code}`;
const tons = (kg: number) => Math.round(kg) / 1000;

export function registerDailyWeightsExport(): void {
  registerExportResource({
    resource: OPS_DAILY_WEIGHTS_EXPORT,
    labelAr: 'التقرير اليومي لعمليات الاستلام والأوزان',
    permissionResource: 'ops.reports',
    fields: [...BEFORE, ...AFTER],
    // Every material of the list, the inactive ones too: a receipt of an earlier month may carry one.
    liveFields: async () => [
      ...BEFORE,
      ...(await listMaterials()).map((m) => plain(materialColumn(m.code), `${m.nameAr} (كجم)`)),
      ...AFTER,
    ],
    query: async ({ filters, limit, fields }) => {
      const f = filtersOf(filters);
      // A corrected row is never left unmarked in a file [DECISIONS §44 N6, Q34].
      if (f.includeCorrected && fields && !fields.includes('corrected'))
        throw badRequest('عند إظهار السجلات التي صُحّحت يلزم تصدير عمود «صُحّح بسجل أحدث»', [
          { path: 'fields', message: 'أضف عمود «صُحّح بسجل أحدث»' },
        ]);
      const rows = await WeightReceipt.find(receiptFilter(f, 'ops'))
        .sort({ receivedOn: -1, at: -1 })
        .limit(limit)
        .lean();
      const entities = await entityNames(rows.filter((r) => r.entityId).map((r) => r.entityId));
      return rows.map((r) => ({
        receivedOn: r.receivedOn,
        number: r.number,
        source: OPS_RECEIPT_SOURCE_AR[r.sourceType as OpsReceiptSource] ?? r.sourceType,
        sourceNumber: r.sourceNumber ?? '',
        sourceLabel: r.sourceLabel ?? '',
        entity: r.entityId ? (entities.get(String(r.entityId)) ?? '') : '',
        region: r.region ?? '',
        // With a material chosen, the row carries that material only, as the page and its totals do.
        ...Object.fromEntries(
          r.lines
            .filter((l) => !f.materialCode || l.materialCode === f.materialCode)
            .map((l) => [materialColumn(l.materialCode), l.weightKg]),
        ),
        totalKg: countedKg(r, f.materialCode),
        by: r.byName ?? '',
        at: r.at,
        notes: r.notes ?? '',
        corrected: r.supersededById ? 'نعم' : '',
        correctionReason: r.correctionReason ?? '',
      }));
    },
    footer: async ({ filters, limit, rows }) => {
      const f = filtersOf(filters);
      const t = await receiptTotals(f, 'ops');
      const line = (
        labelAr: string,
        byMaterial: { materialCode: string; kg: number }[],
        kg: number,
        unit: (kg: number) => number = (x) => x,
      ): ExportFooterRow => ({
        labelAr,
        values: {
          ...Object.fromEntries(byMaterial.map((m) => [materialColumn(m.materialCode), unit(m.kg)])),
          totalKg: unit(kg),
        },
      });
      const out: ExportFooterRow[] = [
        { labelAr: `عدد الاستلامات: ${t.receipts}` },
        line('الإجمالي (كجم)', t.byMaterial, t.totalKg),
        line('الإجمالي (طن)', t.byMaterial, t.totalKg, tons),
        ...t.bySource.map((s) =>
          line(`مجموع «${s.labelAr}» (كجم) — عدد الاستلامات: ${s.receipts}`, s.byMaterial, s.kg),
        ),
      ];
      if (f.includeCorrected)
        out.push({ labelAr: 'السجلات التي صُحّحت معروضة للاطلاع ولا تدخل في أي مجموع' });
      // A file cut at the builder's limit says so; its totals are still those of the whole filter.
      if (rows >= limit) {
        const all = await WeightReceipt.countDocuments(receiptFilter(f, 'ops'));
        if (all > rows)
          out.push({ labelAr: `الملف يعرض أحدث ${rows} سجل من ${all}؛ المجاميع تشمل الفترة كلها` });
      }
      return out;
    },
  });
}
