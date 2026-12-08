import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { govApproveSchema, govNoticeInputSchema, govNoticeListQuerySchema, govReplySchema, govReturnSchema, govTaskInputSchema, govTaskListQuerySchema } from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { requireManager, requireMember, requireReader } from './access';
import * as meta from './meta';
import * as tasks from './tasks.service';
import * as notices from './notices.service';

/**
 * Governance and Oversight API [GOV; docs/GOV_PLAN.md], mounted at `/api/v1/governance`. Who may call a route is
 * checked before its body or query is read (403 before 400); a record outside the caller's circle answers 404.
 * Nothing here writes another department's record (answer b).
 */
export const governanceRouter = Router();
type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
const gate =
  (check: (req: AuthedRequest) => unknown): RequestHandler =>
  (req, _res, next) => {
    Promise.resolve()
      .then(() => check(req as AuthedRequest))
      .then(() => next(), next);
  };
const member = (step: string) => gate((req) => requireMember(req, step));
const reader = (what: string) => gate((req) => requireReader(req, what));
const manager = (step: string) => gate((req) => requireManager(req, step));
const r = governanceRouter;

r.get('/meta', ...authed, json((req) => meta.govMeta(req)));
r.get('/people', ...authed, member('اختيار الموظف المسؤول'), json((req) => meta.departmentPeople(req, String(req.query.departmentId ?? ''))));

// ---- Tasks [GOV §1.8, §1.9, §3] ----------------------------------------------------------------------------------
r.get('/tasks', ...authed, validate(govTaskListQuerySchema, 'query'), json((req) => tasks.listTasks(req, req.query as never)));
r.post('/tasks', ...authed, member('إسناد المهام'), validate(govTaskInputSchema), json((req) => tasks.createTask(req, req.body), 201));
r.get('/tasks/:id', ...authed, json((req) => tasks.getTask(req, req.params.id)));
const assignee = gate((req) => tasks.requireAssignee(req, req.params.id));
r.post('/tasks/:id/start', ...authed, assignee, json((req) => tasks.startTask(req, req.params.id)));
r.post('/tasks/:id/reply', ...authed, assignee, validate(govReplySchema), json((req) => tasks.replyTask(req, req.params.id, req.body)));
const decider = gate((req) => tasks.requireDecider(req, req.params.id, req.params.userId));
r.post('/tasks/:id/assignees/:userId/approve', ...authed, decider, validate(govApproveSchema), json((req) => tasks.approveReply(req, req.params.id, req.params.userId, (req.body as { note?: string }).note)));
r.post('/tasks/:id/assignees/:userId/return', ...authed, decider, validate(govReturnSchema), json((req) => tasks.returnReply(req, req.params.id, req.params.userId, (req.body as { reason: string }).reason)));

// ---- Settings «إعدادات الحوكمة والرقابة» [GOV §1.9; Q27] ----------------------------------------------------------
r.get('/settings', ...authed, reader('إعدادات الحوكمة والرقابة'), json((req) => meta.listGovSettings(req)));
r.put('/settings/:key', ...authed, manager('تعديل إعدادات الحوكمة والرقابة'), validate(z.object({ value: z.unknown() }, { required_error: 'القيمة مطلوبة', invalid_type_error: 'القيمة مطلوبة' })), json((req) => meta.setGovSetting(req, req.params.key, (req.body as { value: unknown }).value)));

// ---- Notices and circulars [GOV §1.7, §4] ------------------------------------------------------------------------
r.get('/notices', ...authed, reader('سجل الإشعارات والتعاميم'), validate(govNoticeListQuerySchema, 'query'), json((req) => notices.listNotices(req, req.query as never)));
r.post('/notices', ...authed, member('إرسال الإشعارات والتعاميم'), validate(govNoticeInputSchema), json((req) => notices.sendNotice(req, req.body), 201));
r.get('/notices/:id', ...authed, reader('سجل الإشعارات والتعاميم'), json((req) => notices.getNotice(req, req.params.id)));
r.get('/my-notices', ...authed, json((req) => notices.listMyNotices(req)));
r.get('/my-notices/:id', ...authed, json((req) => notices.openMyNotice(req, req.params.id)));
