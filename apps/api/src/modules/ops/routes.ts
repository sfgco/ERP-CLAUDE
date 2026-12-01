import { Router, type RequestHandler } from 'express';
import { listOpsJobsQuerySchema, opsJobActionSchema, opsTeamSchema, setOpsSettingSchema, updateOpsJobSchema } from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import * as jobs from './jobs.service';
import * as svc from './service';
import {
  correctSusReceiptSchema,
  createOpsVisitSchema,
  createSusReceiptSchema,
  listOpsReceiptsQuerySchema,
  listOpsVisitsQuerySchema,
  opsVisitActionSchema,
  opsVisitUpdateSchema,
  opsVisitWeightsSchema,
  opsWeightsSummaryQuerySchema,
  susMaterialsSchema,
} from '@eayni/shared';
import * as visits from './visits.service';
import * as weights from './weights/service';

/**
 * Operations API [OPS], mounted at `/api/v1/ops`. The services decide who may do what (desk, manager, field staff,
 * readers — DECISIONS §28 Q11); a record outside the caller's reach answers 404 (golden rule 1).
 */
export const opsRouter = Router();
type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
const r = opsRouter;

// ---- O1: home, meta, settings, teams, the intake [OPS §2.1, §7, §8.1] ---------------------------------
r.get('/meta', ...authed, json((req) => jobs.opsMeta(req)));
r.get('/home', ...authed, json((req) => jobs.opsHome(req)));
r.get('/settings', ...authed, json((req) => svc.listOpsSettings(req)));
r.put('/settings/:key', ...authed, validate(setOpsSettingSchema), json((req) => svc.setOpsSetting(req, req.params.key, req.body.value)));
r.get('/teams', ...authed, json((req) => svc.listTeams(req)));
r.post('/teams', ...authed, validate(opsTeamSchema), json((req) => svc.saveTeam(req, null, req.body), 201));
r.put('/teams/:id', ...authed, validate(opsTeamSchema), json((req) => svc.saveTeam(req, req.params.id, req.body)));
r.get('/requests', ...authed, validate(listOpsJobsQuerySchema, 'query'), json((req) => jobs.listJobs(req, req.query as never)));
r.get('/requests/:type/:id', ...authed, json((req) => jobs.getJob(req, req.params.type, req.params.id)));
r.patch('/requests/:type/:id', ...authed, validate(updateOpsJobSchema), json((req) => jobs.updateJob(req, req.params.type, req.params.id, req.body)));
r.post('/requests/:type/:id/actions', ...authed, validate(opsJobActionSchema), json((req) => jobs.actOnJob(req, req.params.type, req.params.id, req.body)));

// ---- O2: visits, the field screen, weights and materials [OPS §2.2, §2.4, §3; SUS §10] ----------------------

r.get('/visits', ...authed, validate(listOpsVisitsQuerySchema, 'query'), json((req) => visits.listVisits(req, req.query as never)));
r.get('/visits/day', ...authed, json((req) => visits.myDay(req, typeof req.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.day) ? req.query.day : undefined)));
r.get('/visits/:id', ...authed, json((req) => visits.getVisit(req, req.params.id)));
r.patch('/visits/:id', ...authed, validate(opsVisitUpdateSchema), json((req) => visits.updateVisit(req, req.params.id, req.body)));
r.post('/visits/:id/weights', ...authed, validate(opsVisitWeightsSchema), json((req) => visits.recordWeights(req, req.params.id, req.body)));
r.post('/visits/:id/actions', ...authed, validate(opsVisitActionSchema), json((req) => visits.visitAction(req, req.params.id, req.body)));
r.get('/requests/:type/:id/schedule', ...authed, json((req) => visits.jobSchedule(req, req.params.type, req.params.id)));
r.post('/requests/:type/:id/visits', ...authed, validate(createOpsVisitSchema), json((req) => visits.createVisit(req, req.params.type, req.params.id, req.body), 201));
// The one weights store (Q8): the form «أوزان الجمعيات والمبادرات», the daily report over every source, corrections.
r.get('/weights/sources', ...authed, json((req) => weights.receiptSources(req)));
r.get('/weights/summary', ...authed, validate(opsWeightsSummaryQuerySchema, 'query'), json((req) => weights.weightsSummary(req, req.query as never, 'ops')));
r.get('/weights', ...authed, validate(listOpsReceiptsQuerySchema, 'query'), json((req) => weights.listReceipts(req, req.query as never, 'ops')));
r.post('/weights', ...authed, validate(createSusReceiptSchema), json((req) => weights.createReceipt(req, req.body), 201));
r.get('/weights/:id', ...authed, json((req) => weights.getReceipt(req, req.params.id)));
r.post('/weights/:id/correct', ...authed, validate(correctSusReceiptSchema), json((req) => weights.correctReceipt(req, req.params.id, req.body), 201));
r.get('/materials', ...authed, json((req) => weights.opsMaterials(req)));
r.put('/materials', ...authed, validate(susMaterialsSchema), json((req) => weights.saveOpsMaterials(req, req.body)));
