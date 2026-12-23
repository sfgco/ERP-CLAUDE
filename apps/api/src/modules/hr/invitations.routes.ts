import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import {
  activateInvitationSchema,
  cancelInvitationSchema,
  createInvitationsSchema,
  importInvitationsSchema,
  invitationCandidatesQuerySchema,
  invitationPhotoSchema,
  listInvitationsQuerySchema,
  openInvitationSchema,
  type ActivateInvitationInput,
} from '@eayni/shared';
import type { z } from 'zod';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import { forbidden } from '../../core/http/errors';
import { clientIp, limiterIp } from '../../core/http/origin';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize, can } from '../../core/rbac/authorize';
import { setSessionCookie } from '../../core/auth/session';
import { sha256 } from '../../core/auth/crypto';
import {
  activateInvitation,
  cancelInvitation,
  getInvitation,
  invitationCandidates,
  inviteEmployees,
  listInvitations,
  openInvitation,
  presignInvitationPhoto,
  recordLinkCopied,
  resendInvitation,
} from './invitations.service';
import { importInvitations, invitationImportTemplate } from './invitations.import';

// ---------------------------------------------------------------------------------------------------------------------
// HR's side [DECISIONS §49]: `/api/v1/hr/invitations`, a session and `hr.invitations` on every route.
// ---------------------------------------------------------------------------------------------------------------------
export const invitationsRouter = Router();

invitationsRouter.get(
  '/',
  requireAuth(),
  authorize('hr.invitations', 'view'),
  validate(listInvitationsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    res.json(await listInvitations(req.query as unknown as z.infer<typeof listInvitationsQuerySchema>));
  }),
);

invitationsRouter.get(
  '/candidates',
  requireAuth(),
  authorize('hr.invitations', 'create'),
  validate(invitationCandidatesQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    res.json(
      await invitationCandidates(req.query as unknown as z.infer<typeof invitationCandidatesQuerySchema>),
    );
  }),
);

/** «إرسال دعوة» for one employee or several; the links come back once, in this answer. */
invitationsRouter.post(
  '/',
  requireAuth(),
  authorize('hr.invitations', 'create'),
  validate(createInvitationsSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await inviteEmployees(req, (req.body as { employeeIds: string[] }).employeeIds));
  }),
);

invitationsRouter.get(
  '/import/template',
  requireAuth(),
  authorize('hr.invitations', 'create'),
  asyncHandler(async (_req, res) => {
    const buf = await invitationImportTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="employees-invitations-template.xlsx"');
    res.send(buf);
  }),
);

/** The import adds employee files too: it needs the right to create them as well. */
invitationsRouter.post(
  '/import',
  requireAuth(),
  authorize('hr.invitations', 'create'),
  validate(importInvitationsSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!(await can(req.auth.user, 'hr.employees', 'create')))
      throw forbidden('استيراد الموظفين لمن يملك إضافة ملفات الموظفين');
    res.json(await importInvitations(req, req.body as z.infer<typeof importInvitationsSchema>));
  }),
);

invitationsRouter.get(
  '/:id',
  requireAuth(),
  authorize('hr.invitations', 'view'),
  asyncHandler(async (req, res) => {
    res.json(await getInvitation(req.params.id));
  }),
);

invitationsRouter.post(
  '/:id/resend',
  requireAuth(),
  authorize('hr.invitations', 'edit'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await resendInvitation(req, req.params.id));
  }),
);

invitationsRouter.post(
  '/:id/cancel',
  requireAuth(),
  authorize('hr.invitations', 'edit'),
  validate(cancelInvitationSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await cancelInvitation(req, req.params.id, (req.body as { reason?: string }).reason));
  }),
);

invitationsRouter.post(
  '/:id/link-copied',
  requireAuth(),
  authorize('hr.invitations', 'edit'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await recordLinkCopied(req, req.params.id));
  }),
);

// ---------------------------------------------------------------------------------------------------------------------
// The employee's side [DECISIONS §49]: `/api/v1/auth/invitations`, no session — the link's token is the only key. The
// token travels in the body (never the URL, so no access log holds it). Limits per client address on failures and per
// token on every call, like the login's limiters. There is no sign-up route: an account exists only through HR.
// ---------------------------------------------------------------------------------------------------------------------
export const invitationsPublicRouter = Router();

const limited = { error: { code: 'rate_limited', message: 'محاولات كثيرة، حاول بعد قليل' } };
/** Failures per client address (an IPv6 address by its /64): a guesser runs out after 30 wrong links in 15 minutes. */
const ipLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  skipSuccessfulRequests: true,
  skip: (req) => !clientIp(req), // no address → no shared bucket for everyone (as the login limiters)
  keyGenerator: (req) => `invite-ip|${limiterIp(clientIp(req))}`, // IPv6 by its /64, as the login's (DECISIONS §48)
  standardHeaders: true,
  legacyHeaders: false,
  message: limited,
});
/** Every call per token (hashed): one link gets 20 calls in 15 minutes — opening, photos, activation attempts. */
const tokenLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  keyGenerator: (req: Request) =>
    `invite-token|${sha256(String((req.body as { token?: unknown })?.token ?? ''))}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: limited,
});
const meta = (req: Request) => ({ ip: clientIp(req), userAgent: String(req.headers['user-agent'] ?? '') });

invitationsPublicRouter.post(
  '/open',
  ipLimiter,
  tokenLimiter,
  validate(openInvitationSchema),
  asyncHandler(async (req, res) => {
    res.json(await openInvitation((req.body as { token: string }).token, meta(req)));
  }),
);

invitationsPublicRouter.post(
  '/photo',
  ipLimiter,
  tokenLimiter,
  validate(invitationPhotoSchema),
  asyncHandler(async (req, res) => {
    res.status(201).json(await presignInvitationPhoto(req.body as z.infer<typeof invitationPhotoSchema>));
  }),
);

invitationsPublicRouter.post(
  '/activate',
  ipLimiter,
  tokenLimiter,
  validate(activateInvitationSchema),
  asyncHandler(async (req, res) => {
    const out = await activateInvitation(req.body as ActivateInvitationInput, meta(req));
    // Signed in as a login would: the httpOnly cookie carries the session; the password never comes back.
    setSessionCookie(res, out.token, out.maxAgeMs);
    res.json({ ok: true, mfa: out.mfa, email: out.email });
  }),
);
