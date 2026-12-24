import type { RequestHandler } from 'express';
import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import {
  COLLECTION_STATE_AR,
  FIN_RECEIPT_KIND_AR,
  PAYMENT_METHOD_AR,
  SALES_SERVICE_TYPE_AR,
  UNNAMED_DONOR_AR,
  type FinAgeingQuery,
  type FinOtherReceiptInput,
  type FinPayingAccount,
  type FinReceiptInput,
  type FinReceiptKind,
  type FinReceiptListQuery,
  type FinSod,
  type FinStatementQuery,
  type FinCustomerStatementSendInput,
  type SalesServiceType,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { composeAndSend } from '../../core/email/service';
import { escapeHtml, htmlDocument } from '../../core/templates/render';
import { withTransaction, type Id } from '../../db';
import { permissionOn } from '../crm/service';
import { markOrderClosed, reopenOrder } from '../sales/orders.service';
import { markScrapTransferred, unmarkScrapTransferred } from '../sales/scrapFinance';
import { acceptedGrants, addRevenueReceived, grantForReceipt, initiativeLabel, revenueForReceipt, revenueOpenForReceipt } from '../sustainability/financePort';
import { Party } from '../../core/parties/model';
import { userNames } from './access';
import { ISSUED, Invoice } from './invoices.model';
import { collectionState, getInvoice, scopeFilter } from './invoices.service';
import { FinReceipt, type FinReceiptDoc } from './receipts.model';

/**
 * Collection [FIN §7 أ «المبلغ المحصل، المتبقي، حالة التحصيل», §13; DECISIONS §30 Q5, Q6, Q12, Q13, Q18] — F6.
 *
 * «سندات القبض» `RCT-…` is the one record of money received from customers. A receipt names its customer and settles
 * that customer's issued invoices; every halala is allocated (an advance not matched to an issued invoice is refused,
 * «مؤقت»). Each allocation is one conditional write on the invoice (never above what remains — 409 on a race), in the
 * same transaction as the receipt; the invoice keeps a read copy (`payments[]`, `collectedHalalas`). A mistake is a
 * reversal row by a Finance manager who did not record it; no row is edited. The statement of account and ageing are
 * views over invoices and receipts — no record of their own.
 */
type Row = Record<string, unknown>;
const isFinance = (req: AuthedRequest) => req.auth.roleCodes.includes('finance_staff') || req.auth.roleCodes.includes('finance_manager');
const isManager = (req: AuthedRequest) => req.auth.roleCodes.includes('finance_manager');
const isExecutive = (req: AuthedRequest) => req.auth.roleCodes.includes('executive');
const riyadhDay = (d: Date = new Date()) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const dayEnd = (day: string) => new Date(`${day}T23:59:59.999+03:00`);
const dayStart = (day: string) => new Date(`${day}T00:00:00+03:00`);
const sarText = (h: number) => `${(h / 100).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 2 })} ر.س`;
const ADOPTED_NOTE = 'سُجِّل قبل دفتر القبض';
const ADOPTED_NO_PROOF = 'سُجِّل قبل دفتر القبض — بلا إثبات';

function assertFinance(req: AuthedRequest) {
  if (!isFinance(req)) throw forbidden('سندات القبض من صلاحيات القسم المالي');
}
/**
 * The owner's walk (point 5): the same check as route middleware, ahead of validation, so a user outside Finance gets
 * 403 on every collection write whatever the body holds — never 400 «بيانات غير صالحة» [FIN §12].
 */
export const financeOnly: RequestHandler = (req, _res, next) => {
  if (!isFinance(req as AuthedRequest)) return next(forbidden('سندات القبض من صلاحيات القسم المالي'));
  next();
};
/** The reversal is the Finance manager's: 403 before the body is read. */
export const financeManagerOnly: RequestHandler = (req, _res, next) => {
  if (!isFinance(req as AuthedRequest)) return next(forbidden('سندات القبض من صلاحيات القسم المالي'));
  if (!isManager(req as AuthedRequest)) return next(forbidden('يعكس سند القبض مدير المالية'));
  next();
};
/** Finance and the executive read every receipt [FIN §12]; the others read collection on their own invoices only. */
function assertReader(req: AuthedRequest) {
  if (!isFinance(req) && !isExecutive(req)) throw forbidden();
}
async function sod(): Promise<FinSod> {
  return ((await getSetting('finance.sod')) as FinSod) ?? { reviewerMayPay: true };
}

// ---- Recording ---------------------------------------------------------------------------------------------------
/**
 * One allocation onto one invoice inside the receipt's transaction: the conditional write never takes an invoice below
 * zero (two Finance users at the same moment → one 409); the collection state follows (Q12); the order closes once every
 * invoice on it is collected (S3 fix 1, unchanged).
 */
async function allocate(inv: { _id: unknown }, amount: number, mirror: Row, session: ClientSession | undefined, now = new Date()) {
  const after = await Invoice.findOneAndUpdate(
    { _id: inv._id, deletedAt: null, ...ISSUED, remainingHalalas: { $gte: amount } },
    { $inc: { collectedHalalas: amount, remainingHalalas: -amount }, $push: { payments: mirror } },
    { session, returnDocument: 'after' },
  );
  if (!after) throw conflict('سُجِّل تحصيل آخر على الفاتورة في الوقت نفسه أو المبلغ يتجاوز المتبقي؛ حدّث الصفحة', { code: 'allocation_conflict', invoiceId: String(inv._id) });
  const state = collectionState({ totalHalalas: after.totalHalalas, collectedHalalas: after.collectedHalalas, remainingHalalas: after.remainingHalalas, dueDate: after.dueDate }, now);
  await Invoice.updateOne({ _id: after._id }, { $set: { collectionState: state } }, { session });
  if (state === 'collected' && after.salesOrderId) {
    const outstanding = await Invoice.countDocuments({ salesOrderId: after.salesOrderId, deletedAt: null, ...ISSUED, _id: { $ne: after._id }, remainingHalalas: { $gt: 0 } }, { session });
    if (!outstanding) await markOrderClosed(String(after.salesOrderId), session);
  }
  // F7 [Q8]: sold scrap collected in full — the request's «حالة تحويل المبلغ» becomes «تم التحويل» with Finance's figures.
  if (state === 'collected' && after.source === 'scrap' && (after.docType ?? 'invoice') === 'invoice' && after.sourceRef?.id)
    await markScrapTransferred(String(after.sourceRef.id), { amountHalalas: after.collectedHalalas, proofAttachmentId: mirror.proofAttachmentId as Id | undefined, at: (mirror.paidAt as Date) ?? now, byUserId: mirror.byUserId as Id | undefined, via: 'receipt', number: String(mirror.receiptNumber ?? '') }, session);
  return { after, state };
}

export async function recordReceipt(req: AuthedRequest, input: FinReceiptInput) {
  assertFinance(req);
  if (input.receivedAt > riyadhDay()) throw badRequest('تاريخ التحصيل في المستقبل', [{ path: 'receivedAt', message: 'لا يكون بعد اليوم' }]);
  if ((await getSetting('finance.receiptProofRequired')) && !input.proofAttachmentId)
    throw badRequest('إثبات التحصيل مطلوب (صورة الحوالة أو الإيصال)', [{ path: 'proofAttachmentId', message: 'الإثبات مطلوب' }]);
  let account: FinPayingAccount | undefined;
  if (input.accountCode) {
    account = ((await getSetting('finance.payingAccounts')) as FinPayingAccount[]).find((a) => a.active && a.code === input.accountCode);
    if (!account) throw badRequest('حساب الاستلام غير موجود في قائمة الحسابات', [{ path: 'accountCode', message: 'اختر من القائمة' }]);
  }
  const ids = input.allocations.map((a) => new Types.ObjectId(a.invoiceId));
  const invoices = await Invoice.find({ _id: { $in: ids }, deletedAt: null, ...ISSUED }).lean();
  const byId = new Map(invoices.map((i) => [String(i._id), i]));
  const rules = await sod();
  const me = String(req.auth.user._id);
  input.allocations.forEach((a, i) => {
    const inv = byId.get(a.invoiceId);
    if (!inv) throw badRequest('الفاتورة غير موجودة أو ليست صادرة', [{ path: `allocations.${i}.invoiceId`, message: 'فاتورة صادرة فقط' }]);
    if ((inv.docType ?? 'invoice') === 'credit_note') throw badRequest('لا يُحصَّل على إشعار دائن', [{ path: `allocations.${i}.invoiceId`, message: 'إشعار دائن' }]);
    if (String(inv.customerId) !== input.customerId) throw badRequest('سند القبض لعميل واحد: الفاتورة لعميل آخر', [{ path: `allocations.${i}.invoiceId`, message: 'عميل آخر' }]);
    if (a.amountHalalas > inv.remainingHalalas) throw conflict(`المبلغ يتجاوز المتبقي على الفاتورة ${inv.externalNumber}`, { code: 'above_remaining', invoiceId: a.invoiceId, remainingHalalas: inv.remainingHalalas });
    // Q6: with `issuerMayCollect` off, whoever recorded the invoice does not record its receipts.
    if (rules.issuerMayCollect === false && String(inv.issuedByUserId) === me) throw forbidden('من سجّل الفاتورة لا يسجل تحصيلها (فصل المهام)');
  });
  const first = byId.get(input.allocations[0].invoiceId)!;
  const actor = actorFrom(req);
  const now = new Date();
  const paidAt = new Date(`${input.receivedAt}T12:00:00+03:00`);
  const receipt = await withTransaction(async (session) => {
    const number = await nextNumber('finReceipt', session);
    const [rec] = await FinReceipt.create(
      [
        {
          number,
          kind: 'receipt',
          customerId: input.customerId,
          partyId: first.partyId,
          payerName: first.customer?.legalNameAr || first.customer?.nameAr || '',
          amountHalalas: input.amountHalalas,
          receivedAt: input.receivedAt,
          method: input.method,
          reference: input.reference ?? '',
          proofAttachmentId: input.proofAttachmentId,
          accountCode: account?.code ?? '',
          accountAr: account?.labelAr ?? '',
          allocations: input.allocations.map((a) => ({ targetType: 'invoice', targetId: a.invoiceId, number: byId.get(a.invoiceId)!.number, externalNumber: byId.get(a.invoiceId)!.externalNumber, amountHalalas: a.amountHalalas })),
          notes: input.notes ?? '',
          byUserId: req.auth.user._id,
          byName: req.auth.user.displayNameAr,
          at: now,
        },
      ],
      { session },
    );
    if (input.proofAttachmentId) await claimAttachments([input.proofAttachmentId], 'fin_receipt', String(rec._id), req.auth.user._id, session);
    const states: Record<string, string> = {};
    for (const a of input.allocations) {
      const { state } = await allocate(
        { _id: a.invoiceId },
        a.amountHalalas,
        { amountHalalas: a.amountHalalas, paidAt, method: input.method, reference: input.reference, proofAttachmentId: input.proofAttachmentId, byUserId: req.auth.user._id, at: now, receiptId: rec._id, receiptNumber: number },
        session,
        now,
      );
      states[a.invoiceId] = state;
    }
    await recordAudit(actor, { action: 'create', resource: 'finance.receipts', resourceId: String(rec._id), after: { number, amount: input.amountHalalas, receivedAt: input.receivedAt, allocations: input.allocations } }, session);
    await publish({ type: 'finance.invoice.receipt', aggregateType: 'fin_receipt', aggregateId: String(rec._id), payload: { number, amountHalalas: input.amountHalalas, allocations: input.allocations, states }, actorUserId: actor.userId }, session);
    for (const [invoiceId, state] of Object.entries(states))
      if (state === 'collected') await publish({ type: 'finance.invoice.collected', aggregateType: 'invoice', aggregateId: invoiceId, payload: { receiptNumber: number }, actorUserId: actor.userId }, session);
    return rec;
  });
  return getReceipt(req, String(receipt._id));
}

// ---- F7 [DECISIONS §30 Q9]: money that arrives without an invoice ------------------------------------------------
/** What the receipts (net of reversals) brought onto one target — a grant's «المستلم», an initiative revenue's. */
export async function receivedOn(targetType: 'grant' | 'initiative' | 'donation', targetIds: string[]): Promise<Map<string, number>> {
  const ids = targetIds.filter((i) => Types.ObjectId.isValid(i)).map((i) => new Types.ObjectId(i));
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const rows = await FinReceipt.find({ kind: 'receipt', 'allocations.targetType': targetType, 'allocations.targetId': { $in: ids } }).select('allocations').lean();
  const reversed = new Set((await FinReceipt.find({ kind: 'reversal', 'reverses.receiptId': { $in: rows.map((r) => r._id) } }).select('reverses').lean()).map((r) => String(r.reverses?.receiptId)));
  for (const r of rows) {
    if (reversed.has(String(r._id))) continue;
    for (const a of r.allocations) if (a.targetType === targetType) out.set(String(a.targetId), (out.get(String(a.targetId)) ?? 0) + a.amountHalalas);
  }
  return out;
}

/**
 * «سند قبض» for money with no invoice (Q9): a grant's instalment (never above what the award letter left), a donation
 * (a named donor party or «متبرع غير مسمى», its purpose, optionally an initiative), or initiative revenue Finance
 * collected without invoicing it. The same ledger, number, proof, account label and reversal as an invoice receipt.
 */
export async function recordOtherReceipt(req: AuthedRequest, input: FinOtherReceiptInput) {
  assertFinance(req);
  if (input.receivedAt > riyadhDay()) throw badRequest('تاريخ التحصيل في المستقبل', [{ path: 'receivedAt', message: 'لا يكون بعد اليوم' }]);
  if ((await getSetting('finance.receiptProofRequired')) && !input.proofAttachmentId)
    throw badRequest('إثبات التحصيل مطلوب (صورة الحوالة أو الإيصال)', [{ path: 'proofAttachmentId', message: 'الإثبات مطلوب' }]);
  let account: FinPayingAccount | undefined;
  if (input.accountCode) {
    account = ((await getSetting('finance.payingAccounts')) as FinPayingAccount[]).find((a) => a.active && a.code === input.accountCode);
    if (!account) throw badRequest('حساب الاستلام غير موجود في قائمة الحسابات', [{ path: 'accountCode', message: 'اختر من القائمة' }]);
  }
  const receiptId = new Types.ObjectId();
  let allocation: { targetType: FinOtherReceiptInput['target']; targetId: Types.ObjectId; number: string; externalNumber: string; amountHalalas: number };
  let payer: { partyId?: string | null; name: string };
  let donation: Record<string, unknown> | undefined;
  if (input.target === 'grant') {
    const g = await grantForReceipt(input.grantId!);
    if (!g) throw notFound('المنحة غير موجودة');
    if (g.state !== 'accepted' || !g.awardedHalalas) throw badRequest('تُستلم مبالغ المنحة بعد قبولها وتسجيل المبلغ الممنوح في التنمية المستدامة', [{ path: 'grantId', message: 'منحة مقبولة فقط' }]);
    const received = (await receivedOn('grant', [g._id])).get(g._id) ?? 0;
    if (received + input.amountHalalas > g.awardedHalalas)
      throw conflict('المبلغ يتجاوز ما بقي من المبلغ الممنوح حسب خطاب المنحة', { code: 'above_awarded', remainingHalalas: g.awardedHalalas - received });
    allocation = { targetType: 'grant', targetId: new Types.ObjectId(g._id), number: g.number, externalNumber: g.programName, amountHalalas: input.amountHalalas };
    payer = { partyId: g.funderPartyId, name: g.funderName };
  } else if (input.target === 'initiative') {
    const rv = await revenueForReceipt(input.initiativeRevenueId!);
    if (!rv) throw notFound('إيراد المبادرة غير موجود أو فُوتر — يُحصَّل المفوتر على فاتورته');
    if (rv.receivedHalalas + input.amountHalalas > rv.amountHalalas)
      throw conflict('المبلغ يتجاوز ما بقي من إيراد المبادرة المعتمد', { code: 'above_remaining', remainingHalalas: rv.amountHalalas - rv.receivedHalalas });
    allocation = { targetType: 'initiative', targetId: new Types.ObjectId(rv._id), number: rv.initiativeNumber, externalNumber: rv.initiativeName, amountHalalas: input.amountHalalas };
    payer = { partyId: rv.entityPartyId, name: rv.entityName };
  } else {
    let donorName = input.donorName?.trim() || UNNAMED_DONOR_AR;
    if (input.donorPartyId) {
      const p = await Party.findOne({ _id: input.donorPartyId, deletedAt: null }).select('legalNameAr').lean();
      if (!p) throw badRequest('الجهة المتبرعة غير موجودة في سجل الجهات', [{ path: 'donorPartyId', message: 'جهة غير موجودة' }]);
      donorName = p.legalNameAr;
    }
    const init = input.initiativeId ? await initiativeLabel(input.initiativeId) : null;
    if (input.initiativeId && !init) throw badRequest('المبادرة غير موجودة', [{ path: 'initiativeId', message: 'مبادرة غير موجودة' }]);
    donation = { donorPartyId: input.donorPartyId, donorName, purpose: input.purpose, initiativeId: input.initiativeId, initiativeLabel: init ? `${init.number} — ${init.nameAr}` : '' };
    // A donation settles itself: the allocation names the receipt, so the ledger's rule «every halala allocated» holds.
    allocation = { targetType: 'donation', targetId: receiptId, number: '', externalNumber: input.purpose ?? '', amountHalalas: input.amountHalalas };
    payer = { partyId: input.donorPartyId ?? null, name: donorName };
  }
  const actor = actorFrom(req);
  const now = new Date();
  const receipt = await withTransaction(async (session) => {
    const number = await nextNumber('finReceipt', session);
    if (allocation.targetType === 'donation') allocation.number = number;
    const [rec] = await FinReceipt.create(
      [
        {
          _id: receiptId,
          number,
          kind: 'receipt',
          partyId: payer.partyId ?? undefined,
          payerName: payer.name,
          amountHalalas: input.amountHalalas,
          receivedAt: input.receivedAt,
          method: input.method,
          reference: input.reference ?? '',
          proofAttachmentId: input.proofAttachmentId,
          accountCode: account?.code ?? '',
          accountAr: account?.labelAr ?? '',
          allocations: [allocation],
          donation,
          notes: input.notes ?? '',
          byUserId: req.auth.user._id,
          byName: req.auth.user.displayNameAr,
          at: now,
        },
      ],
      { session },
    );
    if (input.proofAttachmentId) await claimAttachments([input.proofAttachmentId], 'fin_receipt', String(rec._id), req.auth.user._id, session);
    if (allocation.targetType === 'initiative' && !(await addRevenueReceived(String(allocation.targetId), input.amountHalalas, session)))
      throw conflict('سُجِّل تحصيل آخر على إيراد المبادرة في الوقت نفسه؛ حدّث الصفحة', { code: 'allocation_conflict' });
    await recordAudit(actor, { action: 'create', resource: 'finance.receipts', resourceId: String(rec._id), after: { number, amount: input.amountHalalas, target: input.target, targetId: String(allocation.targetId) } }, session);
    await publish({ type: 'finance.receipt.recorded', aggregateType: 'fin_receipt', aggregateId: String(rec._id), payload: { number, amountHalalas: input.amountHalalas, target: input.target, targetId: String(allocation.targetId) }, actorUserId: actor.userId }, session);
    return rec;
  });
  return getReceipt(req, String(receipt._id));
}

/** The pickers of the «other money» receipt: accepted grants with what remains, open initiative revenue. */
export async function otherReceiptTargets(req: AuthedRequest) {
  assertFinance(req);
  const [grants, revenue, accounts] = await Promise.all([acceptedGrants(), revenueOpenForReceipt(), getSetting('finance.payingAccounts') as Promise<FinPayingAccount[]>]);
  const got = await receivedOn('grant', grants.map((g) => g._id));
  return {
    grants: grants.map((g) => ({ ...g, receivedHalalas: got.get(g._id) ?? 0, remainingHalalas: (g.awardedHalalas ?? 0) - (got.get(g._id) ?? 0) })).filter((g) => g.remainingHalalas > 0),
    revenue: revenue.map((r) => ({ ...r, remainingHalalas: r.amountHalalas - r.receivedHalalas })),
    accounts: accounts.filter((a) => a.active).map((a) => ({ code: a.code, labelAr: a.labelAr })),
    proofRequired: (await getSetting('finance.receiptProofRequired')) as boolean,
    unnamedDonorAr: UNNAMED_DONOR_AR,
  };
}

/** The invoice page's «تسجيل تحصيل» and the phase-0 route: a receipt with one allocation. */
export async function recordInvoicePayment(req: AuthedRequest, invoiceId: string, input: { amountHalalas: number; paidAt?: string; method: string; reference?: string; proofAttachmentId?: string }) {
  assertFinance(req);
  const inv = await Invoice.findOne({ _id: invoiceId, deletedAt: null, ...ISSUED }).lean();
  if (!inv) throw notFound();
  if (input.amountHalalas > inv.remainingHalalas)
    throw badRequest('المبلغ يتجاوز المتبقي على الفاتورة', [{ path: 'amountHalalas', message: `المتبقي ${inv.remainingHalalas}` }]);
  await recordReceipt(req, {
    customerId: String(inv.customerId),
    amountHalalas: input.amountHalalas,
    receivedAt: input.paidAt ? riyadhDay(new Date(input.paidAt)) : riyadhDay(),
    method: input.method as FinReceiptInput['method'],
    reference: input.reference,
    proofAttachmentId: input.proofAttachmentId,
    allocations: [{ invoiceId, amountHalalas: input.amountHalalas }],
  });
  return getInvoice(req, invoiceId);
}

/**
 * «عكس سند قبض» [Q5, Q6]: a Finance manager who did not record the receipt; a reversal row names the receipt it
 * reverses (once); every invoice it settled gets its amount back, its read copy loses the row, and an order that had
 * closed on it reopens to «مفوتر».
 */
export async function reverseReceipt(req: AuthedRequest, id: string, reason: string) {
  assertFinance(req);
  if (!isManager(req)) throw forbidden('يعكس سند القبض مدير المالية');
  if (!Types.ObjectId.isValid(id)) throw notFound();
  const rec = await FinReceipt.findOne({ _id: id, kind: 'receipt' }).lean();
  if (!rec) throw notFound();
  if (String(rec.byUserId) === String(req.auth.user._id)) throw forbidden('من سجّل سند القبض لا يعكسه (فصل المهام)');
  if (await FinReceipt.exists({ kind: 'reversal', 'reverses.receiptId': rec._id })) throw conflict('عُكس هذا السند من قبل');
  const actor = actorFrom(req);
  const now = new Date();
  const reversal = await withTransaction(async (session) => {
    const number = await nextNumber('finReceipt', session);
    const [row] = await FinReceipt.create(
      [
        {
          number,
          kind: 'reversal',
          customerId: rec.customerId,
          partyId: rec.partyId,
          payerName: rec.payerName,
          amountHalalas: rec.amountHalalas,
          receivedAt: riyadhDay(now),
          method: rec.method,
          reference: rec.reference,
          accountCode: rec.accountCode,
          accountAr: rec.accountAr,
          allocations: rec.allocations,
          reverses: { receiptId: rec._id, number: rec.number, reason },
          byUserId: req.auth.user._id,
          byName: req.auth.user.displayNameAr,
          at: now,
        },
      ],
      { session },
    );
    for (const a of rec.allocations) {
      // F7: initiative revenue collected without an invoice gives its amount back; a grant's and a donation's received
      // totals are read from the ledger net of reversals (`receivedOn`), so the reversal row is all they need.
      if (a.targetType === 'initiative') await addRevenueReceived(String(a.targetId), -a.amountHalalas, session);
      if (a.targetType !== 'invoice') continue;
      const after = await Invoice.findOneAndUpdate({ _id: a.targetId }, { $inc: { collectedHalalas: -a.amountHalalas, remainingHalalas: a.amountHalalas }, $pull: { payments: { receiptId: rec._id } } }, { session, returnDocument: 'after' });
      if (!after) continue;
      await Invoice.updateOne({ _id: after._id }, { $set: { collectionState: collectionState({ totalHalalas: after.totalHalalas, collectedHalalas: after.collectedHalalas, remainingHalalas: after.remainingHalalas, dueDate: after.dueDate }, now) } }, { session });
      if (after.salesOrderId) await reopenOrder(String(after.salesOrderId), session);
      if (after.source === 'scrap' && after.sourceRef?.id) await unmarkScrapTransferred(String(after.sourceRef.id), { number: rec.number, byUserId: req.auth.user._id, reason }, session);
    }
    await recordAudit(actor, { action: 'transition', resource: 'finance.receipts', resourceId: String(rec._id), after: { reversal: number, reason } }, session);
    await publish({ type: 'finance.receipt.reversed', aggregateType: 'fin_receipt', aggregateId: String(rec._id), payload: { number: rec.number, reversal: number, reason }, actorUserId: actor.userId }, session);
    return row;
  });
  if (rec.byUserId) await notify({ userIds: [String(rec.byUserId)], type: 'finance.receipt.reversed', bodyAr: `${rec.number} — ${rec.payerName}: ${reason}`, link: `/finance/receipts/${reversal._id}`, data: { receiptId: String(reversal._id) } });
  return getReceipt(req, String(reversal._id));
}

// ---- Q18: the collections recorded inside phase-0 invoices, adopted once -----------------------------------------
/**
 * Every row of an invoice's `payments[]` without a receipt becomes a receipt as it was — its date, method, reference and
 * proof; a row without proof says so, none is invented. The invoice's amounts do not change (they already count it).
 * Idempotent (a unique index on the invoice and the row), and run on read like F4's file sync.
 */
export async function adoptEmbeddedPayments(): Promise<number> {
  const pending = await Invoice.find({ deletedAt: null, payments: { $elemMatch: { receiptId: null } } }).select('customerId partyId customer number externalNumber payments').lean();
  let adopted = 0;
  for (const inv of pending) {
    for (const [index, p] of inv.payments.entries()) {
      if (p.receiptId) continue;
      try {
        await withTransaction(async (session) => {
          const number = await nextNumber('finReceipt', session);
          const [rec] = await FinReceipt.create(
            [
              {
                number,
                kind: 'receipt',
                customerId: inv.customerId,
                partyId: inv.partyId,
                payerName: inv.customer?.legalNameAr || inv.customer?.nameAr || '',
                amountHalalas: p.amountHalalas,
                receivedAt: riyadhDay(p.paidAt),
                method: p.method ?? '',
                reference: p.reference ?? '',
                proofAttachmentId: p.proofAttachmentId,
                allocations: [{ targetType: 'invoice', targetId: inv._id, number: inv.number, externalNumber: inv.externalNumber, amountHalalas: p.amountHalalas }],
                notes: p.proofAttachmentId ? ADOPTED_NOTE : ADOPTED_NO_PROOF,
                adopted: { invoiceId: inv._id, index },
                byUserId: p.byUserId,
                at: p.at ?? p.paidAt,
              },
            ],
            { session },
          );
          await Invoice.updateOne({ _id: inv._id }, { $set: { [`payments.${index}.receiptId`]: rec._id, [`payments.${index}.receiptNumber`]: number } }, { session });
        });
        adopted++;
      } catch (e) {
        // Another request adopted the same row a moment earlier.
        if ((e as { code?: number }).code !== 11000) throw e;
      }
    }
  }
  return adopted;
}

// ---- Reading -----------------------------------------------------------------------------------------------------
type Receipt = FinReceiptDoc & { _id: Types.ObjectId };
async function shape(rows: Receipt[]) {
  const reversed = new Map((await FinReceipt.find({ kind: 'reversal', 'reverses.receiptId': { $in: rows.map((r) => r._id) } }).select('number reverses').lean()).map((r) => [String(r.reverses?.receiptId), r.number]));
  return rows.map((r) => ({
    ...r,
    kindAr: FIN_RECEIPT_KIND_AR[r.kind as FinReceiptKind],
    methodAr: r.method ? PAYMENT_METHOD_AR[r.method as keyof typeof PAYMENT_METHOD_AR] : '',
    reversedBy: reversed.get(String(r._id)) ?? null,
    adoptedAr: r.adopted?.invoiceId ? r.notes : '',
  }));
}

export async function listReceipts(req: AuthedRequest, q: FinReceiptListQuery) {
  assertReader(req);
  await adoptEmbeddedPayments();
  const f: QueryFilter<unknown> = {};
  if (q.customerId) f.customerId = new Types.ObjectId(q.customerId);
  if (q.invoiceId) f['allocations.targetId'] = new Types.ObjectId(q.invoiceId);
  if (q.from || q.to) f.receivedAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  if (q.q) {
    const rx = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    f.$or = [{ number: rx }, { payerName: rx }, { reference: rx }, { 'allocations.number': rx }, { 'allocations.externalNumber': rx }];
  }
  const [rows, total, sums] = await Promise.all([
    FinReceipt.find(f).sort({ receivedAt: -1, at: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean() as unknown as Promise<Receipt[]>,
    FinReceipt.countDocuments(f),
    FinReceipt.aggregate<{ _id: string; sum: number }>([{ $match: f }, { $group: { _id: '$kind', sum: { $sum: '$amountHalalas' } } }]),
  ]);
  const sum = (k: string) => sums.find((x) => x._id === k)?.sum ?? 0;
  return { items: await shape(rows), total, page: q.page, limit: q.limit, totals: { receivedHalalas: sum('receipt'), reversedHalalas: sum('reversal'), netHalalas: sum('receipt') - sum('reversal') } };
}

export async function getReceipt(req: AuthedRequest, id: string) {
  assertReader(req);
  if (!Types.ObjectId.isValid(id)) throw notFound();
  const r = (await FinReceipt.findById(id).lean()) as Receipt | null;
  if (!r) throw notFound();
  await recordAudit(actorFrom(req), { action: 'view', resource: 'finance.receipts', resourceId: id, sensitive: true });
  const [row] = await shape([r]);
  const me = String(req.auth.user._id);
  return {
    ...row,
    can: { reverse: r.kind === 'receipt' && isManager(req) && !row.reversedBy && String(r.byUserId) !== me },
  };
}

/** The customer's issued invoices with something left — the new-receipt screen allocates across them. */
export async function openInvoices(req: AuthedRequest, customerId: string) {
  assertFinance(req);
  if (!Types.ObjectId.isValid(customerId)) throw notFound();
  const rows = await Invoice.find({ deletedAt: null, ...ISSUED, docType: { $nin: ['credit_note'] }, customerId: new Types.ObjectId(customerId), remainingHalalas: { $gt: 0 } })
    .select('number externalNumber issueDateTime dueDate totalHalalas collectedHalalas remainingHalalas collectionState customer sourceNumber')
    .sort({ dueDate: 1 })
    .lean();
  const accounts = ((await getSetting('finance.payingAccounts')) as FinPayingAccount[]).filter((a) => a.active).map((a) => ({ code: a.code, labelAr: a.labelAr }));
  return {
    items: rows.map((r) => ({ ...r, collectionStateAr: COLLECTION_STATE_AR[r.collectionState as keyof typeof COLLECTION_STATE_AR] })),
    accounts,
    proofRequired: !!(await getSetting('finance.receiptProofRequired')),
  };
}

/** Customers that have issued invoices in the caller's reach — the picker of the statement and the new receipt. */
export async function invoicedCustomers(req: AuthedRequest, q: string) {
  const eff = await permissionOn(req, 'finance.invoices', 'view');
  if (!eff) throw forbidden();
  const f: QueryFilter<unknown> = { deletedAt: null, ...ISSUED, customerId: { $ne: null }, ...scopeFilter(req, eff) };
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    f.$and = [{ $or: [{ 'customer.nameAr': rx }, { 'customer.legalNameAr': rx }, { externalNumber: rx }, { number: rx }] }];
  }
  const rows = await Invoice.aggregate<{ _id: Types.ObjectId; nameAr: string; vatNumber?: string; remaining: number; count: number }>([
    { $match: f },
    { $sort: { issueDateTime: -1 } },
    { $group: { _id: '$customerId', nameAr: { $first: { $ifNull: ['$customer.legalNameAr', '$customer.nameAr'] } }, vatNumber: { $first: '$customer.vatNumber' }, remaining: { $sum: '$remainingHalalas' }, count: { $sum: 1 } } },
    { $sort: { nameAr: 1 } },
    { $limit: 50 },
  ]);
  return { items: rows.map((r) => ({ _id: String(r._id), nameAr: r.nameAr ?? '', vatNumber: r.vatNumber ?? '', remainingHalalas: r.remaining, invoiceCount: r.count })) };
}

// ---- «كشف حساب عميل» [Q13] ---------------------------------------------------------------------------------------
/** A credit note's credit still owed to the customer: available, plus a refund asked and not yet paid (a rejected one is back in available). */
export const creditOwed = (i: { docType?: string | null; creditAvailableHalalas?: number | null; refund?: { requestedHalalas?: number | null; paidHalalas?: number | null; decision?: string | null } | null }) =>
  (i.docType ?? 'invoice') !== 'credit_note' ? 0 : (i.creditAvailableHalalas ?? 0) + (i.refund?.requestedHalalas && i.refund.decision !== 'rejected' ? i.refund.requestedHalalas - (i.refund.paidHalalas ?? 0) : 0);
interface StatementRow {
  date: string;
  type: 'invoice' | 'credit_note' | 'debit_note' | 'receipt' | 'reversal' | 'refund';
  typeAr: string;
  number: string;
  reference: string;
  id: string;
  debitHalalas: number;
  creditHalalas: number;
  balanceHalalas: number;
  /**
   * Walk point 2: on an invoice row, what credit settled on it (a credit note on it, or customer credit set against
   * it) and the notes — the reason «المتبقي» is lower than the receipts alone explain.
   */
  creditSettledHalalas?: number;
  creditNotes?: string[];
}
const TYPE_AR: Record<StatementRow['type'], string> = { invoice: 'فاتورة', credit_note: 'إشعار دائن', debit_note: 'إشعار مدين', receipt: 'سند قبض', reversal: 'عكس سند قبض', refund: 'رد مبلغ للعميل' };

/**
 * Per customer and period: opening balance, invoices and debit notes (debit), credit notes and receipts (credit),
 * reversals (debit), running balance, closing balance. Finance and the executive read every customer; Sales the
 * invoices of its own reach, and the receipts on those invoices only.
 */
export async function customerStatement(req: AuthedRequest, q: FinStatementQuery) {
  const eff = await permissionOn(req, 'finance.invoices', 'view');
  if (!eff) throw forbidden();
  await adoptEmbeddedPayments();
  const invoices = await Invoice.find({ deletedAt: null, ...ISSUED, customerId: new Types.ObjectId(q.customerId), ...scopeFilter(req, eff) })
    .select('number externalNumber docType issueDateTime totalHalalas remainingHalalas customer creditAvailableHalalas refund adjustments')
    .sort({ issueDateTime: 1 })
    .lean();
  if (!invoices.length) throw notFound('لا توجد فواتير صادرة لهذا العميل في نطاقك');
  const ids = new Set(invoices.map((i) => String(i._id)));
  const receipts = await FinReceipt.find({ 'allocations.targetId': { $in: invoices.map((i) => i._id) } }).sort({ receivedAt: 1, at: 1 }).lean();
  const all: Omit<StatementRow, 'balanceHalalas'>[] = [];
  for (const i of invoices) {
    const type = (i.docType ?? 'invoice') as StatementRow['type'];
    const credit = type === 'credit_note';
    const settled = (i.adjustments ?? []).reduce((a, x) => a + (x.amountHalalas ?? 0), 0);
    all.push({
      date: riyadhDay(i.issueDateTime),
      type,
      typeAr: TYPE_AR[type],
      number: i.externalNumber,
      reference: i.number,
      id: String(i._id),
      debitHalalas: credit ? 0 : i.totalHalalas,
      creditHalalas: credit ? i.totalHalalas : 0,
      ...(settled ? { creditSettledHalalas: settled, creditNotes: [...new Set((i.adjustments ?? []).map((a) => a.noteNumber ?? '').filter(Boolean))] } : {}),
    });
    // F7 [Q7]: the customer's credit paid back through the payments ledger — money out to the customer (debit).
    if (credit && (i.refund?.paidHalalas ?? 0) > 0 && i.refund?.paidAt)
      all.push({ date: i.refund.paidAt, type: 'refund', typeAr: TYPE_AR.refund, number: i.externalNumber, reference: i.number, id: String(i._id), debitHalalas: i.refund.paidHalalas ?? 0, creditHalalas: 0 });
  }
  for (const r of receipts) {
    const amount = r.allocations.filter((a) => ids.has(String(a.targetId))).reduce((s, a) => s + a.amountHalalas, 0);
    if (!amount) continue;
    const reversal = r.kind === 'reversal';
    all.push({ date: r.receivedAt, type: reversal ? 'reversal' : 'receipt', typeAr: TYPE_AR[reversal ? 'reversal' : 'receipt'], number: r.number, reference: r.allocations.map((a) => a.externalNumber).filter(Boolean).join('، '), id: String(r._id), debitHalalas: reversal ? amount : 0, creditHalalas: reversal ? 0 : amount });
  }
  all.sort((a, b) => a.date.localeCompare(b.date) || Number(a.creditHalalas > 0) - Number(b.creditHalalas > 0));
  const from = q.from ?? null;
  const to = q.to ?? riyadhDay();
  let balance = 0;
  let opening = 0;
  const rows: StatementRow[] = [];
  for (const e of all) {
    if (e.date > to) continue;
    balance += e.debitHalalas - e.creditHalalas;
    if (from && e.date < from) {
      opening = balance;
      continue;
    }
    rows.push({ ...e, balanceHalalas: balance });
  }
  const last = invoices[invoices.length - 1];
  await recordAudit(actorFrom(req), { action: 'view', resource: 'finance.statement', resourceId: q.customerId, sensitive: true, meta: { from, to } });
  return {
    customer: { _id: q.customerId, nameAr: last.customer?.legalNameAr || last.customer?.nameAr || '', vatNumber: last.customer?.vatNumber ?? '' },
    from,
    to,
    openingHalalas: opening,
    rows,
    totalDebitHalalas: rows.reduce((s, r) => s + r.debitHalalas, 0),
    totalCreditHalalas: rows.reduce((s, r) => s + r.creditHalalas, 0),
    closingHalalas: balance,
    /** What remains on the customer's invoices today — equals the closing balance when the period runs to today. */
    remainingHalalas: invoices.reduce((s, i) => s + ((i.docType ?? 'invoice') === 'credit_note' ? 0 : i.remainingHalalas), 0),
    /** F7 [Q7]: what the cooperative owes the customer from credit notes — not yet set against an invoice nor paid back. */
    customerCreditHalalas: invoices.reduce((s, i) => s + creditOwed(i), 0),
    /** Walk point 2: settled on the customer's invoices by credit, not cash (already inside the credit notes' rows). */
    creditSettledHalalas: invoices.reduce((s, i) => s + (i.adjustments ?? []).reduce((a, x) => a + (x.amountHalalas ?? 0), 0), 0),
  };
}

export async function statementDocument(req: AuthedRequest, q: FinStatementQuery): Promise<string> {
  const st = await customerStatement(req, q);
  const org = (((await getSetting('finance.sellerProfile')) as { legalNameAr?: string }) ?? {}).legalNameAr || (await getSetting('general.organizationNameAr'));
  const rows = st.rows
    .map((r) => `<tr><td>${escapeHtml(r.date)}</td><td>${escapeHtml(r.typeAr)}</td><td>${escapeHtml(r.number)}</td><td>${escapeHtml(r.reference)}${r.creditSettledHalalas ? `<br/><small>منه بإشعار دائن ${sarText(r.creditSettledHalalas)} (${escapeHtml((r.creditNotes ?? []).join('، '))})</small>` : ''}</td><td>${r.debitHalalas ? sarText(r.debitHalalas) : ''}</td><td>${r.creditHalalas ? sarText(r.creditHalalas) : ''}</td><td>${sarText(r.balanceHalalas)}</td></tr>`)
    .join('');
  return htmlDocument(
    `<div style="text-align:center"><h2>${escapeHtml(org)}</h2><h3>كشف حساب عميل</h3></div>
<p>العميل: <strong>${escapeHtml(st.customer.nameAr)}</strong>${st.customer.vatNumber ? ` · الرقم الضريبي ${escapeHtml(st.customer.vatNumber)}` : ''} · الفترة: ${escapeHtml(st.from ?? 'من البداية')} — ${escapeHtml(st.to)}</p>
<p>الرصيد الافتتاحي: <strong>${sarText(st.openingHalalas)}</strong></p>
<table><thead><tr><th>التاريخ</th><th>النوع</th><th>الرقم</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>${rows}</tbody></table>
<p>مجموع المدين ${sarText(st.totalDebitHalalas)} · مجموع الدائن ${sarText(st.totalCreditHalalas)} · <strong>الرصيد الختامي ${sarText(st.closingHalalas)}</strong></p>`,
    `كشف حساب — ${st.customer.nameAr}`,
  );
}

/** «إرسال الكشف» — composed here as «مسوّدة لم تُرسل» with `mailto:` (DECISIONS §30 Q11); every send logged. */
export async function sendStatement(req: AuthedRequest, input: FinCustomerStatementSendInput) {
  assertFinance(req);
  const st = await customerStatement(req, { customerId: input.customerId, from: input.from, to: input.to });
  const body = [
    `كشف حساب ${st.customer.nameAr} للفترة ${st.from ?? 'من البداية'} — ${st.to}`,
    `الرصيد الافتتاحي: ${sarText(st.openingHalalas)}`,
    ...st.rows.map((r) => `${r.date} · ${r.typeAr} ${r.number}${r.reference ? ` (${r.reference})` : ''}${r.creditSettledHalalas ? ` — منه بإشعار دائن ${sarText(r.creditSettledHalalas)}` : ''} · ${r.debitHalalas ? `مدين ${sarText(r.debitHalalas)}` : `دائن ${sarText(r.creditHalalas)}`} · الرصيد ${sarText(r.balanceHalalas)}`),
    `الرصيد الختامي: ${sarText(st.closingHalalas)}`,
    input.note ?? '',
  ].filter(Boolean);
  const mail = await composeAndSend(
    { recordType: 'customer_statement', recordId: input.customerId, customerId: input.customerId },
    { from: { userId: String(req.auth.user._id), email: req.auth.user.email, name: req.auth.user.displayNameAr, mailbox: 'user' }, to: input.recipients, cc: [], subject: `كشف حساب — ${st.customer.nameAr}`, bodyText: body.join('\n'), attachmentIds: [] },
  );
  await recordAudit(actorFrom(req), { action: 'send', resource: 'finance.statement', resourceId: input.customerId, meta: { to: input.recipients, from: st.from, toDay: st.to, closing: st.closingHalalas, emailMessageId: String(mail._id) } });
  return { mailto: mail.mailto, emailState: mail.state, emailMessageId: String(mail._id) };
}

// ---- «أعمار الذمم» [Q13] -----------------------------------------------------------------------------------------
/**
 * What remains on issued invoices by days past due, in the buckets of `finance.ageingBucketsDays` (empty until the
 * owner gives them: «غير مستحق بعد» and «متأخر» only). Grouped by customer, Sales owner or service; the totals equal the
 * remaining amounts of the invoices counted.
 */
export async function ageing(req: AuthedRequest, q: FinAgeingQuery) {
  const eff = await permissionOn(req, 'finance.invoices', 'view');
  if (!eff) throw forbidden();
  const asOf = q.asOf ?? riyadhDay();
  const edge = dayEnd(asOf);
  const limits = [...((await getSetting('finance.ageingBucketsDays')) as number[])].sort((a, b) => a - b);
  const buckets = limits.length
    ? [...limits.map((d, i) => ({ labelAr: `${i ? limits[i - 1] + 1 : 1}–${d} يوماً`, max: d })), { labelAr: `أكثر من ${limits[limits.length - 1]} يوماً`, max: Infinity }]
    : [{ labelAr: 'متأخر', max: Infinity }];
  const invoices = await Invoice.find({ deletedAt: null, ...ISSUED, docType: { $nin: ['credit_note'] }, remainingHalalas: { $gt: 0 }, issueDateTime: { $lte: edge }, ...scopeFilter(req, eff) })
    .select('customerId customer salesOwnerUserId serviceType dueDate remainingHalalas')
    .lean();
  const owners = q.groupBy === 'owner' ? await userNames(invoices.map((i) => i.salesOwnerUserId)) : new Map<string, string>();
  const groups = new Map<string, { key: string; labelAr: string; notDueHalalas: number; buckets: number[]; totalHalalas: number; count: number }>();
  const start = dayStart(asOf);
  for (const i of invoices) {
    const key = q.groupBy === 'customer' ? String(i.customerId) : q.groupBy === 'owner' ? String(i.salesOwnerUserId ?? '') : (i.serviceType ?? '');
    const labelAr =
      q.groupBy === 'customer' ? i.customer?.legalNameAr || i.customer?.nameAr || '' : q.groupBy === 'owner' ? (owners.get(key) ?? 'بلا مسؤول مبيعات') : i.serviceType ? (SALES_SERVICE_TYPE_AR[i.serviceType as SalesServiceType] ?? i.serviceType) : 'بلا نوع خدمة';
    const g = groups.get(key) ?? { key, labelAr, notDueHalalas: 0, buckets: buckets.map(() => 0), totalHalalas: 0, count: 0 };
    const late = Math.floor((start.getTime() - i.dueDate.getTime()) / 86_400_000) + 1;
    if (i.dueDate >= start) g.notDueHalalas += i.remainingHalalas;
    else g.buckets[buckets.findIndex((b) => late <= b.max)] += i.remainingHalalas;
    g.totalHalalas += i.remainingHalalas;
    g.count += 1;
    groups.set(key, g);
  }
  const rows = [...groups.values()].sort((a, b) => b.totalHalalas - a.totalHalalas);
  return {
    asOf,
    groupBy: q.groupBy,
    bucketsAr: buckets.map((b) => b.labelAr),
    bucketsProvisional: !limits.length,
    rows,
    totals: { notDueHalalas: rows.reduce((s, r) => s + r.notDueHalalas, 0), buckets: buckets.map((_, k) => rows.reduce((s, r) => s + r.buckets[k], 0)), totalHalalas: rows.reduce((s, r) => s + r.totalHalalas, 0), count: rows.reduce((s, r) => s + r.count, 0) },
  };
}
