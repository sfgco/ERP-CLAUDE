import { Router, type RequestHandler } from 'express';
import {
  govIncomingCancelSchema,
  govIncomingEditSchema,
  govIncomingInputSchema,
  govIncomingListQuerySchema,
  govIncomingReferSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { noStore } from '../../core/http/cache';
import * as incoming from './incoming.service';

/**
 * «الخطابات والمستندات الواردة» [POL-ADM-001 control 8; DECISIONS §47 NUM2 «الوارد» I1–I10], mounted at
 * `/api/v1/governance/incoming`. Who may call a route is checked before its body is read (403 before 400); a record out
 * of the caller's reach answers 404. No route issues, types or changes a registration number: it is issued at
 * registration only, by the coding service (C4, C7).
 */
export const incomingRouter = Router();
type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    res.status(status).json(await fn(req as AuthedRequest));
  });
const gate =
  (check: (req: AuthedRequest) => unknown): RequestHandler =>
  (req, _res, next) => {
    Promise.resolve()
      .then(() => check(req as AuthedRequest))
      .then(() => next(), next);
  };
const reader = gate((req) => incoming.requireIncomingReader(req));
const writer = gate((req) => incoming.requireIncomingWriter(req));
const r = incomingRouter;

r.get(
  '/meta',
  ...authed,
  json((req) => incoming.incomingMeta(req)),
);
r.get(
  '/',
  ...authed,
  noStore,
  reader,
  validate(govIncomingListQuerySchema, 'query'),
  json((req) => incoming.listIncoming(req, req.query as never)),
);
r.post(
  '/',
  ...authed,
  writer,
  validate(govIncomingInputSchema),
  json((req) => incoming.createIncoming(req, req.body), 201),
);
r.get(
  '/:id',
  ...authed,
  noStore,
  reader,
  json((req) => incoming.getIncoming(req, req.params.id)),
);
r.put(
  '/:id',
  ...authed,
  writer,
  validate(govIncomingEditSchema),
  json((req) => incoming.editIncoming(req, req.params.id, req.body)),
);
r.post(
  '/:id/refer',
  ...authed,
  writer,
  validate(govIncomingReferSchema),
  json((req) =>
    incoming.referIncoming(req, req.params.id, (req.body as { departmentId: string }).departmentId),
  ),
);
r.post(
  '/:id/cancel',
  ...authed,
  writer,
  validate(govIncomingCancelSchema),
  json((req) => incoming.cancelIncoming(req, req.params.id, (req.body as { reason: string }).reason)),
);
