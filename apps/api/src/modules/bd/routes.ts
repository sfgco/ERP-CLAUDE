import { Router, type RequestHandler } from 'express';
import { bdEmployeesQuerySchema, govHubReportSchema } from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { requireDoor, requireManager, requireMember, requireReader } from './access';
import * as meta from './meta';
import * as door from './door';

/**
 * Business Development API [BD; docs/BD_PLAN.md; DECISIONS §35], mounted at `/api/v1/bd`. Who may call a route is
 * checked before its body or query is read (403 before 400); a record outside the caller's circle answers 404. Nothing
 * here writes another department's record (answer f): targets, tasks, notices and hand-overs go through their owners.
 */
export const bdRouter = Router();
export type Handler = (req: AuthedRequest) => Promise<unknown>;
export const authed: RequestHandler[] = [requireAuth()];
export const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
export const gate =
  (check: (req: AuthedRequest) => unknown): RequestHandler =>
  (req, _res, next) => {
    Promise.resolve()
      .then(() => check(req as AuthedRequest))
      .then(() => next(), next);
  };
export const member = (step: string) => gate((req) => requireMember(req, step));
export const reader = (what: string) => gate((req) => requireReader(req, what));
export const manager = (step: string) => gate((req) => requireManager(req, step));
export const doorGate = (what: string) => gate((req) => requireDoor(req, what));
const r = bdRouter;

r.get('/meta', ...authed, json((req) => meta.bdMeta(req)));
r.get('/people', ...authed, member('اختيار الموظف المسؤول'), json((req) => meta.departmentPeople(req, String(req.query.departmentId ?? ''))));

// ---- The door [BD §1, §1.1, §2; answers b, c, f; plan §11] — one door, BD's reader profile, every read audited ----------
r.get('/departments', ...authed, doorGate('الاطلاع على الإدارات'), json((req) => door.doorDepartments(req)));
r.get('/departments/:code', ...authed, doorGate('الاطلاع على الإدارات'), json((req) => door.doorDepartment(req, req.params.code)));
r.get('/employees', ...authed, doorGate('الاطلاع على الموظفين'), validate(bdEmployeesQuerySchema, 'query'), json((req) => door.doorEmployees(req, req.query as never)));
r.get('/reports', ...authed, doorGate('الاطلاع على التقارير'), json((req) => door.doorReports(req, typeof req.query.department === 'string' && req.query.department ? req.query.department : undefined)));
r.post(
  '/reports/:resource',
  ...authed,
  doorGate('الاطلاع على التقارير'),
  validate(govHubReportSchema),
  asyncHandler(async (req, res) => {
    const out = await door.runDoorReport(req as AuthedRequest, req.params.resource, req.body);
    if (out.kind === 'xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(out.fileName)}`);
      res.send(out.buffer);
    } else if (out.kind === 'pdf') res.type('html').send(out.html);
    else res.json(out.body);
  }),
);
