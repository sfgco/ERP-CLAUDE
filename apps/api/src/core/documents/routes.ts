import { Router } from 'express';
import { z } from 'zod';
import { createDocumentSchema } from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { actorFrom, type AuthedRequest } from '../http/context';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { recordAudit } from '../audit/service';
import { DocumentRecord } from './model';
import { createDocument, softDeleteDocument } from './service';
import { canAccessDocuments } from './access';
import { canViewSensitive } from '../access/registry';
import { forbidden } from '../http/errors';

export const documentsRouter = Router();

documentsRouter.get(
  '/',
  requireAuth(),
  authorize('documents', 'view'),
  validate(
    z.object({ ownerType: z.string(), ownerId: z.string(), includeOld: z.coerce.boolean().optional() }),
    'query',
  ),
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = req.query as unknown as { ownerType: string; ownerId: string; includeOld?: boolean };
    if (!(await canAccessDocuments(req, q.ownerType, q.ownerId))) throw forbidden();
    const items = await DocumentRecord.find({ ownerType: q.ownerType, ownerId: q.ownerId, deletedAt: null })
      .sort({ type: 1, version: -1 })
      .lean();
    const latest = q.includeOld
      ? items
      : items.filter((d, i, arr) => arr.findIndex((x) => x.type === d.type) === i);
    // Sensitive documents: type and expiry for everyone who may see the record; the file only for sensitive viewers (review E2).
    const sensitiveOk = latest.some((d) => d.sensitive)
      ? await canViewSensitive(req, q.ownerType, q.ownerId)
      : false;
    if (sensitiveOk) {
      await recordAudit(actorFrom(req), {
        action: 'view',
        resource: 'documents',
        resourceId: `${q.ownerType}:${q.ownerId}`,
        sensitive: true,
      });
    }
    res.json({
      items: latest.map((d) =>
        d.sensitive && !sensitiveOk ? { ...d, attachmentId: undefined, restricted: true } : d,
      ),
    });
  }),
);

documentsRouter.post(
  '/',
  requireAuth(),
  authorize('documents', 'create'),
  validate(createDocumentSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = req.body as z.infer<typeof createDocumentSchema>;
    if (!(await canAccessDocuments(req, body.ownerType, body.ownerId))) throw forbidden();
    const doc = await createDocument(req, body);
    res.status(201).json(doc);
  }),
);

documentsRouter.delete(
  '/:id',
  requireAuth(),
  authorize('documents', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    await softDeleteDocument(req, req.params.id);
    res.status(204).end();
  }),
);
