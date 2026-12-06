import { Router, type RequestHandler } from 'express';
import {
  prcCaseActionSchema,
  prcCaseListQuerySchema,
  prcCaseUpdateSchema,
  prcRequestActionSchema,
  prcRequestInputSchema,
  prcRequestListQuerySchema,
  prcSettingSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import * as requests from './requests.service';
import * as cases from './cases.service';
import * as svc from './service';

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
const r = procurementRouter;

// ---- P1: meta and settings ---------------------------------------------------------------------------------
r.get('/meta', ...authed, json((req) => svc.prcMeta(req)));
r.get('/settings', ...authed, json((req) => svc.listPrcSettings(req)));
r.put('/settings/:key', ...authed, validate(prcSettingSchema), json((req) => svc.setPrcSetting(req, req.params.key, req.body.value)));

// ---- P1: the purchase request, department side [PRC §2; EP §9.1] -------------------------------------------
r.get('/requests', ...authed, validate(prcRequestListQuerySchema, 'query'), json((req) => requests.listRequests(req, req.query as never)));
r.post('/requests', ...authed, validate(prcRequestInputSchema), json((req) => requests.createRequest(req, req.body), 201));
r.get('/requests/:id', ...authed, json((req) => requests.getRequest(req, req.params.id)));
r.patch('/requests/:id', ...authed, validate(prcRequestInputSchema), json((req) => requests.updateRequest(req, req.params.id, req.body)));
r.delete('/requests/:id', ...authed, json((req) => requests.deleteDraft(req, req.params.id)));
r.post('/requests/:id/actions', ...authed, validate(prcRequestActionSchema), json((req) => requests.requestAction(req, req.params.id, req.body)));

// ---- P1: «صفحة استقبال طلبات الشراء» — one inbox over the three sources [PRC §10.1] ----------------------------
r.get('/inbox', ...authed, validate(prcCaseListQuerySchema, 'query'), json((req) => cases.listCases(req, req.query as never)));
r.get('/inbox/:type/:id', ...authed, json((req) => cases.getCase(req, req.params.type, req.params.id)));
r.patch('/inbox/:type/:id', ...authed, validate(prcCaseUpdateSchema), json((req) => cases.updateCase(req, req.params.type, req.params.id, req.body)));
r.post('/inbox/:type/:id/actions', ...authed, validate(prcCaseActionSchema), json((req) => cases.actOnCase(req, req.params.type, req.params.id, req.body)));
