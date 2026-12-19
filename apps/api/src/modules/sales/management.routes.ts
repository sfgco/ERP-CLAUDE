import { Router } from 'express';
import type { z } from 'zod';
import {
  createLibraryDocSchema,
  listSalesTargetsQuerySchema,
  salesAchievedQuerySchema,
  salesDashboardQuerySchema,
  salesKpiQuerySchema,
  salesPerformanceQuerySchema,
  saveSalesPerformanceNoteSchema,
  setSalesTargetSchema,
  withdrawSalesTargetSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import { noStore } from '../../core/http/cache';
import * as svc from './management.service';
import { performanceReport, savePerformanceNote } from './performance.service';

/**
 * Sales management and follow-up [SAL §17 المرحلة الرابعة]: targets (§11.1), KPIs (§11, §11.2), dashboard (§13),
 * documents library (§8.2). Mounted at `/api/v1/sales/management` before the generic Sales router.
 */
export const salesManagementRouter = Router();

salesManagementRouter.get(
  '/targets',
  requireAuth(),
  authorize('sales.targets', 'view'),
  validate(listSalesTargetsQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.listTargets(req, req.query as z.infer<typeof listSalesTargetsQuerySchema>));
  }),
);
salesManagementRouter.post(
  '/targets',
  requireAuth(),
  authorize('sales.targets', 'edit'),
  validate(setSalesTargetSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await svc.setTarget(req, req.body as z.infer<typeof setSalesTargetSchema>));
  }),
);
salesManagementRouter.post(
  '/targets/:id/withdraw',
  requireAuth(),
  authorize('sales.targets', 'edit'),
  validate(withdrawSalesTargetSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { reason } = req.body as z.infer<typeof withdrawSalesTargetSchema>;
    res.status(201).json(await svc.withdrawTarget(req, req.params.id, reason));
  }),
);

salesManagementRouter.get(
  '/kpi',
  requireAuth(),
  authorize('sales.kpi', 'view'),
  noStore,
  validate(salesKpiQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.salesKpis(req, req.query as z.infer<typeof salesKpiQuerySchema>));
  }),
);

// «مستندات المبيعات المحققة»: the invoices and notes behind one achieved figure [SAL §13; DECISIONS §42].
salesManagementRouter.get(
  '/achieved',
  requireAuth(),
  authorize('sales.kpi', 'view'),
  validate(salesAchievedQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.achievedDocuments(req, req.query as z.infer<typeof salesAchievedQuerySchema>));
  }),
);

salesManagementRouter.get(
  '/dashboard',
  requireAuth(),
  authorize('sales.dashboard', 'view'),
  noStore,
  validate(salesDashboardQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.salesDashboard(req, req.query as z.infer<typeof salesDashboardQuerySchema>));
  }),
);

// «تقرير أداء القسم» [SAL §12, §13; DECISIONS §42 Q5–Q12]: read by the Sales manager and the executive; its Excel and its
// printable page are the export resource `sales.report.performance`.
salesManagementRouter.get(
  '/performance',
  requireAuth(),
  authorize('sales.reports', 'view'),
  validate(salesPerformanceQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await performanceReport(req, req.query as z.infer<typeof salesPerformanceQuerySchema>));
  }),
);
// «ملاحظات» and the typed «موقع الشاهد»: the Sales manager adds a version; nothing edits or deletes one.
salesManagementRouter.post(
  '/performance/notes',
  requireAuth(),
  authorize('sales.report_notes', 'create'),
  validate(saveSalesPerformanceNoteSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res
      .status(201)
      .json(await savePerformanceNote(req, req.body as z.infer<typeof saveSalesPerformanceNoteSchema>));
  }),
);

salesManagementRouter.get(
  '/library',
  requireAuth(),
  authorize('sales.library', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.listLibrary(req));
  }),
);
salesManagementRouter.get(
  '/library/:id/history',
  requireAuth(),
  authorize('sales.library', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.libraryHistory(req, req.params.id));
  }),
);
salesManagementRouter.post(
  '/library',
  requireAuth(),
  authorize('sales.library', 'create'),
  validate(createLibraryDocSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await svc.createLibraryDoc(req, req.body as z.infer<typeof createLibraryDocSchema>));
  }),
);
salesManagementRouter.delete(
  '/library/:id',
  requireAuth(),
  authorize('sales.library', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    await svc.deleteLibraryDoc(req, req.params.id);
    res.status(204).end();
  }),
);
