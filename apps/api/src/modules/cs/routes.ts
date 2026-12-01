import { Router, type RequestHandler } from 'express';
import {
  addCsMessageSchema,
  assignCsConversationSchema,
  createCsConversationSchema,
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
r.get('/customers/:id', ...guard('cs.customers', 'view'), json((req) => svc.getCustomerFile(req, req.params.id)));
