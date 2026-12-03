import { Types, type FilterQuery } from 'mongoose';
import { COLLECTION_STATE_AR, INVOICE_SOURCE_AR, INVOICE_STATUS_AR, type InvoiceSource, type InvoiceStatus } from '@eayni/shared';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { userNames } from './access';
import { ISSUED, Invoice } from './invoices.model';

/**
 * «سجل الفواتير الصادرة» on the core export builder [FIN §7 ب «إمكانية تصدير سجل الفواتير إلى Excel»; DECISIONS §30, F5]:
 * the invoices Finance recorded, with the program's number beside the system's, filtered by issue date, state and
 * source. The scope is the caller's own `finance.invoices` export scope (Finance all; nobody else holds export).
 */
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const money = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'money' });
const date = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'date' });
const sar = (h: number | null | undefined) => (typeof h === 'number' ? h / 100 : '');
const day = /^\d{4}-\d{2}-\d{2}$/;

let registered = false;
export function registerRevenueReports(): void {
  if (registered) return;
  registered = true;
  registerExportResource({
    resource: 'fin.invoices.register',
    labelAr: 'سجل الفواتير الصادرة',
    permissionResource: 'finance.invoices',
    fields: [
      plain('number', 'مرجع النظام'),
      plain('externalNumber', 'رقم الفاتورة في البرنامج المحاسبي'),
      plain('status', 'الحالة'),
      plain('kind', 'نوع الفاتورة'),
      date('issueDate', 'تاريخ الإصدار'),
      date('dueDate', 'تاريخ الاستحقاق'),
      plain('customer', 'العميل'),
      plain('customerVat', 'الرقم الضريبي للعميل'),
      plain('source', 'المصدر'),
      plain('sourceNumber', 'رقم المصدر'),
      money('subtotal', 'المبلغ قبل الضريبة'),
      money('vat', 'ضريبة القيمة المضافة'),
      money('total', 'الإجمالي'),
      money('collected', 'المحصل'),
      // Walk point 2: credit notes and customer credit settled on the invoice — total = collected + this + remaining.
      money('creditSettled', 'المسوّى بإشعار دائن'),
      plain('creditNotes', 'الإشعارات الدائنة'),
      money('remaining', 'المتبقي'),
      plain('collectionState', 'حالة التحصيل'),
      plain('owner', 'مسؤول المبيعات'),
    ],
    query: async ({ filters, authz, userId, limit }) => {
      const f: FilterQuery<unknown> = { deletedAt: null, docType: { $nin: ['credit_note', 'debit_note'] } };
      const status = typeof filters.status === 'string' && ['draft', 'issued', 'discarded'].includes(filters.status) ? filters.status : null;
      Object.assign(f, status ? { status } : ISSUED);
      const from = typeof filters.from === 'string' && day.test(filters.from) ? filters.from : null;
      const to = typeof filters.to === 'string' && day.test(filters.to) ? filters.to : null;
      if (from || to) f.issueDateTime = { ...(from ? { $gte: new Date(`${from}T00:00:00+03:00`) } : {}), ...(to ? { $lte: new Date(`${to}T23:59:59.999+03:00`) } : {}) };
      if (typeof filters.source === 'string') f.source = filters.source;
      const scope = (authz as { scope?: string }).scope;
      if (scope && scope !== 'all') f.salesOwnerUserId = new Types.ObjectId(userId);
      const rows = await Invoice.find(f).sort({ issueDateTime: 1, createdAt: 1 }).limit(limit).lean();
      const owners = await userNames(rows.map((r) => r.salesOwnerUserId));
      return rows.map((r) => ({
        number: r.number ?? '',
        externalNumber: r.externalNumber ?? '',
        status: INVOICE_STATUS_AR[(r.status ?? 'issued') as InvoiceStatus],
        kind: r.kind === 'simplified' ? 'ضريبية مبسطة' : 'ضريبية',
        issueDate: r.issueDateTime ?? '',
        dueDate: r.dueDate ?? '',
        customer: r.customer?.legalNameAr ?? r.customer?.nameAr ?? '',
        customerVat: r.customer?.vatNumber ?? '',
        source: INVOICE_SOURCE_AR[r.source as InvoiceSource] ?? r.source,
        sourceNumber: r.sourceNumber ?? r.sourceRef?.number ?? '',
        subtotal: sar(r.subtotalHalalas),
        vat: sar(r.vatTotalHalalas),
        total: sar(r.totalHalalas),
        collected: (r.status ?? 'issued') === 'issued' ? sar(r.collectedHalalas) : '',
        creditSettled: (r.status ?? 'issued') === 'issued' ? sar((r.adjustments ?? []).reduce((x, a) => x + (a.amountHalalas ?? 0), 0)) : '',
        creditNotes: [...new Set((r.adjustments ?? []).map((a) => a.noteNumber).filter(Boolean))].join('، '),
        remaining: (r.status ?? 'issued') === 'issued' ? sar(r.remainingHalalas) : '',
        collectionState: (r.status ?? 'issued') === 'issued' ? (COLLECTION_STATE_AR[r.collectionState as keyof typeof COLLECTION_STATE_AR] ?? '') : '',
        owner: owners.get(String(r.salesOwnerUserId)) ?? '',
      }));
    },
  });
}
