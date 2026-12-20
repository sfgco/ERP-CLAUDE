import type { RequestHandler, Router } from 'express';
import {
  approvedAttachmentArchiveSchema,
  approvedAttachmentAudienceSchema,
  approvedAttachmentInputSchema,
  approvedAttachmentListQuerySchema,
  approvedAttachmentLogQuerySchema,
  approvedAttachmentVersionSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import * as att from './attachments.service';

/**
 * The routes of «المرفقات الإدارية المعتمدة» [BD-r د; DECISIONS §35 «BD-r part 2»], mounted on Governance's router
 * (`/api/v1/governance/attachments`) and on Business Development's (`/api/v1/bd/attachments`) with each one's desk — one
 * store, one service. Who may write is checked before the body is read (403 before 400); a record the caller may not read
 * answers 404. `readGate` narrows a desk's reads (BD's page is for BD and the executive); Governance's door is every
 * employee's, each reading only what names their department.
 */
export function mountApprovedAttachments(
  r: Router,
  desk: att.AttachmentsDesk,
  readGate?: RequestHandler,
): void {
  const authed: RequestHandler[] = [requireAuth()];
  const read: RequestHandler[] = readGate ? [...authed, readGate] : authed;
  const json = (fn: (req: AuthedRequest) => Promise<unknown>, status = 200): RequestHandler =>
    asyncHandler(async (req, res) => {
      res.status(status).json(await fn(req as AuthedRequest));
    });
  const gate =
    (check: (req: AuthedRequest) => unknown): RequestHandler =>
    (req, _res, next) => {
      Promise.resolve()
        .then(() => check(req as AuthedRequest))
        .then(() => next(), next);
    };
  const member = (step: string) => gate((req) => att.requireDeskMember(req, desk, step));
  const manager = (step: string) => gate((req) => att.requireDeskManager(req, desk, step));
  const keeper = gate((req) => att.requirePlaceKeeper(req));

  r.get(
    '/attachments',
    ...read,
    validate(approvedAttachmentListQuerySchema, 'query'),
    json((req) => att.listApprovedAttachments(req, req.query as never, desk)),
  );
  r.post(
    '/attachments',
    ...authed,
    member('رفع المرفقات المعتمدة'),
    validate(approvedAttachmentInputSchema),
    json((req) => att.createApprovedAttachment(req, req.body, desk), 201),
  );
  r.get(
    '/attachments/log',
    ...read,
    keeper,
    validate(approvedAttachmentLogQuerySchema, 'query'),
    json((req) => att.approvedAttachmentsLog(req, req.query as never)),
  );
  r.get(
    '/attachments/:id',
    ...read,
    json((req) => att.getApprovedAttachment(req, req.params.id, desk)),
  );
  r.post(
    '/attachments/:id/versions',
    ...authed,
    member('رفع إصدار جديد'),
    validate(approvedAttachmentVersionSchema),
    json((req) => att.addApprovedAttachmentVersion(req, req.params.id, req.body, desk), 201),
  );
  r.put(
    '/attachments/:id/audience',
    ...authed,
    member('تعديل الأقسام'),
    validate(approvedAttachmentAudienceSchema),
    json((req) => att.changeApprovedAttachmentAudience(req, req.params.id, req.body, desk)),
  );
  r.post(
    '/attachments/:id/archive',
    ...authed,
    manager('أرشفة المرفقات المعتمدة'),
    validate(approvedAttachmentArchiveSchema),
    json((req) =>
      att.archiveApprovedAttachment(req, req.params.id, (req.body as { reason: string }).reason, desk),
    ),
  );
  r.get(
    '/attachments/:id/versions/:version/url',
    ...read,
    json((req) => att.approvedAttachmentUrl(req, req.params.id, req.params.version, desk)),
  );
}
