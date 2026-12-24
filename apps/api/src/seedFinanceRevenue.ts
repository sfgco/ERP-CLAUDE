import { SALES_REQUEST_STATE_AR, type RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import { Attachment } from './core/files/model';
import type { AuthedRequest } from './core/http/context';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import { Customer } from './modules/crm/model';
import { PriceItem } from './modules/sales/pricing.model';
import { createQuote, respondQuote, sendQuote, submitQuote } from './modules/sales/quotes.service';
import { requestBilling } from './modules/sales/billing';
import { setScheduleStatus } from './modules/sales/contracts.service';
import { SalesContract } from './modules/sales/contracts.model';
import { SalesOrder } from './modules/sales/quotes.model';
import { OpsJob } from './modules/ops/model';
import { Material, WeightReceipt } from './modules/ops/weights/model';
import { nextNumber } from './core/numbering/service';
import { Invoice } from './modules/finance/invoices.model';
import { createDraft, decideOther, discardDraft, issueDraft, sendInvoice } from './modules/finance/invoiceDrafts.service';
import { FinReceipt } from './modules/finance/receipts.model';
import { adoptEmbeddedPayments, recordOtherReceipt, recordReceipt, reverseReceipt } from './modules/finance/receipts.service';
import { applyCredit, createNote, requestRefund } from './modules/finance/invoiceDrafts.service';
import { createRequest, transitionRequest } from './modules/sales/requests.service';
import { SalesRequest } from './modules/sales/requests.model';
import { SusGrant } from './modules/sustainability/model';

/**
 * Finance phase 2 sample data, slice F5 [FIN §7 ب; DECISIONS §30 Q1–Q3, Q10, Q11]. Every customer, number and amount is
 * invented — the repository is public. What it leaves for the walk:
 * - an order the rep marked «طلب فوترة», with a draft Finance prepared on it (the row stays in «جاهز للفوترة»);
 * - an order invoiced through a draft issued with the program's number and PDF, then sent (a «مسوّدة لم تُرسل» e-mail);
 * - a draft discarded with its reason (numberless, kept);
 * - three «أخرى» drafts: awaiting the Finance manager, approved (ready to issue), rejected with the manager's reason;
 * - an order nobody touched, so «جاهز للفوترة» has an untouched row; the Sales and Sustainability samples add the
 *   partly invoiced order, the contract and the approved initiative revenue.
 * No seller profile and no payment terms are seeded: both are the owner's («مؤقت حتى اعتماد المالك»).
 */
async function reqOf(u: InstanceType<typeof User>, resource: string, action: 'view' | 'create' | 'edit' | 'approve'): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, resource, action, String(u._id));
  const roleCodes = await roleCodesOf(u.roles as RoleAssignment[], deptId);
  return {
    auth: { user: u, roleCodes, ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
    authz: { resource, action, scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}
const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

/**
 * The owner's walk (point 7): «جاهز للفوترة» shows a contract row and an Operations-job row with weights, as the F5 walk
 * steps 3–4 describe. Every name, number and weight is invented. Leaves:
 * - one planned visit of the sample contract marked «تمت» and not invoiced (a «عقد» row);
 * - one finished Operations job with weights on an approved order of «شركة الخليج للتغليف»: 1,400 kg of cardboard (a
 *   material linked to the «كرتون» price item) and 250 kg of clothes (a material with no price item, typed by Finance) —
 *   shown on the order's row (step 4);
 * - one finished job with weights and no order or contract — its own «عملية تشغيلية» row (step 3).
 */
export async function seedFinanceReadyRows(): Promise<number> {
  const TITLE = 'فرز كرتون وملابس من مستودع العميل — نموذج فوترة الأوزان';
  if (await SalesRequest.exists({ title: TITLE })) return 0;
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [reem, shahad] = await Promise.all(['reem', 'shahad'].map(byEmail));
  const gulf = await Customer.findOne({ email: 'info@gulfpack.example' }).lean();
  const cardboard = await PriceItem.findOne({ nameAr: 'كرتون' }).lean();
  if (!reem || !shahad || !gulf || !cardboard) return 0;
  let n = 0;
  // 1. A contract visit done and not invoiced, through the Sales service the contract page uses.
  const contract = await SalesContract.findOne({ deletedAt: null, state: { $in: ['active', 'expiring'] }, schedule: { $elemMatch: { status: 'planned', invoiceId: null } } }).lean();
  const entry = contract?.schedule.find((e) => e.status === 'planned' && !e.invoiceId);
  const owner = contract ? await User.findById(contract.ownerUserId) : null;
  if (contract && entry && owner) {
    await setScheduleStatus(await reqOf(owner, 'sales.contracts', 'edit'), String(contract._id), String(entry._id), { status: 'done', note: 'نُفِّذت زيارة الجمع — نموذج تجريبي', doneAt: day(-2) });
    n++;
  }
  // The weights rows carry what `insertReceipt` writes on every receipt Operations records on a request — its number and
  // name, the customer and region, the origin and who recorded it (QA-b OPS-1: without them «/ops/weights» read «null —»).
  // 2. A finished Operations job with weights on an approved order: the Sales request, its order, the job, the weights.
  const asReem = await reqOf(reem, 'sales.quotes', 'create');
  const q = await createQuote(asReem, { customerId: String(gulf._id), lines: [{ itemId: String(cardboard._id), quantity: 2 }], attachmentIds: [] } as never);
  await submitQuote(asReem, String(q._id));
  await sendQuote(asReem, String(q._id), { to: ['buyer@customer.example'], cc: [], attachmentIds: [] } as never);
  const accepted = (await respondQuote(asReem, String(q._id), { response: 'accepted' } as never)) as { salesOrder?: { _id: unknown } };
  const request = await SalesRequest.create({ number: await nextNumber('sortingContract'), type: 'sortingContract', workflowType: 'sortingContract', customerId: gulf._id, title: TITLE, ownerUserId: reem._id, departmentId: reem.departmentId ?? undefined, state: 'closed_success', stateEnteredAt: new Date(), tags: [] });
  await SalesOrder.updateOne({ _id: accepted.salesOrder?._id }, { $set: { requestId: request._id } });
  if (!(await Material.exists({ code: 'cardboard' }))) await Material.create({ code: 'cardboard', nameAr: 'كرتون', salesPriceItemId: cardboard._id, order: 3 });
  const today = day(0);
  await OpsJob.create({ sourceType: 'sales_request', sourceId: request._id, number: request.number, departmentCode: 'sales', referredAt: new Date(Date.now() - 6 * 86_400_000), beneficiary: { name: gulf.nameAr, customerId: gulf._id }, serviceAr: 'عقد فرز', state: 'closed_success', stateAr: SALES_REQUEST_STATE_AR.closed_success, phase: 'completed', financeNotifiedAt: new Date(Date.now() - 86_400_000) });
  await WeightReceipt.create({ number: await nextNumber('susReceipt'), receivedOn: today, period: today.slice(0, 7), sourceType: 'sales_request', sourceId: request._id, sourceNumber: request.number, sourceLabel: gulf.nameAr, customerId: gulf._id, region: gulf.region, origin: 'ops_module', lines: [{ materialCode: 'cardboard', weightKg: 1400 }, { materialCode: 'clothes', weightKg: 250 }], totalKg: 1650, byUserId: shahad._id, byName: shahad.displayNameAr, notes: 'أوزان تجريبية' });
  n++;
  // 3. A finished job with weights and no order or contract (a sorting visit done before any paper): the «عملية تشغيلية»
  //    row of step 3, invoiced as «أخرى» with Finance's reason.
  const loose = await SalesRequest.create({ number: await nextNumber('sortingContract'), type: 'sortingContract', workflowType: 'sortingContract', customerId: gulf._id, title: 'فرز كرتون لمرة واحدة بلا عقد — نموذج تجريبي', ownerUserId: reem._id, departmentId: reem.departmentId ?? undefined, state: 'closed_success', stateEnteredAt: new Date(), tags: [] });
  await OpsJob.create({ sourceType: 'sales_request', sourceId: loose._id, number: loose.number, departmentCode: 'sales', referredAt: new Date(Date.now() - 4 * 86_400_000), beneficiary: { name: gulf.nameAr, customerId: gulf._id }, serviceAr: 'عقد فرز', state: 'closed_success', stateAr: SALES_REQUEST_STATE_AR.closed_success, phase: 'completed', financeNotifiedAt: new Date(Date.now() - 2 * 86_400_000) });
  await WeightReceipt.create({ number: await nextNumber('susReceipt'), receivedOn: today, period: today.slice(0, 7), sourceType: 'sales_request', sourceId: loose._id, sourceNumber: loose.number, sourceLabel: gulf.nameAr, customerId: gulf._id, region: gulf.region, origin: 'ops_module', lines: [{ materialCode: 'cardboard', weightKg: 600 }], totalKg: 600, byUserId: shahad._id, byName: shahad.displayNameAr, notes: 'أوزان تجريبية' });
  n++;
  return n;
}

export async function seedFinanceRevenue(): Promise<number> {
  // The owner's walk (point 7): its own guard, so a database seeded before it gets the rows too.
  await seedFinanceReadyRows();
  if (await Invoice.exists({ $or: [{ status: { $in: ['draft', 'discarded'] } }, { externalNumber: /^PRG-SEED-/ }] })) return seedFinanceCollection();
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [reem, shahad, abdulaziz] = await Promise.all(['reem', 'shahad', 'abdulaziz'].map(byEmail));
  const [gulf, school] = await Promise.all([Customer.findOne({ email: 'info@gulfpack.example' }).lean(), Customer.findOne({ nameAr: /الرواد/ }).lean()]);
  const [cardboard, container] = await Promise.all([PriceItem.findOne({ nameAr: 'كرتون' }).lean(), PriceItem.findOne({ nameAr: 'حاوية 1100 لتر' }).lean()]);
  if (!reem || !shahad || !abdulaziz || !gulf || !cardboard || !container) return 0;
  const [asReem, asShahad, asAziz] = await Promise.all([reqOf(reem, 'sales.quotes', 'create'), reqOf(shahad, 'finance.invoices', 'create'), reqOf(abdulaziz, 'finance.invoices', 'create')]);
  const pdf = async (name: string) =>
    String((await Attachment.create({ key: `seed/finance-f5-${Date.now()}-${name}`, originalName: name, mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: shahad._id, uploadedAt: new Date() }))._id);

  /** An approved sales order: quote → approved (no discount) → sent → accepted. */
  const order = async (customerId: string, itemId: string, quantity: number) => {
    const q = await createQuote(asReem, { customerId, lines: [{ itemId, quantity }], attachmentIds: [] } as never);
    await submitQuote(asReem, String(q._id));
    await sendQuote(asReem, String(q._id), { to: ['buyer@customer.example'], cc: [], attachmentIds: [] } as never);
    const accepted = (await respondQuote(asReem, String(q._id), { response: 'accepted' } as never)) as { salesOrder?: { _id: unknown } };
    return String(accepted.salesOrder?._id);
  };
  let n = 0;

  // 1. «طلب فوترة» from the rep, and the draft Finance prepared on it.
  const requested = await order(String(gulf._id), String(cardboard._id), 3);
  await requestBilling(await reqOf(reem, 'sales.quotes', 'edit'), 'order', requested, 'تم التسليم للعميل — نموذج تجريبي');
  await createDraft(asShahad, { source: 'order', salesOrderId: requested, kind: 'tax', supplyDate: day(-1) });
  n++;

  // 2. Issued in the program, recorded here with its number and PDF, then sent to the customer (draft e-mail).
  const issuedOrder = await order(String(gulf._id), String(container._id), 10);
  const d2 = (await createDraft(asShahad, { source: 'order', salesOrderId: issuedOrder, kind: 'tax', supplyDate: day(-3) })) as { _id: unknown };
  await issueDraft(asShahad, String(d2._id), { externalNumber: 'PRG-SEED-0001', issueDateTime: new Date(Date.now() - 2 * 86_400_000).toISOString(), dueDate: day(28), pdfAttachmentId: await pdf('فاتورة-البرنامج-تجريبية.pdf') });
  await sendInvoice(asShahad, String(d2._id), { to: ['ap@gulfpack.example'], note: 'مرفق ملف الفاتورة — نموذج تجريبي' });
  n++;

  // 3. A discarded draft: prepared on the wrong order, kept with its reason and no number.
  const wrong = await order(String((school ?? gulf)._id), String(container._id), 2);
  const d3 = (await createDraft(asShahad, { source: 'order', salesOrderId: wrong, kind: 'tax' })) as { _id: unknown };
  await discardDraft(asShahad, String(d3._id), 'أُعدّت قبل تعديل الكمية مع العميل — نموذج تجريبي');
  n++;

  // 4. «أخرى» in its three states — the Finance employee prepares, the Finance manager decides.
  const other = (reason: string, desc: string, halalas: number) =>
    createDraft(asShahad, { source: 'other', customerId: String(gulf._id), otherReason: reason, kind: 'tax', lines: [{ descriptionAr: desc, unit: 'piece', quantity: 1, unitPriceHalalas: halalas }] }) as Promise<{ _id: unknown }>;
  await other('خدمة استشارية لمرة واحدة دون عرض سعر — نموذج تجريبي', 'جلسة توعية بيئية للموظفين', 1_500_00);
  const approved = await other('بيع مخزون حاويات مستعملة بعد الجرد — نموذج تجريبي', 'حاويات مستعملة', 4_000_00);
  await decideOther(asAziz, String(approved._id), { decision: 'approve', note: 'معتمد — نموذج تجريبي' });
  const rejected = await other('رسوم نقل إضافية — نموذج تجريبي', 'رسوم نقل', 900_00);
  await decideOther(asAziz, String(rejected._id), { decision: 'reject', note: 'تُضاف على أمر البيع لا بفاتورة مستقلة — نموذج تجريبي' });
  n += 3;

  // 5. An approved order nobody has touched yet: a plain row in «جاهز للفوترة».
  await order(String(gulf._id), String(cardboard._id), 1);
  return n + (await seedFinanceCollection());
}

/**
 * Finance F6 sample data — collection [FIN §7 أ, §13; DECISIONS §30 Q5, Q12, Q13, Q18]. Invented throughout. Leaves:
 * - one receipt settling two invoices of one customer (one collected, one partly);
 * - a receipt the Finance manager reversed (a row of its own; the invoice back to «مستحق»);
 * - an invoice past its due date with part collected → «متأخر» (Q12);
 * - an invoice with a collection recorded inside it before the ledger, adopted as a receipt «بلا إثبات» (Q18);
 * - the statement and ageing then read these; no ageing buckets and no alert days are seeded (the owner's).
 */
async function seedFinanceCollection(): Promise<number> {
  if (await FinReceipt.exists({ reference: /^TRX-SEED-/ })) return seedFinanceNotes();
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [reem, shahad, abdulaziz] = await Promise.all(['reem', 'shahad', 'abdulaziz'].map(byEmail));
  const gulf = await Customer.findOne({ email: 'info@gulfpack.example' }).lean();
  const [cardboard, container] = await Promise.all([PriceItem.findOne({ nameAr: 'كرتون' }).lean(), PriceItem.findOne({ nameAr: 'حاوية 1100 لتر' }).lean()]);
  if (!reem || !shahad || !abdulaziz || !gulf || !cardboard || !container) return 0;
  const [asReem, asShahad, asAziz] = await Promise.all([reqOf(reem, 'sales.quotes', 'create'), reqOf(shahad, 'finance.invoices', 'create'), reqOf(abdulaziz, 'finance.invoices', 'create')]);
  const file = async (name: string) =>
    String((await Attachment.create({ key: `seed/finance-f6-${Date.now()}-${Math.random().toString(36).slice(2)}`, originalName: name, mimeType: 'application/pdf', size: 2048, status: 'uploaded', uploadedBy: shahad._id, uploadedAt: new Date() }))._id);
  const issued = async (itemId: string, qty: number, ext: string, issuedDaysAgo: number, dueDay: string) => {
    const q = await createQuote(asReem, { customerId: String(gulf._id), lines: [{ itemId, quantity: qty }], attachmentIds: [] } as never);
    await submitQuote(asReem, String(q._id));
    await sendQuote(asReem, String(q._id), { to: ['buyer@customer.example'], cc: [], attachmentIds: [] } as never);
    const acc = (await respondQuote(asReem, String(q._id), { response: 'accepted' } as never)) as { salesOrder?: { _id: unknown } };
    const d = (await createDraft(asShahad, { source: 'order', salesOrderId: String(acc.salesOrder?._id), kind: 'tax', supplyDate: day(-issuedDaysAgo - 1) })) as { _id: unknown };
    await issueDraft(asShahad, String(d._id), { externalNumber: ext, issueDateTime: new Date(Date.now() - issuedDaysAgo * 86_400_000).toISOString(), dueDate: dueDay, pdfAttachmentId: await file(`${ext}.pdf`) });
    return (await Invoice.findById(d._id).lean())!;
  };
  const receipt = async (amount: number, receivedAt: string, reference: string, allocations: { invoiceId: string; amountHalalas: number }[]) =>
    (await recordReceipt(asShahad, { customerId: String(gulf._id), amountHalalas: amount, receivedAt, method: 'bank_transfer', reference, proofAttachmentId: await file('إثبات-تحويل-تجريبي.pdf'), allocations, notes: 'نموذج تجريبي' } as never)) as { _id: unknown };

  // 1. One transfer settles two invoices: PRG-SEED-0002 in full, PRG-SEED-0003 in part.
  const i2 = await issued(String(cardboard._id), 1, 'PRG-SEED-0002', 6, day(24));
  const i3 = await issued(String(container._id), 4, 'PRG-SEED-0003', 5, day(25));
  await receipt(i2.totalHalalas + 500_00, day(-1), 'TRX-SEED-1001', [{ invoiceId: String(i2._id), amountHalalas: i2.totalHalalas }, { invoiceId: String(i3._id), amountHalalas: 500_00 }]);

  // 2. A receipt recorded on the wrong invoice, reversed by the Finance manager (not its recorder).
  const i4 = await issued(String(container._id), 2, 'PRG-SEED-0004', 4, day(26));
  const wrong = await receipt(i4.totalHalalas, day(-1), 'TRX-SEED-1002', [{ invoiceId: String(i4._id), amountHalalas: i4.totalHalalas }]);
  await reverseReceipt(asAziz, String(wrong._id), 'الحوالة تخص عميلاً آخر — نموذج تجريبي');

  // 3. Past its due date with part collected → «متأخر».
  const i5 = await issued(String(cardboard._id), 2, 'PRG-SEED-0005', 45, day(-15));
  await receipt(20_000_00, day(-20), 'TRX-SEED-1003', [{ invoiceId: String(i5._id), amountHalalas: 20_000_00 }]);

  // 4. A collection recorded inside the invoice before the ledger existed (phase 0), with no proof — adopted once.
  const i6 = await issued(String(container._id), 1, 'PRG-SEED-0006', 30, day(0));
  await Invoice.updateOne({ _id: i6._id }, { $set: { collectedHalalas: 100_00, remainingHalalas: i6.totalHalalas - 100_00, collectionState: 'partially_collected' }, $push: { payments: { amountHalalas: 100_00, paidAt: new Date(Date.now() - 25 * 86_400_000), method: 'cash', reference: 'TRX-SEED-0900', byUserId: shahad._id, at: new Date(Date.now() - 25 * 86_400_000) } } });
  await adoptEmbeddedPayments();
  return 4 + (await seedFinanceNotes());
}

/**
 * Finance F7 sample data [FIN §7 أ, ب, §11; DECISIONS §30 Q6–Q9]. Invented throughout. Leaves:
 * - a credit note awaiting a Finance manager who did not prepare it (shahad prepared, abdulaziz decides);
 * - an invoice collected in full and then credited in full: the credit note's whole amount is the customer's credit;
 *   part of it set against another invoice, part of it asked back as a refund («رد مبلغ لعميل» awaiting approval —
 *   approved by abdulaziz, then paid by jawaher, never by the one who asked or approved);
 * - a debit note issued and partly collected;
 * - scrap sold to a customer, collected with its actual weight: a row of «جاهز للفوترة» (kind «سكراب»);
 * - scrap bought from a customer, sent to Finance with no amount yet (Finance types it, approves, pays it);
 * - a grant instalment and a donation from «متبرع غير مسمى» in the receipts ledger.
 * No credit-note reason list and no tax category of grants or donations are seeded: both are the owner's («مؤقت»).
 */
async function seedFinanceNotes(): Promise<number> {
  if (await Invoice.exists({ externalNumber: /^PRG-SEED-CN/ })) return 0;
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [reem, shahad, abdulaziz] = await Promise.all(['reem', 'shahad', 'abdulaziz'].map(byEmail));
  const gulf = await Customer.findOne({ email: 'info@gulfpack.example' }).lean();
  const [cardboard, container] = await Promise.all([PriceItem.findOne({ nameAr: 'كرتون' }).lean(), PriceItem.findOne({ nameAr: 'حاوية 1100 لتر' }).lean()]);
  if (!reem || !shahad || !abdulaziz || !gulf || !cardboard || !container) return 0;
  const [asReem, asShahad, asAziz] = await Promise.all([reqOf(reem, 'sales.quotes', 'create'), reqOf(shahad, 'finance.invoices', 'create'), reqOf(abdulaziz, 'finance.invoices', 'create')]);
  const file = async (name: string) =>
    String((await Attachment.create({ key: `seed/finance-f7-${Date.now()}-${Math.random().toString(36).slice(2)}`, originalName: name, mimeType: 'application/pdf', size: 2048, status: 'uploaded', uploadedBy: shahad._id, uploadedAt: new Date() }))._id);
  const issued = async (itemId: string, qty: number, ext: string, issuedDaysAgo: number) => {
    const q = await createQuote(asReem, { customerId: String(gulf._id), lines: [{ itemId, quantity: qty }], attachmentIds: [] } as never);
    await submitQuote(asReem, String(q._id));
    await sendQuote(asReem, String(q._id), { to: ['buyer@customer.example'], cc: [], attachmentIds: [] } as never);
    const acc = (await respondQuote(asReem, String(q._id), { response: 'accepted' } as never)) as { salesOrder?: { _id: unknown } };
    const d = (await createDraft(asShahad, { source: 'order', salesOrderId: String(acc.salesOrder?._id), kind: 'tax', supplyDate: day(-issuedDaysAgo - 1) })) as { _id: unknown };
    await issueDraft(asShahad, String(d._id), { externalNumber: ext, issueDateTime: new Date(Date.now() - issuedDaysAgo * 86_400_000).toISOString(), dueDate: day(30 - issuedDaysAgo), pdfAttachmentId: await file(`${ext}.pdf`) });
    return (await Invoice.findById(d._id).lean())!;
  };
  const note = async (originalId: unknown, input: Record<string, unknown>, ext: string | null) => {
    const n = (await createNote(asShahad, String(originalId), input as never)) as { _id: unknown };
    if (ext) {
      await decideOther(asAziz, String(n._id), { decision: 'approve', note: 'معتمد — نموذج تجريبي' });
      await issueDraft(asShahad, String(n._id), { externalNumber: ext, issueDateTime: new Date(Date.now() - 86_400_000).toISOString(), dueDate: day(20), pdfAttachmentId: await file(`${ext}.pdf`) });
    }
    return String(n._id);
  };
  const receiptOn = async (invoiceId: unknown, amount: number, reference: string) =>
    recordReceipt(asShahad, { customerId: String(gulf._id), amountHalalas: amount, receivedAt: day(-1), method: 'bank_transfer', reference, proofAttachmentId: await file('إثبات-تحويل-تجريبي.pdf'), allocations: [{ invoiceId: String(invoiceId), amountHalalas: amount }], notes: 'نموذج تجريبي' } as never);

  // 1. A credit note awaiting the Finance manager.
  const i7 = await issued(String(cardboard._id), 2, 'PRG-SEED-0007', 8);
  await note(i7._id, { docType: 'credit_note', reason: 'خصم على الكمية المستلمة — نموذج تجريبي', lines: [{ descriptionAr: 'كرتون', unit: 'ton', quantity: 0.5, unitPriceHalalas: 60_000_00 }] }, null);

  // 2. Collected in full, then credited in full: the customer's credit, part applied, part asked back.
  const i8 = await issued(String(cardboard._id), 1, 'PRG-SEED-0008', 12);
  await receiptOn(i8._id, i8.totalHalalas, 'TRX-SEED-1101');
  const cn = await note(i8._id, { docType: 'credit_note', reason: 'مرتجع كامل من العميل — نموذج تجريبي' }, 'PRG-SEED-CN01');
  const i9 = await issued(String(cardboard._id), 1, 'PRG-SEED-0009', 6);
  await applyCredit(asShahad, cn, { invoiceId: String(i9._id), amountHalalas: 20_000_00 });
  await requestRefund(asShahad, cn, { amountHalalas: 10_000_00, note: 'طلب العميل رد جزء من الرصيد — نموذج تجريبي' });

  // 3. A debit note on PRG-SEED-0009, issued and partly collected.
  const dn = await note(i9._id, { docType: 'debit_note', reason: 'رسوم نقل إضافية متفق عليها — نموذج تجريبي', lines: [{ descriptionAr: 'رسوم نقل', unit: 'piece', quantity: 1, unitPriceHalalas: 1_200_00 }] }, 'PRG-SEED-DN01');
  await receiptOn(dn, 600_00, 'TRX-SEED-1102');

  // 4. Scrap both ways (the visit and weighing are Operations' — collected here directly with invented weights).
  const scrap = async (direction: 'buy' | 'sell', kg: number, price: number, title: string) => {
    const r = (await createRequest(await reqOf(reem, 'sales.requests', 'create'), { type: 'scrap', customerId: String(gulf._id), title, details: { materialType: 'حديد', estimatedQuantityKg: kg }, attachmentIds: [], photoIds: [], tags: [] } as never)) as { _id: unknown };
    await SalesRequest.updateOne({ _id: r._id }, { $set: { state: 'collected', holder: 'sales', 'details.agreedPriceHalalas': price, 'scrap.agreedPriceHalalas': price, 'scrap.actualWeightKg': kg, 'scrap.direction': direction, 'scrap.transferStatus': 'not_transferred' } });
    return String(r._id);
  };
  await scrap('sell', 1800, 45_000_00, 'سكراب حديد مُباع — نموذج تجريبي');
  const bought = await scrap('buy', 1200, 18_000_00, 'سكراب حديد مشترى — نموذج تجريبي');
  await transitionRequest(await reqOf(reem, 'sales.requests', 'edit'), bought, { transition: 'send_to_finance', payload: {}, attachmentIds: [] } as never);

  // 5. Money without an invoice: a grant instalment and an unnamed donation.
  const grant = await SusGrant.findOne({ state: 'accepted', awardedHalalas: { $gt: 0 } }).lean();
  if (grant) await recordOtherReceipt(asShahad, { target: 'grant', grantId: String(grant._id), amountHalalas: 60_000_00, receivedAt: day(-3), method: 'bank_transfer', reference: 'TRX-SEED-1103', proofAttachmentId: await file('إشعار-منحة-تجريبي.pdf'), notes: 'الدفعة الأولى — نموذج تجريبي' });
  await recordOtherReceipt(asShahad, { target: 'donation', purpose: 'دعم حملة التوعية بالفرز — نموذج تجريبي', amountHalalas: 2_500_00, receivedAt: day(-2), method: 'cash', reference: 'TRX-SEED-1104', proofAttachmentId: await file('إيصال-تبرع-تجريبي.pdf') });
  return 7;
}
