import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  MKT_DOCUMENT_TYPES,
  createMktCampaignSchema,
  createMktContentSchema,
  createMktMetricSchema,
  createMktPlanSchema,
  createMktProjectSchema,
  completeMktConnectionSchema,
  scheduleMktContentSchema,
  startMktConnectionSchema,
  createMktAssetSchema,
  createMktTrackingSchema,
  importMktTrackingResultsSchema,
  listMktAssetsQuerySchema,
  listMktLeadsQuerySchema,
  listMktCampaignFilesQuerySchema,
  createMktCampaignFileSchema,
  addMktCampaignFileVersionSchema,
  listMktTeamFilesQuerySchema,
  createMktTeamFileSchema,
  addMktTeamFileVersionSchema,
  mktContentAnalysisQuerySchema,
  mktContentDecisionSchema,
  mktTrackingResultSchema,
  referMktLeadSchema,
  createMktExpenseSchema,
  createMktTicketSchema,
  listMktExpensesQuerySchema,
  listMktTicketsQuerySchema,
  mktExpenseActionSchema,
  mktExpenseReportQuerySchema,
  mktTicketActionSchema,
  mktTicketQuoteSchema,
  mktTicketReceiptSchema,
  updateMktExpenseSchema,
  updateMktTicketSchema,
  importMktActualsSchema,
  listMktCampaignsQuerySchema,
  listMktContentQuerySchema,
  listMktPlansQuerySchema,
  listMktProjectsQuerySchema,
  listMktTargetsQuerySchema,
  mktAnalysisFormSchema,
  mktAnalysisNoteSchema,
  mktAnalysisQuerySchema,
  mktCampaignReportSchema,
  mktCampaignStateSchema,
  mktContractSchema,
  mktDashboardQuerySchema,
  mktPlanDecisionSchema,
  mktPlanItemStatusSchema,
  mktPlatformAccountSchema,
  mktProjectStateSchema,
  objectIdSchema,
  publishMktContentSchema,
  recordMktActualSchema,
  setMktTargetSchema,
  strictDateSchema,
  updateMktCampaignSchema,
  updateMktMetricSchema,
  updateMktPlanSchema,
  updateMktProjectSchema,
  withdrawMktTargetSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import type { Action } from '@eayni/shared';
import * as svc from './service';
import * as plans from './plans.service';
import * as analysis from './analysis.service';
import * as requests from './requests.service';
import * as growth from './growth.service';
import * as social from './social.service';
import * as campaignFiles from './campaignFiles.service';
import * as teamFiles from './teamFiles.service';
import * as projectFolders from './projectFolders.service';
import { MARKETING_REPORT_RESOURCES } from './reports';
import { noStore } from '../../core/http/cache';

/**
 * Marketing API [MKT] — slice M1, mounted at `/api/v1/marketing`. `authorize` checks that the caller holds the
 * resource × action at all; the services narrow it to the project (owner, member, department) — golden rule 1.
 */
export const marketingRouter = Router();

type Handler = (req: AuthedRequest) => Promise<unknown>;
const guard = (resource: string, action: Action): RequestHandler[] => [
  requireAuth(),
  authorize(resource, action),
];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
/** A check run before `validate`, so a caller without the right is told so (403) whatever he sent (QA API-2). */
const gate =
  (check: (req: AuthedRequest) => unknown): RequestHandler =>
  (req, _res, next) => {
    Promise.resolve()
      .then(() => check(req as AuthedRequest))
      .then(() => next(), next);
  };
const r = marketingRouter;

// ---- Landing, meta, lists ----------------------------------------------------------------------
r.get(
  '/home',
  ...guard('marketing.projects', 'view'),
  json((req) => svc.marketingHome(req)),
);
r.get(
  '/meta',
  ...guard('marketing.projects', 'view'),
  json((req) => svc.marketingMeta(req)),
);
r.put(
  '/lists/:key',
  ...guard('marketing.lists', 'edit'),
  validate(z.object({ values: z.array(z.string().trim().min(1).max(80)).max(40) }).strict()),
  json((req) => svc.setMarketingList(req, req.params.key, req.body.values)),
);

// ---- Projects [MKT §7] --------------------------------------------------------------------------
r.get(
  '/projects',
  ...guard('marketing.projects', 'view'),
  validate(listMktProjectsQuerySchema, 'query'),
  json((req) => svc.listProjects(req, req.query as never)),
);
r.post(
  '/projects',
  ...guard('marketing.projects', 'create'),
  validate(createMktProjectSchema),
  json((req) => svc.createProject(req, req.body), 201),
);
r.get(
  '/projects/:id',
  ...guard('marketing.projects', 'view'),
  json((req) => svc.getProject(req, req.params.id)),
);
r.patch(
  '/projects/:id',
  ...guard('marketing.projects.file', 'edit'),
  validate(updateMktProjectSchema),
  json((req) => svc.updateProject(req, req.params.id, req.body)),
);
r.post(
  '/projects/:id/state',
  ...guard('marketing.projects', 'edit'),
  validate(mktProjectStateSchema),
  json((req) => svc.setProjectState(req, req.params.id, req.body)),
);
r.delete(
  '/projects/:id',
  ...guard('marketing.projects', 'delete'),
  json(async (req) => void (await svc.deleteProject(req, req.params.id))),
);
r.get(
  '/projects/:id/history',
  ...guard('marketing.projects.file', 'view'),
  json((req) => svc.projectHistory(req, req.params.id)),
);

// Documents of the project file [MKT §6.2–6.5, §7.1]
r.get(
  '/projects/:id/documents',
  ...guard('marketing.projects.file', 'view'),
  json((req) => svc.listProjectDocuments(req, req.params.id, req.query.includeOld === 'true')),
);
r.post(
  '/projects/:id/documents',
  ...guard('marketing.projects.file', 'edit'),
  validate(
    z
      .object({
        type: z.enum(MKT_DOCUMENT_TYPES),
        titleAr: z.string().trim().min(2).max(200),
        attachmentId: objectIdSchema,
        issueDate: strictDateSchema.optional(),
        expiryDate: strictDateSchema.nullable().optional(),
      })
      .strict(),
  ),
  json((req) => svc.addProjectDocument(req, req.params.id, req.body), 201),
);
r.delete(
  '/projects/:id/documents/:documentId',
  ...guard('marketing.projects', 'edit'),
  json(async (req) => void (await svc.deleteProjectDocument(req, req.params.id, req.params.documentId))),
);
// MKT-r2 (c): «مرفقات المشروع» as five folders over the fields above; every download through its own logged door.
r.get(
  '/projects/:id/folders',
  ...guard('marketing.projects.file', 'view'),
  json((req) => projectFolders.projectFolders(req, req.params.id)),
);
r.get(
  '/projects/:id/folders/files/:attachmentId/url',
  ...guard('marketing.projects.file', 'view'),
  noStore,
  json((req) => projectFolders.projectFileUrl(req, req.params.id, req.params.attachmentId)),
);

// Platform accounts — no password is accepted or stored [MKT §7.1, §15.11; DECISIONS §25 Q1]
r.get(
  '/projects/:id/accounts',
  ...guard('marketing.accounts', 'view'),
  json((req) => svc.listAccounts(req, req.params.id)),
);
r.post(
  '/projects/:id/accounts',
  ...guard('marketing.accounts', 'create'),
  validate(mktPlatformAccountSchema),
  json((req) => svc.saveAccount(req, req.params.id, req.body), 201),
);
r.put(
  '/projects/:id/accounts/:accountId',
  ...guard('marketing.accounts', 'edit'),
  validate(mktPlatformAccountSchema),
  json((req) => svc.saveAccount(req, req.params.id, req.body, req.params.accountId)),
);
r.delete(
  '/projects/:id/accounts/:accountId',
  ...guard('marketing.accounts', 'delete'),
  json(async (req) => void (await svc.deleteAccount(req, req.params.id, req.params.accountId))),
);

// Collaboration contracts [MKT §6.3, §7.1]
r.get(
  '/projects/:id/contracts',
  ...guard('marketing.contracts', 'view'),
  json((req) => svc.listContracts(req, req.params.id)),
);
r.post(
  '/projects/:id/contracts',
  ...guard('marketing.contracts', 'create'),
  validate(mktContractSchema),
  json((req) => svc.addContract(req, req.params.id, req.body), 201),
);
r.delete(
  '/projects/:id/contracts/:contractId',
  ...guard('marketing.contracts', 'delete'),
  json(async (req) => void (await svc.deleteContract(req, req.params.id, req.params.contractId))),
);

// «التقارير والتحليل» of a project [MKT §12]
r.get(
  '/projects/:id/analysis',
  ...guard('marketing.analysis', 'view'),
  validate(mktAnalysisQuerySchema, 'query'),
  json((req) => analysis.projectAnalysis(req, req.params.id, req.query as never)),
);
r.put(
  '/projects/:id/analysis/form',
  ...guard('marketing.analysis', 'edit'),
  validate(mktAnalysisFormSchema),
  json((req) => analysis.saveAnalysisForm(req, req.params.id, req.body.metricCodes)),
);
r.post(
  '/projects/:id/analysis/notes',
  ...guard('marketing.analysis', 'create'),
  validate(mktAnalysisNoteSchema),
  json((req) => analysis.saveAnalysisNote(req, req.params.id, req.body), 201),
);
r.get(
  '/projects/:id/analysis/entries',
  ...guard('marketing.analysis', 'view'),
  validate(
    z.object({
      period: z.string().regex(/^\d{4}-\d{2}$/),
      metricCode: z.string().min(1),
      campaignId: objectIdSchema.optional(),
      platform: z.string().optional(),
    }),
    'query',
  ),
  json((req) => analysis.actualEntries(req, req.params.id, req.query as never)),
);

// ---- Campaigns [MKT §2.3, §2.6] ------------------------------------------------------------------
r.get(
  '/campaigns',
  ...guard('marketing.campaigns', 'view'),
  validate(listMktCampaignsQuerySchema, 'query'),
  json((req) => svc.listCampaigns(req, req.query as never)),
);
r.post(
  '/campaigns',
  ...guard('marketing.campaigns', 'create'),
  validate(createMktCampaignSchema),
  json((req) => svc.createCampaign(req, req.body), 201),
);
r.get(
  '/campaigns/:id',
  ...guard('marketing.campaigns', 'view'),
  json((req) => svc.getCampaign(req, req.params.id)),
);
r.patch(
  '/campaigns/:id',
  ...guard('marketing.campaigns', 'edit'),
  validate(updateMktCampaignSchema),
  json((req) => svc.updateCampaign(req, req.params.id, req.body)),
);
r.post(
  '/campaigns/:id/state',
  ...guard('marketing.campaigns', 'edit'),
  validate(mktCampaignStateSchema),
  json((req) => svc.setCampaignState(req, req.params.id, req.body)),
);
r.post(
  '/campaigns/:id/report',
  ...guard('marketing.campaigns', 'edit'),
  validate(mktCampaignReportSchema),
  json((req) => svc.submitCampaignReport(req, req.params.id, req.body)),
);

// ---- Plans [MKT §2.1, §6.5–6.6] -------------------------------------------------------------------
r.get(
  '/plans',
  ...guard('marketing.plans', 'view'),
  validate(listMktPlansQuerySchema, 'query'),
  json((req) => plans.listPlans(req, req.query as never)),
);
r.post(
  '/plans',
  ...guard('marketing.plans', 'create'),
  validate(createMktPlanSchema),
  json((req) => plans.createPlan(req, req.body), 201),
);
r.get(
  '/plans/:id',
  ...guard('marketing.plans', 'view'),
  json((req) => plans.getPlan(req, req.params.id)),
);
r.patch(
  '/plans/:id',
  ...guard('marketing.plans', 'edit'),
  validate(updateMktPlanSchema),
  json((req) => plans.updatePlan(req, req.params.id, req.body)),
);
r.post(
  '/plans/:id/submit',
  ...guard('marketing.plans', 'edit'),
  json((req) => plans.transitionPlan(req, req.params.id, 'submit')),
);
r.post(
  '/plans/:id/decision',
  ...guard('marketing.plans', 'approve'),
  validate(mktPlanDecisionSchema),
  json((req) =>
    plans.transitionPlan(req, req.params.id, req.body.approve ? 'approve' : 'return', req.body.reason),
  ),
);
r.post(
  '/plans/:id/versions',
  ...guard('marketing.plans', 'edit'),
  json((req) => plans.newPlanVersion(req, req.params.id), 201),
);
r.post(
  '/plans/:id/items/:itemId/status',
  ...guard('marketing.plans', 'view'),
  validate(mktPlanItemStatusSchema),
  json((req) => plans.setPlanItemStatus(req, req.params.id, req.params.itemId, req.body)),
);

// ---- Content items [MKT §4 ملاحظة تقنية] -------------------------------------------------------------
r.get(
  '/content',
  ...guard('marketing.content', 'view'),
  validate(listMktContentQuerySchema, 'query'),
  json((req) => plans.listContent(req, req.query as never)),
);
r.post(
  '/content',
  ...guard('marketing.content', 'create'),
  validate(createMktContentSchema),
  json((req) => plans.createContent(req, req.body), 201),
);
r.post(
  '/content/:id/publish',
  ...guard('marketing.content', 'approve'),
  validate(publishMktContentSchema),
  json((req) => plans.publishContent(req, req.params.id, req.body)),
);
r.delete(
  '/content/:id',
  ...guard('marketing.content', 'edit'),
  json(async (req) => void (await plans.deleteContent(req, req.params.id))),
);

// ---- Metrics, targets, actuals, KPIs, dashboard [MKT §4, §12, §13] -------------------------------------
r.get(
  '/metrics',
  ...guard('marketing.analysis', 'view'),
  json((req) => analysis.listMetrics(req)),
);
r.post(
  '/metrics',
  ...guard('marketing.analysis', 'edit'),
  validate(createMktMetricSchema),
  json((req) => analysis.createMetric(req, req.body), 201),
);
r.patch(
  '/metrics/:code',
  ...guard('marketing.analysis', 'edit'),
  validate(updateMktMetricSchema),
  json((req) => analysis.updateMetric(req, req.params.code, req.body)),
);
r.get(
  '/targets',
  ...guard('marketing.kpi', 'view'),
  validate(listMktTargetsQuerySchema, 'query'),
  json((req) => analysis.listTargets(req, req.query as never)),
);
r.post(
  '/targets',
  ...guard('marketing.kpi', 'edit'),
  validate(setMktTargetSchema),
  json((req) => analysis.setTarget(req, req.body), 201),
);
r.post(
  '/targets/:id/withdraw',
  ...guard('marketing.kpi', 'edit'),
  validate(withdrawMktTargetSchema),
  json((req) => analysis.withdrawTarget(req, req.params.id, req.body.reason), 201),
);
r.post(
  '/actuals',
  ...guard('marketing.analysis', 'create'),
  validate(recordMktActualSchema),
  json((req) => analysis.recordActual(req, req.body), 201),
);
r.post(
  '/actuals/import',
  ...guard('marketing.analysis', 'create'),
  validate(importMktActualsSchema),
  json((req) => analysis.importActuals(req, req.body), 201),
);
r.get(
  '/kpi',
  ...guard('marketing.kpi', 'view'),
  noStore,
  validate(mktDashboardQuerySchema, 'query'),
  json((req) => analysis.marketingKpis(req, req.query as never)),
);
r.get(
  '/dashboard',
  ...guard('marketing.dashboard', 'view'),
  noStore,
  validate(mktDashboardQuerySchema, 'query'),
  json((req) => analysis.marketingDashboard(req, req.query as never)),
);
r.get(
  '/reports',
  ...guard('marketing.reports', 'view'),
  json(async () => ({ items: MARKETING_REPORT_RESOURCES })),
);

// ---- M2: expenses [MKT §8] and procurement tickets [MKT §10] --------------------------------------
// Finance and Procurement work on the same records without a Marketing grant, so these routes ask for a session only
// and the services decide who may read or act (Marketing reach, or the queue of a receiving department).
const authed: RequestHandler[] = [requireAuth()];
r.get(
  '/requests/meta',
  ...authed,
  json((req) => requests.requestsMeta(req)),
);
r.get(
  '/expenses',
  ...authed,
  validate(listMktExpensesQuerySchema, 'query'),
  json((req) => requests.listExpenses(req, req.query as never)),
);
r.post(
  '/expenses',
  ...guard('marketing.expenses', 'create'),
  validate(createMktExpenseSchema),
  json((req) => requests.createExpense(req, req.body), 201),
);
r.get(
  '/expenses/report',
  ...guard('marketing.expenses', 'view'),
  validate(mktExpenseReportQuerySchema, 'query'),
  json((req) => requests.expenseReport(req, req.query as never)),
);
r.get(
  '/expenses/:id',
  ...authed,
  json((req) => requests.getExpense(req, req.params.id)),
);
r.patch(
  '/expenses/:id',
  ...guard('marketing.expenses', 'create'),
  validate(updateMktExpenseSchema),
  json((req) => requests.updateExpense(req, req.params.id, req.body)),
);
r.post(
  '/expenses/:id/actions',
  ...authed,
  validate(mktExpenseActionSchema),
  json((req) => requests.expenseAction(req, req.params.id, req.body)),
);
r.get(
  '/procurement',
  ...authed,
  validate(listMktTicketsQuerySchema, 'query'),
  json((req) => requests.listTickets(req, req.query as never)),
);
r.post(
  '/procurement',
  ...guard('marketing.procurement', 'create'),
  validate(createMktTicketSchema),
  json((req) => requests.createTicket(req, req.body), 201),
);
r.get(
  '/procurement/:id',
  ...authed,
  json((req) => requests.getTicket(req, req.params.id)),
);
r.patch(
  '/procurement/:id',
  ...guard('marketing.procurement', 'create'),
  validate(updateMktTicketSchema),
  json((req) => requests.updateTicket(req, req.params.id, req.body)),
);
r.post(
  '/procurement/:id/quotes',
  ...authed,
  validate(mktTicketQuoteSchema),
  json((req) => requests.addTicketQuote(req, req.params.id, req.body), 201),
);
r.post(
  '/procurement/:id/actions',
  ...authed,
  validate(mktTicketActionSchema),
  json((req) => requests.ticketAction(req, req.params.id, req.body)),
);
r.post(
  '/procurement/:id/receipt',
  ...guard('marketing.procurement', 'view'),
  validate(mktTicketReceiptSchema),
  json((req) => requests.confirmTicketReceipt(req, req.params.id, req.body.note)),
);

// ---- M3: tracking, leads to Sales, content approval, asset library [MKT §2.4, §2.7, §4, MKT-01, MKT-03] ----
r.get(
  '/campaigns/:id/tracking',
  ...guard('marketing.tracking', 'view'),
  validate(
    z.object({
      period: z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .optional(),
    }),
    'query',
  ),
  json((req) => growth.listTracking(req, req.params.id, req.query as never)),
);
r.post(
  '/campaigns/:id/tracking',
  ...guard('marketing.tracking', 'create'),
  validate(createMktTrackingSchema),
  json((req) => growth.createTracking(req, req.params.id, req.body), 201),
);
r.post(
  '/campaigns/:id/tracking/import',
  ...guard('marketing.tracking', 'create'),
  validate(importMktTrackingResultsSchema),
  json((req) => growth.importTrackingResults(req, req.params.id, req.body), 201),
);
r.post(
  '/tracking/:id/results',
  ...guard('marketing.tracking', 'create'),
  validate(mktTrackingResultSchema),
  json((req) => growth.recordTrackingResult(req, req.params.id, req.body), 201),
);
r.post(
  '/tracking/:id/active',
  ...guard('marketing.tracking', 'edit'),
  validate(z.object({ active: z.boolean() }).strict()),
  json((req) => growth.setTrackingActive(req, req.params.id, req.body.active)),
);
r.get(
  '/integrations',
  ...guard('marketing.projects', 'view'),
  json(async () => ({ items: growth.marketingIntegrations() })),
);
r.get(
  '/leads',
  ...guard('marketing.leads', 'view'),
  validate(listMktLeadsQuerySchema, 'query'),
  json((req) => growth.listLeads(req, req.query as never)),
);
r.post(
  '/leads',
  ...guard('marketing.leads', 'create'),
  validate(referMktLeadSchema),
  json((req) => growth.referLead(req, req.body), 201),
);
// MKT-r (a): «ملفات الحملات للمبيعات» [MKT §4, §14; DECISIONS §25 MKT-r] — Sales reads them without a Marketing grant, so
// the routes ask for a session only and the service decides (Marketing within its reach, Sales, nobody else).
// An upload is Marketing's: who may upload at all is checked before the body is read (403 before 400 — QA API-2).
const campaignFileUploader = gate((req) => campaignFiles.requireCampaignFileUploader(req));
const teamFileUploader = gate((req) => teamFiles.requireTeamFileUploader(req));
r.get(
  '/campaign-files',
  ...authed,
  noStore,
  validate(listMktCampaignFilesQuerySchema, 'query'),
  json((req) => campaignFiles.listCampaignFiles(req, req.query as never)),
);
r.post(
  '/campaign-files',
  ...authed,
  campaignFileUploader,
  validate(createMktCampaignFileSchema),
  json((req) => campaignFiles.createCampaignFile(req, req.body), 201),
);
r.get(
  '/campaign-files/:id',
  ...authed,
  noStore,
  json((req) => campaignFiles.getCampaignFile(req, req.params.id)),
);
r.post(
  '/campaign-files/:id/versions',
  ...authed,
  campaignFileUploader,
  validate(addMktCampaignFileVersionSchema),
  json((req) => campaignFiles.addCampaignFileVersion(req, req.params.id, req.body), 201),
);
r.get(
  '/campaign-files/:id/versions/:version/url',
  ...authed,
  noStore,
  json((req) => campaignFiles.campaignFileUrl(req, req.params.id, req.params.version)),
);
// MKT-r2 [DECISIONS §25 MKT-r2]: Marketing's own files — «المؤثرون», «حسابات السوشيال ميديا», «ملفات عامة». The executive
// reads them without a Marketing upload grant, so the routes ask for a session only and the service decides (Marketing
// uploads and reads, the executive reads, nobody else).
r.get(
  '/team-files',
  ...authed,
  noStore,
  validate(listMktTeamFilesQuerySchema, 'query'),
  json((req) => teamFiles.listTeamFiles(req, req.query as never)),
);
r.post(
  '/team-files',
  ...authed,
  teamFileUploader,
  validate(createMktTeamFileSchema),
  json((req) => teamFiles.createTeamFile(req, req.body), 201),
);
r.get(
  '/team-files/:id',
  ...authed,
  noStore,
  json((req) => teamFiles.getTeamFile(req, req.params.id)),
);
r.post(
  '/team-files/:id/versions',
  ...authed,
  teamFileUploader,
  validate(addMktTeamFileVersionSchema),
  json((req) => teamFiles.addTeamFileVersion(req, req.params.id, req.body), 201),
);
r.get(
  '/team-files/:id/versions/:version/url',
  ...authed,
  noStore,
  json((req) => teamFiles.teamFileUrl(req, req.params.id, req.params.version)),
);
r.get(
  '/influencer-contracts',
  ...authed,
  noStore,
  json((req) => teamFiles.influencerContracts(req)),
);
r.get(
  '/content/analysis',
  ...guard('marketing.content', 'view'),
  validate(mktContentAnalysisQuerySchema, 'query'),
  json((req) => growth.contentAnalysis(req, req.query as never)),
);
r.post(
  '/content/:id/submit',
  ...guard('marketing.content', 'edit'),
  json((req) => growth.submitContent(req, req.params.id)),
);
r.post(
  '/content/:id/decision',
  ...guard('marketing.content', 'approve'),
  validate(mktContentDecisionSchema),
  json((req) => growth.decideContent(req, req.params.id, req.body)),
);
r.get(
  '/assets',
  ...guard('marketing.assets', 'view'),
  validate(listMktAssetsQuerySchema, 'query'),
  json((req) => growth.listAssets(req, req.query as never)),
);
r.post(
  '/assets',
  ...guard('marketing.assets', 'create'),
  validate(createMktAssetSchema),
  json((req) => growth.createAsset(req, req.body), 201),
);
r.post(
  '/assets/:id/decision',
  ...guard('marketing.assets', 'approve'),
  validate(mktContentDecisionSchema),
  json((req) => growth.decideAsset(req, req.params.id, req.body)),
);
r.delete(
  '/assets/:id',
  ...guard('marketing.assets', 'view'),
  json(async (req) => void (await growth.deleteAsset(req, req.params.id))),
);

// ---- M4: scheduling and platform connections [MKT-06, §7.1, §15.10] --------------------------------
r.post(
  '/content/:id/schedule',
  ...guard('marketing.content', 'approve'),
  validate(scheduleMktContentSchema),
  json((req) => social.scheduleContent(req, req.params.id, req.body)),
);
r.delete(
  '/content/:id/schedule',
  ...guard('marketing.content', 'approve'),
  json(async (req) => void (await social.unscheduleContent(req, req.params.id))),
);
r.get(
  '/projects/:id/providers',
  ...guard('marketing.accounts', 'view'),
  json((req) => social.listProviders(req, req.params.id)),
);
r.post(
  '/projects/:id/accounts/:accountId/connect',
  ...guard('marketing.accounts', 'edit'),
  validate(startMktConnectionSchema),
  json((req) => social.startConnection(req, req.params.id, req.params.accountId, req.body)),
);
r.post(
  '/connections/complete',
  ...guard('marketing.accounts', 'edit'),
  validate(completeMktConnectionSchema),
  json((req) => social.completeConnection(req, req.body)),
);
r.post(
  '/projects/:id/accounts/:accountId/disconnect',
  ...guard('marketing.accounts', 'edit'),
  json((req) => social.disconnectAccount(req, req.params.id, req.params.accountId)),
);
r.post(
  '/projects/:id/accounts/:accountId/sync',
  ...guard('marketing.accounts', 'edit'),
  json((req) => social.syncAccount(req, req.params.id, req.params.accountId)),
);
