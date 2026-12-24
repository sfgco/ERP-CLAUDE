import { Router, type RequestHandler } from 'express';
import {
  finCompletionAnswerSchema,
  prcEvaluationInputSchema,
  prcInvoiceInputSchema,
  prcInvoiceLinkSchema,
  prcInvoiceListQuerySchema,
  prcInvoiceSendSchema,
  prcCaseActionSchema,
  prcCaseListQuerySchema,
  prcCaseUpdateSchema,
  prcRequestActionSchema,
  prcRequestInputSchema,
  prcRequestListQuerySchema,
  prcSettingSchema,
  prcQuoteInputSchema,
  prcRecommendSchema,
  prcRfqInputSchema,
  prcRfqSendSchema,
  prcSupplierListQuerySchema,
  prcSupplierProfileInputSchema,
  prcSupplierRequestDecisionSchema,
  prcSupplierRequestInputSchema,
  PRC_SUPPLIER_REQUEST_STATES,
  PRC_TO_FINANCE_VIEWS,
  prcOrderAmendSchema,
  prcOrderInputSchema,
  prcOrderNoteSchema,
  prcOrderSendSchema,
  prcReceiptInputSchema,
  prcReturnInputSchema,
  prcSupplyListQuerySchema,
  prcKpiQuerySchema,
  setPrcTargetSchema,
  addPrcPriceSchema,
  createPrcPriceItemSchema,
  prcPriceImportApplySchema,
  prcPriceImportPreviewSchema,
  prcPriceItemStatusSchema,
  prcPriceLogQuerySchema,
  prcPriceReviewSchema,
  updatePrcPriceItemSchema,
} from '@eayni/shared';
import { z } from 'zod';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { forbidden } from '../../core/http/errors';
import { rememberPerRequest } from '../../core/http/requestMemo';
import { mayEditParties } from '../../core/parties/finance.service';
import { prcReach, type PrcReach } from './access';
import * as requests from './requests.service';
import * as cases from './cases.service';
import * as svc from './service';
import * as quotes from './quotes.service';
import * as suppliers from './suppliers.service';
import * as orders from './orders.service';
import * as dash from './dashboard.service';
import * as invoices from './invoices.service';
import * as evaluations from './evaluations.service';
import * as prices from './prices.service';
import * as priceFile from './prices.import';
import { sendHtml } from '../../core/templates/render';
import { noStore } from '../../core/http/cache';

/**
 * Procurement API [PRC], mounted at `/api/v1/procurement`. The services decide who may do what (the department
 * manager and his delegates, Procurement's two roles, the executive as a reader — DECISIONS §31 Q2, Q7); a record
 * outside the caller's reach answers 404 (golden rule 1).
 */
export const procurementRouter = Router();
type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
/**
 * 403 before 400 (QA API-2, API-3; CLAUDE.md golden rule 1): where the right does not depend on the record, the route
 * checks it before `validate` and before the record is looked up, with the service's own words; the service checks
 * again, and the record's own rules (the order's side, «لا يتولى موظف المشتريات طلباً رفعه») stay there.
 */
const gate =
  (check: (req: AuthedRequest) => Promise<unknown>): RequestHandler =>
  (req, _res, next) => {
    rememberPerRequest(req); // the service reuses the caller's reach the gate reads
    check(req as AuthedRequest).then(() => next(), next);
  };
const reach = (allowed: (r: PrcReach) => boolean, message: string) =>
  gate(async (req) => {
    if (!allowed(await prcReach(req))) throw forbidden(message);
  });
const settingsEditor = reach((r) => r.manager, 'إعدادات المشتريات لمدير المشتريات');
const targetSetter = reach((r) => r.manager, 'مستهدفات مؤشرات المشتريات لمدير المشتريات');
const supplierRequester = reach((r) => r.staff, 'يطلب إضافة المورد قسم المشتريات');
const profileEditor = reach((r) => r.staff, 'ملف المورد في المشتريات يعدّله قسم المشتريات');
const partyAdder = gate(async (req) => {
  if (!(await mayEditParties(req))) throw forbidden('تضيف المالية الموردين إلى سجل الأطراف');
});
const invoiceWorker = reach((r) => r.staff, 'فواتير الموردين يرفعها قسم المشتريات');
const requestRaiser = reach((r) => r.raise.length > 0, 'يرفع طلب الشراء مديرو الأقسام والموظفون المفوضون منهم');
const caseEditor = reach((r) => r.staff, 'ملف المشتريات يعدّله قسم المشتريات');
const caseActor = reach((r) => r.staff, 'هذا الإجراء لقسم المشتريات');
const invoiceSender = gate(async (req) => {
  const r = await prcReach(req);
  if (!r.staff) throw forbidden('فواتير الموردين يرفعها قسم المشتريات');
  if (!r.manager) throw forbidden('يرسل الفواتير إلى المالية مدير المشتريات');
});
/** «قائمة الأسعار» [DECISIONS §51]: the rights are grants (prices.roles.ts), read once for the gate and the service. */
const priceRight = (allowed: (r: prices.PriceReach) => boolean, message: string) =>
  gate(async (req) => {
    if (!allowed(await prices.priceReach(req))) throw forbidden(message);
  });
const priceReader = priceRight((p) => p.containers.view || p.services.view, 'قائمة الأسعار لقسم المشتريات ومن أُذن له بالاطلاع عليها');
const priceEditor = priceRight((p) => prices.mayEditKind(p, 'container') || prices.mayEditKind(p, 'delivery'), 'يعدّل قائمة الأسعار قسم المشتريات');
const priceStopper = priceRight((p) => p.containers.approve || p.services.approve, 'يوقف الصنف أو يعيد تفعيله مدير المشتريات');
const priceImporter = priceRight(prices.mayImport, 'يستورد ملف الأسعار قسم المشتريات');
const priceImportSaver = priceRight(prices.maySaveImport, 'يحفظ ملف الأسعار مدير المشتريات');
const priceExporter = priceRight(prices.mayExport, 'يصدّر قائمة الأسعار مدير المشتريات');
const reviewReader = priceRight((p) => p.reviews.view, 'ملاحظات المراجعة للمشتريات والتشغيل');
const reviewWriter = priceRight((p) => p.reviews.create, 'يرسل ملاحظة المراجعة قسم التشغيل');
const r = procurementRouter;

// ---- P1: meta and settings ---------------------------------------------------------------------------------
r.get('/meta', ...authed, json((req) => svc.prcMeta(req)));
// ---- P5: «لوحة التحكم» and «مؤشرات الأداء» [PRC §7, §8] --------------------------------------------------------
r.get('/dashboard', ...authed, noStore, json((req) => dash.dashboard(req)));
r.get('/kpi', ...authed, noStore, validate(prcKpiQuerySchema, 'query'), json((req) => dash.kpiCards(req, (req.query as { period?: string }).period)));
r.get('/targets', ...authed, json((req) => dash.listTargets(req)));
r.post('/targets', ...authed, targetSetter, validate(setPrcTargetSchema), json((req) => dash.setTarget(req, req.body)));
r.get('/settings', ...authed, json((req) => svc.listPrcSettings(req)));
r.put('/settings/:key', ...authed, settingsEditor, validate(prcSettingSchema), json((req) => svc.setPrcSetting(req, req.params.key, req.body.value)));

// ---- P1: the purchase request, department side [PRC §2; EP §9.1] -------------------------------------------
r.get('/requests', ...authed, validate(prcRequestListQuerySchema, 'query'), json((req) => requests.listRequests(req, req.query as never)));
r.post('/requests', ...authed, requestRaiser, validate(prcRequestInputSchema), json((req) => requests.createRequest(req, req.body), 201));
r.get('/requests/:id', ...authed, json((req) => requests.getRequest(req, req.params.id)));
r.patch('/requests/:id', ...authed, validate(prcRequestInputSchema), json((req) => requests.updateRequest(req, req.params.id, req.body)));
r.delete('/requests/:id', ...authed, json((req) => requests.deleteDraft(req, req.params.id)));
r.post('/requests/:id/actions', ...authed, validate(prcRequestActionSchema), json((req) => requests.requestAction(req, req.params.id, req.body)));

// ---- P1: «صفحة استقبال طلبات الشراء» — one inbox over the three sources [PRC §10.1] ----------------------------
r.get('/inbox', ...authed, validate(prcCaseListQuerySchema, 'query'), json((req) => cases.listCases(req, req.query as never)));
r.get('/inbox/:type/:id', ...authed, json((req) => cases.getCase(req, req.params.type, req.params.id)));
r.patch('/inbox/:type/:id', ...authed, caseEditor, validate(prcCaseUpdateSchema), json((req) => cases.updateCase(req, req.params.type, req.params.id, req.body)));
r.post('/inbox/:type/:id/actions', ...authed, caseActor, validate(prcCaseActionSchema), json((req) => cases.actOnCase(req, req.params.type, req.params.id, req.body)));

// ---- P2: «صفحة عروض الأسعار والموردين» on one file [PRC §3, §10.2] -------------------------------------------
// Append-only: there is no PATCH or DELETE of a quote; a correction is a new quote naming the one it replaces.
r.get('/inbox/:type/:id/quotes', ...authed, json((req) => quotes.getQuotes(req, req.params.type, req.params.id)));
r.post('/inbox/:type/:id/quotes', ...authed, validate(prcQuoteInputSchema), json((req) => quotes.addQuote(req, req.params.type, req.params.id, req.body), 201));
r.post('/inbox/:type/:id/recommendation', ...authed, validate(prcRecommendSchema), json((req) => quotes.recommend(req, req.params.type, req.params.id, req.body)));
r.post('/inbox/:type/:id/rfqs', ...authed, validate(prcRfqInputSchema), json((req) => quotes.createRfq(req, req.params.type, req.params.id, req.body), 201));
r.post('/inbox/:type/:id/rfqs/:rfqId/sends', ...authed, validate(prcRfqSendSchema), json((req) => quotes.recordRfqSend(req, req.params.type, req.params.id, req.params.rfqId, req.body)));

// ---- P2: «صفحة تحويل الطلبات للمالية» [PRC §4, §10.3] -----------------------------------------------------------
const toFinanceQuery = z.object({ view: z.enum(PRC_TO_FINANCE_VIEWS).default('ready') }).strict();
r.get('/to-finance', ...authed, validate(toFinanceQuery, 'query'), json((req) => cases.listToFinance(req, (req.query as { view: (typeof PRC_TO_FINANCE_VIEWS)[number] }).view)));

// ---- P2: suppliers as Procurement sees them, and «طلب إضافة مورد» to Finance [PRC §3; DECISIONS §31 Q8] -------
const searchQuery = z.object({ q: z.string().trim().max(100).default('') }).strict();
r.get('/suppliers', ...authed, validate(prcSupplierListQuerySchema, 'query'), json((req) => suppliers.listSuppliers(req, req.query as never)));
r.get('/suppliers/search', ...authed, validate(searchQuery, 'query'), json((req) => suppliers.searchSupplierParties(req, (req.query as { q: string }).q)));
r.get('/suppliers/:id', ...authed, json((req) => suppliers.getSupplier(req, req.params.id)));
r.put('/suppliers/:id/profile', ...authed, profileEditor, validate(prcSupplierProfileInputSchema), json((req) => suppliers.updateProfile(req, req.params.id, req.body)));
const supplierRequestQuery = z.object({ state: z.enum(PRC_SUPPLIER_REQUEST_STATES).optional() }).strict();
r.get('/supplier-requests', ...authed, validate(supplierRequestQuery, 'query'), json((req) => suppliers.listSupplierRequests(req, (req.query as { state?: (typeof PRC_SUPPLIER_REQUEST_STATES)[number] }).state)));
r.post('/supplier-requests', ...authed, supplierRequester, validate(prcSupplierRequestInputSchema), json((req) => suppliers.createSupplierRequest(req, req.body), 201));
r.post('/supplier-requests/:id/decision', ...authed, partyAdder, validate(prcSupplierRequestDecisionSchema), json((req) => suppliers.decideSupplierRequest(req, req.params.id, req.body)));

// ---- P3: «أمر الشراء» and «صفحة متابعة التوريد والاستلام» [PRC §5, §10.4; DECISIONS §31 Q9–Q12, Q18, Q19] -----------
// An issued order is never edited: «تعديل» writes the next version. Receipts and returns are appended; nothing is deleted.
r.get('/supply', ...authed, validate(prcSupplyListQuerySchema, 'query'), json((req) => orders.listSupply(req, req.query as never)));
r.get('/inbox/:type/:id/order-draft', ...authed, json((req) => orders.orderDraft(req, req.params.type, req.params.id)));
r.post('/inbox/:type/:id/order', ...authed, validate(prcOrderInputSchema), json((req) => orders.issueOrder(req, req.params.type, req.params.id, req.body), 201));
r.get('/orders/:id', ...authed, json((req) => orders.getOrder(req, req.params.id)));
r.get(
  '/orders/:id/document',
  ...authed,
  asyncHandler(async (req, res) => {
    sendHtml(res, await orders.orderDocument(req as AuthedRequest, req.params.id));
  }),
);
r.post('/orders/:id/amend', ...authed, validate(prcOrderAmendSchema), json((req) => orders.amendOrder(req, req.params.id, req.body)));
r.post('/orders/:id/sends', ...authed, validate(prcOrderSendSchema), json((req) => orders.recordOrderSend(req, req.params.id, req.body)));
r.post('/orders/:id/start', ...authed, validate(prcOrderNoteSchema), json((req) => orders.startSupply(req, req.params.id, req.body)));
r.post('/orders/:id/receipts', ...authed, validate(prcReceiptInputSchema), json((req) => orders.recordReceipt(req, req.params.id, req.body), 201));
r.post('/orders/:id/returns', ...authed, validate(prcReturnInputSchema), json((req) => orders.recordReturn(req, req.params.id, req.body), 201));
r.post('/orders/:id/receipts/:receiptId/confirm', ...authed, validate(prcOrderNoteSchema), json((req) => orders.confirmReceipt(req, req.params.id, req.params.receiptId, req.body)));

// ---- P4: «صفحة رفع الفواتير والمستندات للمالية» and supplier evaluation [PRC §3, §6, §10.5; DECISIONS §31 Q13–Q16, Q24] ---
// The invoice is Finance's FIN §3 request, raised and sent through Finance's service; Procurement never edits Finance's data.
r.get('/invoices', ...authed, validate(prcInvoiceListQuerySchema, 'query'), json((req) => invoices.listInvoices(req, req.query as never)));
r.get('/orders/:id/invoicing', ...authed, json((req) => invoices.invoicingOf(req, req.params.id)));
r.post('/orders/:id/invoices', ...authed, validate(prcInvoiceInputSchema), json((req) => invoices.raiseInvoice(req, req.params.id, req.body), 201));
r.post('/orders/:id/invoices/link', ...authed, validate(prcInvoiceLinkSchema), json((req) => invoices.linkInvoice(req, req.params.id, req.body)));
r.post('/invoices/:requestId/send', ...authed, invoiceSender, validate(prcInvoiceSendSchema), json((req) => invoices.sendInvoice(req, req.params.requestId, req.body)));
r.post('/invoices/:requestId/answer', ...authed, invoiceWorker, validate(finCompletionAnswerSchema), json((req) => invoices.answerInvoice(req, req.params.requestId, req.body)));
r.delete('/invoices/:requestId', ...authed, invoiceWorker, json((req) => invoices.removeInvoice(req, req.params.requestId)));
r.post('/orders/:id/evaluation', ...authed, validate(prcEvaluationInputSchema), json((req) => evaluations.evaluateOrder(req, req.params.id, req.body), 201));

// ---- «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51] ----------------------------------------------------------------
// Append-only prices: there is no PATCH or DELETE of an entry; a correction is the next entry.
r.get('/prices', ...authed, noStore, priceReader, json((req) => prices.priceList(req)));
r.get('/prices/log', ...authed, noStore, priceReader, validate(prcPriceLogQuerySchema, 'query'), json((req) => prices.priceLog(req, req.query as never)));
r.get('/prices/reviews', ...authed, noStore, reviewReader, validate(prcPriceLogQuerySchema, 'query'), json((req) => prices.listReviews(req, req.query as never)));
r.post('/prices/reviews', ...authed, reviewWriter, validate(prcPriceReviewSchema), json((req) => prices.addReview(req, req.body), 201));
r.get(
  '/prices/export',
  ...authed,
  noStore,
  priceExporter,
  asyncHandler(async (req, res) => {
    const file = await priceFile.exportPrices(req as AuthedRequest);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="container-prices.xlsx"');
    res.send(file);
  }),
);
r.post('/prices/import/preview', ...authed, priceImporter, validate(prcPriceImportPreviewSchema), json((req) => priceFile.previewImport(req, req.body)));
r.post('/prices/import/apply', ...authed, priceImportSaver, validate(prcPriceImportApplySchema), json((req) => priceFile.applyImport(req, req.body)));
r.post('/prices/items', ...authed, priceEditor, validate(createPrcPriceItemSchema), json((req) => prices.createItem(req, req.body), 201));
r.patch('/prices/items/:id', ...authed, priceEditor, validate(updatePrcPriceItemSchema), json((req) => prices.updateItem(req, req.params.id, req.body)));
r.post('/prices/items/:id/status', ...authed, priceStopper, validate(prcPriceItemStatusSchema), json((req) => prices.setItemStatus(req, req.params.id, req.body)));
r.post('/prices/items/:id/prices', ...authed, priceEditor, validate(addPrcPriceSchema), json((req) => prices.addPrice(req, req.params.id, req.body), 201));
