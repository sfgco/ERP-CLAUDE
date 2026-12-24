import { Types } from 'mongoose';
import { PRICE_UNIT_AR, SCHEDULE_KIND_AR, SCHEDULE_STATUS_AR, type CustomerCodeKind } from '@eayni/shared';
import {
  printDate,
  printDocument,
  printSar,
  registerPrintable,
  type PrintValue,
} from '../../core/print/service';
import { customerLabels } from '../crm/service';
import { getContract } from './contracts.service';
import { customerDocuments } from './customerFile';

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

/**
 * «مستندات العميل» as a PDF [SAL §7.3; POL-ADM-001; DECISIONS §52 ط, ح]: the card of the customer file, as its reader
 * sees it. It is read through `customerDocuments` — the very function `GET /sales/customers/:id/documents` serves the
 * card with — behind the same `crm.customers` view, so whoever gets the card gets the print (the representative his own
 * customers, the Sales manager and the executive all of them) and whoever the card refuses gets the same status (403
 * without the grant, 404 for a customer outside his scope). The rows are the card's: the documents still before their
 * approval with «يصدر الرمز عند الاعتماد» and their own state, then every code with its kind, classification, internal
 * reference, issue date, state and the card's one note — no amount, no discount, no note of the document. An empty
 * card prints its own empty sentence; a reader who may see none of the lists, its «لا تملك صلاحية» sentence. Codes and
 * states only, so not a sensitive download; no ribbon and no signature lines (it is a list, not a document to sign).
 */
const CODE_KIND_AR: Record<CustomerCodeKind, string> = {
  quote: 'عرض سعر',
  contract: 'عقد',
  certificate: 'شهادة تعاون',
  sus_certificate: 'شهادة مبادرة',
};
/** The card's words (`sales.customers.docs` in the web's locale file), the same on paper. */
const CARD_AR = {
  awaiting: 'يصدر الرمز عند الاعتماد',
  empty: 'لا توجد مستندات برمز رسمي بعد',
  noAccess: 'لا تملك صلاحية الاطلاع على هذه القائمة',
  amendedBy: 'استُبدل بالإصدار المعدّل',
  amends: 'إصدار معدّل من',
  cancelReason: 'سبب الإلغاء:',
};
type CodeRow = NonNullable<Awaited<ReturnType<typeof customerDocuments>>['codes']>[number];
/** The note under a code on the card (`codeNote` in `CustomerCodes.tsx`): what replaced it, why it was cancelled, or what it amends. */
function codeNoteAr(c: Pick<CodeRow, 'state' | 'amendsCode' | 'amendedBy' | 'cancelReason'>): string {
  if (c.state === 'superseded' && c.amendedBy) return `${CARD_AR.amendedBy} ${c.amendedBy}`;
  if (c.state === 'cancelled' && c.cancelReason) return `${CARD_AR.cancelReason} ${c.cancelReason}`;
  if (c.amendsCode) return `${CARD_AR.amends} ${c.amendsCode}`;
  return '';
}

registerPrintable({
  kind: 'sales.customer-documents',
  resource: 'crm.customers',
  permission: { resource: 'crm.customers', action: 'view' },
  async build(req, id) {
    const d = await customerDocuments(req, id);
    // A valid id may be written in capitals; the labels map and the audit entry use the stored form.
    const key = new Types.ObjectId(id).toHexString();
    const customer = (await customerLabels([key])).get(key);
    const rows: PrintValue[][] =
      d.codes === null
        ? []
        : [
            ...(d.codesPending ?? []).map((p) => [
              CARD_AR.awaiting,
              CODE_KIND_AR[p.kind],
              '',
              p.version > 1 ? `${p.recordNumber} v${p.version}` : p.recordNumber,
              '',
              p.stateAr,
              '',
            ]),
            ...d.codes.map((c) => [
              c.code,
              CODE_KIND_AR[c.kind],
              c.classificationAr,
              c.recordNumber,
              printDate(c.issuedAt),
              c.stateAr,
              codeNoteAr(c),
            ]),
          ];
    const html = await printDocument(req, {
      title: 'مستندات العميل',
      pairs: [
        ['العميل', customer?.nameAr],
        ['رقم العميل', customer?.number],
      ],
      sections: [
        {
          title: 'المستندات ورموزها الرسمية',
          table: {
            head: ['الرمز', 'نوع المستند', 'التصنيف', 'المرجع الداخلي', 'تاريخ الإصدار', 'الحالة', 'ملاحظة'],
            rows,
          },
          empty: d.codes === null ? CARD_AR.noAccess : CARD_AR.empty,
        },
      ],
    });
    return { html, resourceId: key };
  },
});
