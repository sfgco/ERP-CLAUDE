import { Router, type RequestHandler } from 'express';
import {
  createSusDestructionSchema,
  createSusEntitySchema,
  createSusInitiativeSchema,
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
