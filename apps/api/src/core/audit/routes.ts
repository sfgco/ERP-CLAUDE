import { Router } from 'express';
import { AUDIT_ACTIONS, strictDateSchema } from '@eayni/shared';
import { z } from 'zod';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { AuditLog } from './model';
import { withDocumentNumbers } from './service';

export const auditRouter = Router();

const querySchema = z.object({
  resource: z.string().optional(),
  resourceId: z.string().optional(),
  actorUserId: z.string().optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  // QA ERP-017: the screen hides «اطلاع» entries by default and filters by department; both only narrow the reading,
  // every view of sensitive data is still written (golden rule 4).
  excludeAction: z.enum(AUDIT_ACTIONS).optional(),
  module: z
    .string()
    .regex(/^[a-z_]+(,[a-z_]+)*$/)
    .optional(),
  from: strictDateSchema.optional(),
  to: strictDateSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

auditRouter.get(
  '/',
  requireAuth(),
  authorize('audit', 'view'),
  validate(querySchema, 'query'),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof querySchema>;
    const filter: Record<string, unknown> = {};
    if (q.resource) filter.resource = q.resource;
    if (q.resourceId) filter.resourceId = q.resourceId;
    if (q.actorUserId) filter.actorUserId = q.actorUserId;
    if (q.action) filter.action = q.action;
    else if (q.excludeAction) filter.action = { $ne: q.excludeAction };
    // A module is the resource code's first segment (`finance.request` → `finance`); the codes are lowercase words,
    // so the pattern holds no user-controlled regex syntax.
    if (q.module && !q.resource) filter.resource = { $regex: `^(${q.module.split(',').join('|')})(\\.|$)` };
    if (q.from || q.to) filter.at = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
    const [items, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ at: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      AuditLog.countDocuments(filter),
    ]);
    // QA ADM-1 (owner 2026-12-24): each row names the document it is about by its number, not by its internal id.
    res.json({ items: await withDocumentNumbers(items), total, page: q.page, limit: q.limit });
  }),
);
