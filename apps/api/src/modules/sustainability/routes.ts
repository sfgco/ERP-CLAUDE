import { Router, type RequestHandler } from 'express';
import {
  createSusDestructionSchema,
  createSusEntitySchema,
  createSusInitiativeSchema,
  correctSusReceiptSchema,
  createSusReceiptSchema,
  decideSusRevenueSchema,
  enterSusRevenueSchema,
  issueSusCertificateSchema,
  listSusReceiptsQuerySchema,
  listSusRevenueQuerySchema,
  setSusTargetSchema,
  susCertificateSendSchema,
  susDashboardQuerySchema,
  susImpactFactorSchema,
  susImpactQuerySchema,
  susIndicatorSchema,
  susWeightsSummaryQuerySchema,
  listSusEntitiesQuerySchema,
  listSusRequestsQuerySchema,
  susContainerRequestSchema,
  susMaterialsSchema,
  susRequestActionSchema,
  updateSusDestructionSchema,
  updateSusEntitySchema,
  updateSusInitiativeSchema,
  type Action,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import * as svc from './service';
import * as requests from './requests.service';
import * as weights from './weights.service';
import * as impact from './impact.service';
import * as outcomes from './outcomes.service';
import { z } from 'zod';

/**
 * Sustainability API [SUS], mounted at `/api/v1/sustainability`. `authorize` checks that the caller holds the
 * resource × action at all; the services narrow it to the record. Routes the Operations stage uses carry `authed` only:
 * the service decides by the caller's department and the record's queue (golden rule 1).
 */
export const sustainabilityRouter = Router();

type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const guard = (resource: string, action: Action): RequestHandler[] => [requireAuth(), authorize(resource, action)];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
const r = sustainabilityRouter;

// ---- Landing page [SUS §5], meta, lists ----------------------------------------------------------
r.get('/home', ...guard('sustainability.initiatives', 'view'), json((req) => svc.sustainabilityHome(req)));
r.get('/meta', ...authed, json((req) => svc.sustainabilityMeta(req)));
r.put('/materials', ...guard('sustainability.lists', 'edit'), validate(susMaterialsSchema), json((req) => svc.setMaterials(req, req.body)));
r.get('/operations/staff', ...authed, json((req) => requests.operationsStaff(req)));

// ---- Entities on the party master [SUS §2.2, §6.1; FIN §8] ----------------------------------------
r.get('/entities', ...guard('sustainability.entities', 'view'), validate(listSusEntitiesQuerySchema, 'query'), json((req) => svc.listEntities(req, req.query as never)));
r.post('/entities', ...guard('sustainability.entities', 'create'), validate(createSusEntitySchema), json((req) => svc.createEntity(req, req.body), 201));
r.get('/entities/:id', ...guard('sustainability.entities', 'view'), json((req) => svc.getEntity(req, req.params.id)));
r.patch('/entities/:id', ...guard('sustainability.entities', 'edit'), validate(updateSusEntitySchema), json((req) => svc.updateEntity(req, req.params.id, req.body)));
r.delete('/entities/:id', ...guard('sustainability.entities', 'delete'), json(async (req) => void (await svc.deleteEntity(req, req.params.id))));

// ---- Initiatives [SUS §6] ----------------------------------------------------------------------------
r.get('/initiatives', ...authed, validate(listSusRequestsQuerySchema, 'query'), json((req) => requests.listRequests(req, 'initiative', req.query as never)));
r.post('/initiatives', ...guard('sustainability.initiatives', 'create'), validate(createSusInitiativeSchema), json((req) => requests.createInitiative(req, req.body), 201));
r.get('/initiatives/:id', ...authed, json((req) => requests.getRequest(req, 'initiative', req.params.id)));
r.patch('/initiatives/:id', ...guard('sustainability.initiatives', 'edit'), validate(updateSusInitiativeSchema), json((req) => requests.updateRequest(req, 'initiative', req.params.id, req.body)));
r.post('/initiatives/:id/actions', ...authed, validate(susRequestActionSchema), json((req) => requests.requestAction(req, 'initiative', req.params.id, req.body)));
r.post('/initiatives/:id/container-request', ...guard('sustainability.initiatives', 'edit'), validate(susContainerRequestSchema), json((req) => requests.requestContainer(req, req.params.id, req.body), 201));

// ---- Free destruction requests [SUS §9] ----------------------------------------------------------------
r.get('/destruction', ...authed, validate(listSusRequestsQuerySchema, 'query'), json((req) => requests.listRequests(req, 'destruction', req.query as never)));
r.post('/destruction', ...guard('sustainability.destruction', 'create'), validate(createSusDestructionSchema), json((req) => requests.createDestruction(req, req.body), 201));
r.get('/destruction/:id', ...authed, json((req) => requests.getRequest(req, 'destruction', req.params.id)));
r.patch('/destruction/:id', ...guard('sustainability.destruction', 'edit'), validate(updateSusDestructionSchema), json((req) => requests.updateRequest(req, 'destruction', req.params.id, req.body)));
r.post('/destruction/:id/actions', ...authed, validate(susRequestActionSchema), json((req) => requests.requestAction(req, 'destruction', req.params.id, req.body)));

// ---- SU2: weights form and daily report [SUS §10, §11] — Operations fill it after login (Q2) ----------
r.get('/receipts/sources', ...authed, json((req) => weights.receiptSources(req)));
r.get('/receipts', ...authed, validate(listSusReceiptsQuerySchema, 'query'), json((req) => weights.listReceipts(req, req.query as never)));
r.post('/receipts', ...authed, validate(createSusReceiptSchema), json((req) => weights.createReceipt(req, req.body), 201));
r.get('/receipts/:id', ...authed, json((req) => weights.getReceipt(req, req.params.id)));
r.post('/receipts/:id/correct', ...authed, validate(correctSusReceiptSchema), json((req) => weights.correctReceipt(req, req.params.id, req.body), 201));
r.get('/weights/summary', ...authed, validate(susWeightsSummaryQuerySchema, 'query'), json((req) => weights.weightsSummary(req, req.query as never)));

// ---- SU2: impact indicators and factors, monthly impact [SUS §2.1, §11] ----------------------------------
r.get('/impact', ...guard('sustainability.impact', 'view'), json((req) => impact.impactSetup(req)));
r.get('/impact/summary', ...authed, validate(susImpactQuerySchema, 'query'), json((req) => impact.impactSummary(req, req.query as never)));
r.post('/impact/indicators', ...guard('sustainability.impact', 'edit'), validate(susIndicatorSchema), json((req) => impact.saveIndicator(req, req.body)));
r.post('/impact/factors', ...guard('sustainability.impact', 'edit'), validate(susImpactFactorSchema), json((req) => impact.setFactor(req, req.body), 201));

// ---- SU2: KPI targets and dashboard [SUS §3, §14] ----------------------------------------------------------
r.get('/targets', ...guard('sustainability.kpi', 'view'), validate(z.object({ kpiCode: z.string().max(60).optional(), year: z.coerce.number().int().optional() }).strict(), 'query'), json((req) => impact.listTargets(req, req.query as never)));
r.post('/targets', ...guard('sustainability.kpi', 'edit'), validate(setSusTargetSchema), json((req) => impact.setTarget(req, req.body), 201));
r.get('/dashboard', ...guard('sustainability.dashboard', 'view'), validate(susDashboardQuerySchema, 'query'), json((req) => impact.dashboard(req, req.query as never)));

// ---- SU2: certificates [SUS §6.2; Q3] --------------------------------------------------------------------------
r.get('/certificates', ...guard('sustainability.certificates', 'view'), json((req) => outcomes.listCertificates(req)));
r.post('/certificates', ...guard('sustainability.certificates', 'approve'), validate(issueSusCertificateSchema), json((req) => outcomes.issueCertificate(req, req.body.initiativeId), 201));
r.post('/certificates/:id/sends', ...guard('sustainability.certificates', 'approve'), validate(susCertificateSendSchema), json((req) => outcomes.logCertificateSend(req, req.params.id, req.body), 201));

// ---- SU2: initiative revenue — entered and approved by Finance only [SUS §6.2, §13; FIN §12; Q5] ---------------
r.get('/revenue', ...authed, validate(listSusRevenueQuerySchema, 'query'), json((req) => outcomes.listRevenue(req, req.query as never)));
r.post('/initiatives/:id/revenue', ...authed, validate(enterSusRevenueSchema), json((req) => outcomes.enterRevenue(req, req.params.id, req.body), 201));
r.post('/revenue/:id/decision', ...authed, validate(decideSusRevenueSchema), json((req) => outcomes.decideRevenue(req, req.params.id, req.body)));
