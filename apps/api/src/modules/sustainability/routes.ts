import { Router, type RequestHandler } from 'express';
import {
  createSusDestructionSchema,
  createSusEntitySchema,
  createSusInitiativeSchema,
  createSusVolunteeringSchema,
  listSusVolunteeringQuerySchema,
  recordSusKpiActualSchema,
  saveSusAnnualReportSchema,
  saveSusReportNoteSchema,
  susMonthlyReportQuerySchema,
  susVolunteeringStateSchema,
  updateSusVolunteeringSchema,
  uploadSusPlanSchema,
  createSusAgreementSchema,
  createSusGrantSchema,
  createSusPartnershipSchema,
  createSusReviewSchema,
  listSusGrantsQuerySchema,
  listSusPartnershipsQuerySchema,
  susAgreementActionSchema,
  susFeasibilitySchema,
  susGrantStateSchema,
  susLeadUpdateSchema,
  susPartnershipStateSchema,
  updateSusAgreementSchema,
  updateSusGrantSchema,
  updateSusPartnershipSchema,
  correctSusReceiptSchema,
  createSusReceiptSchema,
  decideSusRevenueSchema,
  enterSusRevenueSchema,
  issueSusCertificateSchema,
  listSusReceiptsQuerySchema,
  listSusRevenueQuerySchema,
  susRevenueTargetQuerySchema,
  setSusTargetSchema,
  susCertificateSendSchema,
  susDashboardQuerySchema,
  susImpactFactorSchema,
  susImpactQuerySchema,
  susIndicatorSchema,
  susWeightsSummaryQuerySchema,
  listSusEntitiesQuerySchema,
  listSusRequestsQuerySchema,
  susContainerRequestSchema,
  susMaterialsSchema,
  susRequestActionSchema,
  updateSusDestructionSchema,
  updateSusEntitySchema,
  updateSusInitiativeSchema,
  cancelSusIssuedReportSchema,
  issueSusReportSchema,
  listSusIssuedReportsQuerySchema,
  type Action,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import * as svc from './service';
import * as requests from './requests.service';
import * as weights from './weights.service';
import * as impact from './impact.service';
import * as outcomes from './outcomes.service';
import * as partnerships from './partnerships.service';
import * as grants from './grants.service';
import * as community from './community.service';
import { sendHtml } from '../../core/templates/render';
import { badRequest } from '../../core/http/errors';
import { z } from 'zod';
import { entityRecords } from './entityFile';
import * as monthly from './monthlyReport';
import * as issued from './issuedReports';
import { noStore } from '../../core/http/cache';

/** An Excel file to download, named by the server. */
const xlsx = (fn: (req: AuthedRequest) => Promise<{ file: Buffer; name: string }>): RequestHandler =>
  asyncHandler(async (req, res) => {
    const { file, name } = await fn(req as AuthedRequest);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(file);
  });

/**
 * Sustainability API [SUS], mounted at `/api/v1/sustainability`. `authorize` checks that the caller holds the
 * resource × action at all; the services narrow it to the record. Routes the Operations stage uses carry `authed` only:
 * the service decides by the caller's department and the record's queue (golden rule 1).
 */
export const sustainabilityRouter = Router();

type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const guard = (resource: string, action: Action): RequestHandler[] => [requireAuth(), authorize(resource, action)];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
/** 403 before 400 (QA API-2): a right that does not depend on the record is checked before `validate`, in the service's words. */
const gate =
  (check: (req: AuthedRequest) => Promise<unknown>): RequestHandler =>
  (req, _res, next) => {
    check(req as AuthedRequest).then(() => next(), next);
  };
const r = sustainabilityRouter;

// ---- Landing page [SUS §5], meta, lists ----------------------------------------------------------
r.get('/home', ...guard('sustainability.initiatives', 'view'), json((req) => svc.sustainabilityHome(req)));
r.get('/meta', ...authed, json((req) => svc.sustainabilityMeta(req)));
r.put('/materials', ...guard('sustainability.lists', 'edit'), validate(susMaterialsSchema), json((req) => svc.setMaterials(req, req.body)));
r.get('/operations/staff', ...authed, json((req) => requests.operationsStaff(req)));

// ---- Entities on the party master [SUS §2.2, §6.1; FIN §8] ----------------------------------------
r.get('/entities', ...guard('sustainability.entities', 'view'), validate(listSusEntitiesQuerySchema, 'query'), json((req) => svc.listEntities(req, req.query as never)));
// §43 Q3 (b): the one audited move of the one-to-one old sector values, by the department's manager.
r.post('/entities/sector-moves', ...guard('sustainability.lists', 'edit'), json((req) => svc.moveLegacySectors(req)));
r.post('/entities', ...guard('sustainability.entities', 'create'), validate(createSusEntitySchema), json((req) => svc.createEntity(req, req.body), 201));
r.get('/entities/:id', ...guard('sustainability.entities', 'view'), json((req) => svc.getEntity(req, req.params.id)));
// SR2 (DECISIONS §43 Q6): everything linked to the entity, each list under the caller's own right on it.
r.get('/entities/:id/records', ...guard('sustainability.entities', 'view'), json((req) => entityRecords(req, req.params.id)));
r.patch('/entities/:id', ...guard('sustainability.entities', 'edit'), validate(updateSusEntitySchema), json((req) => svc.updateEntity(req, req.params.id, req.body)));
r.delete('/entities/:id', ...guard('sustainability.entities', 'delete'), json(async (req) => void (await svc.deleteEntity(req, req.params.id))));

// ---- Initiatives [SUS §6] ----------------------------------------------------------------------------
r.get('/initiatives', ...authed, validate(listSusRequestsQuerySchema, 'query'), json((req) => requests.listRequests(req, 'initiative', req.query as never)));
r.post('/initiatives', ...guard('sustainability.initiatives', 'create'), validate(createSusInitiativeSchema), json((req) => requests.createInitiative(req, req.body), 201));
r.get('/initiatives/:id', ...authed, json((req) => requests.getRequest(req, 'initiative', req.params.id)));
r.patch('/initiatives/:id', ...guard('sustainability.initiatives', 'edit'), validate(updateSusInitiativeSchema), json((req) => requests.updateRequest(req, 'initiative', req.params.id, req.body)));
r.post('/initiatives/:id/actions', ...authed, validate(susRequestActionSchema), json((req) => requests.requestAction(req, 'initiative', req.params.id, req.body)));
r.post('/initiatives/:id/container-request', ...guard('sustainability.initiatives', 'edit'), validate(susContainerRequestSchema), json((req) => requests.requestContainer(req, req.params.id, req.body), 201));

// ---- Free destruction requests [SUS §9] ----------------------------------------------------------------
r.get('/destruction', ...authed, validate(listSusRequestsQuerySchema, 'query'), json((req) => requests.listRequests(req, 'destruction', req.query as never)));
r.post('/destruction', ...guard('sustainability.destruction', 'create'), validate(createSusDestructionSchema), json((req) => requests.createDestruction(req, req.body), 201));
r.get('/destruction/:id', ...authed, json((req) => requests.getRequest(req, 'destruction', req.params.id)));
r.patch('/destruction/:id', ...guard('sustainability.destruction', 'edit'), validate(updateSusDestructionSchema), json((req) => requests.updateRequest(req, 'destruction', req.params.id, req.body)));
r.post('/destruction/:id/actions', ...authed, validate(susRequestActionSchema), json((req) => requests.requestAction(req, 'destruction', req.params.id, req.body)));

// ---- SU2: weights form and daily report [SUS §10, §11] — Operations fill it after login (Q2) ----------
r.get('/receipts/sources', ...authed, json((req) => weights.receiptSources(req)));
r.get('/receipts', ...authed, validate(listSusReceiptsQuerySchema, 'query'), json((req) => weights.listReceipts(req, req.query as never)));
r.post('/receipts', ...authed, gate((req) => weights.requireReceiptWriter(req)), validate(createSusReceiptSchema), json((req) => weights.createReceipt(req, req.body), 201));
r.get('/receipts/:id', ...authed, json((req) => weights.getReceipt(req, req.params.id)));
r.post('/receipts/:id/correct', ...authed, gate((req) => weights.requireReceiptWriter(req, true)), validate(correctSusReceiptSchema), json((req) => weights.correctReceipt(req, req.params.id, req.body), 201));
r.get('/weights/summary', ...authed, validate(susWeightsSummaryQuerySchema, 'query'), json((req) => weights.weightsSummary(req, req.query as never)));

// ---- SU2: impact indicators and factors, monthly impact [SUS §2.1, §11] ----------------------------------
r.get('/impact', ...guard('sustainability.impact', 'view'), json((req) => impact.impactSetup(req)));
r.get('/impact/summary', ...authed, validate(susImpactQuerySchema, 'query'), json((req) => impact.impactSummary(req, req.query as never)));
r.post('/impact/indicators', ...guard('sustainability.impact', 'edit'), validate(susIndicatorSchema), json((req) => impact.saveIndicator(req, req.body)));
r.post('/impact/factors', ...guard('sustainability.impact', 'edit'), validate(susImpactFactorSchema), json((req) => impact.setFactor(req, req.body), 201));

// ---- SU2: KPI targets and dashboard [SUS §3, §14] ----------------------------------------------------------
r.get('/targets', ...guard('sustainability.kpi', 'view'), validate(z.object({ kpiCode: z.string().max(60).optional(), year: z.coerce.number().int().optional() }).strict(), 'query'), json((req) => impact.listTargets(req, req.query as never)));
r.post('/targets', ...guard('sustainability.kpi', 'edit'), validate(setSusTargetSchema), json((req) => impact.setTarget(req, req.body), 201));
r.get('/dashboard', ...guard('sustainability.dashboard', 'view'), noStore, validate(susDashboardQuerySchema, 'query'), json((req) => impact.dashboard(req, req.query as never)));

// ---- SU2: certificates [SUS §6.2; Q3] --------------------------------------------------------------------------
r.get('/certificates', ...guard('sustainability.certificates', 'view'), json((req) => outcomes.listCertificates(req)));
r.post('/certificates', ...guard('sustainability.certificates', 'approve'), validate(issueSusCertificateSchema), json((req) => outcomes.issueCertificate(req, req.body.initiativeId), 201));
r.post('/certificates/:id/sends', ...guard('sustainability.certificates', 'approve'), validate(susCertificateSendSchema), json((req) => outcomes.logCertificateSend(req, req.params.id, req.body), 201));

// ---- SU2: initiative revenue — entered and approved by Finance only [SUS §6.2, §13; FIN §12; Q5] ---------------
r.get('/revenue', ...authed, validate(listSusRevenueQuerySchema, 'query'), json((req) => outcomes.listRevenue(req, req.query as never)));
r.get('/revenue/target', ...authed, validate(susRevenueTargetQuerySchema, 'query'), json((req) => outcomes.revenueTarget(req, req.query as never)));
r.post('/initiatives/:id/revenue', ...authed, gate((req) => outcomes.requireRevenueEntry(req)), validate(enterSusRevenueSchema), json((req) => outcomes.enterRevenue(req, req.params.id, req.body), 201));
r.post('/revenue/:id/decision', ...authed, gate((req) => outcomes.requireRevenueDecision(req)), validate(decideSusRevenueSchema), json((req) => outcomes.decideRevenue(req, req.params.id, req.body)));

// ---- SU3: partnerships, feasibility, agreements, six-month reviews [SUS §2.2] ------------------------------
r.get('/partnerships/meta', ...guard('sustainability.partnerships', 'view'), json((req) => partnerships.partnershipsMeta(req)));
r.get('/partnerships', ...guard('sustainability.partnerships', 'view'), validate(listSusPartnershipsQuerySchema, 'query'), json((req) => partnerships.listPartnerships(req, req.query as never)));
r.post('/partnerships', ...guard('sustainability.partnerships', 'create'), validate(createSusPartnershipSchema), json((req) => partnerships.createPartnership(req, req.body), 201));
r.get('/partnerships/:id', ...guard('sustainability.partnerships', 'view'), json((req) => partnerships.getPartnership(req, req.params.id)));
r.patch('/partnerships/:id', ...guard('sustainability.partnerships', 'edit'), validate(updateSusPartnershipSchema), json((req) => partnerships.updatePartnership(req, req.params.id, req.body)));
r.put('/partnerships/:id/feasibility', ...guard('sustainability.partnerships', 'edit'), validate(susFeasibilitySchema), json((req) => partnerships.saveFeasibility(req, req.params.id, req.body)));
r.post('/partnerships/:id/state', ...guard('sustainability.partnerships', 'edit'), validate(susPartnershipStateSchema), json((req) => partnerships.setPartnershipState(req, req.params.id, req.body)));
r.post('/partnerships/:id/reviews', ...guard('sustainability.partnerships', 'edit'), validate(createSusReviewSchema), json((req) => partnerships.addReview(req, req.params.id, req.body), 201));
r.post('/partnerships/:id/agreements', ...guard('sustainability.agreements', 'create'), validate(createSusAgreementSchema), json((req) => partnerships.createAgreement(req, req.params.id, req.body), 201));
r.get('/agreements', ...guard('sustainability.agreements', 'view'), validate(z.object({ state: z.string().max(40).optional() }).strict(), 'query'), json((req) => partnerships.listAgreements(req, req.query as never)));
r.patch('/agreements/:id', ...guard('sustainability.agreements', 'edit'), validate(updateSusAgreementSchema), json((req) => partnerships.updateAgreement(req, req.params.id, req.body)));
r.post('/agreements/:id/revise', ...guard('sustainability.agreements', 'create'), validate(createSusAgreementSchema), json((req) => partnerships.reviseAgreement(req, req.params.id, req.body), 201));
r.post('/agreements/:id/actions', ...guard('sustainability.agreements', 'view'), validate(susAgreementActionSchema), json((req) => partnerships.agreementAction(req, req.params.id, req.body)));

// ---- SU3: grants and funding applications [SUS §2.2] ------------------------------------------------------------
r.get('/grants', ...guard('sustainability.grants', 'view'), validate(listSusGrantsQuerySchema, 'query'), json((req) => grants.listGrants(req, req.query as never)));
r.post('/grants', ...guard('sustainability.grants', 'create'), validate(createSusGrantSchema), json((req) => grants.createGrant(req, req.body), 201));
r.get('/grants/:id', ...guard('sustainability.grants', 'view'), json((req) => grants.getGrant(req, req.params.id)));
r.patch('/grants/:id', ...guard('sustainability.grants', 'edit'), validate(updateSusGrantSchema), json((req) => grants.updateGrant(req, req.params.id, req.body)));
r.post('/grants/:id/state', ...guard('sustainability.grants', 'edit'), validate(susGrantStateSchema), json((req) => grants.setGrantState(req, req.params.id, req.body)));

// ---- SU3: leads Customer Service refers to the department [CS §6.8] ------------------------------------------------
r.get('/leads', ...guard('sustainability.leads', 'view'), validate(z.object({ open: z.coerce.boolean().optional() }).strict(), 'query'), json((req) => grants.listLeads(req, req.query as never)));
r.patch('/leads/:id', ...guard('sustainability.leads', 'edit'), validate(susLeadUpdateSchema), json((req) => grants.updateLead(req, req.params.id, req.body)));

// ---- SU4: volunteering [SUS §12] — members of a linked department read the opportunities linked to it ---------
r.get('/volunteering/meta', ...guard('sustainability.volunteering', 'view'), json((req) => community.volunteeringMeta(req)));
r.get('/volunteering', ...authed, validate(listSusVolunteeringQuerySchema, 'query'), json((req) => community.listVolunteering(req, req.query as never)));
r.post('/volunteering', ...guard('sustainability.volunteering', 'create'), validate(createSusVolunteeringSchema), json((req) => community.createVolunteering(req, req.body), 201));
r.get('/volunteering/:id', ...authed, json((req) => community.getVolunteering(req, req.params.id)));
r.patch('/volunteering/:id', ...guard('sustainability.volunteering', 'edit'), validate(updateSusVolunteeringSchema), json((req) => community.updateVolunteering(req, req.params.id, req.body)));
r.post('/volunteering/:id/state', ...guard('sustainability.volunteering', 'edit'), validate(susVolunteeringStateSchema), json((req) => community.setVolunteeringState(req, req.params.id, req.body)));
r.delete('/volunteering/:id', ...guard('sustainability.volunteering', 'delete'), json(async (req) => void (await community.deleteVolunteering(req, req.params.id))));

// ---- SU4: operating and strategic plan files [SUS §5.5], typed KPI figures [SUS §3], annual report [SUS §4] ----
r.get('/plans', ...guard('sustainability.plans', 'view'), json((req) => community.listPlans(req)));
r.post('/plans', ...guard('sustainability.plans', 'edit'), validate(uploadSusPlanSchema), json((req) => community.uploadPlan(req, req.body), 201));
r.get('/kpi-actuals', ...guard('sustainability.kpi', 'view'), validate(z.object({ kpiCode: z.string().max(60).optional() }).strict(), 'query'), json((req) => community.listKpiActuals(req, req.query as never)));
r.post('/kpi-actuals', ...guard('sustainability.kpi', 'edit'), validate(recordSusKpiActualSchema), json((req) => community.recordKpiActual(req, req.body), 201));
const yearOf = (raw: string): number => {
  const y = Number(raw);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw badRequest('السنة غير صحيحة');
  return y;
};
// SR5 [SUS §11; DECISIONS §43 Q10–Q17]: «التقرير الشهري» — read by the department and the executive; notes by the manager;
// its Excel and the annual report's, without the impact, by the manager and the executive.
r.get('/reports/monthly', ...guard('sustainability.reports', 'view'), validate(susMonthlyReportQuerySchema, 'query'), json((req) => monthly.monthlyReport(req, req.query as { period?: string })));
r.post('/reports/monthly/notes', ...guard('sustainability.kpi', 'edit'), validate(saveSusReportNoteSchema), json((req) => monthly.saveReportNote(req, req.body), 201));
r.get('/reports/monthly/xlsx', ...guard('sustainability.reports', 'export'), validate(susMonthlyReportQuerySchema, 'query'), xlsx((req) => monthly.monthlyReportXlsx(req, req.query as { period?: string })));
r.get('/annual-report/:year/xlsx', ...guard('sustainability.reports', 'export'), xlsx((req) => monthly.annualReportXlsx(req, yearOf(req.params.year))));
r.get('/annual-report/:year', ...guard('sustainability.reports', 'view'), json((req) => community.annualReport(req, yearOf(req.params.year))));
r.put('/annual-report/:year', ...guard('sustainability.reports', 'export'), validate(saveSusAnnualReportSchema), json((req) => community.saveAnnualReport(req, yearOf(req.params.year), req.body)));
r.get(
  '/annual-report/:year/print',
  ...guard('sustainability.reports', 'view'),
  asyncHandler(async (req, res) => sendHtml(res, await community.annualReportHtml(req as AuthedRequest, yearOf(req.params.year)))),
);
// NUM2 [POL-ADM-001; DECISIONS §47]: «إصدار نهائي» of the monthly and annual reports — the manager issues a finished period
// (a snapshot with its code `RPT-MON` / `RPT-ANN`), re-issues it as «إصدار معدّل» or cancels it; the department and the
// executive read the issued copies.
r.get('/reports/issued', ...guard('sustainability.reports', 'view'), validate(listSusIssuedReportsQuerySchema, 'query'), json((req) => issued.listIssuedReports(req, req.query as never)));
r.post('/reports/issued', ...authed, gate((req) => issued.requireReportIssuer(req)), validate(issueSusReportSchema), json((req) => issued.issueReport(req, req.body), 201));
r.get('/reports/issued/:id', ...guard('sustainability.reports', 'view'), json((req) => issued.getIssuedReport(req, req.params.id)));
r.post('/reports/issued/:id/cancel', ...authed, gate((req) => issued.requireReportIssuer(req)), validate(cancelSusIssuedReportSchema), json((req) => issued.cancelIssuedReport(req, req.params.id, req.body)));
r.get('/reports/issued/:id/xlsx', ...guard('sustainability.reports', 'export'), xlsx((req) => issued.issuedReportXlsx(req, req.params.id)));
r.get(
  '/reports/issued/:id/print',
  ...guard('sustainability.reports', 'view'),
  asyncHandler(async (req, res) => sendHtml(res, await issued.issuedReportHtml(req as AuthedRequest, req.params.id))),
);
