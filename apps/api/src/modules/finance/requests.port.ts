import { Types } from 'mongoose';
import { FIN_REQUEST_STATE_AR, PRC_ADVANCE_AR, type FinActionDescriptor, type FinRequestState } from '@eayni/shared';
import { getSetting } from '../../core/settings/service';
import { purchaseFactsFor } from '../procurement/share';
import { FinPayment } from './payments.model';
import { availableTransitions, getWorkflow } from '../../core/workflow/engine';
import { departmentNames } from './access';
import type { FinSourceDetail, FinSourcePort, FinSourceRow } from './ports';
import { FinRequest } from './requests.model';
import { getRequest, load, relationsFor, type Doc } from './requests.service';
import { FINANCE_STEPS, STEP_OF, financeStep, type FinanceStepCode } from './review.service';
import { FIN_REQUEST_WORKFLOW } from './workflows';

/**
 * The department financial request read through the same port as every other source [FIN §3, §5; DECISIONS §29 Q2]:
 * the inbox treats Finance's own request type and the thin stages of other modules alike.
 */
const sar = (h?: number | null) => (typeof h === 'number' ? `${(h / 100).toFixed(2)} ريال` : '');

async function toRows(docs: Doc[]): Promise<FinSourceRow[]> {
  if (!docs.length) return [];
  const depts = await departmentNames(docs.map((d) => d.departmentId));
  // P4 [DECISIONS §31 Q24]: a supplier invoice above the owner's amount with no purchase order is marked — empty: none.
  const orderRequired = (await getSetting('procurement.orderRequiredAboveHalalas')) as number | null;
  return docs.map((d) => {
    const employee = d.payee?.kind === 'employee';
    return {
      sourceType: 'fin_request',
      sourceId: String(d._id),
      number: d.number,
      departmentCode: depts.get(String(d.departmentId))?.code ?? '',
      departmentId: String(d.departmentId),
      title: (d.description ?? '').slice(0, 120),
      state: d.state,
      stateAr: FIN_REQUEST_STATE_AR[d.state as FinRequestState],
      finState: d.state as FinRequestState,
      kind: 'payable',
      priority: d.priority,
      receivedAt: d.sentAt ?? d.createdAt,
      amountHalalas: d.claimed?.totalHalalas ?? null,
      payee: employee
        ? { kind: 'employee', employeeId: d.payee?.employeeId ? String(d.payee.employeeId) : null, name: d.payee?.nameSnapshot ?? '' }
        : { kind: 'supplier', partyId: d.supplier?.partyId ? String(d.supplier.partyId) : null, name: d.supplier?.nameSnapshot || d.supplier?.proposed?.name || '' },
      supplierInvoiceNumber: d.supplierInvoiceNumber ?? '',
      dueDate: d.dueDate ?? null,
      creatorUserIds: [d.requesterUserId, d.sentByUserId].filter(Boolean).map(String),
      figuresFrom: 'entered',
      flags: [...(d.flags ?? []), ...(d.custodyId ? ['from_custody'] : []), ...(orderRequired && d.typeCode === 'supplier_invoice' && !d.purchaseRef?.orderId && (d.claimed?.totalHalalas ?? 0) > orderRequired ? ['no_purchase_order'] : [])],
      projectLabel: d.projectRef?.label ?? '',
      projectRef: d.projectRef?.id ? { type: d.projectRef.type ?? '', id: String(d.projectRef.id) } : null,
      requestTypeCode: d.typeCode ?? '',
      custodyId: d.custodyId ? String(d.custodyId) : null,
      updatedAt: d.updatedAt,
    };
  });
}

export const finRequestPort: FinSourcePort = {
  sourceType: 'fin_request',
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { deletedAt: null, state: { $ne: 'draft' } };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = await FinRequest.find(f).sort({ updatedAt: 1 }).limit(limit).lean();
    return toRows(docs as unknown as Doc[]);
  },
  async detail(req, id): Promise<FinSourceDetail> {
    const [view, { r, d }, def] = await Promise.all([getRequest(req, id), load(req, id), getWorkflow(FIN_REQUEST_WORKFLOW)]);
    const [row] = await toRows([d]);
    const actions: FinActionDescriptor[] = availableTransitions(def, d.state, relationsFor(req, r, d))
      .filter((t) => (FINANCE_STEPS as readonly string[]).includes(t.code))
      .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason, kind: t.code === 'approve' || t.code === 'reject' ? ('decision' as const) : ('review' as const), step: STEP_OF[t.code as FinanceStepCode], fields: [] }));
    const facts: { labelAr: string; value: string }[] = [];
    const show = (labelAr: string, v: unknown) => {
      if (v !== undefined && v !== null && v !== '') facts.push({ labelAr, value: String(v) });
    };
    show('القسم', view.departmentAr);
    show('مقدم الطلب', view.requesterName);
    show('أرسله', view.sentByName);
    show('نوع الطلب', view.typeAr);
    show(view.payee.kind === 'employee' ? 'الموظف المستفيد' : 'اسم المورد', view.payee.kind === 'employee' ? view.payee.name : view.supplier.name);
    if (view.supplier.proposed && !view.supplier.partyId) show('مورد غير مسجل', [view.supplier.proposed.name, view.supplier.proposed.vatNumber, view.supplier.proposed.crNumber].filter(Boolean).join(' — '));
    show('رقم الفاتورة', view.supplierInvoiceNumber);
    show('تاريخ الفاتورة', view.invoiceDate);
    show('تاريخ الاستحقاق', view.dueDate);
    show('وصف المصروف', view.description);
    show('المبلغ قبل الضريبة (حسب الفاتورة)', sar(view.claimed.netHalalas));
    show('نسبة الضريبة', typeof view.claimed.vatRateBp === 'number' ? `${view.claimed.vatRateBp / 100}%` : '');
    show('قيمة الضريبة (حسب الفاتورة)', sar(view.claimed.vatHalalas));
    show('الإجمالي (حسب الفاتورة)', sar(view.claimed.totalHalalas));
    show('المشروع أو العقد', view.projectRef ? `${view.projectRef.typeAr} — ${view.projectRef.label}` : '');
    show('مركز التكلفة', view.costCentreAr);
    show('تُسدَّد من العهدة', view.custody ? `${view.custody.number} — ${view.custody.holderName}` : '');
    show('الأولوية', view.priorityAr);
    show('ملاحظات', view.notes);
    show('كشف الفواتير', view.statementNumber);
    show('توضيح المرسل للتشابه', view.duplicate?.confirmedReason);
    show('سبب التأخر عن موعد الإغلاق', view.lateReason);
    const purchase = await purchaseFacts(d, show);
    return {
      row,
      facts,
      attachments: [...view.attachments.map((a) => ({ attachmentId: a.attachmentId, labelAr: `${a.kindAr}${a.fileName ? ` — ${a.fileName}` : ''}` })), ...(purchase?.files ?? [])],
      log: view.log.map((l) => ({ at: new Date(l.at), byName: l.byName, labelAr: l.toStateAr ? `${l.labelAr} ← ${l.toStateAr}` : l.labelAr, note: l.note })),
      actions,
      sourceLink: `/financial-requests/${id}`,
      extra: { claimed: view.claimed, duplicateMatches: view.duplicateMatches, proposedSupplier: view.supplier.partyId ? null : view.supplier.proposed, purchase: purchase?.extra ?? null },
    };
  },
  async act(req, id, input) {
    await financeStep(req, id, { action: input.action, reason: input.reason, note: input.note });
  },
};

/**
 * P4 [PRC §6; docs/PRC_PLAN.md §7.5; DECISIONS §31 Q13]: what Finance sees of the purchase order behind a supplier
 * invoice — the order, the match as it stands now, the receipts the invoice covers (their documents among the files),
 * Procurement's notes and reason, and «دفعة مقدمة للمورد» against what was accepted since.
 */
async function purchaseFacts(d: Doc, show: (labelAr: string, v: unknown) => void) {
  const ref = d.purchaseRef;
  if (!ref?.orderId) return null;
  const live = await FinRequest.find({ 'purchaseRef.orderId': ref.orderId, deletedAt: null, state: { $nin: ['cancelled', 'rejected'] } }).select('number claimed purchaseRef.receiptIds').lean();
  const pf = await purchaseFactsFor(
    ref.orderId,
    live.map((x) => ({ number: x.number, totalHalalas: x.claimed?.totalHalalas ?? 0, receiptIds: (x.purchaseRef?.receiptIds ?? []).map(String), vatRateBp: typeof x.claimed?.vatRateBp === 'number' ? x.claimed.vatRateBp : null })),
  );
  if (!pf) return null;
  const chosen = new Set((ref.receiptIds ?? []).map(String));
  const receipts = pf.receipts.filter((r) => chosen.has(r._id));
  show('أمر الشراء', `${pf.number} — ${pf.sourceNumber}`);
  show('مصدر الفاتورة', ref.raised ? 'رفعتها المشتريات من أمر الشراء' : 'رفعها القسم ورُبطت بأمر الشراء');
  // The owner's walk point 1: the same words as Procurement's — «مطابق للمستلم — أمر الشراء مفتوح» on a partial delivery.
  show('المطابقة', pf.match.state === 'unmatched' ? `${pf.match.labelAr} — ${pf.match.differences.join('؛ ')}` : pf.match.labelAr);
  show('قيمة أمر الشراء', sar(pf.match.orderedHalalas));
  show('قيمة المقبول من الأمر', sar(pf.match.acceptedHalalas));
  show('قيمة فواتير الأمر', sar(pf.match.invoicedHalalas));
  show('محضر الاستلام', receipts.map((r) => `#${r.seq} (${r.day})`).join('، '));
  show('سبب المشتريات لعدم المطابقة', ref.unmatchedReason);
  show('ملاحظات المشتريات', ref.notes);
  const pays = await FinPayment.find({ sourceType: 'fin_request', sourceId: String(d._id) }).lean();
  const reversed = new Set(pays.filter((p) => p.kind === 'reversal').map((p) => String(p.reverses?.paymentId)));
  const advances = pays.filter((p) => p.kind === 'payment' && p.advance?.reason && !reversed.has(String(p._id)));
  const advanceHalalas = advances.reduce((s, p) => s + p.amountHalalas, 0);
  if (advances.length) {
    show(PRC_ADVANCE_AR, `${sar(advanceHalalas)} — ${advances.map((p) => `${p.number}: ${p.advance?.reason}`).join('؛ ')}`);
    show('تغطية الدفعة المقدمة', pf.match.acceptedHalalas >= advanceHalalas ? 'غطّاها الاستلام' : `بانتظار الاستلام — غير مغطى ${sar(advanceHalalas - pf.match.acceptedHalalas)}`);
  }
  if (!pf.match.anyAccepted) show('قبل السداد', 'لا استلام مقبول على الأمر بعد: السداد «دفعة مقدمة للمورد» مع السبب');
  return {
    files: receipts.flatMap((r) => r.documentAttachmentIds.map((a) => ({ attachmentId: a, labelAr: `محضر الاستلام #${r.seq}` }))),
    extra: { orderId: String(ref.orderId), orderNumber: pf.number, matched: pf.match.matched, matchState: pf.match.state, differences: pf.match.differences, anyAccepted: pf.match.anyAccepted, advanceHalalas },
  };
}
