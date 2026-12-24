import { Router, type RequestHandler } from 'express';
import {
  bdActionSchema,
  bdAlertsQuerySchema,
  bdArchiveFilesQuerySchema,
  bdKpiQuerySchema,
  bdLogQuerySchema,
  bdSavingDecisionSchema,
  bdSavingsQuerySchema,
  bdDocumentInputSchema,
  bdDocumentVersionSchema,
  bdGrowthInputSchema,
  bdSamePartyQuerySchema,
  bdActivityInputSchema,
  bdActivityStateSchema,
  bdAnalysisQuerySchema,
  bdImprovementInputSchema,
  bdPlanInputSchema,
  bdRecommendationInputSchema,
  bdRegisterQuerySchema,
  bdRiskInputSchema,
  bdEmployeesQuerySchema,
  bdNoteSchema,
  bdObstacleSchema,
  bdProgressSchema,
  bdProjectInputSchema,
  bdProjectListQuerySchema,
  bdProjectUpdateSchema,
  bdResolveSchema,
  bdTaskInputSchema,
  bdTaskListQuerySchema,
  govDashboardQuerySchema,
  govHubReportSchema,
  govNoticeInputSchema,
  govNoticeListQuerySchema,
  targetChangeSchema,
  targetInputSchema,
  targetListQuerySchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { requireDoor, requireManager, requireMember, requireReader } from './access';
import * as meta from './meta';
import * as door from './door';
import * as targets from './targets';
import * as dashboard from './dashboard';
import * as projects from './projects.service';
import * as tasks from './tasks.service';
import * as notices from './notices';
import * as registers from './registers';
import * as plans from './plans';
import { B4_KINDS } from './kinds';
import * as growth from './growth';
import * as alerts from './alerts';
import * as kpi from './kpi';
import * as log from './log';
import * as savings from './savings';
import * as settings from './settings';
import { z } from 'zod';
import type { ZodTypeAny } from 'zod';
import { noStore } from '../../core/http/cache';
import { mountApprovedAttachments } from '../governance/attachments.routes';
import { BD_ATTACHMENTS_DESK } from './attachments';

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

// ---- «المستهدفات» [BD §3, §1.3; answers a, e; port P1] — the one store, written through the same core service ------------
const targetsReader = gate((req) => targets.requireBdTargetsReader(req));
r.get('/targets/meta', ...authed, targetsReader, json((req) => targets.bdTargetsMeta(req)));
r.get('/targets', ...authed, targetsReader, validate(targetListQuerySchema, 'query'), json((req) => targets.listBdTargets(req, req.query as never)));
r.post('/targets', ...authed, member('المستهدفات'), validate(targetInputSchema), json((req) => targets.createBdTarget(req, req.body), 201));
r.get('/targets/:id', ...authed, targetsReader, json((req) => targets.getBdTarget(req, req.params.id)));
r.post('/targets/:id/versions', ...authed, gate((req) => targets.requireBdTargetEditor(req, req.params.id)), validate(targetChangeSchema), json((req) => targets.changeBdTarget(req, req.params.id, req.body), 201));

// ---- «لوحة الأداء» and «التحليل والتقارير» [BD §1.2, §1.7; plan §12] — BD and the executive ------------------------------
r.get('/dashboard', ...authed, noStore, reader('لوحة الأداء'), validate(govDashboardQuerySchema, 'query'), json((req) => dashboard.bdDashboard(req, req.query as never)));
r.get('/analysis', ...authed, reader('التحليل والتقارير'), validate(bdAnalysisQuerySchema, 'query'), json((req) => dashboard.bdAnalysis(req, req.query as never)));

// ---- «المشاريع التطويرية» [BD §4, §1.4; Q13–Q17; ports P6, P7] ------------------------------------------------------------
r.get('/projects', ...authed, validate(bdProjectListQuerySchema, 'query'), json((req) => projects.listProjects(req, req.query as never)));
r.post('/projects', ...authed, member('إنشاء مشروع تطويري'), validate(bdProjectInputSchema), json((req) => projects.createProject(req, req.body), 201));
r.get('/projects/:id', ...authed, json((req) => projects.getProject(req, req.params.id)));
r.patch('/projects/:id', ...authed, member('تعديل المشروع التطويري'), validate(bdProjectUpdateSchema), json((req) => projects.updateProject(req, req.params.id, req.body)));
const worker = gate((req) => projects.requireProjectWorker(req, req.params.id));
r.post('/projects/:id/start', ...authed, worker, json((req) => projects.startProject(req, req.params.id)));
r.post('/projects/:id/obstacles', ...authed, worker, validate(bdObstacleSchema), json((req) => projects.addObstacle(req, req.params.id, req.body), 201));
r.post('/projects/:id/obstacles/:seq/resolve', ...authed, worker, validate(bdResolveSchema), json((req) => projects.resolveObstacle(req, req.params.id, Number(req.params.seq), (req.body as { resolution: string }).resolution)));
r.post('/projects/:id/progress', ...authed, member('تحديث نسبة الإنجاز'), validate(bdProgressSchema), json((req) => projects.setManualProgress(req, req.params.id, req.body)));
r.post('/projects/:id/complete', ...authed, manager('اعتماد اكتمال المشروع'), validate(bdNoteSchema), json((req) => projects.completeProject(req, req.params.id, (req.body as { note?: string }).note)));
r.post('/projects/:id/tasks', ...authed, member('إضافة مرحلة للمشروع'), validate(bdTaskInputSchema.omit({ departmentId: true, sourceType: true, sourceId: true })), json((req) => projects.addStageTask(req, req.params.id, req.body), 201));

// ---- «إدارة المهام» [BD §1.4, §1.7; Q17, Q18] — the platform's one tasks store ----------------------------------------------
r.get('/tasks', ...authed, reader('إدارة المهام'), validate(bdTaskListQuerySchema, 'query'), json((req) => tasks.listBdTasks(req, req.query as never)));
r.post('/tasks', ...authed, member('إسناد المهام'), validate(bdTaskInputSchema), json((req) => tasks.createBdTask(req, req.body), 201));

// ---- «الإشعارات — التواصل مع الإدارات» [BD §1.7; Q19; port P5] — Governance's notice machinery, BD as the sender --------------
r.get('/notices', ...authed, reader('سجل الإشعارات'), validate(govNoticeListQuerySchema, 'query'), json((req) => notices.listBdNotices(req, req.query as never)));
r.post('/notices', ...authed, member('إرسال الإشعارات'), validate(govNoticeInputSchema), json((req) => notices.sendBdNotice(req, req.body), 201));
r.get('/notices/:id', ...authed, reader('سجل الإشعارات'), json((req) => notices.getBdNotice(req, req.params.id)));
r.get('/my-notices', ...authed, json((req) => notices.listMyBdNotices(req)));
r.get('/my-notices/:id', ...authed, json((req) => notices.openMyBdNotice(req, req.params.id)));

// ---- BD's registers [BD §1.4, §1.7; Q20–Q25]: plans, development opportunities, risks and challenges, recommendations ------
/** One register mounted at `/<name>`: list, register, read, act — who may act is checked before the body (403 before 400). */
export function mountRegister(name: string, kind: registers.RegisterKind, input: ZodTypeAny) {
  r.get(`/${name}`, ...authed, validate(bdRegisterQuerySchema, 'query'), json((req) => registers.listRecords(kind, req, req.query as never)));
  r.post(`/${name}`, ...authed, member(`تسجيل ${kind.nameAr}`), validate(input), json((req) => registers.createRecord(kind, req, req.body), 201));
  r.get(`/${name}/:id`, ...authed, json((req) => registers.getRecord(kind, req, req.params.id)));
  r.post(`/${name}/:id/actions/:action`, ...authed, gate((req) => registers.requireAction(kind, req, req.params.id, req.params.action)), validate(bdActionSchema), json((req) => registers.runAction(kind, req, req.params.id, req.params.action, req.body)));
}
mountRegister('plans', B4_KINDS.plans, bdPlanInputSchema);
mountRegister('improvements', B4_KINDS.improvements, bdImprovementInputSchema);
mountRegister('risks', B4_KINDS.risks, bdRiskInputSchema);
mountRegister('recommendations', B4_KINDS.recommendations, bdRecommendationInputSchema);
r.post('/plans/:id/activities', ...authed, member('إعداد الخطط التشغيلية'), validate(bdActivityInputSchema), json((req) => plans.addActivity(req, req.params.id, req.body), 201));
r.post('/plans/:id/activities/:seq/state', ...authed, gate((req) => plans.requireActivityWorker(req, req.params.id, Number(req.params.seq))), validate(bdActivityStateSchema), json((req) => plans.setActivityState(req, req.params.id, Number(req.params.seq), req.body)));

// ---- b5 [BD §1.7; Q22, Q26]: growth opportunities handed to their owners (P8), the archive with versions ------------------
r.get('/growth/handover-options', ...authed, json((req) => growth.handoverOptions(req)));
// Owner's walk 2026-12-09, point 4: the entity's other live opportunities — a warning on the form, never a refusal.
r.get('/growth/same-party', ...authed, member('التحقق من فرص الجهة'), validate(bdSamePartyQuerySchema, 'query'), json((req) => growth.samePartyCheck(req, String((req.query as { partyName?: string }).partyName ?? ''))));
mountRegister('growth', growth.GROWTH, bdGrowthInputSchema);
r.get('/archive/files', ...authed, validate(bdArchiveFilesQuerySchema, 'query'), json((req) => growth.archiveFiles(req, req.query as never)));
mountRegister('archive', growth.DOCUMENT, bdDocumentInputSchema);
r.post('/archive/:id/versions', ...authed, member('إضافة نسخة إلى الأرشيف'), validate(bdDocumentVersionSchema), json((req) => growth.addVersion(req, req.params.id, req.body), 201));

// ---- «المرفقات الإدارية المعتمدة» [BD-r د; DECISIONS §35 «BD-r part 2»] — Governance's one store with BD as the desk;
// BD's page is for BD and the executive (every other employee reads through Governance's door).
mountApprovedAttachments(r, BD_ATTACHMENTS_DESK, reader('المرفقات الإدارية المعتمدة'));

// ---- b6 [BD §1.6, §5, §6; Q27–Q36, Q38; port P9]: KPIs, smart alerts, Finance's saving confirmation, the log, settings ------
r.get('/kpi', ...authed, noStore, reader('مؤشرات الأداء'), validate(bdKpiQuerySchema, 'query'), json((req) => kpi.bdKpis(req, req.query as never)));
r.get('/alerts', ...authed, reader('التنبيهات الذكية'), validate(bdAlertsQuerySchema, 'query'), json((req) => alerts.listBdAlerts(req, req.query as never)));
r.get('/log', ...authed, reader('سجل تطوير الأعمال'), validate(bdLogQuerySchema, 'query'), json((req) => log.bdLog(req, req.query as never)));
r.get('/savings', ...authed, validate(bdSavingsQuerySchema, 'query'), json((req) => savings.listSavings(req, req.query as never)));
r.post('/savings/:id/decision', ...authed, gate((req) => savings.requireFinance(req)), validate(bdSavingDecisionSchema), json((req) => savings.decideSaving(req, req.params.id, req.body)));
r.get('/settings', ...authed, reader('إعدادات تطوير الأعمال'), json((req) => settings.listBdSettings(req)));
r.put('/settings/:key', ...authed, manager('تعديل إعدادات تطوير الأعمال'), validate(z.object({ value: z.unknown().optional() })), json((req) => settings.setBdSetting(req, req.params.key, (req.body as { value: unknown }).value)));
