import { Router } from 'express';
import {
  creditApplySchema,
  creditRefundSchema,
  invoiceDiscardSchema,
  invoiceNoteInputSchema,
  invoiceDraftInputSchema,
  invoiceDraftPatchSchema,
  invoiceIssueSchema,
  invoicePdfAttachSchema,
  invoiceReadyQuerySchema,
  invoiceSendSchema,
  invoicePrefillSchema,
  listInvoicesQuerySchema,
  recordPaymentSchema,
  registerInvoiceSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import { sendHtml } from '../../core/templates/render';
import { z } from 'zod';
import * as svc from './invoices.service';
import * as drafts from './invoiceDrafts.service';

/** Invoice register [SAL §7.3, FIN §7]: Finance writes, Sales reads (own / department), the executive reads all. */
export const invoicesRouter = Router();

invoicesRouter.post(
  '/',
  requireAuth(),
  authorize('finance.invoices', 'create'),
  validate(registerInvoiceSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    await drafts.assertProgramPdf((req.body as { pdfAttachmentId?: string }).pdfAttachmentId);
    res.status(201).json(await svc.registerInvoice(req, req.body as z.infer<typeof registerInvoiceSchema>));
  }),
);
/** Prefilled lines and totals from an order or a contract period, before Finance registers the issued invoice. */
invoicesRouter.post(
  '/prefill',
  requireAuth(),
  authorize('finance.invoices', 'create'),
  validate(invoicePrefillSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.prefillForFinance(req, req.body as z.infer<typeof invoicePrefillSchema>));
  }),
);
// ---- Finance phase 2, F5 [FIN §7 ب; DECISIONS §30 Q1–Q3, Q11]: drafts, «جاهز للفوترة», issue, send ----------------
/** «جاهز للفوترة»: a computed queue over orders, contracts, finished operations jobs and initiative revenue. */
invoicesRouter.get(
  '/ready',
  requireAuth(),
  authorize('finance.invoices', 'create'),
  validate(invoiceReadyQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.readyQueue(req, req.query as z.infer<typeof invoiceReadyQuerySchema>));
  }),
);
invoicesRouter.post(
  '/drafts',
  requireAuth(),
  authorize('finance.invoices', 'create'),
  validate(invoiceDraftInputSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await drafts.createDraft(req, req.body as z.infer<typeof invoiceDraftInputSchema>));
  }),
);
invoicesRouter.patch(
  '/:id',
  requireAuth(),
  authorize('finance.invoices', 'edit'),
  validate(invoiceDraftPatchSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.updateDraft(req, req.params.id, req.body as z.infer<typeof invoiceDraftPatchSchema>));
  }),
);
invoicesRouter.post(
  '/:id/discard',
  requireAuth(),
  authorize('finance.invoices', 'edit'),
  validate(invoiceDiscardSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.discardDraft(req, req.params.id, (req.body as { reason: string }).reason));
  }),
);
invoicesRouter.post(
  '/:id/other-decision',
  requireAuth(),
  authorize('finance.invoices', 'edit'),
  validate(z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).optional() }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.decideOther(req, req.params.id, req.body as { decision: 'approve' | 'reject'; note?: string }));
  }),
);
// F7 [FIN §7 ب; DECISIONS §30 Q7]: a note on an issued invoice; the customer's credit applied or refunded.
invoicesRouter.post(
  '/:id/notes',
  requireAuth(),
  authorize('finance.invoices', 'create'),
  validate(invoiceNoteInputSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await drafts.createNote(req, req.params.id, req.body));
  }),
);
invoicesRouter.post(
  '/:id/apply-credit',
  requireAuth(),
  authorize('finance.invoices', 'edit'),
  validate(creditApplySchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.applyCredit(req, req.params.id, req.body));
  }),
);
invoicesRouter.post(
  '/:id/refund',
  requireAuth(),
  authorize('finance.invoices', 'edit'),
  validate(creditRefundSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await drafts.requestRefund(req, req.params.id, req.body));
  }),
);
invoicesRouter.post(
  '/:id/issue',
  requireAuth(),
  authorize('finance.invoices', 'edit'),
  validate(invoiceIssueSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.issueDraft(req, req.params.id, req.body as z.infer<typeof invoiceIssueSchema>));
  }),
);
/** «بلا ملف البرنامج»: the program's PDF attached after issue, once (walk point 3; DECISIONS §30 Q1). */
invoicesRouter.post(
  '/:id/pdf',
  requireAuth(),
  authorize('finance.invoices', 'edit'),
  validate(invoicePdfAttachSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.attachProgramPdf(req, req.params.id, (req.body as { pdfAttachmentId: string }).pdfAttachmentId));
  }),
);
/**
 * «إرسال للعميل» [SAL §7.3; FIN §7 ب; DECISIONS §42 Q18 — R6]: Finance, the customer's Sales owner and the Sales manager.
 * The rule is checked before the body (walk point 5): a reader the rule leaves out is 403 or 404, never 400.
 */
invoicesRouter.post(
  '/:id/send',
  requireAuth(),
  authorize('finance.invoices', 'view'),
  asyncHandler(async (req: AuthedRequest, _res, next) => {
    await drafts.invoiceToSend(req, req.params.id);
    next();
  }),
  validate(invoiceSendSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.sendInvoice(req, req.params.id, req.body as z.infer<typeof invoiceSendSchema>));
  }),
);
/** «أُرسلت خارج النظام» (Q20): the sender of one send confirms it went out from his own mailbox. */
invoicesRouter.post(
  '/:id/sends/:messageId/sent-externally',
  requireAuth(),
  authorize('finance.invoices', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await drafts.confirmInvoiceSent(req, req.params.id, req.params.messageId));
  }),
);
invoicesRouter.get(
  '/',
  requireAuth(),
  authorize('finance.invoices', 'view'),
  validate(listInvoicesQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.listInvoices(req, req.query as unknown as svc.ListInvoicesQuery));
  }),
);
invoicesRouter.get(
  '/:id',
  requireAuth(),
  authorize('finance.invoices', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.getInvoice(req, req.params.id));
  }),
);
invoicesRouter.get(
  '/:id/document',
  requireAuth(),
  authorize('finance.invoices', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    sendHtml(res, await svc.invoiceDocument(req, req.params.id));
  }),
);
invoicesRouter.post(
  '/:id/payments',
  requireAuth(),
  authorize('finance.invoices', 'edit'),
  validate(recordPaymentSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.recordPayment(req, req.params.id, req.body as z.infer<typeof recordPaymentSchema>));
  }),
);
