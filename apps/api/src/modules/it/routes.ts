import { Router, type RequestHandler } from 'express';
import { itCaseActionSchema, itCaseUpdateSchema, itSupportListQuerySchema } from '@eayni/shared';
import { z } from 'zod';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import * as svc from './service';

/**
 * IT API [IT §7], mounted at `/api/v1/it` (beside HR's `/it/offboarding`, kept as it is). Who may call a route is
 * checked before its body or query is read, so a caller without the right is told so (403) whatever he sent; a record
 * outside IT's inbox answers 404 (golden rule 1).
 */
export const itRouter = Router();
type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
/** 403 before 400: the role check runs before `validate`. */
const gate = (check: (req: AuthedRequest) => unknown): RequestHandler => (req, _res, next) => {
  try {
    check(req as AuthedRequest);
    next();
  } catch (e) {
    next(e);
  }
};
const reader = gate((req) => svc.requireReader(req));
const staff = gate((req) => svc.requireItStaff(req));
const manager = gate((req) => svc.requireItManager(req));
const r = itRouter;

// ---- it1: meta, «طلبات الدعم الفني» and «إعدادات التقنية» [IT §7.1; plan §6.1, §6.10] ---------------------------
r.get('/meta', ...authed, json((req) => svc.itMeta(req)));
r.get('/support', ...authed, reader, validate(itSupportListQuerySchema, 'query'), json((req) => svc.listSupport(req, req.query as never)));
r.get('/support/:type/:id', ...authed, json((req) => svc.getSupport(req, req.params.type, req.params.id)));
r.patch('/support/:type/:id', ...authed, staff, validate(itCaseUpdateSchema), json((req) => svc.updateSupport(req, req.params.type, req.params.id, req.body)));
r.post('/support/:type/:id/actions', ...authed, staff, validate(itCaseActionSchema), json((req) => svc.actOnSupport(req, req.params.type, req.params.id, req.body)));
r.get('/settings', ...authed, json((req) => svc.listItSettings(req)));
r.put('/settings/:key', ...authed, manager, validate(z.object({ value: z.unknown() }).strict()), json((req) => svc.setItSetting(req, req.params.key, req.body.value)));

