import { Router, type RequestHandler } from 'express';
import { listOpsJobsQuerySchema, opsJobActionSchema, opsTeamSchema, setOpsSettingSchema, updateOpsJobSchema } from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import * as jobs from './jobs.service';
import * as svc from './service';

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
