import { Router, type RequestHandler } from 'express';
import {
  itAssetImportSchema,
  itAssetInputSchema,
  itAssetListQuerySchema,
  itAssetMoveSchema,
  itAssetUpdateSchema,
  itCaseActionSchema,
  itCaseUpdateSchema,
  itMaintenanceInputSchema,
  itRegisterFromReceiptSchema,
  itSubscriptionInputSchema,
  itSupportListQuerySchema,
  itContractInputSchema,
  itContractListQuerySchema,
  itContractMarkSchema,
  itContractRatingSchema,
  itContractRenewSchema,
  itContractUpdateSchema,
  itOutageEndSchema,
  itOutageInputSchema,
  itOutageListQuerySchema,
  itOutageNoteSchema,
  itSystemInputSchema,
  itSystemReleaseSchema,
  itSystemUpdateSchema,
  itDeliverableDecisionSchema,
  itDeliverableInputSchema,
  itDeliverableSubmitSchema,
  itProjectInputSchema,
  itProjectItemCloseSchema,
  itProjectItemInputSchema,
  itProjectListQuerySchema,
  itProjectProgressSchema,
  itProjectStateSchema,
  itProjectTestSchema,
  itProjectUpdateSchema,
  itAccessReviewInputSchema,
  itBackupInputSchema,
  itKpiQuerySchema,
  itSecurityActionSchema,
  itSecurityItemInputSchema,
  itSecurityListQuerySchema,
  setItTargetSchema,
  itId,
  itNeed,
  itReceivedQuerySchema,
  type ItReceivedScope,
} from '@eayni/shared';
import { z } from 'zod';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import * as svc from './service';
import * as assets from './assets.service';
import * as infra from './infra.service';
import * as projects from './projects.service';
import * as security from './security.service';
import * as dash from './dashboard.service';
import { noStore } from '../../core/http/cache';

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
/** Each gate names the list or the step it guards (the owner's walk 2026-12-07, point 2). */
const reader = (area: svc.ItArea = 'support') => gate((req) => svc.requireReader(req, area));
const staff = (area: svc.ItArea = 'support') => gate((req) => svc.requireItStaff(req, area));
const manager = (step?: string) => gate((req) => svc.requireItManager(req, step));
/** A required text of an inline schema, with its Arabic words for a missing value too (point 1). */
const reasonOf = (message: string, max: number) => z.string(itNeed(message)).trim().min(3, message).max(max, `السبب لا يتجاوز ${max} حرف`);
const r = itRouter;

// ---- it1: meta, «طلبات الدعم الفني» and «إعدادات التقنية» [IT §7.1; plan §6.1, §6.10] ---------------------------
r.get('/meta', ...authed, json((req) => svc.itMeta(req)));
r.get('/support', ...authed, reader(), validate(itSupportListQuerySchema, 'query'), json((req) => svc.listSupport(req, req.query as never)));
r.get('/support/:type/:id', ...authed, json((req) => svc.getSupport(req, req.params.type, req.params.id)));
r.patch('/support/:type/:id', ...authed, staff(), validate(itCaseUpdateSchema), json((req) => svc.updateSupport(req, req.params.type, req.params.id, req.body)));
r.post('/support/:type/:id/actions', ...authed, staff(), validate(itCaseActionSchema), json((req) => svc.actOnSupport(req, req.params.type, req.params.id, req.body)));
r.get('/settings', ...authed, json((req) => svc.listItSettings(req)));
r.put('/settings/:key', ...authed, manager(), validate(z.object({ value: z.unknown().optional() }).strict()), json((req) => svc.setItSetting(req, req.params.key, req.body.value)));

// ---- it2: «الأجهزة والأصول التقنية» and «الاشتراكات» [IT §7.3, closing note; plan §6] --------------------------------
// The fixed paths come before `/assets/:id`.
r.get('/assets/meta', ...authed, reader('assets'), json((req) => assets.assetsMeta(req)));
r.get('/assets/received', ...authed, reader('received'), validate(itReceivedQuerySchema, 'query'), json((req) => assets.receivedQueue(req, (req.query as { scope: ItReceivedScope }).scope)));
r.post('/assets/received', ...authed, staff('received'), validate(itRegisterFromReceiptSchema), json((req) => assets.registerFromReceipt(req, req.body), 201));
r.post(
  '/assets/received/skip',
  ...authed,
  staff('received'),
  validate(z.object({ orderId: itId('أمر الشراء مطلوب'), lineId: itId('بند الأمر مطلوب'), reason: reasonOf('اذكر لماذا ليس جهازاً تقنياً', 300) }).strict()),
  json((req) => assets.skipReceived(req, req.body)),
);
r.post('/assets/import', ...authed, manager('استيراد الأجهزة'), validate(itAssetImportSchema), json((req) => assets.importAssets(req, req.body), 201));
r.get('/assets/employees', ...authed, staff('assets'), validate(z.object({ q: z.string().trim().max(100, 'البحث لا يتجاوز 100 حرف').default('') }), 'query'), json((req) => assets.employeesForHandover(req, String(req.query.q ?? ''))));
r.get('/assets', ...authed, reader('assets'), validate(itAssetListQuerySchema, 'query'), json((req) => assets.listAssets(req, req.query as never)));
r.post('/assets', ...authed, staff('assets'), validate(itAssetInputSchema), json((req) => assets.createAsset(req, req.body), 201));
r.get('/assets/:id', ...authed, reader('assets'), json((req) => assets.getAsset(req, req.params.id)));
r.patch('/assets/:id', ...authed, staff('assets'), validate(itAssetUpdateSchema), json((req) => assets.updateAsset(req, req.params.id, req.body)));
r.post('/assets/:id/moves', ...authed, staff('assets'), validate(itAssetMoveSchema), json((req) => assets.moveAsset(req, req.params.id, req.body)));
r.post('/assets/:id/retire', ...authed, manager('استبعاد الأجهزة'), validate(z.object({ reason: reasonOf('اذكر سبب الاستبعاد', 500) }).strict()), json((req) => assets.moveAsset(req, req.params.id, { kind: 'retire', reason: req.body.reason })));
r.post('/assets/:id/maintenance', ...authed, staff('assets'), validate(itMaintenanceInputSchema), json((req) => assets.addMaintenance(req, req.params.id, req.body), 201));
r.get('/subscriptions', ...authed, reader('subscriptions'), json((req) => assets.listSubscriptions(req)));
r.post('/subscriptions', ...authed, staff('subscriptions'), validate(itSubscriptionInputSchema), json((req) => assets.createSubscription(req, req.body), 201));
r.put('/subscriptions/:id', ...authed, staff('subscriptions'), validate(itSubscriptionInputSchema), json((req) => assets.updateSubscription(req, req.params.id, req.body)));

// ---- it3: «الموردون والعقود التقنية», «الأنظمة والمنصات», «الأعطال والانقطاعات», «الشبكات والبنية التحتية» [IT §7.4–§7.6] ----
const contractManager = gate((req) => infra.requireContractManager(req));
const infraStaff = gate((req) => infra.requireInfraStaff(req));
r.get('/contracts/meta', ...authed, reader('contracts'), json((req) => infra.contractsMeta(req)));
r.get('/contracts', ...authed, reader('contracts'), validate(itContractListQuerySchema, 'query'), json((req) => infra.listContracts(req, req.query as never)));
r.post('/contracts', ...authed, contractManager, validate(itContractInputSchema), json((req) => infra.createContract(req, req.body), 201));
r.get('/contracts/:id', ...authed, reader('contracts'), json((req) => infra.getContract(req, req.params.id)));
r.patch('/contracts/:id', ...authed, contractManager, validate(itContractUpdateSchema), json((req) => infra.updateContract(req, req.params.id, req.body)));
r.post('/contracts/:id/mark', ...authed, contractManager, validate(itContractMarkSchema), json((req) => infra.markContract(req, req.params.id, req.body)));
r.post('/contracts/:id/renew', ...authed, contractManager, validate(itContractRenewSchema), json((req) => infra.renewContract(req, req.params.id, req.body), 201));
r.post('/contracts/:id/ratings', ...authed, contractManager, validate(itContractRatingSchema), json((req) => infra.rateContract(req, req.params.id, req.body), 201));
r.get(
  '/systems',
  ...authed,
  reader('systems'),
  validate(z.object({ kindCode: z.string().trim().max(40).optional(), branchId: z.string().regex(/^[0-9a-f]{24}$/i).optional(), state: z.enum(['up', 'down']).optional() }), 'query'),
  json((req) => infra.listSystems(req, req.query as never)),
);
r.post('/systems', ...authed, infraStaff, validate(itSystemInputSchema), json((req) => infra.createSystem(req, req.body), 201));
r.get('/systems/:id', ...authed, reader('systems'), json((req) => infra.getSystem(req, req.params.id)));
r.patch('/systems/:id', ...authed, infraStaff, validate(itSystemUpdateSchema), json((req) => infra.updateSystem(req, req.params.id, req.body)));
r.post('/systems/:id/releases', ...authed, infraStaff, validate(itSystemReleaseSchema), json((req) => infra.addRelease(req, req.params.id, req.body), 201));
r.get('/outages', ...authed, reader('outages'), validate(itOutageListQuerySchema, 'query'), json((req) => infra.listOutages(req, req.query as never)));
r.post('/outages', ...authed, infraStaff, validate(itOutageInputSchema), json((req) => infra.createOutage(req, req.body), 201));
r.get('/outages/:id', ...authed, reader('outages'), json((req) => infra.getOutage(req, req.params.id)));
r.post('/outages/:id/notes', ...authed, infraStaff, validate(itOutageNoteSchema), json((req) => infra.noteOutage(req, req.params.id, req.body)));
r.post('/outages/:id/end', ...authed, infraStaff, validate(itOutageEndSchema), json((req) => infra.endOutage(req, req.params.id, req.body)));
r.get('/infrastructure', ...authed, reader('infrastructure'), json((req) => infra.infrastructure(req)));

// ---- it4: «إدارة المشاريع» [IT §7.2; DECISIONS §32 Q7–Q10] --------------------------------------------------------
/** 403 before 400 where the right depends on the record: the project is loaded and its manager checked first. */
const gateAsync = (check: (req: AuthedRequest) => Promise<unknown>): RequestHandler => (req, _res, next) => {
  check(req as AuthedRequest).then(() => next(), next);
};
const projectCreator = gate((req) => projects.requireProjectCreator(req));
const projectWriter = gateAsync((req) => projects.requireProjectWriter(req, req.params.id));
const deliverableApprover = gate((req) => projects.requireDeliverableApprover(req));
r.get('/projects/meta', ...authed, reader('projects'), json((req) => projects.projectsMeta(req)));
r.get('/projects', ...authed, reader('projects'), validate(itProjectListQuerySchema, 'query'), json((req) => projects.listProjects(req, req.query as never)));
r.post('/projects', ...authed, projectCreator, validate(itProjectInputSchema), json((req) => projects.createProject(req, req.body), 201));
r.get('/projects/:id', ...authed, reader('projects'), json((req) => projects.getProject(req, req.params.id)));
r.patch('/projects/:id', ...authed, projectWriter, validate(itProjectUpdateSchema), json((req) => projects.updateProject(req, req.params.id, req.body)));
r.post('/projects/:id/state', ...authed, projectWriter, validate(itProjectStateSchema), json((req) => projects.setProjectState(req, req.params.id, req.body)));
r.post('/projects/:id/progress', ...authed, projectWriter, validate(itProjectProgressSchema), json((req) => projects.setProjectProgress(req, req.params.id, req.body)));
r.post('/projects/:id/items', ...authed, projectWriter, validate(itProjectItemInputSchema), json((req) => projects.addProjectItem(req, req.params.id, req.body), 201));
r.post('/projects/:id/items/:itemId/close', ...authed, projectWriter, validate(itProjectItemCloseSchema), json((req) => projects.closeProjectItem(req, req.params.id, req.params.itemId, req.body)));
r.post('/projects/:id/tests', ...authed, projectWriter, validate(itProjectTestSchema), json((req) => projects.addProjectTest(req, req.params.id, req.body), 201));
r.post('/projects/:id/deliverables', ...authed, projectWriter, validate(itDeliverableInputSchema), json((req) => projects.addDeliverable(req, req.params.id, req.body), 201));
r.post('/projects/:id/deliverables/:deliverableId/submit', ...authed, projectWriter, validate(itDeliverableSubmitSchema), json((req) => projects.submitDeliverable(req, req.params.id, req.params.deliverableId, req.body)));
r.post('/projects/:id/deliverables/:deliverableId/decide', ...authed, deliverableApprover, validate(itDeliverableDecisionSchema), json((req) => projects.decideDeliverable(req, req.params.id, req.params.deliverableId, req.body)));

// ---- it5: «الأمن والصلاحيات»، لوحة التحكم، المؤشرات [IT §7.5, §7.1, §7.2, §7.4; DECISIONS §32 Q25–Q30] ----------------
const secReader = gate((req) => security.requireSecurityReader(req));
const secWriter = gate((req) => security.requireSecurityWriter(req));
const accountFacts = gate((req) => security.requireAccountFacts(req));
const reviewer = gate((req) => security.requireReviewer(req));
r.get('/dashboard', ...authed, noStore, json((req) => dash.dashboard(req)));
r.get('/kpi', ...authed, noStore, validate(itKpiQuerySchema, 'query'), json((req) => dash.kpiCards(req, (req.query as { period?: string }).period)));
r.get('/targets', ...authed, json((req) => dash.listTargets(req)));
r.post('/targets', ...authed, gate((req) => dash.assertTargetSetter(req)), validate(setItTargetSchema), json((req) => dash.setTarget(req, req.body), 201));
r.get('/security/meta', ...authed, secReader, json((req) => security.securityMeta(req)));
r.get('/security/facts', ...authed, accountFacts, json((req) => security.securityFacts(req)));
r.get('/security/items', ...authed, secReader, validate(itSecurityListQuerySchema, 'query'), json((req) => security.listSecurityItems(req, req.query as never)));
r.post('/security/items', ...authed, secWriter, validate(itSecurityItemInputSchema), json((req) => security.createSecurityItem(req, req.body), 201));
r.get('/security/items/:id', ...authed, secReader, json((req) => security.getSecurityItem(req, req.params.id)));
r.post('/security/items/:id/actions', ...authed, secWriter, validate(itSecurityActionSchema), json((req) => security.actOnSecurityItem(req, req.params.id, req.body)));
r.get('/security/backups', ...authed, secReader, json((req) => security.listBackups(req, req.query as { systemId?: string })));
r.post('/security/backups', ...authed, secWriter, validate(itBackupInputSchema), json((req) => security.addBackup(req, req.body), 201));
r.get('/security/reviews', ...authed, accountFacts, json((req) => security.listAccessReviews(req)));
r.post('/security/reviews', ...authed, reviewer, validate(itAccessReviewInputSchema), json((req) => security.addAccessReview(req, req.body), 201));
