import { Router, type RequestHandler } from 'express';
import {
  addCsMessageSchema,
  assignCsConversationSchema,
  assignCsTransferSchema,
  createCsConversationSchema,
  createCsLeadSchema,
  createCsTransferSchema,
  csTransferActionSchema,
  listCsLeadsQuerySchema,
  listCsTransfersQuerySchema,
  csEmailSchema,
  csShareDownloadSchema,
  csShareSendSchema,
  csSharePolicySchema,
  listCsCustomersQuerySchema,
  listCsShareLogQuerySchema,
  setCsSegmentSchema,
  contactInputSchema,
  answerCsReactivationSchema,
  createCsReactivationSchema,
  csDashboardQuerySchema,
  csHeatmapQuerySchema,
  listCsInactiveQuerySchema,
  setCsTargetSchema,
  createCsCustomerSchema,
  csConversationActionSchema,
  csCustomerSearchQuerySchema,
  csRatingSchema,
  linkCsCustomerSchema,
  listCsConversationsQuerySchema,
  setCsSettingSchema,
  updateCsConversationSchema,
  type Action,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import * as svc from './service';
import * as conversations from './conversations.service';
import * as transfers from './transfers.service';
import * as leads from './leads.service';
import * as share from './share.service';
import * as inactivity from './inactivity.service';
import * as kpi from './kpi.service';
import { ingest } from './conversations.service';
import { sandboxAvailable } from './channels';
import { notFound } from '../../core/http/errors';
import { z } from 'zod';
import { noStore } from '../../core/http/cache';

/**
 * Customer Service API [CS §6], mounted at `/api/v1/cs`. `authorize` checks that the caller holds the resource × action
 * at all; the services narrow it to the department and the record (golden rule 1). No route updates or deletes a
 * message (golden rule 3).
 */
export const csRouter = Router();

type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const guard = (resource: string, action: Action): RequestHandler[] => [requireAuth(), authorize(resource, action)];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
const policyEditor: RequestHandler = (req, _res, next) => {
  try {
    share.requirePolicyEditor(req as AuthedRequest);
    next();
  } catch (e) {
    next(e);
  }
};
const r = csRouter;

// ---- Home, meta, department settings ----------------------------------------------------------------
r.get('/meta', ...authed, json((req) => svc.csMeta(req)));
r.get('/home', ...guard('cs.conversations', 'view'), json((req) => svc.csHome(req)));
r.get('/settings', ...guard('cs.lists', 'view'), json((req) => svc.listCsSettings(req)));
r.put('/settings/:key', ...guard('cs.lists', 'edit'), validate(setCsSettingSchema), json((req) => svc.setCsSetting(req, req.params.key, req.body.value)));

// ---- Conversations, requests and inquiries [CS §6.4, §6.5, §6.9] ----------------------------------------
r.get('/conversations', ...guard('cs.conversations', 'view'), validate(listCsConversationsQuerySchema, 'query'), json((req) => conversations.listConversations(req, req.query as never)));
r.post('/conversations', ...guard('cs.conversations', 'create'), validate(createCsConversationSchema), json((req) => conversations.createConversation(req, req.body), 201));
r.get('/conversations/:id', ...guard('cs.conversations', 'view'), json((req) => conversations.getConversation(req, req.params.id)));
r.patch('/conversations/:id', ...guard('cs.conversations', 'edit'), validate(updateCsConversationSchema), json((req) => conversations.updateConversation(req, req.params.id, req.body)));
r.post('/conversations/:id/messages', ...guard('cs.conversations', 'edit'), validate(addCsMessageSchema), json((req) => conversations.addMessage(req, req.params.id, req.body), 201));
r.post('/conversations/:id/actions', ...guard('cs.conversations', 'edit'), validate(csConversationActionSchema), json((req) => conversations.conversationAction(req, req.params.id, req.body)));
r.post('/conversations/:id/assign', ...guard('cs.conversations', 'edit'), validate(assignCsConversationSchema), json((req) => conversations.assignConversation(req, req.params.id, req.body)));
r.post('/conversations/:id/customer', ...guard('cs.conversations', 'edit'), validate(linkCsCustomerSchema), json((req) => conversations.linkCustomer(req, req.params.id, req.body.customerId)));
r.post('/conversations/:id/rating', ...guard('cs.conversations', 'edit'), validate(csRatingSchema), json((req) => conversations.rateConversation(req, req.params.id, req.body)));

// ---- The customer file as Customer Service sees it [CS §6.4, §6.6] ----------------------------------------
r.get('/customers/search', ...guard('cs.customers', 'view'), validate(csCustomerSearchQuerySchema, 'query'), json((req) => svc.searchCustomers(req, req.query as never)));
r.post('/customers', ...guard('cs.customers', 'create'), validate(createCsCustomerSchema), json((req) => svc.createCustomer(req, req.body), 201));
r.get('/customers', ...guard('cs.customers', 'view'), validate(listCsCustomersQuerySchema, 'query'), json((req) => share.listCustomers(req, req.query as never)));
r.get('/customers/:id', ...guard('cs.customers', 'view'), json((req) => share.getCustomerFile(req, req.params.id)));
// C3 [CS §6.6]: the data other departments allow, downloads and sends under the policy, the share log.
r.patch('/customers/:id/segment', ...guard('cs.customers', 'view'), validate(setCsSegmentSchema), json((req) => share.setSegment(req, req.params.id, req.body.segment)));
r.get('/customers/:id/files', ...guard('cs.customers', 'view'), validate(z.object({ kind: z.enum(['contract_file', 'invoice_file']), recordId: z.string().regex(/^[0-9a-f]{24}$/i) }).strict(), 'query'), json((req) => share.recordFiles(req, req.params.id, (req.query as { kind: 'contract_file' }).kind, (req.query as { recordId: string }).recordId)));
r.post('/customers/:id/contacts', ...guard('cs.customers', 'create'), validate(contactInputSchema), json((req) => share.addContact(req, req.params.id, req.body), 201));
r.post('/customers/:id/download', ...guard('cs.customers', 'view'), validate(csShareDownloadSchema), json((req) => share.downloadShared(req, req.params.id, req.body)));
r.post('/customers/:id/send', ...guard('cs.customers', 'view'), validate(csShareSendSchema), json((req) => share.sendShared(req, req.params.id, req.body), 201));
r.get('/share-log', ...guard('cs.customers', 'view'), validate(listCsShareLogQuerySchema, 'query'), json((req) => share.listShareLog(req, req.query as never)));
r.get('/share-policy', ...authed, json((req) => share.getSharePolicy(req)));
// 403 before 400 (QA API-2): the policy's editor is checked before the body is read.
r.put('/share-policy', ...authed, policyEditor, validate(z.object({ value: csSharePolicySchema }).strict()), json((req) => share.setSharePolicy(req, req.body.value)));
// C3 [CS §6.4, §6.9]: email composed from a conversation through the mailbox adapter.
r.post('/conversations/:id/email', ...guard('cs.conversations', 'edit'), validate(csEmailSchema), json((req) => share.emailFromConversation(req, req.params.id, req.body), 201));
r.post('/emails/:id/sent', ...guard('cs.conversations', 'edit'), json((req) => share.markEmailSent(req, req.params.id)));

// ---- C2: transfers to the departments [CS §6.7] — the receiving departments hold no grant: the service decides by the
// caller's department and the transfer's target, so their routes carry `authed` only -------------------------------
r.get('/transfers/meta', ...authed, json((req) => transfers.transfersMeta(req)));
r.get('/transfers/staff', ...authed, json((req) => transfers.receivingStaff(req)));
r.get('/transfers', ...authed, validate(listCsTransfersQuerySchema, 'query'), json((req) => transfers.listTransfers(req, req.query as never)));
r.post('/conversations/:id/transfers', ...guard('cs.transfers', 'create'), validate(createCsTransferSchema), json((req) => transfers.createTransfer(req, req.params.id, req.body), 201));
r.get('/transfers/:id', ...authed, json((req) => transfers.getTransfer(req, req.params.id)));
r.post('/transfers/:id/actions', ...authed, validate(csTransferActionSchema), json((req) => transfers.transferAction(req, req.params.id, req.body)));
r.post('/transfers/:id/assign', ...authed, validate(assignCsTransferSchema), json((req) => transfers.assignTransfer(req, req.params.id, req.body.assigneeUserId)));

// ---- C2: leads opened from a conversation and followed by Customer Service [CS §6.8] ---------------------------------
r.post('/conversations/:id/lead', ...guard('cs.leads', 'create'), validate(createCsLeadSchema), json((req) => leads.createLeadFromConversation(req, req.params.id, req.body), 201));
r.get('/leads', ...guard('cs.leads', 'view'), validate(listCsLeadsQuerySchema, 'query'), json((req) => leads.listCsLeads(req, req.query as never)));

// ---- C4: inactive customers and reactivation with Marketing [CS §6.2] — Marketing reaches the requests by department -----
r.get('/inactive', ...guard('cs.customers', 'view'), validate(listCsInactiveQuerySchema, 'query'), json((req) => inactivity.listInactive(req, req.query as never)));
r.get('/reactivation', ...authed, json((req) => inactivity.listReactivations(req)));
r.post('/reactivation', ...guard('cs.reactivation', 'create'), validate(createCsReactivationSchema), json((req) => inactivity.createReactivation(req, req.body), 201));
r.get('/reactivation/:id', ...authed, json((req) => inactivity.getReactivation(req, req.params.id)));
r.post('/reactivation/:id/answer', ...authed, validate(answerCsReactivationSchema), json((req) => inactivity.answerReactivation(req, req.params.id, req.body)));

// ---- C4: dashboard, KPIs and targets [CS §6.10, §6.11] ------------------------------------------------------------
r.get('/dashboard', ...guard('cs.dashboard', 'view'), noStore, validate(csDashboardQuerySchema, 'query'), json((req) => kpi.dashboard(req, (req.query as { period?: string }).period)));
// I5 [DECISIONS §45 Q23]: when conversations arrive, weekday × hour in Riyadh, with a channel filter — counts only.
r.get('/dashboard/heatmap', ...guard('cs.conversations', 'view'), noStore, validate(csHeatmapQuerySchema, 'query'), json((req) => kpi.arrivalHeatmap(req, req.query as never)));
r.get('/kpi', ...guard('cs.kpi', 'view'), validate(csDashboardQuerySchema, 'query'), json((req) => kpi.kpiCards(req, (req.query as { period?: string }).period)));
r.get('/targets', ...guard('cs.kpi', 'view'), validate(z.object({ kpiCode: z.string().max(60).optional() }).strict(), 'query'), json((req) => kpi.listTargets(req, (req.query as { kpiCode?: string }).kpiCode)));
r.post('/targets', ...guard('cs.kpi', 'edit'), validate(setCsTargetSchema), json((req) => kpi.setTarget(req, req.body), 201));

// ---- C4: sandbox channel — outside production only, for walking the inbound path without a provider [Q1] -----------
r.post(
  '/sandbox/inbound',
  ...guard('cs.conversations', 'approve'),
  validate(z.object({ name: z.string().trim().min(1).max(120), phone: z.string().trim().max(20).optional(), body: z.string().trim().min(1).max(4000), threadId: z.string().trim().max(60).optional() }).strict()),
  json(async (req) => {
    if (!sandboxAvailable()) throw notFound('المسار غير موجود');
    const b = req.body as { name: string; phone?: string; body: string; threadId?: string };
    return ingest({ adapter: 'sandbox', channel: 'whatsapp', threadId: b.threadId ?? b.phone ?? b.name, messageId: `${Date.now()}-${Math.round(performance.now())}`, from: { name: b.name, phone: b.phone }, body: b.body, at: new Date() });
  }, 201),
);
