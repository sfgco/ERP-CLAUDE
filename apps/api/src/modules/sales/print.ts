import { PRICE_UNIT_AR, SCHEDULE_KIND_AR, SCHEDULE_STATUS_AR } from '@eayni/shared';
import { printDate, printDocument, printSar, registerPrintable } from '../../core/print/service';
import { getContract } from './contracts.service';

/**
 * «العقد الدوري» as a PDF [SAL §6.3, §7.4; DECISIONS §52 ط]: the contract's summary — customer, dates, the agreed items
 * and the schedule of deliveries and pickups — read through `getContract` (`sales.contracts` view, the rep's own
 * customers, the manager's all). The agreed price is the contract's final net price (SAL §7.3): no internal discount or
 * earlier price is on the contract. The signed file stays the contract itself; this page is its printable summary.
 */
const label = <K extends string>(map: Record<K, string>, k: unknown) => (k ? (map[k as K] ?? String(k)) : '');

registerPrintable({
  kind: 'sales.contract',
  resource: 'sales.contracts',
  permission: { resource: 'sales.contracts', action: 'view' },
  async build(req, id) {
    const c = await getContract(req, id);
    const items = (c.items ?? []) as {
      descriptionAr?: string;
      quantity?: number;
      unit?: string;
      agreedPriceHalalas?: number;
    }[];
    const schedule = (c.schedule ?? []) as {
      plannedAt: Date;
      kind: string;
      status?: string;
      doneAt?: Date;
      note?: string;
    }[];
    const html = await printDocument(req, {
      title: 'عقد',
      code: c.code ?? c.number,
      ribbon: ['active', 'expiring'].includes(c.state) ? null : c.stateAr,
      pairs: [
        ['رقم العقد', c.code ? c.number : null],
        ['العميل', c.customerName],
        ['رقم العميل', c.customerNumber],
        ['نوع العقد', c.contractType],
        ['التصنيف', c.codeClassificationAr],
        ['تاريخ البداية', printDate(c.startDate)],
        ['تاريخ النهاية', printDate(c.endDate)],
        ['المدة (أشهر)', c.durationMonths],
        ['مسؤول العقد', c.ownerName],
        ['الحالة', c.stateAr],
      ],
      sections: [
        {
          title: 'البنود',
          table: {
            head: ['#', 'البند', 'الكمية', 'الوحدة', 'السعر المتفق عليه'],
            rows: items.map((x, i) => [
              i + 1,
              x.descriptionAr,
              x.quantity,
              label(PRICE_UNIT_AR, x.unit),
              printSar(x.agreedPriceHalalas),
            ]),
          },
        },
        {
          title: 'الجدول الزمني',
          table: {
            head: ['#', 'الموعد', 'النوع', 'الحالة', 'تاريخ التنفيذ', 'ملاحظة'],
            rows: schedule.map((s, i) => [
              i + 1,
              printDate(s.plannedAt),
              label(SCHEDULE_KIND_AR, s.kind),
              label(SCHEDULE_STATUS_AR, s.status),
              printDate(s.doneAt),
              s.note,
            ]),
          },
        },
        { title: 'ملاحظات', text: c.notes },
      ],
      signatures: ['عن الجمعية', 'عن العميل'],
    });
    return { html, resourceId: String(c._id) };
  },
});
