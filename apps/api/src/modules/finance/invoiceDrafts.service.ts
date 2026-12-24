import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import {
  INVOICE_DOC_TYPE_AR,
  INVOICE_READY_KIND_AR,
  type CreditApplyInput,
  type CreditRefundInput,
  type InvoiceNoteInput,
  type InvoiceDraftInput,
  type InvoiceDraftLine,
  type InvoiceDraftPatch,
  type InvoiceIssueInput,
  type InvoiceReadyKind,
  type InvoiceSendInput,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { composeAndSend, markSentExternally } from '../../core/email/service';
import { withTransaction, type FilterOf, type Id } from '../../db';
import { customerIdOfParty, customerLabels, permissionOn, salesManagerUserIds } from '../crm/service';
import { attachInvoiceToOrder, orderForInvoicing, serviceTypeOfSource } from '../sales/orders.service';
import { claimScheduleEntries } from '../sales/contracts.service';
import { contractsAwaitingInvoice, ordersAwaitingInvoice, salesLinksOfRequests } from '../sales/billing';
import { finishedJobsWithWeights, jobWeights, type JobWeights } from '../ops/finance.service';
import { linkRevenueInvoice, revenueAwaitingInvoice, revenueForInvoicing } from '../sustainability/financePort';
import { linkScrapInvoice, scrapAwaitingInvoice, scrapForInvoicing, scrapWithDirection } from '../sales/scrapFinance';
import { financeUserIds, userNames } from './access';
import { ISSUED, Invoice } from './invoices.model';
import { assertUnits, collectionState, customerSnapshot, getInvoice, lineFrom, prefillInvoice, salesMaySendInvoice, scopeFilter, sellerSnapshot, totalsOf, type InvoiceLine } from './invoices.service';

/**
 * The prepared invoice and the «جاهز للفوترة» queue [FIN §7 ب, §10; DECISIONS §30 Q1–Q3, Q10, Q11]. The current program
 * issues the tax invoice; here Finance prepares it from its source as a draft on the one `invoices` record, issues it in
 * the program, and records the program's number and PDF — the draft becomes the issued invoice, with its `INV` number and
 * ZATCA sequence given only then, so issued numbers have no gaps. Nothing here signs, builds XML or sends to ZATCA.
 */
const isFinance = (req: AuthedRequest) => req.auth.roleCodes.includes('finance_staff') || req.auth.roleCodes.includes('finance_manager');
function assertFinance(req: AuthedRequest) {
  if (!isFinance(req)) throw forbidden('إعداد الفواتير وتسجيلها من صلاحيات القسم المالي');
}
const OID = /^[0-9a-f]{24}$/i;
const riyadhDayEnd = (d: string) => new Date(`${d}T23:59:59.999+03:00`);
const riyadhToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const historyRow = (req: AuthedRequest, type: string, note?: string) => ({ at: new Date(), type, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, ...(note ? { note } : {}) });

/** The weights of a job become the quantities of the order's per-weight lines, matched by price-list item (plan §2.1 item 2). */
function applyWeights(lines: InvoiceLine[], w: JobWeights): { lines: InvoiceLine[]; unmatched: JobWeights['materials'] } {
  const used = new Set<string>();
  const out = lines.map((l) => {
    if (!l.itemId || (l.unit !== 'ton' && l.unit !== 'kg')) return l;
    const mats = w.materials.filter((m) => m.salesPriceItemId && m.salesPriceItemId === String(l.itemId));
    if (!mats.length) return l;
    mats.forEach((m) => used.add(m.materialCode));
    const kg = mats.reduce((s, m) => s + m.kg, 0);
    return lineFrom({ ...l, quantity: l.unit === 'ton' ? kg / 1000 : kg, opsJobId: w.jobId });
  });
  return { lines: out, unmatched: w.materials.filter((m) => !used.has(m.materialCode)) };
}
const draftLines = (lines: InvoiceDraftLine[]) => lines.map((l) => lineFrom(l));
/** «أخرى» and every credit or debit note wait for a Finance manager who did not prepare them [Q3, Q7; FIN §12]. */
export const needsApproval = (d: { source?: string | null; docType?: string | null }) => d.source === 'other' || (d.docType ?? 'invoice') !== 'invoice';
const isNote = (d: { docType?: string | null }) => (d.docType ?? 'invoice') !== 'invoice';

async function jobAlreadyInvoiced(jobId: string, exceptId?: unknown) {
  return !!(await Invoice.exists({ ...ISSUED, opsJobIds: new Types.ObjectId(jobId), ...(exceptId ? { _id: { $ne: exceptId } } : {}) }));
}

/** A draft prepared from its source [Q2, Q3]: no number, no sequence; the source's figures are kept to compare at issue. */
export async function createDraft(req: AuthedRequest, input: InvoiceDraftInput) {
  assertFinance(req);
  let base: {
    source: InvoiceDraftInput['source'];
    salesRequestId?: string;
    sourceNumber?: string;
    salesOrderId?: string;
    contractId?: string;
    periodFrom?: Date;
    periodTo?: Date;
    scheduleEntryIds: string[];
    customerId?: string | null;
    partyId?: string | null;
    ownerUserId?: Id | null;
    departmentId?: Id | null;
    lines: InvoiceLine[];
    sourceRemainingHalalas?: number | null;
    sourceRef?: { type: string; id: Id; number: string };
    opsJobIds: string[];
    unmatched: JobWeights['materials'];
  };
  if (input.source === 'contract' && input.opsJobId) throw badRequest('كميات العقد من مواعيده المنفَّذة؛ أوزان التشغيل تُطبَّق على أوامر البيع', [{ path: 'opsJobId', message: 'غير متاح للعقد' }]);
  if (input.source === 'initiative' && input.opsJobId) throw badRequest('إيراد المبادرة رقم معتمد؛ لا تُطبَّق عليه أوزان', [{ path: 'opsJobId', message: 'غير متاح لإيراد المبادرة' }]);
  const weights = input.opsJobId ? await jobWeights(input.opsJobId) : null;
  if (input.opsJobId && !weights) throw badRequest('العملية التشغيلية غير منفذة أو لا أوزان مسجلة عليها', [{ path: 'opsJobId', message: 'اختر عملية منفذة بأوزان' }]);
  if (weights && (await jobAlreadyInvoiced(weights.jobId))) throw conflict('فُوترت أوزان هذه العملية التشغيلية مسبقًا', { code: 'ops_job_invoiced' });
  // SAL-c: the Sales type of a request sold by weight — scrap, or «بيع مواد» — is the invoice's service.
  let soldType = 'scrap';
  if (input.source === 'order') {
    const pre = await prefillInvoice({ salesOrderId: input.salesOrderId });
    let lines = pre.lines;
    let unmatched: JobWeights['materials'] = [];
    if (weights) {
      const link = (await salesLinksOfRequests([weights.sourceId])).get(weights.sourceId);
      if (!link?.orderIds.includes(String(input.salesOrderId))) throw badRequest('هذه العملية التشغيلية ليست على طلب أمر البيع هذا', [{ path: 'opsJobId', message: 'عملية طلب آخر' }]);
      ({ lines, unmatched } = applyWeights(lines, weights));
    }
    base = { source: 'order', sourceNumber: pre.sourceNumber, salesOrderId: pre.salesOrderId, scheduleEntryIds: [], customerId: String(pre.customerId), ownerUserId: pre.ownerUserId, departmentId: pre.departmentId, lines, sourceRemainingHalalas: pre.remainingHalalas, opsJobIds: weights ? [weights.jobId] : [], unmatched };
  } else if (input.source === 'contract') {
    if (weights) throw badRequest('كميات العقد من مواعيده المنفَّذة؛ أوزان التشغيل تُطبَّق على أوامر البيع', [{ path: 'opsJobId', message: 'غير متاح للعقد' }]);
    const pre = await prefillInvoice({ contractId: input.contractId, periodFrom: input.periodFrom, periodTo: input.periodTo, scheduleEntryIds: input.scheduleEntryIds });
    base = { source: 'contract', sourceNumber: pre.sourceNumber, contractId: pre.contractId, periodFrom: pre.periodFrom, periodTo: pre.periodTo, scheduleEntryIds: pre.scheduleEntryIds, customerId: String(pre.customerId), ownerUserId: pre.ownerUserId, departmentId: pre.departmentId, lines: pre.lines, sourceRemainingHalalas: null, opsJobIds: [], unmatched: [] };
  } else if (input.source === 'scrap') {
    // F7 [DECISIONS §30 Q8]: scrap the cooperative sells — the actual weight from Operations, the price Sales agreed.
    if (weights) throw badRequest('وزن السكراب الفعلي مسجَّل على الطلب نفسه', [{ path: 'opsJobId', message: 'غير متاح للسكراب' }]);
    const sc = await scrapForInvoicing(input.salesRequestId!);
    soldType = sc?.type ?? 'scrap';
    if (!sc) throw notFound('طلب السكراب غير موجود أو ليس بيعاً مستلماً بوزنه الفعلي');
    if (sc.invoiceId) throw conflict('فُوتر طلب السكراب هذا مسبقًا', { code: 'scrap_invoiced' });
    const tons = (sc.actualWeightKg ?? 0) / 1000;
    const unitPrice = sc.agreedPriceHalalas && tons > 0 ? Math.round(sc.agreedPriceHalalas / tons) : 0;
    base = {
      source: 'scrap',
      sourceNumber: sc.number,
      salesRequestId: sc._id,
      scheduleEntryIds: [],
      customerId: sc.customerId,
      ownerUserId: sc.ownerUserId,
      departmentId: sc.departmentId,
      // SAL-c: a material sale («بيع مواد») is billed on the same path; Sales' read names its line.
      lines: [lineFrom({ descriptionAr: sc.lineAr, unit: 'ton', quantity: Math.round(tons * 1000) / 1000, unitPriceHalalas: unitPrice })],
      sourceRemainingHalalas: null,
      sourceRef: { type: 'sales_request', id: new Types.ObjectId(sc._id), number: sc.number },
      opsJobIds: [],
      unmatched: [],
    };
  } else if (input.source === 'initiative') {
    const rev = await revenueForInvoicing(input.initiativeRevenueId!);
    if (!rev) throw notFound('إيراد المبادرة غير موجود أو غير معتمد');
    if (rev.invoiceId) throw conflict('فُوتر إيراد هذه المبادرة مسبقًا', { code: 'initiative_invoiced' });
    const customerId = await customerIdOfParty(rev.entityPartyId);
    if (!customerId && !rev.entityPartyId) throw badRequest('الجهة المستفيدة غير مرتبطة بسجل الجهات');
    base = {
      source: 'initiative',
      sourceNumber: rev.initiativeNumber,
      scheduleEntryIds: [],
      customerId,
      partyId: rev.entityPartyId,
      lines: [lineFrom({ descriptionAr: `إيراد مبادرة ${rev.initiativeNumber} — ${rev.initiativeName}`, unit: 'piece', quantity: 1, unitPriceHalalas: rev.amountHalalas })],
      sourceRemainingHalalas: null,
      sourceRef: { type: 'initiative', id: new Types.ObjectId(rev._id), number: rev.initiativeNumber },
      opsJobIds: [],
      unmatched: [],
    };
  } else {
    // «أخرى»: whom it is for and why; a finished operations job with no order or contract brings its weights (prices typed).
    let customerId = input.customerId ?? null;
    let lines: InvoiceLine[] = [];
    if (weights) {
      const link = (await salesLinksOfRequests([weights.sourceId])).get(weights.sourceId);
      customerId = customerId ?? link?.customerId ?? weights.customerId;
      lines = weights.materials.map((m) => lineFrom({ itemId: m.salesPriceItemId ?? undefined, descriptionAr: m.nameAr, unit: 'kg', quantity: m.kg, unitPriceHalalas: 0, opsJobId: weights.jobId }));
    }
    // Picked from the party master (Finance reads it; FIN §8): the party's customer file when it has one.
    if (!customerId && input.partyId) customerId = await customerIdOfParty(input.partyId);
    if (!customerId && !input.partyId) throw badRequest('حدّد العميل', [{ path: 'customerId', message: 'العميل مطلوب' }]);
    base = { source: 'other', sourceNumber: weights?.number, scheduleEntryIds: [], customerId, partyId: input.partyId ?? null, lines, sourceRemainingHalalas: null, opsJobIds: weights ? [weights.jobId] : [], unmatched: [] };
  }
  // The source's own figures; Finance may correct the lines now or before issue (a difference needs a reason at issue).
  // «أخرى» has no source figure to differ from: its content is what the Finance manager approves.
  const prefilled = base.source === 'other' ? undefined : totalsOf(base.lines);
  const lines = input.lines?.length ? draftLines(input.lines) : base.lines;
  if (!lines.length) throw badRequest('لا بنود للفاتورة', [{ path: 'lines', message: 'أدخل بنود الفاتورة' }]);
  const totals = totalsOf(lines);
  const terms = await getSetting('finance.defaultPaymentTermsDays');
  const dueDay = input.dueDate ?? (terms ? addDays(riyadhToday(), terms) : undefined);
  const snap = await customerSnapshot(base.customerId, base.partyId);
  const serviceType = base.source === 'order' || base.source === 'contract' ? await serviceTypeOfSource({ salesOrderId: base.salesOrderId, contractId: base.contractId }) : base.source === 'scrap' ? soldType : undefined;
  const actor = actorFrom(req);
  const doc = await withTransaction(async (session) => {
    const [d] = await Invoice.create(
      [
        {
          status: 'draft',
          issuer: 'external_program',
          docType: 'invoice',
          kind: input.kind,
          source: base.source,
          sourceNumber: base.sourceNumber,
          sourceRef: base.sourceRef,
          salesOrderId: base.salesOrderId,
          contractId: base.contractId,
          periodFrom: base.periodFrom,
          periodTo: base.periodTo,
          scheduleEntryIds: base.scheduleEntryIds,
          opsJobIds: base.opsJobIds,
          otherReason: input.source === 'other' ? input.otherReason : undefined,
          customerId: base.customerId ?? undefined,
          partyId: snap.partyId,
          salesOwnerUserId: base.ownerUserId,
          salesDepartmentId: base.departmentId,
          serviceType,
          dueDate: dueDay ? riyadhDayEnd(dueDay) : undefined,
          supplyDate: input.supplyDate ? new Date(`${input.supplyDate}T12:00:00+03:00`) : undefined,
          customer: snap.customer,
          lines,
          ...totals,
          prefilled,
          sourceRemainingHalalas: base.sourceRemainingHalalas ?? undefined,
          collectedHalalas: 0,
          remainingHalalas: totals.totalHalalas,
          notes: input.notes,
          preparedByUserId: req.auth.user._id,
          history: [historyRow(req, 'prepared', base.sourceNumber)],
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(actor, { action: 'create', resource: 'finance.invoices', resourceId: String(d._id), after: { status: 'draft', source: base.source, sourceNumber: base.sourceNumber, total: totals.totalHalalas, prefilledTotal: prefilled?.totalHalalas, opsJobIds: base.opsJobIds } }, session);
    return d;
  });
  if (base.source === 'other') {
    const managers = (await financeUserIds(true)).filter((u) => u !== String(req.auth.user._id));
    await notify({ userIds: managers, type: 'finance.invoice.other_awaiting_approval', bodyAr: `${snap.customer.nameAr ?? ''} — ${input.otherReason}`, link: `/finance/invoices/${doc._id}`, data: { invoiceId: String(doc._id) } });
  }
  return { ...(await getInvoice(req, String(doc._id))), unmatchedMaterials: base.unmatched };
}

async function loadDraft(req: AuthedRequest, id: string) {
  assertFinance(req);
  if (!OID.test(id)) throw notFound();
  const d = await Invoice.findOne({ _id: id, deletedAt: null });
  if (!d) throw notFound();
  if ((d.status ?? 'issued') !== 'draft') throw conflict('الفاتورة ليست مسودة — الفاتورة الصادرة لا تُعدَّل ولا تُحذف، وتُصحَّح بإشعار دائن أو مدين', { code: 'not_a_draft' });
  return d;
}

export async function updateDraft(req: AuthedRequest, id: string, patch: InvoiceDraftPatch) {
  const d = await loadDraft(req, id);
  const set: Record<string, unknown> = {};
  if (patch.kind) set.kind = patch.kind;
  if (patch.dueDate !== undefined) set.dueDate = patch.dueDate ? riyadhDayEnd(patch.dueDate) : null;
  if (patch.supplyDate !== undefined) set.supplyDate = patch.supplyDate ? new Date(`${patch.supplyDate}T12:00:00+03:00`) : null;
  if (patch.notes !== undefined) set.notes = patch.notes;
  if (patch.lines) {
    const lines = draftLines(patch.lines);
    // A job's weights stay attached to the lines that carry it.
    const t = totalsOf(lines);
    Object.assign(set, { lines, ...t, remainingHalalas: t.totalHalalas });
  }
  // «أخرى» and notes were approved on their content: changing the lines asks the Finance manager again.
  const reapprove = needsApproval(d) && !!patch.lines && !!d.otherApproval?.decision;
  const r = await Invoice.updateOne({ _id: d._id, status: 'draft' }, { $set: set, ...(reapprove ? { $unset: { otherApproval: 1 } } : {}), $push: { history: historyRow(req, 'edited', reapprove ? 'أُعيد للاعتماد بعد تعديل البنود' : undefined) } });
  if (!r.modifiedCount) throw conflict('تغيّرت المسودة، حدّث الصفحة');
  await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.invoices', resourceId: id, before: { total: d.totalHalalas, lines: d.lines.length }, after: { ...set, lines: patch.lines?.length } });
  return getInvoice(req, id);
}

export async function discardDraft(req: AuthedRequest, id: string, reason: string) {
  const d = await loadDraft(req, id);
  const r = await Invoice.updateOne({ _id: d._id, status: 'draft' }, { $set: { status: 'discarded', discarded: { reason, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() } }, $push: { history: historyRow(req, 'discarded', reason) } });
  if (!r.modifiedCount) throw conflict('تغيّرت المسودة، حدّث الصفحة');
  await recordAudit(actorFrom(req), { action: 'delete', resource: 'finance.invoices', resourceId: id, before: { status: 'draft' }, after: { status: 'discarded', reason } });
  return getInvoice(req, id);
}

/** «أخرى» needs the Finance manager's approval before issue — never the one who prepared it [Q3; FIN §12]. */
export async function decideOther(req: AuthedRequest, id: string, input: { decision: 'approve' | 'reject'; note?: string }) {
  const d = await loadDraft(req, id);
  if (!req.auth.roleCodes.includes('finance_manager')) throw forbidden(isNote(d) ? 'اعتماد الإشعارات الدائنة والمدينة لمدير المالية' : 'اعتماد فاتورة بلا مصدر لمدير المالية');
  if (!needsApproval(d)) throw badRequest('الاعتماد لفواتير «أخرى» والإشعارات الدائنة والمدينة فقط');
  if (String(d.preparedByUserId) === String(req.auth.user._id)) throw forbidden('لا يعتمد الفاتورة من أعدّها (فصل المهام)');
  if (d.otherApproval?.decision) throw conflict('سبق البت في هذه الفاتورة');
  if (input.decision === 'reject' && !input.note?.trim()) throw badRequest('اكتب سبب الرفض', [{ path: 'note', message: 'سبب الرفض مطلوب' }]);
  const decision = input.decision === 'approve' ? 'approved' : 'rejected';
  const r = await Invoice.updateOne({ _id: d._id, status: 'draft', 'otherApproval.decision': null }, { $set: { otherApproval: { byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date(), decision, note: input.note?.trim() } }, $push: { history: historyRow(req, `${isNote(d) ? 'note' : 'other'}_${decision}`, input.note) } });
  if (!r.modifiedCount) throw conflict('تغيّرت المسودة، حدّث الصفحة');
  await recordAudit(actorFrom(req), { action: decision === 'approved' ? 'approve' : 'reject', resource: 'finance.invoices', resourceId: id, after: { otherApproval: decision, note: input.note } });
  if (d.preparedByUserId) await notify({ userIds: [String(d.preparedByUserId)], type: isNote(d) ? 'finance.note.decided' : 'finance.invoice.other_decided', bodyAr: `${d.customer?.nameAr ?? ''} — ${decision === 'approved' ? 'اعتُمدت' : `رُفضت: ${input.note}`}`, link: `/finance/invoices/${id}`, data: { invoiceId: id } });
  return getInvoice(req, id);
}

/**
 * Recording the invoice the program issued [Q1, Q2]: the draft becomes the issued invoice in one conditional write that
 * also claims its source — the order's remainder, the contract entries, the job's weights, the initiative revenue — so a
 * second draft on the same thing gets 409 and nothing is invoiced twice.
 */
export async function issueDraft(req: AuthedRequest, id: string, input: InvoiceIssueInput) {
  const d = await loadDraft(req, id);
  const note = isNote(d);
  if (needsApproval(d) && d.otherApproval?.decision !== 'approved')
    throw conflict(
      d.otherApproval?.decision === 'rejected' ? 'رفض مدير المالية هذه المسودة؛ استبعدها' : note ? 'الإشعار بانتظار اعتماد مدير المالية' : 'فاتورة «أخرى» بانتظار اعتماد مدير المالية',
      { code: note ? 'note_not_approved' : 'other_not_approved' },
    );
  // A credit note never takes more than the original has left after the earlier credit notes (Q7).
  const original = note ? await Invoice.findOne({ _id: d.originalInvoiceId, deletedAt: null, ...ISSUED }).lean() : null;
  if (note && !original) throw conflict('الفاتورة الأصلية غير موجودة أو ليست صادرة');
  if (d.docType === 'credit_note') {
    const credited = await Invoice.aggregate<{ s: number }>([{ $match: { originalInvoiceId: d.originalInvoiceId, docType: 'credit_note', ...ISSUED } }, { $group: { _id: null, s: { $sum: '$totalHalalas' } } }]);
    const room = original!.totalHalalas - (credited[0]?.s ?? 0);
    if (d.totalHalalas > room) throw conflict(`الإشعار الدائن يتجاوز ما بقي من الفاتورة الأصلية بعد الإشعارات السابقة (${(room / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} ر.س)`, { code: 'credit_above_original', roomHalalas: room });
  }
  assertUnits(d.lines);
  if (!d.lines.length || d.totalHalalas <= 0) throw badRequest('لا تُسجَّل فاتورة بلا بنود أو بمبلغ صفر');
  await assertProgramPdf(input.pdfAttachmentId);
  if (await Invoice.exists({ externalNumber: input.externalNumber })) throw conflict('رقم الفاتورة مسجَّل مسبقًا', { code: 'duplicate_invoice' });
  const pre = d.prefilled;
  const differs = typeof pre?.totalHalalas === 'number' && (pre.totalHalalas !== d.totalHalalas || pre.subtotalHalalas !== d.subtotalHalalas || pre.vatTotalHalalas !== d.vatTotalHalalas);
  if (differs && !input.differenceReason?.trim())
    throw badRequest('تختلف مبالغ الفاتورة عن المبالغ المعبَّأة من المصدر؛ اذكر سبب الفرق', [{ path: 'differenceReason', message: 'سبب الفرق مطلوب' }]);
  // The source as it is now: another invoice may have been recorded since the draft was prepared. A note corrects an
  // invoice: its source was claimed by the original, never again.
  if (!note && d.source === 'order') {
    const order = await orderForInvoicing(String(d.salesOrderId));
    const remaining = order ? order.totalHalalas - (order.invoicedHalalas ?? 0) : 0;
    if (!order || !['open', 'partially_invoiced'].includes(order.state) || d.totalHalalas > remaining)
      throw conflict('سُجِّلت فاتورة أخرى على هذا المتبقي من أمر البيع أو تجاوز المجموع إجماليه؛ عدّل المسودة أو استبعدها', { code: 'order_invoicing_conflict', remainingHalalas: Math.max(0, remaining) });
  }
  if (!note && d.source === 'contract') await prefillInvoice({ contractId: String(d.contractId), scheduleEntryIds: d.scheduleEntryIds.map(String) });
  for (const j of d.opsJobIds) if (await jobAlreadyInvoiced(String(j), d._id)) throw conflict('فُوترت أوزان هذه العملية التشغيلية بفاتورة أخرى', { code: 'ops_job_invoiced' });
  const [snap, seller] = await Promise.all([customerSnapshot(d.customerId, d.partyId), sellerSnapshot()]);
  const issueDateTime = new Date(input.issueDateTime);
  const dueDate = riyadhDayEnd(input.dueDate);
  const difference = differs ? { halalas: d.totalHalalas - (pre?.totalHalalas ?? 0), reason: input.differenceReason!.trim(), byUserId: req.auth.user._id } : undefined;
  const actor = actorFrom(req);
  const number = await withTransaction(async (session) => {
    const num = await nextNumber(d.docType === 'credit_note' ? 'finCreditNote' : d.docType === 'debit_note' ? 'finDebitNote' : 'invoice', session);
    // A credit note reduces what remains on the original; the part above it is the customer's credit (Q7).
    const applied = d.docType === 'credit_note' ? Math.min(d.totalHalalas, original!.remainingHalalas) : 0;
    const upd = await Invoice.updateOne(
      { _id: d._id, status: 'draft' },
      {
        $set: {
          status: 'issued',
          number: num,
          externalNumber: input.externalNumber,
          issueDateTime,
          dueDate,
          customer: snap.customer,
          seller,
          difference,
          collectedHalalas: 0,
          // A credit note is not a receivable: nothing remains on it; what the original could not absorb is credit.
          remainingHalalas: d.docType === 'credit_note' ? 0 : d.totalHalalas,
          collectionState: d.docType === 'credit_note' ? 'collected' : dueDate < new Date() ? 'overdue' : 'due',
          ...(d.docType === 'credit_note' ? { creditAvailableHalalas: d.totalHalalas - applied } : {}),
          zatca: { uuid: randomUUID(), sequence: Number(num.split('-').pop()), state: 'pending' },
          pdfAttachmentId: input.pdfAttachmentId,
          issuedByUserId: req.auth.user._id,
        },
        $push: { history: historyRow(req, 'issued', input.externalNumber) },
      },
      { session },
    );
    if (!upd.modifiedCount) throw conflict('تغيّرت المسودة، حدّث الصفحة');
    if (input.pdfAttachmentId) await claimAttachments([input.pdfAttachmentId], 'invoice', id, req.auth.user._id, session);
    if (d.docType === 'credit_note' && applied > 0) {
      const after = await Invoice.findOneAndUpdate(
        { _id: original!._id, remainingHalalas: { $gte: applied } },
        { $inc: { remainingHalalas: -applied }, $push: { adjustments: { type: 'credit_note', noteId: d._id, noteNumber: num, amountHalalas: applied, at: new Date(), byUserId: req.auth.user._id }, history: historyRow(req, 'credited', `${num} (${input.externalNumber})`) } },
        { session, returnDocument: 'after' },
      );
      if (!after) throw conflict('تغيّر المتبقي على الفاتورة الأصلية في الوقت نفسه، حدّث الصفحة', { code: 'allocation_conflict' });
      await Invoice.updateOne({ _id: after._id }, { $set: { collectionState: collectionState({ totalHalalas: after.totalHalalas, collectedHalalas: after.totalHalalas - after.remainingHalalas, dueDate: after.dueDate }) } }, { session });
    }
    if (!note && d.source === 'order' && !(await attachInvoiceToOrder(String(d.salesOrderId), id, d.totalHalalas, session)))
      throw conflict('سُجِّلت فاتورة أخرى على هذا المتبقي من أمر البيع في الوقت نفسه، حدّث الصفحة', { code: 'order_invoicing_conflict' });
    if (!note && d.source === 'contract' && !(await claimScheduleEntries(String(d.contractId), d.scheduleEntryIds.map(String), id, session)))
      throw conflict('فُوتر بعض هذه المواعيد في الوقت نفسه، حدّث الصفحة', { code: 'schedule_entry_invoiced' });
    if (!note && d.source === 'scrap' && !(await linkScrapInvoice(String(d.sourceRef?.id), { _id: d._id, number: num }, session)))
      throw conflict('فُوتر طلب السكراب هذا بفاتورة أخرى', { code: 'scrap_invoiced' });
    if (!note && d.source === 'initiative' && !(await linkRevenueInvoice(String(d.sourceRef?.id), { _id: d._id, number: num, externalNumber: input.externalNumber }, session)))
      throw conflict('فُوتر إيراد هذه المبادرة بفاتورة أخرى', { code: 'initiative_invoiced' });
    await recordAudit(actor, { action: 'update', resource: 'finance.invoices', resourceId: id, before: { status: 'draft' }, after: { status: 'issued', number: num, externalNumber: input.externalNumber, total: d.totalHalalas, difference } }, session);
    await publish({ type: 'finance.invoice.issued', aggregateType: 'invoice', aggregateId: id, payload: { number: num, docType: d.docType ?? 'invoice', originalInvoiceId: d.originalInvoiceId ? String(d.originalInvoiceId) : undefined, source: d.source, salesOrderId: d.salesOrderId ? String(d.salesOrderId) : undefined, contractId: d.contractId ? String(d.contractId) : undefined, customerId: d.customerId ? String(d.customerId) : undefined, totalHalalas: d.totalHalalas }, actorUserId: actor.userId }, session);
    return num;
  }).catch((e: unknown) => {
    // The partial unique index on issued jobs: two drafts on the same weights cannot both be issued.
    if ((e as { code?: number }).code === 11000) throw conflict('فُوترت هذه الأوزان أو هذا الرقم بفاتورة أخرى في الوقت نفسه', { code: 'duplicate_invoice' });
    throw e;
  });
  if (d.salesOwnerUserId) {
    const tell = [...new Set([String(d.salesOwnerUserId), ...(await salesManagerUserIds(d.salesDepartmentId ? String(d.salesDepartmentId) : undefined))])].filter((u) => u !== String(req.auth.user._id));
    await notify({ userIds: tell, type: 'finance.invoice.issued', bodyAr: `${number} (${input.externalNumber}) — ${snap.customer.nameAr ?? ''} — ${d.sourceNumber ?? ''}: ${(d.totalHalalas / 100).toLocaleString('ar-SA-u-nu-latn')} ر.س${difference ? ` (فرق عن المصدر: ${difference.reason})` : ''}`, link: `/finance/invoices/${id}`, data: { invoiceId: id } });
  }
  return getInvoice(req, id);
}

/**
 * «بانتظار اعتمادك» in the Finance inbox (walk point 1): the prepared invoices a Finance manager decides — «أخرى» (Q3)
 * and the credit and debit notes (Q7) — never the ones the caller prepared (FIN §12). Read from the register; the decision stays on the invoice's file.
 */
export async function invoicesAwaitingMyApproval(req: AuthedRequest) {
  if (!req.auth.roleCodes.includes('finance_manager')) return [];
  const rows = await Invoice.find({ deletedAt: null, status: 'draft', 'otherApproval.decision': null, preparedByUserId: { $ne: req.auth.user._id }, ...awaitingApprovalFilter() })
    .sort({ createdAt: 1 })
    .select('source docType customer customerId totalHalalas preparedByUserId createdAt otherReason noteReason originalNumber originalExternalNumber originalInvoiceId')
    .limit(100)
    .lean();
  const [names, labels] = await Promise.all([userNames(rows.map((r) => r.preparedByUserId)), customerLabels(rows.map((r) => r.customerId).filter(Boolean))]);
  return rows.map((r) => ({
    _id: String(r._id),
    kind: (r.docType === 'credit_note' || r.docType === 'debit_note' ? r.docType : 'other') as 'other' | 'credit_note' | 'debit_note',
    customerName: r.customer?.nameAr || labels.get(String(r.customerId))?.nameAr || '',
    totalHalalas: r.totalHalalas,
    reason: (r.docType === 'credit_note' || r.docType === 'debit_note' ? r.noteReason : r.otherReason) ?? '',
    original: r.originalExternalNumber ?? r.originalNumber ?? '',
    originalId: r.originalInvoiceId ? String(r.originalInvoiceId) : null,
    preparedByName: names.get(String(r.preparedByUserId)) ?? '',
    preparedAt: r.createdAt,
    link: `/finance/invoices/${String(r._id)}`,
  }));
}
/** What waits for a Finance manager's approval among the drafts: «أخرى» and every credit or debit note. */
const awaitingApprovalFilter = (): FilterOf<typeof Invoice> => ({ $or: [{ source: 'other' }, { docType: { $in: ['credit_note', 'debit_note'] } }] });

/**
 * The program's PDF is the customer's invoice and its electronic copy (FIN §7 ب; DECISIONS §30 Q1): required at issue
 * while `finance.invoicePdfRequired` is on (the default; the executive may switch it off).
 */
export async function assertProgramPdf(pdfAttachmentId: string | undefined | null) {
  if (!pdfAttachmentId && (await getSetting('finance.invoicePdfRequired')))
    throw badRequest('ملف الفاتورة من البرنامج المحاسبي مطلوب — هو فاتورة العميل ونسختها الإلكترونية', [{ path: 'pdfAttachmentId', message: 'ملف الفاتورة من البرنامج مطلوب' }]);
}

/**
 * An issued invoice recorded without the program's PDF («بلا ملف البرنامج»): the file is attached later, once — a
 * conditional write, a history row and an audit entry; a second attach is 409 (walk point 3).
 */
export async function attachProgramPdf(req: AuthedRequest, id: string, pdfAttachmentId: string) {
  assertFinance(req);
  if (!OID.test(id)) throw notFound();
  const inv = await Invoice.findOne({ _id: id, deletedAt: null, ...ISSUED }).select('number externalNumber pdfAttachmentId').lean();
  if (!inv) throw notFound();
  if (inv.pdfAttachmentId) throw conflict('أُرفق ملف البرنامج لهذه الفاتورة من قبل؛ لا يُستبدل', { code: 'pdf_already_attached' });
  await withTransaction(async (session) => {
    const upd = await Invoice.updateOne(
      { _id: id, ...ISSUED, $or: [{ pdfAttachmentId: null }, { pdfAttachmentId: { $exists: false } }] },
      { $set: { pdfAttachmentId: new Types.ObjectId(pdfAttachmentId) }, $push: { history: historyRow(req, 'pdf_attached', inv.externalNumber ?? '') } },
      { session },
    );
    if (!upd.modifiedCount) throw conflict('أُرفق ملف البرنامج لهذه الفاتورة من قبل؛ لا يُستبدل', { code: 'pdf_already_attached' });
    await claimAttachments([pdfAttachmentId], 'invoice', id, req.auth.user._id, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.invoices', resourceId: id, before: { pdfAttachmentId: null }, after: { pdfAttachmentId } }, session);
  });
  return getInvoice(req, id);
}

/**
 * Who may send this issued invoice, checked before the body is read (walk point 5) [FIN §12; DECISIONS §42 Q18 — R6]:
 * the Finance roles any issued record, as before; anyone else reads it through his own `finance.invoices` reach first —
 * an invoice he may not read is «غير موجود» — and then must be its customer's Sales owner or the Sales manager.
 */
export async function invoiceToSend(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound();
  const finance = isFinance(req);
  const eff = finance ? null : await permissionOn(req, 'finance.invoices', 'view');
  if (!finance && !eff) throw forbidden();
  const inv = await Invoice.findOne({ _id: id, deletedAt: null, ...ISSUED, ...(eff ? scopeFilter(req, eff) : {}) }).lean();
  if (!inv) throw notFound();
  if (!finance && !(await salesMaySendInvoice(req, inv)))
    throw forbidden('يرسل الفاتورة إلى العميل القسمُ المالي وصاحبُ العميل في المبيعات ومديرُ المبيعات');
  return inv;
}

/**
 * «إرسال للعميل» [FIN §7 ب «إرسال الفاتورة إلى العميل بالبريد الإلكتروني»; SAL §7.3; DECISIONS §20 Q5, §30 Q11, §42 Q18,
 * Q20]: the program's PDF, composed here from the sender's own mailbox and kept as «مسوّدة لم تُرسل» with a `mailto:`
 * link until the sender confirms it went out. Finance, the customer's Sales owner and the Sales manager send; every send
 * is a row of the invoice's send log, which Finance and Sales read on the same page.
 */
export async function sendInvoice(req: AuthedRequest, id: string, input: InvoiceSendInput) {
  const inv = await invoiceToSend(req, id);
  if (!inv.pdfAttachmentId) throw badRequest('أرفق ملف الفاتورة الصادرة من البرنامج المحاسبي أولاً — هو ما يستلمه العميل', [{ path: 'pdfAttachmentId', message: 'ملف الفاتورة مطلوب' }]);
  const orgName = (await sellerSnapshot()).legalNameAr || (await getSetting('general.organizationNameAr'));
  const sar = (h: number) => `${(h / 100).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 2 })} ر.س`;
  const due = new Intl.DateTimeFormat('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', dateStyle: 'medium' }).format(inv.dueDate);
  const msg = await composeAndSend(
    { recordType: 'invoice', recordId: id, customerId: inv.customerId },
    {
      from: { userId: String(req.auth.user._id), email: req.auth.user.email, name: req.auth.user.displayNameAr, mailbox: 'user' },
      to: input.to,
      cc: [],
      subject: `فاتورة ${inv.externalNumber} — ${orgName}`,
      bodyText: `السادة ${inv.customer?.legalNameAr ?? inv.customer?.nameAr ?? ''}،\nنرفق لكم الفاتورة رقم ${inv.externalNumber} بمبلغ ${sar(inv.totalHalalas)}، وتاريخ استحقاقها ${due}.${input.note ? `\n${input.note}` : ''}\nمع التحية،\n${req.auth.user.displayNameAr}`,
      attachmentIds: [String(inv.pdfAttachmentId)],
    },
  );
  await Invoice.updateOne({ _id: id }, { $push: { sendLog: { at: new Date(), to: input.to, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, emailMessageId: msg._id, note: input.note }, history: historyRow(req, 'sent', input.to.join('، ')) } });
  await recordAudit(actorFrom(req), { action: 'send', resource: 'finance.invoices', resourceId: id, sensitive: true, meta: { to: input.to, via: msg.state, finance: isFinance(req) } });
  return { ...(await getInvoice(req, id)), mailto: msg.mailto, emailState: msg.state, emailMessageId: String(msg._id) };
}

/**
 * «أُرسلت خارج النظام» [DECISIONS §20 Q5, §42 Q20 — R6]: the sender of one row of the send log sent the draft from his own
 * mail client. The e-mail's own record changes state once; the send log stays as it was written (append-only), the
 * invoice's history gains a row, and the confirmation is audited. Nobody confirms another person's send.
 */
export async function confirmInvoiceSent(req: AuthedRequest, id: string, emailMessageId: string) {
  if (!OID.test(id) || !OID.test(emailMessageId)) throw notFound();
  const me = String(req.auth.user._id);
  const inv = await Invoice.findOne({ _id: id, deletedAt: null, ...ISSUED, 'sendLog.emailMessageId': new Types.ObjectId(emailMessageId) }).select('sendLog').lean();
  const row = inv?.sendLog.find((x) => String(x.emailMessageId) === emailMessageId);
  if (!row || String(row.byUserId) !== me) throw notFound();
  if (!(await markSentExternally(emailMessageId, me))) throw conflict('سُجّل إرسال هذه الرسالة من قبل', { code: 'already_confirmed' });
  await Invoice.updateOne({ _id: id }, { $push: { history: historyRow(req, 'sent_externally', (row.to ?? []).join('، ')) } });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.invoices', resourceId: id, sensitive: true, before: { emailState: 'draft_unsent' }, after: { emailState: 'sent_externally' }, meta: { emailMessageId } });
  return getInvoice(req, id);
}

// ------------------------------------------------------------------------------------------------
// Credit and debit notes, and the customer's credit [FIN §7 ب; DECISIONS §30 Q6, Q7] — F7
// ------------------------------------------------------------------------------------------------
/**
 * A note prepared from the issued invoice it corrects: the same customer, source and links; a credit note starts from
 * the original's lines (Finance lowers a quantity or a price, or keeps them all to cancel it), a debit note from the
 * lines it adds. The reason is one of `finance.creditNoteReasons` once the owner fills it, free text until then.
 */
export async function createNote(req: AuthedRequest, originalId: string, input: InvoiceNoteInput) {
  assertFinance(req);
  if (!OID.test(originalId)) throw notFound();
  const o = await Invoice.findOne({ _id: originalId, deletedAt: null, ...ISSUED }).lean();
  if (!o) throw notFound('الفاتورة الأصلية غير موجودة أو ليست صادرة');
  if ((o.docType ?? 'invoice') !== 'invoice') throw badRequest('يُصدر الإشعار على فاتورة، لا على إشعار');
  const reasons = (await getSetting('finance.creditNoteReasons')) as string[];
  if (reasons.length && !reasons.includes(input.reason)) throw badRequest('اختر السبب من القائمة', [{ path: 'reason', message: 'سبب غير موجود في القائمة' }]);
  const lines = input.lines?.length ? draftLines(input.lines) : o.lines.map((l) => lineFrom({ itemId: l.itemId ? String(l.itemId) : undefined, productCode: l.productCode ?? undefined, descriptionAr: l.descriptionAr ?? '', unit: l.unit ?? undefined, quantity: l.quantity ?? 0, unitPriceHalalas: l.unitPriceHalalas ?? 0, vatRateBp: l.vatRateBp ?? undefined }));
  const totals = totalsOf(lines);
  if (totals.totalHalalas <= 0) throw badRequest('لا إشعار بمبلغ صفر', [{ path: 'lines', message: 'أدخل البنود' }]);
  const actor = actorFrom(req);
  const [doc] = await Invoice.create([
    {
      status: 'draft',
      issuer: 'external_program',
      docType: input.docType,
      kind: o.kind,
      source: o.source,
      sourceNumber: o.number,
      sourceRef: o.sourceRef,
      salesOrderId: o.salesOrderId,
      contractId: o.contractId,
      customerId: o.customerId,
      partyId: o.partyId,
      salesOwnerUserId: o.salesOwnerUserId,
      salesDepartmentId: o.salesDepartmentId,
      serviceType: o.serviceType,
      customer: o.customer,
      originalInvoiceId: o._id,
      originalNumber: o.number,
      originalExternalNumber: o.externalNumber,
      noteReason: input.reason,
      notes: input.details,
      dueDate: input.docType === 'debit_note' ? o.dueDate : undefined,
      lines,
      ...totals,
      collectedHalalas: 0,
      remainingHalalas: totals.totalHalalas,
      preparedByUserId: req.auth.user._id,
      history: [historyRow(req, 'prepared', `${INVOICE_DOC_TYPE_AR[input.docType]} على ${o.number} (${o.externalNumber}) — ${input.reason}`)],
    },
  ]);
  await Invoice.updateOne({ _id: o._id }, { $push: { history: historyRow(req, 'note_prepared', `${INVOICE_DOC_TYPE_AR[input.docType]} — ${input.reason}`) } });
  await recordAudit(actor, { action: 'create', resource: 'finance.invoices', resourceId: String(doc._id), after: { status: 'draft', docType: input.docType, original: o.number, reason: input.reason, total: totals.totalHalalas } });
  const managers = (await financeUserIds(true)).filter((u) => u !== String(req.auth.user._id));
  await notify({ userIds: managers, type: 'finance.note.awaiting_approval', bodyAr: `${INVOICE_DOC_TYPE_AR[input.docType]} على ${o.externalNumber} — ${o.customer?.nameAr ?? ''}: ${input.reason}`, link: `/finance/invoices/${doc._id}`, data: { invoiceId: String(doc._id) } });
  return getInvoice(req, String(doc._id));
}

async function loadCredit(req: AuthedRequest, noteId: string) {
  assertFinance(req);
  if (!OID.test(noteId)) throw notFound();
  const n = await Invoice.findOne({ _id: noteId, deletedAt: null, docType: 'credit_note', ...ISSUED }).lean();
  if (!n) throw notFound('الإشعار الدائن غير موجود أو غير صادر');
  return n;
}

/** The customer's credit set against another of the customer's issued invoices — never above either side (409). */
export async function applyCredit(req: AuthedRequest, noteId: string, input: CreditApplyInput) {
  const n = await loadCredit(req, noteId);
  if ((n.creditAvailableHalalas ?? 0) < input.amountHalalas) throw conflict('المبلغ أكبر من رصيد العميل الدائن على هذا الإشعار', { code: 'above_credit', creditAvailableHalalas: n.creditAvailableHalalas ?? 0 });
  const target = await Invoice.findOne({ _id: input.invoiceId, deletedAt: null, ...ISSUED, docType: { $ne: 'credit_note' } }).lean();
  if (!target) throw badRequest('الفاتورة غير موجودة أو ليست صادرة', [{ path: 'invoiceId', message: 'فاتورة صادرة' }]);
  if (String(target.customerId) !== String(n.customerId)) throw badRequest('الرصيد الدائن يُستخدم على فواتير العميل نفسه', [{ path: 'invoiceId', message: 'عميل آخر' }]);
  if (target.remainingHalalas < input.amountHalalas) throw conflict('المبلغ أكبر من المتبقي على الفاتورة', { code: 'above_remaining', remainingHalalas: target.remainingHalalas });
  const now = new Date();
  await withTransaction(async (session) => {
    const took = await Invoice.updateOne(
      { _id: n._id, creditAvailableHalalas: { $gte: input.amountHalalas } },
      { $inc: { creditAvailableHalalas: -input.amountHalalas }, $push: { creditApplications: { invoiceId: target._id, number: target.number, externalNumber: target.externalNumber, amountHalalas: input.amountHalalas, at: now, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr }, history: historyRow(req, 'credit_applied', `${target.externalNumber}: ${(input.amountHalalas / 100).toFixed(2)}`) } },
      { session },
    );
    if (!took.modifiedCount) throw conflict('تغيّر رصيد العميل الدائن في الوقت نفسه، حدّث الصفحة', { code: 'allocation_conflict' });
    const after = await Invoice.findOneAndUpdate(
      { _id: target._id, remainingHalalas: { $gte: input.amountHalalas } },
      { $inc: { remainingHalalas: -input.amountHalalas }, $push: { adjustments: { type: 'credit_applied', noteId: n._id, noteNumber: n.number, amountHalalas: input.amountHalalas, at: now, byUserId: req.auth.user._id } } },
      { session, returnDocument: 'after' },
    );
    if (!after) throw conflict('تغيّر المتبقي على الفاتورة في الوقت نفسه، حدّث الصفحة', { code: 'allocation_conflict' });
    await Invoice.updateOne({ _id: after._id }, { $set: { collectionState: collectionState({ totalHalalas: after.totalHalalas, collectedHalalas: after.totalHalalas - after.remainingHalalas, dueDate: after.dueDate }) } }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.invoices', resourceId: String(n._id), after: { creditApplied: input.amountHalalas, to: target.number } }, session);
  });
  return getInvoice(req, noteId);
}

/**
 * «رد المبلغ» — the customer's credit paid back through the payments ledger (Q7): the request reserves the amount on the
 * note and opens a Finance file `customer_refund` that is approved and paid like any outgoing payment — the one who
 * asked never approves it, the approver never pays it (FIN §12).
 */
export async function requestRefund(req: AuthedRequest, noteId: string, input: CreditRefundInput) {
  const n = await loadCredit(req, noteId);
  if (n.refund?.requestedHalalas) throw conflict('طُلب رد مبلغ على هذا الإشعار من قبل', { code: 'refund_exists' });
  if ((n.creditAvailableHalalas ?? 0) < input.amountHalalas) throw conflict('المبلغ أكبر من رصيد العميل الدائن على هذا الإشعار', { code: 'above_credit', creditAvailableHalalas: n.creditAvailableHalalas ?? 0 });
  const res = await Invoice.updateOne(
    { _id: n._id, creditAvailableHalalas: { $gte: input.amountHalalas }, 'refund.requestedHalalas': null },
    { $inc: { creditAvailableHalalas: -input.amountHalalas }, $set: { refund: { requestedHalalas: input.amountHalalas, note: input.note, requestedByUserId: req.auth.user._id, requestedAt: new Date(), paidHalalas: 0 } }, $push: { history: historyRow(req, 'refund_requested', input.note) } },
  );
  if (!res.modifiedCount) throw conflict('تغيّر رصيد العميل الدائن في الوقت نفسه، حدّث الصفحة', { code: 'allocation_conflict' });
  await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.invoices', resourceId: noteId, after: { refundRequested: input.amountHalalas } });
  const { syncOne } = await import('./cases.service');
  await syncOne('customer_refund', noteId);
  const others = (await financeUserIds(true)).filter((u) => u !== String(req.auth.user._id));
  await notify({ userIds: others, type: 'finance.refund.requested', bodyAr: `${n.number} — ${n.customer?.nameAr ?? ''}: ${(input.amountHalalas / 100).toLocaleString('ar-SA-u-nu-latn')} ر.س`, link: `/finance/review/customer_refund/${noteId}`, data: { invoiceId: noteId } });
  return getInvoice(req, noteId);
}

// ------------------------------------------------------------------------------------------------
// «جاهز للفوترة» — computed on read from the sources' own data [Q3]; nothing waits on a click.
// ------------------------------------------------------------------------------------------------
export interface ReadyRow {
  key: string;
  kind: InvoiceReadyKind;
  kindAr: string;
  id: string;
  number: string;
  customerId: string | null;
  customerName: string;
  /** Order: what is still un-invoiced; initiative: the approved figure; otherwise null (the lines decide). */
  amountHalalas: number | null;
  at: Date | null;
  detailAr: string;
  billingRequest: { at: Date; byName: string; note: string } | null;
  /** An open draft already prepared on this row. */
  draftIds: string[];
  /** A finished operations job whose weights can fill the per-weight lines. */
  opsJob: { id: string; number: string; totalKg: number; materials: JobWeights['materials'] } | null;
  /** Contract: the done, un-invoiced schedule entries a draft covers. */
  entryIds: string[];
  ownerUserId: string | null;
}
export async function readyQueue(req: AuthedRequest, q: { kind?: InvoiceReadyKind; q?: string }) {
  assertFinance(req);
  const [orders, contracts, jobs, revenue, invoicedJobs, drafts, scrap] = await Promise.all([
    ordersAwaitingInvoice(),
    contractsAwaitingInvoice(),
    finishedJobsWithWeights(['sales_request']),
    revenueAwaitingInvoice(),
    Invoice.distinct('opsJobIds', { ...ISSUED }),
    Invoice.find({ status: 'draft', deletedAt: null, docType: { $nin: ['credit_note', 'debit_note'] } }).select('salesOrderId contractId opsJobIds sourceRef').lean(),
    scrapAwaitingInvoice(),
  ]);
  const done = new Set(invoicedJobs.map(String));
  const scrapJobs = await scrapWithDirection(jobs.filter((j) => j.sourceType === 'sales_request').map((j) => j.sourceId));
  const openJobs = jobs.filter((j) => !done.has(j.jobId) && !scrapJobs.has(j.sourceId));
  const links = await salesLinksOfRequests(openJobs.map((j) => j.sourceId));
  const draftsOf = (pred: (d: (typeof drafts)[number]) => boolean) => drafts.filter(pred).map((d) => String(d._id));
  const rows: ReadyRow[] = [];
  const jobOf = (j: JobWeights) => ({ id: j.jobId, number: j.number, totalKg: j.totalKg, materials: j.materials });
  const orderRow = new Map<string, ReadyRow>();
  for (const o of orders) {
    const row: ReadyRow = { key: `order:${o._id}`, kind: 'order', kindAr: INVOICE_READY_KIND_AR.order, id: o._id, number: o.number, customerId: o.customerId, customerName: '', amountHalalas: o.remainingHalalas, at: o.createdAt, detailAr: o.invoicedHalalas ? 'مفوتر جزئياً' : '', billingRequest: o.billingRequest, draftIds: draftsOf((d) => String(d.salesOrderId) === o._id), opsJob: null, entryIds: [], ownerUserId: o.ownerUserId };
    orderRow.set(o._id, row);
    rows.push(row);
  }
  const contractRow = new Map<string, ReadyRow>();
  for (const c of contracts) {
    const dates = c.entries.map((e) => e.at.getTime());
    const row: ReadyRow = { key: `contract:${c._id}`, kind: 'contract', kindAr: INVOICE_READY_KIND_AR.contract, id: c._id, number: c.number, customerId: c.customerId, customerName: '', amountHalalas: null, at: dates.length ? new Date(Math.min(...dates)) : null, detailAr: `${c.entries.length} موعد منفَّذ`, billingRequest: c.billingRequest, draftIds: draftsOf((d) => String(d.contractId) === c._id), opsJob: null, entryIds: c.entries.map((e) => e._id), ownerUserId: c.ownerUserId };
    contractRow.set(c._id, row);
    rows.push(row);
  }
  for (const j of openJobs) {
    const link = links.get(j.sourceId);
    // Scrap money takes its own route by direction (F7, Q8); here only the service requests.
    if (link?.type === 'scrap') continue;
    const order = link?.orderIds.map((id) => orderRow.get(id)).find(Boolean);
    if (order) {
      if (!order.opsJob) order.opsJob = jobOf(j);
      continue;
    }
    const contract = link?.contractIds.map((id) => contractRow.get(id)).find(Boolean);
    if (contract) {
      if (!contract.opsJob) contract.opsJob = jobOf(j);
      continue;
    }
    rows.push({ key: `ops:${j.jobId}`, kind: 'ops', kindAr: INVOICE_READY_KIND_AR.ops, id: j.jobId, number: link?.number ?? j.number, customerId: link?.customerId ?? j.customerId, customerName: j.beneficiaryName, amountHalalas: null, at: j.completedNoticeAt, detailAr: `${j.serviceAr} — ${j.totalKg.toLocaleString('en-US')} كجم`, billingRequest: null, draftIds: draftsOf((d) => d.opsJobIds.some((x) => String(x) === j.jobId)), opsJob: jobOf(j), entryIds: [], ownerUserId: null });
  }
  for (const sc of scrap)
    rows.push({ key: `scrap:${sc._id}`, kind: 'scrap', kindAr: sc.type === 'materialSale' ? sc.kindAr : INVOICE_READY_KIND_AR.scrap, id: sc._id, number: sc.number, customerId: sc.customerId, customerName: '', amountHalalas: sc.agreedPriceHalalas, at: sc.collectedAt, detailAr: `${sc.title} — ${(sc.actualWeightKg ?? 0).toLocaleString('en-US')} كجم`, billingRequest: null, draftIds: draftsOf((d) => d.sourceRef?.type === 'sales_request' && String(d.sourceRef.id) === sc._id), opsJob: null, entryIds: [], ownerUserId: sc.ownerUserId });
  for (const r of revenue)
    rows.push({ key: `initiative:${r._id}`, kind: 'initiative', kindAr: INVOICE_READY_KIND_AR.initiative, id: r._id, number: r.initiativeNumber, customerId: null, customerName: r.entityName, amountHalalas: r.amountHalalas, at: r.decidedAt, detailAr: `${r.initiativeName} — ${r.basis}`, billingRequest: null, draftIds: draftsOf((d) => d.sourceRef?.type === 'initiative' && String(d.sourceRef.id) === r._id), opsJob: null, entryIds: [], ownerUserId: null });
  const names = await customerLabels(rows.map((r) => r.customerId).filter(Boolean));
  const owners = await userNames(rows.map((r) => r.ownerUserId));
  for (const r of rows) if (r.customerId) r.customerName = names.get(r.customerId)?.nameAr ?? r.customerName;
  const needle = q.q?.trim().toLowerCase();
  const items = rows
    .filter((r) => !q.kind || r.kind === q.kind)
    .filter((r) => !needle || r.number.toLowerCase().includes(needle) || r.customerName.toLowerCase().includes(needle))
    .sort((a, b) => Number(!!b.billingRequest) - Number(!!a.billingRequest) || (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0))
    .map((r) => ({ ...r, ownerName: r.ownerUserId ? (owners.get(r.ownerUserId) ?? '') : '' }));
  return { items, total: items.length, counts: Object.fromEntries((['order', 'contract', 'ops', 'scrap', 'initiative'] as const).map((k) => [k, rows.filter((r) => r.kind === k).length])) };
}
