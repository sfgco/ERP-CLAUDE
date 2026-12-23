import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  finArchiveQuerySchema,
  finCaseActionSchema,
  finCaseFiguresSchema,
  finCaseListQuerySchema,
  finCompletionAnswerSchema,
  finCostCentreInputSchema,
  finCustodyListQuerySchema,
  finCustodyReturnSchema,
  finDashboardQuerySchema,
  finDuesQuerySchema,
  finExpenseListQuerySchema,
  finLedgerExportFileQuerySchema,
  finLedgerExportInputSchema,
  finLedgerExportListQuerySchema,
  finPaymentInputSchema,
  finPaymentListQuerySchema,
  finPaymentReverseSchema,
  finDelegateInputSchema,
  finRequestActionSchema,
  finRequestInputSchema,
  finRequestListQuerySchema,
  finStatementInputSchema,
  finStatementListQuerySchema,
  finStatementOverviewQuerySchema,
  finStatementPatchSchema,
  finStatementSendSchema,
  finAgeingQuerySchema,
  finReceiptInputSchema,
  finOtherReceiptInputSchema,
  finRevenueQuerySchema,
  finReceiptListQuerySchema,
  finReceiptReverseSchema,
  finStatementQuerySchema,
  finCustomerStatementSendSchema,
  objectIdSchema,
  setFinSettingSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { forbidden } from '../../core/http/errors';
import { rememberPerRequest } from '../../core/http/requestMemo';
import { finReach, type FinReach } from './access';
import * as archive from './archive.service';
import * as cases from './cases.service';
import * as dashboard from './dashboard.service';
import * as ledgerExports from './ledgerExport.service';
import * as custody from './custody.service';
import * as payments from './payments.service';
import * as lists from './lists.service';
import * as requests from './requests.service';
import * as review from './review.service';
import * as statements from './statements.service';
import * as receipts from './receipts.service';
import * as revenue from './revenue.service';
import { sendHtml } from '../../core/templates/render';
import { noStore } from '../../core/http/cache';

/**
 * Finance API, phase 1 [FIN], mounted at `/api/v1/finance` beside the phase-0 routers (`/finance/invoices`) and the
 * HR thin stages (`/finance/payroll`, `/finance/settlements`). The services decide who may do what — department
 * manager, delegate, Finance employee, Finance manager, executive (FIN §12); a record outside the caller's reach
 * answers 404 (golden rule 1).
 */
export const financeRouter = Router();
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
 * checks it before `validate` and before any lookup, with the service's own words; the service checks again.
 */
const gate =
  (check: (req: AuthedRequest) => Promise<unknown>): RequestHandler =>
  (req, _res, next) => {
    rememberPerRequest(req); // the service reuses the caller's reach the gate reads
    check(req as AuthedRequest).then(() => next(), next);
  };
const reach = (allowed: (r: FinReach) => boolean, message: string) =>
  gate(async (req) => {
    if (!allowed(await finReach(req))) throw forbidden(message);
  });
const settingEditor = gate((req) => lists.assertFinSettingEditor(req, req.params.key));
const costCentreEditor = gate((req) => lists.assertFinanceManager(req));
// «يسمي المفوضَ مديرُ القسم نفسه»: only a department manager names one; which department is checked by the service.
const delegateNamer = reach((r) => r.managed.length > 0, 'يسمي المفوضَ مديرُ القسم نفسه');
const statementMaker = reach((r) => r.raise.length > 0, 'كشف الفواتير يجهزه مدير القسم أو الموظف المفوض');
// A reversal is a payment-side act of Finance's staff; the file's own rules (segregation, state) stay in the service.
const paymentWriter = reach((r) => r.finance, 'يسجل السداد موظفو المالية');
const ledgerExporter = gate((req) => ledgerExports.assertFinance(req));
const requestRaiser = reach((r) => r.raise.length > 0, '«طلب مالي جديد» لمديري الأقسام والموظفين المفوضين');
// The inbox file: Finance and the executive read it (`loadCase`); the hand on the file and the action stay in the service.
const inboxReader = reach((r) => r.reader, 'وارد المالية لموظفي المالية ومديرها والإدارة التنفيذية');
const custodyReturner = reach((r) => r.finance, 'يسجل إرجاع العهدة موظفو المالية');
const r = financeRouter;

// ---- F1: lists and settings [FIN §3, §12; DECISIONS §29 Q3, Q5, Q7] ------------------------------------------
r.get('/meta', ...authed, json((req) => lists.financeMeta(req)));
r.get('/settings', ...authed, json((req) => lists.listFinSettings(req)));
r.put('/settings/:key', ...authed, settingEditor, validate(setFinSettingSchema), json((req) => lists.setFinSetting(req, req.params.key, req.body.value)));
r.get('/cost-centres', ...authed, json((req) => lists.listCostCentres(req)));
r.post('/cost-centres', ...authed, costCentreEditor, validate(finCostCentreInputSchema), json((req) => lists.saveCostCentre(req, null, req.body), 201));
r.post('/cost-centres/sync', ...authed, json((req) => lists.syncCostCentres(req)));
r.put('/cost-centres/:id', ...authed, costCentreEditor, validate(finCostCentreInputSchema), json((req) => lists.saveCostCentre(req, req.params.id, req.body)));
r.get('/delegates', ...authed, validate(z.object({ departmentId: objectIdSchema.optional() }), 'query'), json((req) => lists.listDelegates(req, req.query.departmentId as string | undefined)));
r.post('/delegates', ...authed, delegateNamer, validate(finDelegateInputSchema), json((req) => lists.nameDelegate(req, req.body), 201));
r.delete('/delegates/:id', ...authed, json((req) => lists.revokeDelegate(req, req.params.id)));

// ---- F1: the department request [FIN §3, §4 أ, §5, §13] -------------------------------------------------------
r.get('/requests', ...authed, validate(finRequestListQuerySchema, 'query'), json((req) => requests.listRequests(req, req.query as never)));
r.post('/requests', ...authed, requestRaiser, validate(finRequestInputSchema), json((req) => requests.createRequest(req, req.body), 201));
r.get('/requests/suppliers', ...authed, validate(z.object({ q: z.string().trim().max(120).default('') }), 'query'), json((req) => requests.searchSuppliers(req, String(req.query.q ?? ''))));
r.get('/requests/payee-employees', ...authed, validate(z.object({ departmentId: objectIdSchema }), 'query'), json((req) => requests.payeeEmployees(req, String(req.query.departmentId))));
// F3: the open custodies a department may settle an invoice from (Q13).
r.get('/requests/custodies', ...authed, validate(z.object({ departmentId: objectIdSchema }), 'query'), json((req) => custody.openCustodies(req, String(req.query.departmentId))));
r.get('/requests/:id', ...authed, json((req) => requests.getRequest(req, req.params.id)));
r.patch('/requests/:id', ...authed, validate(finRequestInputSchema), json((req) => requests.updateRequest(req, req.params.id, req.body)));
r.delete('/requests/:id', ...authed, json((req) => requests.removeDraft(req, req.params.id)));
r.post('/requests/:id/actions', ...authed, validate(finRequestActionSchema), json((req) => requests.actRequest(req, req.params.id, req.body)));
// F2: the department's answer to «طلب استكمال» [FIN §15 step 4].
r.post('/requests/:id/completion', ...authed, validate(finCompletionAnswerSchema), json((req) => review.answerCompletion(req, req.params.id, req.body)));

// ---- F1: weekly and monthly statements [FIN §4 ب] --------------------------------------------------------------
r.get('/statements', ...authed, validate(finStatementListQuerySchema, 'query'), json((req) => statements.listStatements(req, req.query as never)));
r.post('/statements', ...authed, statementMaker, validate(finStatementInputSchema), json((req) => statements.createStatement(req, req.body), 201));
r.get('/statements/overview', ...authed, validate(finStatementOverviewQuerySchema, 'query'), json((req) => statements.statementOverview(req, String(req.query.month))));
r.get('/statements/:id', ...authed, json((req) => statements.getStatement(req, req.params.id)));
r.patch('/statements/:id', ...authed, validate(finStatementPatchSchema), json((req) => statements.updateStatement(req, req.params.id, req.body)));
r.delete('/statements/:id', ...authed, json((req) => statements.removeStatement(req, req.params.id)));
r.post('/statements/:id/send', ...authed, validate(finStatementSendSchema), json((req) => statements.sendStatement(req, req.params.id, req.body)));

// ---- F2: the Finance inbox and its file over every source [FIN §5, §11, §12, §14.3, §15 steps 3–5] -----------
r.get('/inbox/meta', ...authed, json((req) => cases.inboxMeta(req)));
r.get('/inbox', ...authed, validate(finCaseListQuerySchema, 'query'), json((req) => cases.listCases(req, req.query as never)));
r.get('/cases/:sourceType/:sourceId', ...authed, json((req) => cases.getCase(req, req.params.sourceType, req.params.sourceId)));
r.post('/cases/:sourceType/:sourceId/take', ...authed, json((req) => cases.takeCase(req, req.params.sourceType, req.params.sourceId)));
r.put('/cases/:sourceType/:sourceId/figures', ...authed, inboxReader, validate(finCaseFiguresSchema), json((req) => cases.saveFigures(req, req.params.sourceType, req.params.sourceId, req.body)));
r.post('/cases/:sourceType/:sourceId/actions', ...authed, inboxReader, validate(finCaseActionSchema), json((req) => cases.actOnCase(req, req.params.sourceType, req.params.sourceId, req.body)));

// ---- F3: payments, the expense register, dues and custody [FIN §6, §13, §15 step 6; DECISIONS §29 Q8, Q13, Q15] ----
r.post('/cases/:sourceType/:sourceId/payments', ...authed, paymentWriter, validate(finPaymentInputSchema), json((req) => payments.recordPayment(req, req.params.sourceType, req.params.sourceId, req.body), 201));
r.get('/payments', ...authed, validate(finPaymentListQuerySchema, 'query'), json((req) => payments.listPayments(req, req.query as never)));
r.post('/payments/:id/reverse', ...authed, paymentWriter, validate(finPaymentReverseSchema), json((req) => payments.reversePayment(req, req.params.id, req.body.reason), 201));
r.get('/expenses', ...authed, validate(finExpenseListQuerySchema, 'query'), json((req) => payments.listExpenses(req, req.query as never)));
r.get('/payables', ...authed, validate(finDuesQuerySchema, 'query'), json((req) => payments.listDues(req, req.query as never)));
r.get('/custodies', ...authed, validate(finCustodyListQuerySchema, 'query'), json((req) => custody.listCustodies(req, req.query as never)));
r.get('/custodies/:id', ...authed, json((req) => custody.getCustody(req, req.params.id)));
r.post('/custodies/:id/return', ...authed, custodyReturner, validate(finCustodyReturnSchema), json((req) => custody.returnCustody(req, req.params.id, req.body)));

// ---- F4: the dashboard, the archive and the export file [FIN §2, §13, §14.1, §14.9; DECISIONS §29 Q1, Q16, Q18] ----
// The reports of FIN §9 run on the core export builder (`POST /export`, resources `fin.report.*`).
r.get('/dashboard', ...authed, noStore, validate(finDashboardQuerySchema, 'query'), json((req) => dashboard.financeDashboard(req, req.query as never)));
r.get('/archive', ...authed, validate(finArchiveQuerySchema, 'query'), json((req) => archive.listArchive(req, req.query as never)));
r.get('/ledger-exports', ...authed, validate(finLedgerExportListQuerySchema, 'query'), json((req) => ledgerExports.listLedgerExports(req, req.query as never)));
r.get('/ledger-exports/preview', ...authed, validate(finLedgerExportInputSchema, 'query'), json((req) => ledgerExports.previewLedgerExport(req, String(req.query.from), String(req.query.to))));
r.post('/ledger-exports', ...authed, ledgerExporter, validate(finLedgerExportInputSchema), json((req) => ledgerExports.createLedgerExport(req, req.body), 201));
r.get(
  '/ledger-exports/:id/file',
  ...authed,
  validate(finLedgerExportFileQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { format: 'xlsx' | 'csv'; sheet?: 'expenses' | 'payments' };
    const f = await ledgerExports.ledgerExportFile(req as AuthedRequest, req.params.id, q.format, q.sheet);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    res.send(f.body);
  }),
);

// ---- Phase 2, F6: collection [FIN §7 أ, §13; DECISIONS §30 Q5, Q6, Q12, Q13, Q18] ----------------------------------
r.get('/receipts', ...authed, validate(finReceiptListQuerySchema, 'query'), json((req) => receipts.listReceipts(req, req.query as never)));
r.post('/receipts', ...authed, receipts.financeOnly, validate(finReceiptInputSchema), json((req) => receipts.recordReceipt(req, req.body), 201));
r.get('/receipts/customers', ...authed, validate(z.object({ q: z.string().trim().max(120).default('') }), 'query'), json((req) => receipts.invoicedCustomers(req, String(req.query.q ?? ''))));
r.get('/receipts/open-invoices', ...authed, validate(z.object({ customerId: objectIdSchema }), 'query'), json((req) => receipts.openInvoices(req, String(req.query.customerId))));
// F7 [DECISIONS §30 Q9]: money without an invoice — grants, donations, initiative revenue — and the revenue register.
r.post('/receipts/other', ...authed, receipts.financeOnly, validate(finOtherReceiptInputSchema), json((req) => receipts.recordOtherReceipt(req, req.body), 201));
r.get('/receipts/other-targets', ...authed, json((req) => receipts.otherReceiptTargets(req)));
r.get('/revenue', ...authed, validate(finRevenueQuerySchema, 'query'), json((req) => revenue.listRevenue(req, req.query as never)));
r.get('/receipts/:id', ...authed, json((req) => receipts.getReceipt(req, req.params.id)));
r.post('/receipts/:id/reverse', ...authed, receipts.financeManagerOnly, validate(finReceiptReverseSchema), json((req) => receipts.reverseReceipt(req, req.params.id, req.body.reason), 201));
r.get('/statement', ...authed, validate(finStatementQuerySchema, 'query'), json((req) => receipts.customerStatement(req, req.query as never)));
r.get(
  '/statement/document',
  ...authed,
  validate(finStatementQuerySchema, 'query'),
  asyncHandler(async (req, res) => sendHtml(res, await receipts.statementDocument(req as AuthedRequest, req.query as never))),
);
r.post('/statement/send', ...authed, receipts.financeOnly, validate(finCustomerStatementSendSchema), json((req) => receipts.sendStatement(req, req.body)));
r.get('/ageing', ...authed, validate(finAgeingQuerySchema, 'query'), json((req) => receipts.ageing(req, req.query as never)));

