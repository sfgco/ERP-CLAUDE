import { Router } from 'express';
import type { z } from 'zod';
import {
  createOpportunitySchema,
  directSaleSchema,
  requireDiscountReason,
  type DirectSaleInput,
  listOpportunitiesQuerySchema,
  opportunityStageSchema,
  reassignOpportunitiesSchema,
  SALES_OWNER_GROUPS,
  salesHomeQuerySchema,
  updateOpportunitySchema,
  type CreateOpportunityInput,
  type OpportunityStageInput,
  type SalesHomeQuery,
  type SalesOwnerGroup,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import * as svc from './service';
import { customerDocuments } from './customerFile';
import { directSale } from './quotes.service';

export const salesRouter = Router();

/**
 * Landing counters [SAL §18 «الواجهة الرئيسية لقسم المبيعات»], with whose data for a manager [DECISIONS §42 Q1, Q2]:
 * `?scope=all|manager|team|user&userId=` — refused to a representative, whose home is his own.
 */
salesRouter.get(
  '/home',
  requireAuth(),
  authorize('sales.opportunities', 'view'),
  validate(salesHomeQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.salesHome(req, req.query as unknown as SalesHomeQuery));
  }),
);

/** «العقود والمستندات» on the customer file [DECISIONS §42 Q13] — each list under the caller's own scope on it. */
salesRouter.get(
  '/customers/:id/documents',
  requireAuth(),
  authorize('crm.customers', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await customerDocuments(req, req.params.id));
  }),
);
/** «طلب فوترة» when nothing is ready: the direct sale from the price list [DECISIONS §42 Q17; FIN §7]. */
salesRouter.post(
  '/customers/:id/direct-sale',
  requireAuth(),
  authorize('sales.quotes', 'create'),
  // DECISIONS §52 أ: a discount carries its reason (the service asks again).
  validate(directSaleSchema.superRefine(requireDiscountReason)),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await directSale(req, req.params.id, req.body as DirectSaleInput));
  }),
);

salesRouter.get(
  '/opportunities/pipeline',
  requireAuth(),
  authorize('sales.opportunities', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const owner = typeof req.query.ownerUserId === 'string' ? req.query.ownerUserId : undefined;
    const group = (SALES_OWNER_GROUPS as readonly string[]).includes(String(req.query.ownerGroup))
      ? (req.query.ownerGroup as SalesOwnerGroup)
      : undefined;
    res.json({ stages: await svc.pipelineSummary(req, owner, group) });
  }),
);
salesRouter.post(
  '/opportunities/reassign',
  requireAuth(),
  authorize('sales.opportunities', 'approve'),
  validate(reassignOpportunitiesSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.reassignOpportunities(req, req.body as z.infer<typeof reassignOpportunitiesSchema>));
  }),
);
salesRouter.post(
  '/opportunities',
  requireAuth(),
  authorize('sales.opportunities', 'create'),
  validate(createOpportunitySchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await svc.createOpportunity(req, req.body as CreateOpportunityInput));
  }),
);
salesRouter.get(
  '/opportunities',
  requireAuth(),
  authorize('sales.opportunities', 'view'),
  validate(listOpportunitiesQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.listOpportunities(req, req.query as unknown as svc.ListOpportunitiesQuery));
  }),
);
salesRouter.get(
  '/opportunities/:id',
  requireAuth(),
  authorize('sales.opportunities', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.getOpportunity(req, req.params.id));
  }),
);
salesRouter.patch(
  '/opportunities/:id',
  requireAuth(),
  authorize('sales.opportunities', 'edit'),
  validate(updateOpportunitySchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.updateOpportunity(req, req.params.id, req.body as Record<string, unknown>));
  }),
);
salesRouter.post(
  '/opportunities/:id/stage',
  requireAuth(),
  authorize('sales.opportunities', 'edit'),
  validate(opportunityStageSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.changeStage(req, req.params.id, req.body as OpportunityStageInput));
  }),
);
