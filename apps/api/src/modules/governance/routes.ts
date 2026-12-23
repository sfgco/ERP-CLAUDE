import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { govAcknowledgeSchema, govActionInputSchema, govActionReplySchema, govApproveSchema, govComplianceQuerySchema, govDashboardQuerySchema, govEmployeesQuerySchema, govHubReportSchema, govLogQuerySchema, govNoteCloseSchema, govNoteInputSchema, govNoteListQuerySchema, govNoticeInputSchema, govNoticeListQuerySchema, govReplySchema, govReturnSchema, govTaskInputSchema, govTaskListQuerySchema, staleQuerySchema, targetChangeSchema, targetInputSchema, targetListQuerySchema } from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { requireManager, requireMember, requireReader } from './access';
import * as meta from './meta';
import * as tasks from './tasks.service';
import * as notices from './notices.service';
import * as notes from './notes.service';
import * as acks from './acknowledgments.service';
import * as targets from './targets.service';
import * as dashboards from './dashboards.service';
import { noStore } from '../../core/http/cache';
import * as hub from './hub.service';
import * as log from './log.service';
import { staleForGovernance } from '../../core/insights/stale';
import { mountApprovedAttachments } from './attachments.routes';
import { GOV_ATTACHMENTS_DESK } from './attachments.service';
import { lettersRouter } from './letters.routes';
import { incomingRouter } from './incoming.routes';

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
// GOV-r د «الخطابات الصادرة» [DECISIONS §34 GOV-r]: its own router (`letters.routes.ts`).
r.use('/letters', lettersRouter);
// NUM2 G9 «الخطابات والمستندات الواردة» [POL-ADM-001 control 8; DECISIONS §47 «الوارد»]: its own router (`incoming.routes.ts`).
r.use('/incoming', incomingRouter);
r.get('/people', ...authed, member('اختيار الموظف المسؤول'), json((req) => meta.departmentPeople(req, String(req.query.departmentId ?? ''))));

// ---- Tasks [GOV §1.8, §1.9, §3] ----------------------------------------------------------------------------------
r.get('/tasks', ...authed, validate(govTaskListQuerySchema, 'query'), json((req) => tasks.listTasks(req, req.query as never)));
r.post('/tasks', ...authed, member('إسناد المهام'), validate(govTaskInputSchema), json((req) => tasks.createTask(req, req.body), 201));
r.get('/tasks/:id', ...authed, json((req) => tasks.getTask(req, req.params.id)));
// R13 «مقروء — تم الاطلاع» [DECISIONS §42 Q45, Q46]: the department's manager, once; the service checks who he is.
r.post('/tasks/:id/acknowledge', ...authed, json((req) => acks.acknowledge(req, 'task', req.params.id)));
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

// ---- Oversight notes and corrective actions [GOV §1.10, §2] ------------------------------------------------------
r.get('/notes', ...authed, validate(govNoteListQuerySchema, 'query'), json((req) => notes.listNotes(req, req.query as never)));
r.post('/notes', ...authed, member('تسجيل الملاحظات الرقابية'), validate(govNoteInputSchema), json((req) => notes.createNote(req, req.body), 201));
r.get('/notes/:id', ...authed, json((req) => notes.getNote(req, req.params.id)));
r.post('/notes/:id/acknowledge', ...authed, validate(govAcknowledgeSchema), json((req) => acks.acknowledge(req, 'note', req.params.id, (req.body as { actionSeq?: number }).actionSeq)));
r.post('/notes/:id/actions', ...authed, member('طلب إجراء تصحيحي'), validate(govActionInputSchema), json((req) => notes.requestAction(req, req.params.id, req.body), 201));
r.post('/notes/:id/close', ...authed, member('إغلاق الملاحظة الرقابية'), validate(govNoteCloseSchema), json((req) => notes.closeNote(req, req.params.id, (req.body as { note?: string }).note)));
const seqOf = (req: AuthedRequest) => Number(req.params.seq);
const responsible = gate((req) => notes.requireResponsible(req, req.params.id, seqOf(req)));
r.post('/notes/:id/actions/:seq/reply', ...authed, responsible, validate(govActionReplySchema), json((req) => notes.replyAction(req, req.params.id, seqOf(req), req.body)));
const actionDecider = gate((req) => notes.requireActionDecider(req, req.params.id, seqOf(req)));
r.post('/notes/:id/actions/:seq/close', ...authed, actionDecider, json((req) => notes.closeAction(req, req.params.id, seqOf(req))));
r.post('/notes/:id/actions/:seq/return', ...authed, actionDecider, validate(govReturnSchema), json((req) => notes.returnAction(req, req.params.id, seqOf(req), (req.body as { reason: string }).reason)));

// ---- Targets [GOV §1.4, §1.5; answer a] ------------------------------------------------------------------------------
const targetsReader = gate((req) => targets.requireTargetsReader(req));
r.get('/targets/meta', ...authed, targetsReader, json((req) => targets.targetsMeta(req)));
r.get('/targets', ...authed, targetsReader, validate(targetListQuerySchema, 'query'), json((req) => targets.listGovTargets(req, req.query as never)));
r.post('/targets', ...authed, member('توزيع المستهدفات'), validate(targetInputSchema), json((req) => targets.createGovTarget(req, req.body), 201));
r.get('/targets/:id', ...authed, targetsReader, json((req) => targets.getGovTarget(req, req.params.id)));
r.post('/targets/:id/versions', ...authed, gate((req) => targets.requireTargetEditor(req, req.params.id)), validate(targetChangeSchema), json((req) => targets.changeGovTarget(req, req.params.id, req.body), 201));

// ---- Dashboards [GOV §1.2, §1.3; plan §9] — Governance and the executive (Q21) ------------------------------------------
r.get('/dashboard', ...authed, noStore, reader('لوحة متابعة الأداء'), validate(govDashboardQuerySchema, 'query'), json((req) => dashboards.performanceDashboard(req, req.query as never)));
r.get('/compliance', ...authed, reader('لوحة الالتزام'), validate(govComplianceQuerySchema, 'query'), json((req) => dashboards.complianceDashboard(req, req.query as never)));

// ---- «الطلبات الواقفة في الإدارات» [INSIGHTS_PLAN §3.5; DECISIONS §45 Q8, Q9] — read-only, Legal left out, counted under the holder
r.get('/stale', ...authed, noStore, reader('الطلبات الواقفة في الإدارات'), validate(staleQuerySchema, 'query'), json((req) => staleForGovernance(req, req.query as never)));

// ---- The read-only hub [GOV §1.1, §2; answer b; plan §10] — one door, personal data left out, every read audited --------
r.get('/departments', ...authed, reader('الاطلاع على الإدارات'), json((req) => hub.hubDepartments(req)));
r.get('/departments/:code', ...authed, reader('الاطلاع على الإدارات'), json((req) => hub.hubDepartment(req, req.params.code)));
r.get('/employees', ...authed, reader('الاطلاع على الموظفين'), validate(govEmployeesQuerySchema, 'query'), json((req) => hub.hubEmployees(req, req.query as never)));
r.get('/reports', ...authed, reader('الاطلاع على التقارير'), json((req) => hub.hubReports(req, typeof req.query.department === 'string' && req.query.department ? req.query.department : undefined)));
r.post(
  '/reports/:resource',
  ...authed,
  reader('الاطلاع على التقارير'),
  validate(govHubReportSchema),
  asyncHandler(async (req, res) => {
    const out = await hub.runHubReport(req as AuthedRequest, req.params.resource, req.body);
    if (out.kind === 'xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(out.fileName)}`);
      res.send(out.buffer);
    } else if (out.kind === 'pdf') res.type('html').send(out.html);
    else res.json(out.body);
  }),
);

// ---- «المرفقات الإدارية المعتمدة» [BD-r د; DECISIONS §35 «BD-r part 2»] — one place with Business Development; every
// employee reads what names their department, Governance's members upload and change it, its manager archives.
mountApprovedAttachments(r, GOV_ATTACHMENTS_DESK);

// ---- «السجل» [GOV §1.11; plan §14] ------------------------------------------------------------------------------------
r.get('/log', ...authed, reader('السجل'), validate(govLogQuerySchema, 'query'), json((req) => log.govLog(req, req.query as never)));
