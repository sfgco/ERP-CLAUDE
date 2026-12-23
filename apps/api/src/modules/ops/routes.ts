import { Router, type RequestHandler } from 'express';
import { heatmapQuerySchema, isCalendarDay, listOpsJobsQuerySchema, opsJobActionSchema, opsScrapTaskSchema, opsScrapTaskUpdateSchema, opsTeamSchema, setOpsSettingSchema, updateOpsJobSchema } from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import * as jobs from './jobs.service';
import * as svc from './service';
import {
  correctSusReceiptSchema,
  createOpsVisitSchema,
  createSusReceiptSchema,
  listOpsReceiptsQuerySchema,
  listOpsVisitsQuerySchema,
  opsCustomerContactSchema,
  opsVisitActionSchema,
  opsVisitMoveSchema,
  opsVisitUpdateSchema,
  opsVisitWeightsSchema,
  opsVisitsPeriodQuerySchema,
  opsWeightsSummaryQuerySchema,
  susMaterialsSchema,
} from '@eayni/shared';
import * as visits from './visits.service';
import * as weights from './weights/service';
import * as containers from './containers.service';
import * as vehicles from './vehicles.service';
import * as dash from './dashboard.service';
import * as finance from './finance.service';
import {
  createOpsContainerSchema,
  createOpsVehicleSchema,
  listOpsContainersQuerySchema,
  opsAvailabilityQuerySchema,
  opsBookingSchema,
  opsContainerMoveSchema,
  opsContainerPhotosSchema,
  opsSupplierReceiptSchema,
  opsVehicleStatusSchema,
  updateOpsContainerSchema,
  updateOpsVehicleSchema,
  opsDashboardQuerySchema,
} from '@eayni/shared';
import {
  amendOpsMonthlyReportSchema,
  cancelOpsMonthlyReportSchema,
  issueOpsMonthlyReportSchema,
  listOpsIssuedReportsQuerySchema,
  opsMonthlyReportQuerySchema,
  saveOpsAppCountsSchema,
  saveOpsMonthlyEvidenceSchema,
  saveOpsMonthlyNoteSchema,
} from '@eayni/shared';
import { z } from 'zod';
import { noStore } from '../../core/http/cache';
import { forbidden } from '../../core/http/errors';
import { rememberPerRequest } from '../../core/http/requestMemo';
import { assertDesk, assertManager, opsReach } from './access';
import * as monthly from './monthlyReport';
import * as coding from './coding';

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
/**
 * 403 before 400 (QA API-2; CLAUDE.md golden rule 1): a write whose right does not depend on the record is checked
 * before `validate`, with the service's own check and words, so a caller without the right is told so whatever he sent.
 * The service checks again; the record-dependent rules stay there.
 */
const gate =
  (check: (req: AuthedRequest) => Promise<unknown>): RequestHandler =>
  (req, _res, next) => {
    rememberPerRequest(req); // the service reuses the caller's reach the gate reads
    check(req as AuthedRequest).then(() => next(), next);
  };
const desk = (message?: string) =>
  gate(async (req) => {
    if (!(await opsReach(req)).desk) throw forbidden(message);
  });
const manager = (message: string) => gate((req) => assertManager(req, message));
/** The intake's and the visits' desk steps: `assertDesk` with its own words, as the services call it first. */
const deskStep = gate((req) => assertDesk(req));
const receiptWriter = (asManager = false) => gate((req) => weights.requireReceiptWriter(req, asManager));
const r = opsRouter;

// ---- O1: home, meta, settings, teams, the intake [OPS §2.1, §7, §8.1] ---------------------------------
r.get('/meta', ...authed, json((req) => jobs.opsMeta(req)));
r.get('/home', ...authed, json((req) => jobs.opsHome(req)));
r.get('/settings', ...authed, json((req) => svc.listOpsSettings(req)));
r.put('/settings/:key', ...authed, manager('إعدادات القسم لمدير التشغيل'), validate(setOpsSettingSchema), json((req) => svc.setOpsSetting(req, req.params.key, req.body.value)));
r.get('/teams', ...authed, json((req) => svc.listTeams(req)));
r.post('/teams', ...authed, manager('إدارة الفرق لمدير التشغيل'), validate(opsTeamSchema), json((req) => svc.saveTeam(req, null, req.body), 201));
r.put('/teams/:id', ...authed, manager('إدارة الفرق لمدير التشغيل'), validate(opsTeamSchema), json((req) => svc.saveTeam(req, req.params.id, req.body)));
r.get('/requests', ...authed, validate(listOpsJobsQuerySchema, 'query'), json((req) => jobs.listJobs(req, req.query as never)));
r.get('/requests/:type/:id', ...authed, json((req) => jobs.getJob(req, req.params.type, req.params.id)));
r.patch('/requests/:type/:id', ...authed, deskStep, validate(updateOpsJobSchema), json((req) => jobs.updateJob(req, req.params.type, req.params.id, req.body)));
r.post('/requests/:type/:id/actions', ...authed, deskStep, validate(opsJobActionSchema), json((req) => jobs.actOnJob(req, req.params.type, req.params.id, req.body)));
// OR9 [SAL §5.6; DECISIONS §44 Q38 (c)]: a scrap request's follow-up tasks, raised and marked through Sales' service.
r.post('/requests/:type/:id/tasks', ...authed, deskStep, validate(opsScrapTaskSchema), json((req) => jobs.addJobTask(req, req.params.type, req.params.id, req.body), 201));
r.patch('/requests/:type/:id/tasks/:taskId', ...authed, deskStep, validate(opsScrapTaskUpdateSchema), json((req) => jobs.updateJobTask(req, req.params.type, req.params.id, req.params.taskId, req.body)));
r.post('/requests/:type/:id/contacted', ...authed, deskStep, validate(opsCustomerContactSchema), json((req) => jobs.recordCustomerContact(req, req.params.type, req.params.id, req.body)));

// ---- O2: visits, the field screen, weights and materials [OPS §2.2, §2.4, §3; SUS §10] ----------------------

r.get('/visits', ...authed, validate(listOpsVisitsQuerySchema, 'query'), json((req) => visits.listVisits(req, req.query as never)));
// OR8 [OPS §3; DECISIONS §44 Q37 (c)]: «التقويم التشغيلي» — every visit of the period with the list's filters, in the caller's scope.
r.get('/visits/calendar', ...authed, validate(opsVisitsPeriodQuerySchema, 'query'), json((req) => visits.periodVisits(req, req.query as never)));
r.get(
  '/visits/day',
  ...authed,
  json((req) => {
    const day = typeof req.query.day === 'string' && isCalendarDay(req.query.day) ? req.query.day : undefined;
    // OR3 (Q9): «زيارات القسم» for the desk; anyone else is refused it, whatever the address says.
    return req.query.view === 'team' ? visits.teamDay(req, day) : visits.myDay(req, day);
  }),
);
r.get('/visits/:id', ...authed, json((req) => visits.getVisit(req, req.params.id)));
r.patch('/visits/:id', ...authed, validate(opsVisitUpdateSchema), json((req) => visits.updateVisit(req, req.params.id, req.body)));
r.post('/visits/:id/weights', ...authed, validate(opsVisitWeightsSchema), json((req) => visits.recordWeights(req, req.params.id, req.body)));
r.post('/visits/:id/actions', ...authed, validate(opsVisitActionSchema), json((req) => visits.visitAction(req, req.params.id, req.body)));
r.post('/visits/:id/move', ...authed, manager('نقل الزيارة لمدير التشغيل'), validate(opsVisitMoveSchema), json((req) => visits.moveVisit(req, req.params.id, req.body)));
r.get('/requests/:type/:id/schedule', ...authed, json((req) => visits.jobSchedule(req, req.params.type, req.params.id)));
r.post('/requests/:type/:id/visits', ...authed, deskStep, validate(createOpsVisitSchema), json((req) => visits.createVisit(req, req.params.type, req.params.id, req.body), 201));
// OPS-s [SUS §6.2, §9; OPS §2.4; DECISIONS §43 Q21–Q23]: «صور الزيارة ومستنداتها» — a source request's visits and their files,
// read-only, for whoever the source module lets open the request (an initiative, a free destruction request); 404 otherwise.
r.get('/sources/:type/:id/visits', ...authed, json((req) => visits.visitsOfSource(req, { sourceType: req.params.type, sourceId: req.params.id })));
// The one weights store (Q8): the form «أوزان الجمعيات والمبادرات», the daily report over every source, corrections.
r.get('/weights/sources', ...authed, json((req) => weights.receiptSources(req)));
r.get('/weights/summary', ...authed, validate(opsWeightsSummaryQuerySchema, 'query'), json((req) => weights.weightsSummary(req, req.query as never, 'ops')));
r.get('/weights', ...authed, validate(listOpsReceiptsQuerySchema, 'query'), json((req) => weights.listReceipts(req, req.query as never, 'ops')));
r.post('/weights', ...authed, receiptWriter(), validate(createSusReceiptSchema), json((req) => weights.createReceipt(req, req.body), 201));
r.get('/weights/:id', ...authed, json((req) => weights.getReceipt(req, req.params.id)));
r.post('/weights/:id/correct', ...authed, receiptWriter(true), validate(correctSusReceiptSchema), json((req) => weights.correctReceipt(req, req.params.id, req.body), 201));
r.get('/materials', ...authed, json((req) => weights.opsMaterials(req)));
r.put('/materials', ...authed, manager('قائمة المواد لمدير التشغيل ومدير التنمية المستدامة'), validate(susMaterialsSchema), json((req) => weights.saveOpsMaterials(req, req.body)));

// ---- O3: containers, vehicles, availability, deliveries [OPS §2.3; DECISIONS §28 Q3, Q4, Q5, Q9] -------------------
r.get('/containers', ...authed, validate(listOpsContainersQuerySchema, 'query'), json((req) => containers.listContainers(req, req.query as never)));
r.post('/containers', ...authed, manager('إضافة الحاويات لمدير التشغيل'), validate(createOpsContainerSchema), json((req) => containers.createContainer(req, req.body), 201));
r.post('/containers/move', ...authed, gate((req) => containers.requireMover(req)), validate(opsContainerMoveSchema), json((req) => containers.moveContainers(req, req.body)));
r.post('/containers/receive', ...authed, desk('استلام الحاويات من الموردين لموظفي التشغيل'), validate(opsSupplierReceiptSchema), json((req) => containers.receiveFromSupplier(req, req.body), 201));
// P3 [DECISIONS §31 Q18]: Procurement's open orders with containers still to receive — the order picker of the desk.
r.get('/containers/receive/orders', ...authed, json((req) => containers.registryOrders(req)));
r.post('/containers/import', ...authed, manager('استيراد الحاويات لمدير التشغيل'), validate(z.object({ fileBase64: z.string().min(10).max(2_000_000), dryRun: z.boolean().default(true) }).strict()), json((req) => containers.importContainers(req, req.body)));
r.get(
  '/containers/import/template',
  ...authed,
  asyncHandler(async (req, res) => {
    const buf = await containers.importTemplate(req as AuthedRequest);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="containers-template.xlsx"');
    res.send(buf);
  }),
);
r.post('/containers/:id/photos', ...authed, desk('إضافة صور الحاوية لمدير التشغيل وموظف التشغيل'), validate(opsContainerPhotosSchema), json((req) => containers.addContainerPhotos(req, req.params.id, req.body.attachmentIds)));
r.post('/containers/labels', ...authed, desk(), validate(z.object({ ids: z.array(z.string()).min(1).max(300) }).strict()), json((req) => containers.labels(req, req.body.ids)));
r.get('/containers/by-token/:token', ...authed, json((req) => containers.containerByToken(req, req.params.token)));
r.get(
  '/containers/:id/qr.svg',
  ...authed,
  asyncHandler(async (req, res) => {
    const svg = await containers.containerQrSvg(req as AuthedRequest, req.params.id);
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(svg);
  }),
);
r.get('/containers/:id', ...authed, json((req) => containers.getContainer(req, req.params.id)));
r.patch('/containers/:id', ...authed, manager('تعديل بيانات الحاويات لمدير التشغيل'), validate(updateOpsContainerSchema), json((req) => containers.updateContainer(req, req.params.id, req.body)));
r.get('/vehicles', ...authed, json((req) => vehicles.listVehicles(req, { region: typeof req.query.region === 'string' ? req.query.region : undefined, status: typeof req.query.status === 'string' ? req.query.status : undefined })));
r.post('/vehicles', ...authed, manager('إضافة المركبات لمدير التشغيل'), validate(createOpsVehicleSchema), json((req) => vehicles.createVehicle(req, req.body), 201));
r.post('/vehicles/bookings', ...authed, desk('حجز المركبات لموظفي التشغيل'), validate(opsBookingSchema), json((req) => vehicles.bookVehicle(req, req.body), 201));
r.post('/vehicles/bookings/:id/cancel', ...authed, desk(), validate(z.object({ reason: z.string().trim().max(500).optional() }).strict()), json((req) => vehicles.cancelBooking(req, req.params.id, req.body.reason)));
// The desk sets a vehicle's status and the manager (on the desk) alone «إيقاف»: the gate asks for the desk, in the
// service's words for the status asked; the manager's rule stays in `setVehicleStatus`.
const vehicleStatusSetter = gate(async (req) => {
  if (!(await opsReach(req)).desk)
    throw forbidden((req.body as { status?: unknown } | undefined)?.status === 'unavailable' ? 'إيقاف المركبة لمدير التشغيل' : undefined);
});
r.get('/vehicles/:id', ...authed, json((req) => vehicles.getVehicle(req, req.params.id)));
r.patch('/vehicles/:id', ...authed, manager('تعديل بيانات المركبات لمدير التشغيل'), validate(updateOpsVehicleSchema), json((req) => vehicles.updateVehicle(req, req.params.id, req.body)));
r.post('/vehicles/:id/status', ...authed, vehicleStatusSetter, validate(opsVehicleStatusSchema), json((req) => vehicles.setVehicleStatus(req, req.params.id, req.body)));
r.get('/availability', ...authed, validate(opsAvailabilityQuerySchema, 'query'), json((req) => vehicles.availability(req, req.query as never)));
r.get('/deliveries', ...authed, json((req) => vehicles.deliveries(req)));

// ---- O4: dashboard, Finance notices [OPS §4, §5, §8.8; DECISIONS §28 Q9, Q15] — reports run on the core export builder.
r.get('/dashboard', ...authed, noStore, validate(opsDashboardQuerySchema, 'query'), json((req) => dash.dashboard(req, req.query as never)));
// I5 [DECISIONS §45 Q23]: when requests reach Operations, weekday × hour in Riyadh — counts only.
r.get('/dashboard/heatmap', ...authed, noStore, validate(heatmapQuerySchema, 'query'), json((req) => dash.heatmap(req, req.query as never)));
r.get('/finance/operations', ...authed, json((req) => finance.financeOperations(req, { from: typeof req.query.from === 'string' ? req.query.from : undefined, to: typeof req.query.to === 'string' ? req.query.to : undefined, number: typeof req.query.number === 'string' ? req.query.number : undefined })));

// ---- OR6: «التقرير الشهري» [OPS §5, §6; DECISIONS §44 N5] — read by the Operations manager and the executive; what is
// typed (notes, «موقع الشاهد», the counts of «التطبيق») by the manager; the Excel by whoever exports Operations' reports.
r.get('/reports/monthly', ...authed, noStore, validate(opsMonthlyReportQuerySchema, 'query'), json((req) => monthly.monthlyReport(req, req.query as { period?: string })));
const monthlyWriter = manager('ما يُكتب في التقرير الشهري يكتبه مدير التشغيل');
r.post('/reports/monthly/notes', ...authed, monthlyWriter, validate(saveOpsMonthlyNoteSchema), json((req) => monthly.saveMonthlyNote(req, req.body), 201));
r.post('/reports/monthly/evidence', ...authed, monthlyWriter, validate(saveOpsMonthlyEvidenceSchema), json((req) => monthly.saveMonthlyEvidence(req, req.body), 201));
r.post('/reports/monthly/app-counts', ...authed, monthlyWriter, validate(saveOpsAppCountsSchema), json((req) => monthly.saveAppCounts(req, req.body), 201));
r.get(
  '/reports/monthly/xlsx',
  ...authed,
  validate(opsMonthlyReportQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { file, name } = await monthly.monthlyReportXlsx(req as AuthedRequest, req.query as { period?: string });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(file);
  }),
);
// NUM2 [POL-ADM-001; DECISIONS §47 «NUM2: التشغيل»]: «إصدار نهائي» of an ended month — an issued snapshot with its
// `RPT-MON` code — then «إصدار معدّل» or «إلغاء» of it; the Operations manager only. Read by whoever reads the report.
const monthlyIssuer = manager('الإصدار النهائي للتقرير الشهري لمدير التشغيل');
r.get('/reports/monthly/issued', ...authed, noStore, validate(listOpsIssuedReportsQuerySchema, 'query'), json((req) => coding.listIssuedReports(req, req.query as { period?: string })));
r.post('/reports/monthly/issue', ...authed, monthlyIssuer, validate(issueOpsMonthlyReportSchema), json((req) => coding.issueMonthlyReport(req, req.body), 201));
r.get('/reports/monthly/issued/:id', ...authed, noStore, json((req) => coding.getIssuedReport(req, req.params.id)));
r.get(
  '/reports/monthly/issued/:id/xlsx',
  ...authed,
  asyncHandler(async (req, res) => {
    const { file, name } = await coding.issuedReportXlsx(req as AuthedRequest, req.params.id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(file);
  }),
);
r.post('/reports/monthly/issued/:id/amend', ...authed, monthlyIssuer, validate(amendOpsMonthlyReportSchema), json((req) => coding.amendMonthlyReport(req, req.params.id, req.body), 201));
r.post('/reports/monthly/issued/:id/cancel', ...authed, monthlyIssuer, validate(cancelOpsMonthlyReportSchema), json((req) => coding.cancelMonthlyReport(req, req.params.id, req.body)));
