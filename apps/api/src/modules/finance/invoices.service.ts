import { randomUUID } from 'node:crypto';
import { Types, type QueryFilter } from 'mongoose';
import { COLLECTION_STATE_AR, INVOICE_DOC_TYPE_AR, INVOICE_NOTE_STATE_AR, invoiceNoteState, type InvoiceNoteState, INVOICE_ISSUER_AR, INVOICE_SOURCE_AR, INVOICE_STATUS_AR, PAYMENT_METHOD_AR, PRICE_UNITS, PRICE_UNIT_AR, VAT_RATE_BP, ZATCA_STATE_AR, type InvoiceDocType, type InvoiceIssuer, type InvoiceSource, type InvoiceStatus, type PriceUnit } from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { EmailMessage } from '../../core/email/model';
import { financeUserIds } from './access';
import { sellerLogo } from './seller';
import { escapeHtml, htmlDocument } from '../../core/templates/render';
import { Party } from '../../core/parties/model';
import { withTransaction } from '../../db';
import { customerLabels, permissionOn, salesManagerUserIds, userNames } from '../crm/service';
import { customerPartyId } from '../crm/service';
import {
  orderForInvoicing,
  attachInvoiceToOrder,
  serviceTypeOfSource,
} from '../sales/orders.service';
import { contractForInvoicing, claimScheduleEntries } from '../sales/contracts.service';
import { ISSUED, Invoice, type InvoiceDoc } from './invoices.model';

/**
 * Invoice register (Finance phase 0, DECISIONS §20 Q14) [SAL §7.3, FIN §7, §10]. Option A (Q4): Finance records the
 * invoice issued in the current accounting system against an open sales order; lines and customer come from the order
 * (no re-entry). Sales reads invoice and collection status. Payments are append-only and the collection state derives
 * from them; nothing is paid twice because every payment hangs on its invoice.
 */
const isFinance = (req: AuthedRequest) =>
  req.auth.roleCodes.includes('finance_staff') || req.auth.roleCodes.includes('finance_manager');

export function scopeFilter(
  req: AuthedRequest,
  eff: { scope: string; departmentIds: string[] },
): QueryFilter<unknown> {
  if (eff.scope === 'all') return {};
  if (eff.scope === 'department')
    return {
      $or: [
        { salesDepartmentId: { $in: eff.departmentIds.map((d) => new Types.ObjectId(d)) } },
        { salesOwnerUserId: req.auth.user._id },
      ],
    };
  return { salesOwnerUserId: req.auth.user._id };
}
export async function canAccessInvoice(req: AuthedRequest, id: string): Promise<boolean> {
  const eff = await permissionOn(req, 'finance.invoices', 'view');
  // A draft is Finance's working paper: only the Finance roles see it (F5, Q2).
  return !!eff && !!(await Invoice.exists({ _id: id, deletedAt: null, ...(isFinance(req) ? {} : ISSUED), ...scopeFilter(req, eff) }));
}

/**
 * Who sends an issued invoice to the customer besides Finance [SAL §7.3 «مشاركة الفاتورة من البريد الإلكتروني الخاص
 * بالموظف إلى بريد العميل مباشرة»; DECISIONS §42 Q18 — R6]: the customer's Sales owner on the invoice — the one whose own
 * reach reads it — and the Sales manager of its department. An invoice only: a credit or debit note is sent by Finance.
 * The caller must already read the invoice; the program's PDF is required by the send itself.
 */
export async function salesMaySendInvoice(
  req: AuthedRequest,
  inv: { docType?: string | null; salesOwnerUserId?: unknown; salesDepartmentId?: unknown },
): Promise<boolean> {
  if ((inv.docType ?? 'invoice') !== 'invoice') return false;
  const me = String(req.auth.user._id);
  if (inv.salesOwnerUserId && String(inv.salesOwnerUserId) === me) return true;
  return !!inv.salesDepartmentId && (await salesManagerUserIds(String(inv.salesDepartmentId))).includes(me);
}

/** «البيانات الرسمية للجمعية» as the Finance manager entered them — frozen on each invoice when it is recorded (Q10). */
export async function sellerSnapshot() {
  const p = (await getSetting('finance.sellerProfile')) as Record<string, string | undefined>;
  return { legalNameAr: p.legalNameAr ?? '', legalNameEn: p.legalNameEn ?? '', vatNumber: p.vatNumber ?? '', crNumber: p.crNumber ?? '', nationalAddress: p.nationalAddress ?? '', phone: p.phone ?? '', email: p.email ?? '' };
}
/** Every line carries a unit from the price list's units — kg or ton for anything sold by weight (DECISIONS §30 Q10). */
export function assertUnits(lines: { unit?: string | null; descriptionAr?: string | null }[]) {
  const bad = lines.map((l, i) => ({ l, i })).filter(({ l }) => !l.unit || !(PRICE_UNITS as readonly string[]).includes(l.unit));
  if (bad.length)
    throw badRequest('الوحدة مطلوبة لكل بند (كجم أو طن لكل ما يباع بالوزن)', bad.map(({ i }) => ({ path: `lines.${i}.unit`, message: 'الوحدة مطلوبة' })));
}
/** The customer's legal snapshot at the time it is taken (FIN §7 content); the phone comes from the customer file. */
export async function customerSnapshot(customerId: unknown, partyId?: unknown) {
  const [labels, pid] = await Promise.all([customerId ? customerLabels([customerId]) : new Map(), customerId && !partyId ? customerPartyId(String(customerId)) : Promise.resolve(partyId ? String(partyId) : null)]);
  const party = pid ? await Party.findById(pid).lean() : null;
  const cust = customerId ? (labels as Map<string, { nameAr: string }>).get(String(customerId)) : undefined;
  return {
    partyId: party?._id,
    customer: { nameAr: cust?.nameAr ?? party?.legalNameAr, legalNameAr: party?.legalNameAr, vatNumber: party?.vatNumber, crNumber: party?.crNumber, nationalAddress: party?.nationalAddress, phone: party?.phone },
  };
}

/**
 * «حالة التحصيل» [FIN §7 أ; DECISIONS §30 Q12]: «محصل بالكامل» when nothing remains; else «متأخر» once the due date has
 * passed — it wins over «محصل جزئياً»; else «محصل جزئياً» when something was collected; else «مستحق». The collected
 * amount is always shown beside the state.
 */
export function collectionState(
  inv: { totalHalalas: number; collectedHalalas: number; dueDate: Date; remainingHalalas?: number | null },
  now = new Date(),
) {
  // F7: a credit note or a customer credit lowers what remains without cash — what remains decides (Q7, Q12).
  const remaining = typeof inv.remainingHalalas === 'number' ? inv.remainingHalalas : inv.totalHalalas - inv.collectedHalalas;
  if (remaining <= 0) return 'collected';
  if (inv.dueDate < now) return 'overdue';
  return remaining < inv.totalHalalas ? 'partially_collected' : 'due';
}

type InvoiceSourceInput = {
  salesOrderId?: string;
  contractId?: string;
  periodFrom?: string;
  periodTo?: string;
  scheduleEntryIds?: string[];
};
export interface InvoiceLine {
  itemId?: Types.ObjectId | string;
  productCode?: string;
  opsJobId?: Types.ObjectId | string;
  descriptionAr: string;
  unit?: string;
  quantity: number;
  unitPriceHalalas: number;
  lineTotalHalalas: number;
  vatRateBp: number;
  vatHalalas: number;
  taxCategory: string;
}
interface Totals {
  subtotalHalalas: number;
  vatTotalHalalas: number;
  totalHalalas: number;
}
export const halfUp = (n: number) => Math.floor(n + 0.5);
export function lineFrom(l: {
  itemId?: string | Types.ObjectId;
  descriptionAr: string;
  unit?: string;
  quantity: number;
  unitPriceHalalas: number;
  vatRateBp?: number;
  productCode?: string;
  opsJobId?: string | Types.ObjectId;
}): InvoiceLine {
  // A weighed quantity in tons may carry three decimals; the money stays whole halalas.
  const lineTotal = halfUp(l.quantity * l.unitPriceHalalas);
  const vatRateBp = l.vatRateBp ?? VAT_RATE_BP;
  return {
    itemId: l.itemId,
    ...(l.productCode ? { productCode: l.productCode } : {}),
    ...(l.opsJobId ? { opsJobId: l.opsJobId } : {}),
    descriptionAr: l.descriptionAr,
    unit: l.unit,
    quantity: l.quantity,
    unitPriceHalalas: l.unitPriceHalalas,
    lineTotalHalalas: lineTotal,
    vatRateBp,
    vatHalalas: halfUp((lineTotal * vatRateBp) / 10_000),
    taxCategory: 'S',
  };
}
export const totalsOf = (lines: InvoiceLine[]): Totals => {
  const subtotalHalalas = lines.reduce((a, l) => a + l.lineTotalHalalas, 0);
  const vatTotalHalalas = lines.reduce((a, l) => a + l.vatHalalas, 0);
  return { subtotalHalalas, vatTotalHalalas, totalHalalas: subtotalHalalas + vatTotalHalalas };
};
const riyadhDayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const riyadhDayEnd = (d: string) => new Date(`${d}T23:59:59.999+03:00`);

export interface InvoicePrefill {
  source: 'order' | 'contract';
  sourceNumber: string;
  salesOrderId?: string;
  contractId?: string;
  customerId: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  departmentId: Types.ObjectId;
  lines: InvoiceLine[];
  totals: Totals;
  /** Order only: what may still be invoiced on it. */
  remainingHalalas: number | null;
  periodFrom?: Date;
  periodTo?: Date;
  scheduleEntryIds: string[];
  scheduleEntries: {
    _id: string;
    plannedAt: Date;
    kind: string;
    doneAt?: Date | null;
    quantities?: unknown;
  }[];
  previousInvoices: { _id: Types.ObjectId; number: string; externalNumber: string; totalHalalas: number }[];
}

/**
 * Prefill from the source [SAL §7.3 «بناءً على أمر البيع أو العقد المعتمد», FIN §7 no re-entry]:
 * - order → its lines; totals = what is still un-invoiced (several invoices per order, sum ≤ order total);
 * - contract → the schedule entries done in the period (or the given ones) that no invoice covers yet; lines = contract
 *   items × the quantities recorded on those entries (an entry without recorded quantities counts one unit of each
 *   «زيارة» item). An entry is never invoiced twice.
 */
export async function prefillInvoice(src: InvoiceSourceInput): Promise<InvoicePrefill> {
  if (src.salesOrderId) {
    const order = await orderForInvoicing(src.salesOrderId);
    if (!order) throw notFound('أمر البيع غير موجود');
    if (!['open', 'partially_invoiced'].includes(order.state))
      throw conflict('أمر البيع مفوتر بالكامل أو مغلق', { code: 'order_not_invoiceable' });
    const previous = await Invoice.find({ salesOrderId: order._id, deletedAt: null, ...ISSUED })
      .select('number externalNumber totalHalalas subtotalHalalas vatTotalHalalas')
      .lean();
    const invoiced = order.invoicedHalalas ?? 0;
    const totals: Totals = previous.length
      ? {
          subtotalHalalas: Math.max(
            0,
            order.subtotalHalalas - previous.reduce((a, p) => a + p.subtotalHalalas, 0),
          ),
          vatTotalHalalas: Math.max(
            0,
            order.vatTotalHalalas - previous.reduce((a, p) => a + p.vatTotalHalalas, 0),
          ),
          totalHalalas: Math.max(0, order.totalHalalas - invoiced),
        }
      : {
          subtotalHalalas: order.subtotalHalalas,
          vatTotalHalalas: order.vatTotalHalalas,
          totalHalalas: order.totalHalalas,
        };
    return {
      source: 'order',
      sourceNumber: order.number,
      salesOrderId: String(order._id),
      customerId: order.customerId,
      ownerUserId: order.ownerUserId,
      departmentId: order.departmentId,
      lines: order.lines.map((l) => ({
        itemId: l.itemId ?? undefined,
        descriptionAr: l.descriptionAr ?? '',
        unit: l.unit ?? undefined,
        quantity: l.quantity ?? 0,
        unitPriceHalalas: l.unitPriceHalalas ?? 0,
        lineTotalHalalas: l.lineTotalHalalas ?? 0,
        vatRateBp: l.vatRateBp ?? VAT_RATE_BP,
        vatHalalas: l.vatHalalas ?? 0,
        taxCategory: l.taxCategory ?? 'S',
      })),
      totals,
      remainingHalalas: Math.max(0, order.totalHalalas - invoiced),
      scheduleEntryIds: [],
      scheduleEntries: [],
      previousInvoices: previous.map((p) => ({
        _id: p._id,
        number: p.number,
        externalNumber: p.externalNumber,
        totalHalalas: p.totalHalalas,
      })),
    };
  }
  const contract = await contractForInvoicing(src.contractId!);
  if (!contract) throw notFound('العقد غير موجود');
  if (contract.state === 'draft') throw conflict('العقد ما زال مسودة', { code: 'contract_not_invoiceable' });
  const wanted = src.scheduleEntryIds?.length ? new Set(src.scheduleEntryIds) : null;
  const from = src.periodFrom ? riyadhDayStart(src.periodFrom) : null;
  const to = src.periodTo ? riyadhDayEnd(src.periodTo) : null;
  const entries = contract.schedule.filter((e) => {
    if (wanted) return wanted.has(String(e._id));
    const at = e.doneAt ?? e.plannedAt;
    return e.status === 'done' && !e.invoiceId && (!from || at >= from) && (!to || at <= to);
  });
  if (wanted) {
    const missing = [...wanted].filter((id) => !entries.some((e) => String(e._id) === id));
    if (missing.length) throw badRequest('بعض المواعيد غير موجودة على هذا العقد');
    const notDone = entries.filter((e) => e.status !== 'done');
    if (notDone.length) throw badRequest('لا تُفوتر إلا المواعيد المنفَّذة («تم»)');
    const already = entries.filter((e) => e.invoiceId);
    if (already.length)
      throw conflict('بعض هذه المواعيد مفوترة مسبقًا', {
        code: 'schedule_entry_invoiced',
        entryIds: already.map((e) => String(e._id)),
      });
  }
  if (!entries.length) throw badRequest('لا توجد مواعيد منفَّذة غير مفوترة في هذه الفترة');
  const lines: InvoiceLine[] = [];
  for (const item of contract.items) {
    let qty = 0;
    for (const e of entries) {
      if (e.quantities) {
        const match = e.quantities.find(
          (q) =>
            (item.itemId && q.itemId && String(q.itemId) === String(item.itemId)) ||
            (!!q.descriptionAr && q.descriptionAr === item.descriptionAr),
        );
        qty += match?.quantity ?? 0;
      } else if (item.unit === 'visit') qty += 1;
    }
    if (qty > 0)
      lines.push(
        lineFrom({
          itemId: item.itemId ?? undefined,
          descriptionAr: item.descriptionAr ?? '',
          unit: item.unit ?? undefined,
          quantity: qty,
          unitPriceHalalas: item.agreedPriceHalalas ?? 0,
        }),
      );
  }
  if (!lines.length) throw badRequest('لا كميات مسجَّلة على المواعيد المنفَّذة في هذه الفترة');
  const dates = entries.map((e) => (e.doneAt ?? e.plannedAt).getTime());
  const previous = await Invoice.find({ contractId: contract._id, deletedAt: null, ...ISSUED })
    .select('number externalNumber totalHalalas')
    .lean();
  return {
    source: 'contract',
    sourceNumber: contract.number,
    contractId: String(contract._id),
    customerId: contract.customerId,
    ownerUserId: contract.ownerUserId,
    departmentId: contract.departmentId,
    lines,
    totals: totalsOf(lines),
    remainingHalalas: null,
    periodFrom: from ?? new Date(Math.min(...dates)),
    periodTo: to ?? new Date(Math.max(...dates)),
    scheduleEntryIds: entries.map((e) => String(e._id)),
    scheduleEntries: entries.map((e) => ({
      _id: String(e._id),
      plannedAt: e.plannedAt,
      kind: e.kind,
      doneAt: e.doneAt,
      quantities: e.quantities,
    })),
    previousInvoices: previous.map((p) => ({
      _id: p._id,
      number: p.number,
      externalNumber: p.externalNumber,
      totalHalalas: p.totalHalalas,
    })),
  };
}
export async function prefillForFinance(req: AuthedRequest, src: InvoiceSourceInput) {
  if (!isFinance(req)) throw forbidden('تسجيل الفواتير من صلاحيات القسم المالي');
  return prefillInvoice(src);
}

export async function registerInvoice(
  req: AuthedRequest,
  input: InvoiceSourceInput & {
    kind: 'tax' | 'simplified';
    externalNumber: string;
    issueDateTime: string;
    dueDate: string;
    lines?: {
      itemId?: string;
      descriptionAr: string;
      unit?: string;
      quantity: number;
      unitPriceHalalas: number;
      vatRateBp?: number;
    }[];
    totals?: Totals;
    differenceReason?: string;
    pdfAttachmentId?: string;
    notes?: string;
  },
) {
  if (!isFinance(req)) throw forbidden('تسجيل الفواتير من صلاحيات القسم المالي');
  const pre = await prefillInvoice(input);
  if (await Invoice.exists({ externalNumber: input.externalNumber }))
    throw conflict('رقم الفاتورة مسجَّل مسبقًا', { code: 'duplicate_invoice' });
  // Option A: Finance records the issued invoice's actual figures; a difference from the prefilled ones needs a reason.
  const lines = input.lines ? input.lines.map(lineFrom) : pre.lines;
  assertUnits(lines);
  const totals = input.totals ?? (input.lines ? totalsOf(lines) : pre.totals);
  const differs =
    totals.totalHalalas !== pre.totals.totalHalalas ||
    totals.subtotalHalalas !== pre.totals.subtotalHalalas ||
    totals.vatTotalHalalas !== pre.totals.vatTotalHalalas;
  if (differs && !input.differenceReason?.trim())
    throw badRequest('تختلف مبالغ الفاتورة عن المبالغ المعبَّأة من المصدر؛ اذكر سبب الفرق', [
      { path: 'differenceReason', message: 'سبب الفرق مطلوب' },
    ]);
  if (pre.remainingHalalas !== null && totals.totalHalalas > pre.remainingHalalas)
    throw badRequest('إجمالي الفاتورة يتجاوز المتبقي غير المفوتر من أمر البيع', [
      { path: 'totals', message: `المتبقي ${pre.remainingHalalas}` },
    ]);
  const snap = await customerSnapshot(pre.customerId);
  const cust = { nameAr: snap.customer.nameAr };
  const seller = await sellerSnapshot();
  const actor = actorFrom(req);
  const issueDateTime = new Date(input.issueDateTime);
  const dueDate = riyadhDayEnd(input.dueDate);
  const difference = differs
    ? {
        halalas: totals.totalHalalas - pre.totals.totalHalalas,
        reason: input.differenceReason!.trim(),
        byUserId: req.auth.user._id,
      }
    : undefined;
  const serviceType = await serviceTypeOfSource({
    salesOrderId: pre.salesOrderId,
    contractId: pre.contractId,
  });
  const inv = await withTransaction(async (session) => {
    const number = await nextNumber('invoice', session);
    const sequence = Number(number.split('-').pop());
    const [doc] = await Invoice.create(
      [
        {
          number,
          status: 'issued',
          issuer: 'external_program',
          docType: 'invoice',
          kind: input.kind,
          externalNumber: input.externalNumber,
          source: pre.source,
          sourceNumber: pre.sourceNumber,
          salesOrderId: pre.salesOrderId,
          contractId: pre.contractId,
          periodFrom: pre.periodFrom,
          periodTo: pre.periodTo,
          scheduleEntryIds: pre.scheduleEntryIds,
          customerId: pre.customerId,
          partyId: snap.partyId,
          salesOwnerUserId: pre.ownerUserId,
          salesDepartmentId: pre.departmentId,
          serviceType,
          issueDateTime,
          dueDate,
          customer: snap.customer,
          seller,
          lines,
          subtotalHalalas: totals.subtotalHalalas,
          vatTotalHalalas: totals.vatTotalHalalas,
          totalHalalas: totals.totalHalalas,
          prefilled: pre.totals,
          difference,
          collectedHalalas: 0,
          remainingHalalas: totals.totalHalalas,
          collectionState: collectionState({
            totalHalalas: totals.totalHalalas,
            collectedHalalas: 0,
            dueDate,
          }),
          zatca: { uuid: randomUUID(), sequence, state: 'pending' },
          pdfAttachmentId: input.pdfAttachmentId,
          notes: input.notes,
          issuedByUserId: req.auth.user._id,
          // The one-call registration prepares and issues at once (plan §2.1 item 6).
          preparedByUserId: req.auth.user._id,
          history: [{ at: new Date(), type: 'issued', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, note: `${input.externalNumber}` }],
        },
      ],
      { session, ordered: true },
    );
    if (input.pdfAttachmentId)
      await claimAttachments([input.pdfAttachmentId], 'invoice', String(doc._id), req.auth.user._id, session);
    // Conditional writes on the source (S3 fix 2): a concurrent registration cannot exceed the order or re-invoice an entry.
    if (pre.source === 'order') {
      const ok = await attachInvoiceToOrder(pre.salesOrderId!, String(doc._id), totals.totalHalalas, session);
      if (!ok)
        throw conflict(
          'سُجِّلت فاتورة أخرى على أمر البيع في الوقت نفسه أو تجاوز المجموع إجماليه، حدّث الصفحة',
          {
            code: 'order_invoicing_conflict',
          },
        );
    } else {
      const ok = await claimScheduleEntries(pre.contractId!, pre.scheduleEntryIds, String(doc._id), session);
      if (!ok)
        throw conflict('فُوتر بعض هذه المواعيد في الوقت نفسه، حدّث الصفحة', {
          code: 'schedule_entry_invoiced',
        });
    }
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'finance.invoices',
        resourceId: String(doc._id),
        after: {
          number,
          externalNumber: input.externalNumber,
          source: pre.source,
          sourceNumber: pre.sourceNumber,
          total: doc.totalHalalas,
          prefilledTotal: pre.totals.totalHalalas,
          difference,
          scheduleEntryIds: pre.scheduleEntryIds,
        },
      },
      session,
    );
    await publish(
      {
        type: 'finance.invoice.issued',
        aggregateType: 'invoice',
        aggregateId: String(doc._id),
        payload: {
          number,
          source: pre.source,
          salesOrderId: pre.salesOrderId,
          contractId: pre.contractId,
          customerId: String(pre.customerId),
          totalHalalas: doc.totalHalalas,
        },
        actorUserId: actor.userId,
      },
      session,
    );
    return doc;
  });
  // Notification 11 [SAL §14]: the Sales owner and managers.
  await notify({
    userIds: [
      ...new Set([String(pre.ownerUserId), ...(await salesManagerUserIds(String(pre.departmentId)))]),
    ].filter((u) => u !== String(req.auth.user._id)),
    type: 'finance.invoice.issued',
    bodyAr: `${inv.number} (${input.externalNumber}) — ${cust?.nameAr ?? ''} — ${pre.sourceNumber}: ${(inv.totalHalalas / 100).toLocaleString('ar-SA-u-nu-latn')} ر.س${difference ? ` (فرق عن المصدر: ${difference.reason})` : ''}`,
    link: `/finance/invoices/${inv._id}`,
    data: { invoiceId: String(inv._id) },
  });
  return getInvoice(req, String(inv._id));
}

/**
 * «تسجيل تحصيل» on one invoice — kept for the invoice page and the Sales samples. Since F6 it is a receipt of the receipts
 * ledger with one allocation (DECISIONS §30 Q5): proof required while `finance.receiptProofRequired` is on.
 */
export async function recordPayment(
  req: AuthedRequest,
  id: string,
  input: {
    amountHalalas: number;
    paidAt?: string;
    method: string;
    reference?: string;
    proofAttachmentId?: string;
  },
) {
  const { recordInvoicePayment } = await import('./receipts.service');
  return recordInvoicePayment(req, id, input);
}

export interface ListInvoicesQuery {
  page: number;
  limit: number;
  customerId?: string;
  salesOrderId?: string;
  contractId?: string;
  collectionState?: string;
  overdue?: boolean;
  q?: string;
  issuedFrom?: string;
  issuedTo?: string;
  unpaid?: boolean;
  ownerUserId?: string;
  serviceType?: string;
  status?: InvoiceStatus;
  source?: InvoiceSource;
  docType?: InvoiceDocType | 'note';
  noteState?: 'draft' | InvoiceNoteState;
  missingPdf?: boolean;
}
/**
 * A condition the caller asked for, added beside what the filter already holds and never in place of it. Writing
 * `filter.salesOwnerUserId = …` on a filter built from an own scope replaced the scope's key of the same name, so a
 * Sales representative who put a colleague's id in the address read that colleague's invoices [SAL §15; FIN §12].
 */
function andAlso(filter: QueryFilter<unknown>, cond: QueryFilter<unknown>): void {
  filter.$and = [...((filter.$and as QueryFilter<unknown>[] | undefined) ?? []), cond];
}
/**
 * The invoice list filter, shared by the list and the Sales dashboard so a card's number is exactly the list it opens
 * (SAL §13 «إمكانية الضغط على أي مؤشر لعرض التفاصيل»).
 */
export function invoiceListFilter(
  req: AuthedRequest,
  eff: { scope: string; departmentIds: string[] },
  query: Partial<ListInvoicesQuery>,
  now = new Date(),
): QueryFilter<unknown> {
  // Issued records only, unless Finance asks for its drafts (F5, Q2): every card, KPI and report reads this filter.
  const finance = isFinance(req);
  const notes = query.docType === 'note' || query.docType === 'credit_note' || query.docType === 'debit_note';
  const filter: QueryFilter<unknown> = { deletedAt: null, ...(query.status && finance ? { status: query.status } : ISSUED), ...scopeFilter(req, eff) };
  // «الإشعارات الدائنة والمدينة» (walk point 1): Finance sees every note in every state, or one state; others, issued ones.
  if (notes && finance && !query.status) {
    delete filter.status;
    const st = query.noteState;
    if (st === 'draft') filter.status = 'draft';
    else if (st === 'awaiting' || st === 'approved' || st === 'rejected') Object.assign(filter, { status: 'draft', 'otherApproval.decision': st === 'awaiting' ? null : st });
    else if (st === 'issued') Object.assign(filter, ISSUED);
    else if (st === 'discarded') filter.status = 'discarded';
  }
  if (query.source) filter.source = query.source;
  // Credit and debit notes (F7) live on the same collection; an invoice list is invoices unless notes are asked for —
  // except Finance's drafts tabs, where a note's draft sits beside the invoices' drafts (walk point 1).
  if (query.docType === 'note') filter.docType = { $in: ['credit_note', 'debit_note'] };
  else if (query.docType === 'invoice') filter.docType = { $nin: ['credit_note', 'debit_note'] };
  else if (query.docType) filter.docType = query.docType;
  else if (!(finance && (query.status === 'draft' || query.status === 'discarded'))) filter.docType = { $nin: ['credit_note', 'debit_note'] };
  if (query.customerId) filter.customerId = query.customerId;
  if (query.salesOrderId) filter.salesOrderId = query.salesOrderId;
  if (query.contractId) filter.contractId = query.contractId;
  if (query.collectionState) filter.collectionState = query.collectionState;
  // Beside the scope, never on its key: a representative's scope is `salesOwnerUserId: himself` [SAL §15].
  if (query.ownerUserId) andAlso(filter, { salesOwnerUserId: new Types.ObjectId(query.ownerUserId) });
  if (query.unpaid) filter.remainingHalalas = { $gt: 0 };
  if (query.overdue) Object.assign(filter, { remainingHalalas: { $gt: 0 }, dueDate: { $lt: now } });
  if (query.issuedFrom || query.issuedTo)
    filter.issueDateTime = {
      ...(query.issuedFrom ? { $gte: riyadhDayStart(query.issuedFrom) } : {}),
      ...(query.issuedTo ? { $lte: riyadhDayEnd(query.issuedTo) } : {}),
    };
  if (query.serviceType) filter.serviceType = query.serviceType;
  // «بلا ملف البرنامج»: issued invoices whose program PDF is not attached yet (walk point 3).
  if (query.missingPdf) Object.assign(filter, { ...ISSUED, pdfAttachmentId: null });
  // $and, not $or: the department scope already uses $or and must not be replaced by the search.
  if (query.q) andAlso(filter, { $or: [{ number: query.q.toUpperCase() }, { externalNumber: query.q }] });
  return filter;
}

/** Whether Finance has registered any invoice yet; before that, Sales KPIs show «لا توجد بيانات» [SAL §8.3]. */
export async function anyInvoices(): Promise<boolean> {
  return !!(await Invoice.exists({ deletedAt: null, ...ISSUED }));
}

/**
 * Invoice facts for Sales KPIs and dashboards (read-only, golden rule 5): Finance owns the data, Sales reads it
 * through this function. `eff` is the caller's `finance.invoices` view permission.
 */
export async function invoiceFacts(
  req: AuthedRequest,
  eff: { scope: string; departmentIds: string[] },
  query: Partial<ListInvoicesQuery>,
) {
  const filter = invoiceListFilter(req, eff, query);
  return Invoice.find(filter)
    .select(
      'number externalNumber customerId customer.nameAr issueDateTime dueDate subtotalHalalas vatTotalHalalas totalHalalas collectedHalalas remainingHalalas collectionState lines payments salesOwnerUserId serviceType',
    )
    .lean();
}

/**
 * «الإيرادات» in numbers [FIN §2, §7; SAL §11; DECISIONS §30 Q4]: issued invoices less credit notes plus debit notes,
 * **before VAT**, by issue date (Riyadh). One function for the Finance dashboard, the reports and the Sales KPIs; VAT is
 * reported beside it, never inside it. Collected money is reported apart.
 */
export async function revenueFacts(
  req: AuthedRequest,
  eff: { scope: string; departmentIds: string[] },
  query: Pick<ListInvoicesQuery, 'issuedFrom' | 'issuedTo' | 'ownerUserId' | 'serviceType' | 'customerId'>,
) {
  const filter = invoiceListFilter(req, eff, query);
  delete filter.docType;
  const rows = await Invoice.find(filter).select('docType subtotalHalalas vatTotalHalalas totalHalalas').lean();
  const sign = (d?: string | null) => (d === 'credit_note' ? -1 : 1);
  return {
    count: rows.filter((r) => (r.docType ?? 'invoice') === 'invoice').length,
    revenueHalalas: rows.reduce((a, r) => a + sign(r.docType) * r.subtotalHalalas, 0),
    vatHalalas: rows.reduce((a, r) => a + sign(r.docType) * r.vatTotalHalalas, 0),
    totalHalalas: rows.reduce((a, r) => a + sign(r.docType) * r.totalHalalas, 0),
  };
}

/** Invoices fully collected whose last payment falls in [from, to): for «متوسط مدة التحصيل» [SAL §11]. */
export async function collectedInvoiceFacts(
  req: AuthedRequest,
  eff: { scope: string; departmentIds: string[] },
  from: Date,
  to: Date,
  query: { ownerUserId?: string; serviceType?: string } = {},
) {
  const filter: QueryFilter<unknown> = {
    ...invoiceListFilter(req, eff, { ownerUserId: query.ownerUserId, collectionState: 'collected' }),
    'payments.paidAt': { $gte: from, $lt: to },
  };
  if (query.serviceType) filter.serviceType = query.serviceType;
  const rows = await Invoice.find(filter).select('issueDateTime payments salesOwnerUserId').lean();
  return rows
    .map((r) => {
      const last = Math.max(...r.payments.map((p) => new Date(p.paidAt).getTime()));
      return {
        issueDateTime: r.issueDateTime,
        lastPaidAt: new Date(last),
        salesOwnerUserId: r.salesOwnerUserId,
      };
    })
    .filter((r) => r.lastPaidAt >= from && r.lastPaidAt < to);
}

export async function listInvoices(req: AuthedRequest, query: ListInvoicesQuery) {
  const eff = await permissionOn(req, 'finance.invoices', 'view');
  if (!eff) throw forbidden();
  const filter = invoiceListFilter(req, eff, query);
  const [rows, total] = await Promise.all([
    Invoice.find(filter)
      .sort({ issueDateTime: -1, createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Invoice.countDocuments(filter),
  ]);
  const names = await userNames(rows.map((r) => r.salesOwnerUserId));
  return {
    items: rows.map((r) => ({
      ...r,
      ...labelsOf(r),
      collectionStateAr: COLLECTION_STATE_AR[r.collectionState as keyof typeof COLLECTION_STATE_AR],
      zatcaStateAr: ZATCA_STATE_AR[r.zatca?.state as keyof typeof ZATCA_STATE_AR],
      ownerName: names.get(String(r.salesOwnerUserId)) ?? '',
      missingPdf: (r.status ?? 'issued') === 'issued' && !r.pdfAttachmentId,
      ...noteFacts(r),
      creditSettledHalalas: creditSettled(r),
      daysToCollect:
        r.collectionState === 'collected' && r.issueDateTime
          ? Math.ceil(((r.payments.at(-1)?.paidAt?.getTime() ?? 0) - r.issueDateTime.getTime()) / 86_400_000)
          : null,
    })),
    total,
    page: query.page,
    limit: query.limit,
  };
}

/**
 * What credit settled on an invoice (walk point 2): credit notes on it and customer credit set against it — not cash, so
 * «المحصَّل» stays the receipts; total = collected + settled by credit + remaining.
 */
export const creditSettled = (r: { adjustments?: { amountHalalas?: number | null }[] | null }) => (r.adjustments ?? []).reduce((a, x) => a + (x.amountHalalas ?? 0), 0);
/** A note's state and its original invoice, for «الإشعارات الدائنة والمدينة» (walk point 1). */
function noteFacts(r: { docType?: string | null; status?: string | null; otherApproval?: { decision?: string | null } | null }) {
  if (r.docType !== 'credit_note' && r.docType !== 'debit_note') return {};
  const noteState = invoiceNoteState(r);
  return { noteState, noteStateAr: INVOICE_NOTE_STATE_AR[noteState] };
}

const labelsOf = (r: { status?: string | null; issuer?: string | null; docType?: string | null; source?: string | null }) => ({
  status: (r.status ?? 'issued') as InvoiceStatus,
  statusAr: INVOICE_STATUS_AR[(r.status ?? 'issued') as InvoiceStatus],
  issuerAr: INVOICE_ISSUER_AR[(r.issuer ?? 'external_program') as InvoiceIssuer],
  docTypeAr: INVOICE_DOC_TYPE_AR[(r.docType ?? 'invoice') as InvoiceDocType],
  sourceAr: INVOICE_SOURCE_AR[(r.source ?? 'order') as InvoiceSource] ?? r.source,
});

export async function getInvoice(req: AuthedRequest, id: string) {
  const eff = await permissionOn(req, 'finance.invoices', 'view');
  if (!eff) throw forbidden();
  const finance = isFinance(req);
  const inv = await Invoice.findOne({ _id: id, deletedAt: null, ...(finance ? {} : ISSUED), ...scopeFilter(req, eff) }).lean();
  if (!inv) throw notFound();
  await recordAudit(actorFrom(req), {
    action: 'view',
    resource: 'finance.invoices',
    resourceId: id,
    sensitive: true,
  });
  const status = (inv.status ?? 'issued') as InvoiceStatus;
  const me = String(req.auth.user._id);
  const isManager = req.auth.roleCodes.includes('finance_manager');
  const docType = inv.docType ?? 'invoice';
  const approvalNeeded = inv.source === 'other' || docType !== 'invoice';
  const names = await userNames([inv.preparedByUserId, inv.issuedByUserId, inv.salesOwnerUserId]);
  // R6 [DECISIONS §42 Q18, Q20]: each send shows its e-mail's state; its sender confirms «أُرسلت خارج النظام».
  const mailIds = (inv.sendLog ?? []).map((x) => x.emailMessageId).filter(Boolean);
  const mailStates = new Map(
    (mailIds.length ? await EmailMessage.find({ _id: { $in: mailIds } }).select('state').lean() : []).map((m) => [String(m._id), m.state as string]),
  );
  const maySend = status === 'issued' && !!inv.pdfAttachmentId && (finance || (await salesMaySendInvoice(req, inv)));
  // F7: the notes on this invoice, so its file shows every correction.
  const notes = docType === 'invoice' && status === 'issued' ? await Invoice.find({ originalInvoiceId: inv._id, deletedAt: null, status: { $ne: 'discarded' } }).select('number externalNumber docType status totalHalalas noteReason').lean() : [];
  return {
    ...inv,
    ...labelsOf(inv),
    preparedByName: names.get(String(inv.preparedByUserId)) ?? '',
    issuedByName: names.get(String(inv.issuedByUserId)) ?? '',
    ownerName: names.get(String(inv.salesOwnerUserId)) ?? '',
    lines: inv.lines.map((l) => ({ ...l, unitAr: l.unit ? (PRICE_UNIT_AR[l.unit as PriceUnit] ?? l.unit) : '' })),
    collectionStateAr: COLLECTION_STATE_AR[inv.collectionState as keyof typeof COLLECTION_STATE_AR],
    zatcaStateAr: ZATCA_STATE_AR[inv.zatca?.state as keyof typeof ZATCA_STATE_AR],
    // A read copy of the receipts ledger (F6): Sales reads amount, date, method and the receipt number — not the proof.
    payments: inv.payments.map((p) => ({
      ...p,
      proofAttachmentId: finance ? p.proofAttachmentId : undefined,
      methodAr: PAYMENT_METHOD_AR[p.method as keyof typeof PAYMENT_METHOD_AR],
    })),
    // Sales reads the send log's dates and addresses; the history (who prepared and recorded what) is Finance's.
    sendLog: (inv.sendLog ?? []).map((x) => {
      const emailState = x.emailMessageId ? (mailStates.get(String(x.emailMessageId)) ?? null) : null;
      return { ...x, emailState, canConfirm: emailState === 'draft_unsent' && String(x.byUserId) === me };
    }),
    history: finance ? inv.history : [],
    notesOnInvoice: notes.filter((n) => finance || n.status === 'issued').map((n) => ({ _id: String(n._id), number: n.number ?? null, externalNumber: n.externalNumber ?? null, docType: n.docType, docTypeAr: INVOICE_DOC_TYPE_AR[n.docType as InvoiceDocType], status: n.status, totalHalalas: n.totalHalalas, reason: n.noteReason ?? '' })),
    // The refund request is Finance's working detail.
    refund: finance ? inv.refund : undefined,
    /** The owner's list of credit-note reasons (Q7, «مؤقت» — empty until approved: the reason is then free text). */
    noteReasons: finance && status === 'issued' && docType === 'invoice' ? ((await getSetting('finance.creditNoteReasons')) as string[]) : [],
    canRecordPayment: finance && status === 'issued' && inv.remainingHalalas > 0,
    can: {
      edit: finance && status === 'draft',
      discard: finance && status === 'draft',
      issue: finance && status === 'draft' && (!approvalNeeded || inv.otherApproval?.decision === 'approved'),
      // «أخرى» and every note are approved by a Finance manager, never the one who prepared them (FIN §12; Q7).
      decideOther: isManager && status === 'draft' && approvalNeeded && !inv.otherApproval?.decision && String(inv.preparedByUserId) !== me,
      // Finance, and since R6 the customer's Sales owner and the Sales manager, with the program's PDF (Q18).
      send: maySend,
      // F7: an issued invoice is corrected only by a note; a credit note's credit is set against an invoice or refunded.
      note: finance && status === 'issued' && docType === 'invoice',
      applyCredit: finance && status === 'issued' && docType === 'credit_note' && (inv.creditAvailableHalalas ?? 0) > 0,
      refund: finance && status === 'issued' && docType === 'credit_note' && (inv.creditAvailableHalalas ?? 0) > 0 && !inv.refund?.requestedHalalas,
      attachPdf: finance && status === 'issued' && !inv.pdfAttachmentId,
    },
    missingPdf: status === 'issued' && !inv.pdfAttachmentId,
    ...noteFacts(inv),
    creditSettledHalalas: creditSettled(inv),
  };
}

/**
 * The internal copy of an invoice [FIN §7 ب; DECISIONS §30 Q10]. While the current program issues the tax invoice, the
 * customer receives the program's PDF; this print is Finance's record copy and says so. Every line shows its unit and
 * its own tax rate (no hard-coded «15%» header); the Arabic and English labels are the ones of the issued layout.
 */
export async function invoiceDocument(req: AuthedRequest, id: string): Promise<string> {
  const inv = await getInvoice(req, id);
  const seller = inv.status === 'issued' && inv.seller?.legalNameAr ? inv.seller : await sellerSnapshot();
  const orgName = seller.legalNameAr || (await getSetting('general.organizationNameAr'));
  // R6 [DECISIONS §39, §42 Q14]: the profile's uploaded logo, else the committed lockup — inline, as documents allow.
  const logo = await sellerLogo();
  const logoImg = `<img src="${logo.dataUri}" alt="${escapeHtml(logo.altAr)}"${logo.width ? ` width="${logo.width}" height="${logo.height}"` : ''} style="height:56px;width:auto">`;
  const sar = (h: number) => `${(h / 100).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 2 })} ر.س`;
  const d = (x?: Date | null) => (x ? new Intl.DateTimeFormat('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', dateStyle: 'medium' }).format(x) : '—');
  const pct = (bp?: number | null) => `${((bp ?? 0) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
  const qty = (n?: number | null) => (n ?? 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
  const label = (ar: string, en: string) => `${ar}<br><span style="font-size:11px;color:#555">${en}</span>`;
  const title = inv.kind === 'simplified' ? label('فاتورة ضريبية مبسطة', 'Simplified Tax Invoice') : label('فاتورة ضريبية', 'Tax Invoice');
  const banner =
    inv.status === 'issued'
      ? 'نسخة داخلية — الفاتورة الأصلية صادرة من البرنامج المحاسبي'
      : inv.status === 'draft'
        ? 'مسودة فاتورة — ليست فاتورة ولا تُرسل للعميل'
        : 'مسودة مستبعدة — ليست فاتورة';
  const rows = inv.lines
    .map(
      (l) =>
        `<tr><td>${escapeHtml(l.productCode ?? '')}</td><td>${escapeHtml(l.descriptionAr ?? '')}</td><td>${escapeHtml(l.unitAr || '—')}</td><td>${qty(l.quantity)}</td><td>${sar(l.unitPriceHalalas ?? 0)}</td><td>${sar(l.lineTotalHalalas ?? 0)}</td><td>${pct(l.vatRateBp)}</td><td>${sar(l.vatHalalas ?? 0)}</td><td>${sar((l.lineTotalHalalas ?? 0) + (l.vatHalalas ?? 0))}</td></tr>`,
    )
    .join('');
  const sellerLine = [seller.vatNumber && `الرقم الضريبي ${escapeHtml(seller.vatNumber)}`, seller.crNumber && `السجل ${escapeHtml(seller.crNumber)}`, seller.nationalAddress && escapeHtml(seller.nationalAddress), seller.phone && escapeHtml(seller.phone)].filter(Boolean).join(' · ');
  const body = `<p style="border:2px dashed #b45309;color:#b45309;padding:6px;text-align:center;font-weight:bold">${banner}</p>
<div style="text-align:center">${logoImg}<h2>${escapeHtml(orgName)}</h2>${seller.legalNameEn ? `<div>${escapeHtml(seller.legalNameEn)}</div>` : ''}${sellerLine ? `<div style="font-size:12px">${sellerLine}</div>` : '<div style="font-size:12px;color:#888">البيانات الرسمية للجمعية لم تُدخل بعد في إعدادات المالية</div>'}<h3>${title}</h3>
<p>${inv.externalNumber ? `رقم الفاتورة في البرنامج: ${escapeHtml(inv.externalNumber)} · ` : ''}${inv.number ? `مرجع النظام: ${escapeHtml(inv.number)} · ` : ''}تاريخ الإصدار: ${d(inv.issueDateTime)} · تاريخ التوريد: ${d(inv.supplyDate)} · تاريخ الاستحقاق: ${d(inv.dueDate)}</p></div>
<p>${inv.source === 'contract' && inv.periodFrom && inv.periodTo ? `الفترة: ${d(inv.periodFrom)} – ${d(inv.periodTo)} · ` : ''}${inv.sourceNumber || inv.sourceRef?.number ? `المصدر: ${escapeHtml(inv.sourceAr ?? '')} ${escapeHtml(inv.sourceNumber ?? inv.sourceRef?.number ?? '')} · ` : ''}العميل: <strong>${escapeHtml(inv.customer?.legalNameAr ?? inv.customer?.nameAr ?? '')}</strong>${inv.customer?.vatNumber ? ` · الرقم الضريبي ${escapeHtml(inv.customer.vatNumber)}` : ''}${inv.customer?.nationalAddress ? ` · ${escapeHtml(inv.customer.nationalAddress)}` : ''}</p>
<table><thead><tr><th>${label('رمز المنتج', 'Product code')}</th><th>${label('الوصف', 'Description')}</th><th>${label('الوحدة', 'Unit')}</th><th>${label('الكمية', 'Quantity')}</th><th>${label('سعر الوحدة', 'Unit price')}</th><th>${label('المبلغ الخاضع للضريبة', 'Taxable amount')}</th><th>${label('نسبة الضريبة', 'VAT rate')}</th><th>${label('مبلغ الضريبة', 'VAT amount')}</th><th>${label('الإجمالي شامل الضريبة', 'Total incl. VAT')}</th></tr></thead><tbody>${rows}</tbody></table>
<p>${label('الإجمالي قبل الضريبة', 'Total excl. VAT')}: <strong>${sar(inv.subtotalHalalas)}</strong> · ${label('مجموع ضريبة القيمة المضافة', 'Total VAT')}: <strong>${sar(inv.vatTotalHalalas)}</strong> · ${label('الإجمالي المستحق', 'Total amount due')}: <strong>${sar(inv.totalHalalas)}</strong>${inv.status === 'issued' ? ` · المحصَّل: ${sar(inv.collectedHalalas)}${creditSettled(inv) ? ` · المسوّى بإشعار دائن: ${sar(creditSettled(inv))}` : ''} · المتبقي: ${sar(inv.remainingHalalas)}` : ''}</p>
<p style="font-size:12px;color:#555">${inv.zatca?.uuid ? `UUID: ${escapeHtml(inv.zatca.uuid)} · التسلسل ${inv.zatca.sequence ?? ''} · ` : ''}جهة الإصدار: ${escapeHtml(inv.issuerAr)} · حالة الربط مع «فاتورة» تخص البرنامج المحاسبي في هذه المرحلة</p>`;
  return htmlDocument(body, inv.number ?? 'مسودة فاتورة');
}

/** Notification 12 [SAL §14, FIN §13]: once per invoice when the due date passes with a remaining balance. */
export async function runInvoiceOverdueAlerts(now = new Date()): Promise<{ notified: number }> {
  const due = await Invoice.find({
    deletedAt: null,
    ...ISSUED,
    remainingHalalas: { $gt: 0 },
    dueDate: { $lt: now },
    overdueNotifiedAt: null,
  }).limit(200);
  let notified = 0;
  for (const inv of due) {
    const claimed = await Invoice.updateOne(
      { _id: inv._id, overdueNotifiedAt: null },
      {
        $set: {
          overdueNotifiedAt: now,
          // Q12: «متأخر» wins over «محصل جزئياً» once the due date has passed and something remains.
          collectionState: 'overdue',
        },
      },
    );
    if (!claimed.modifiedCount) continue;
    const finance = (await import('../../core/auth/model')).User;
    const financeIds = (
      await finance
        .find({
          status: 'active',
          deletedAt: null,
          'roles.role': { $in: ['finance_staff', 'finance_manager'] },
        })
        .select('_id')
        .lean()
    ).map((u) => String(u._id));
    await notify({
      userIds: [
        ...new Set([
          ...(inv.salesOwnerUserId ? [String(inv.salesOwnerUserId)] : []),
          ...(inv.salesDepartmentId ? await salesManagerUserIds(String(inv.salesDepartmentId)) : []),
          ...financeIds,
        ]),
      ],
      type: 'finance.invoice.overdue',
      bodyAr: `${inv.number} (${inv.externalNumber}) — المتبقي ${(inv.remainingHalalas / 100).toLocaleString('ar-SA-u-nu-latn')} ر.س`,
      link: `/finance/invoices/${inv._id}`,
      data: { invoiceId: String(inv._id) },
    });
    notified++;
  }
  // «تنبيه قبل موعد الاستحقاق» for customer invoices [FIN §13; DECISIONS §30 Q12]: only while the owner has given days;
  // each offset is notified once per invoice.
  const offsets = (await getSetting('finance.receivableAlertDays')) as number[];
  for (const days of offsets) {
    const soon = await Invoice.find({ deletedAt: null, ...ISSUED, docType: { $nin: ['credit_note'] }, remainingHalalas: { $gt: 0 }, dueDate: { $gte: now, $lte: new Date(now.getTime() + days * 86_400_000) }, dueSoonNotifiedDays: { $ne: days } }).limit(200);
    for (const inv of soon) {
      const claimed = await Invoice.updateOne({ _id: inv._id, dueSoonNotifiedDays: { $ne: days } }, { $addToSet: { dueSoonNotifiedDays: days } });
      if (!claimed.modifiedCount) continue;
      await notify({
        userIds: [...new Set([...(inv.salesOwnerUserId ? [String(inv.salesOwnerUserId)] : []), ...(await financeUserIds())])],
        type: 'finance.invoice.due_soon',
        bodyAr: `${inv.number} (${inv.externalNumber}) — يستحق خلال ${days} يوماً — المتبقي ${(inv.remainingHalalas / 100).toLocaleString('ar-SA-u-nu-latn')} ر.س`,
        link: `/finance/invoices/${inv._id}`,
        data: { invoiceId: String(inv._id), days },
      });
      notified++;
    }
  }
  return { notified };
}

export type { InvoiceDoc };
