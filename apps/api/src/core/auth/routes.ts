import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaCodeSchema,
  resetPasswordSchema,
} from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { actorFrom, type AuthedRequest } from '../http/context';
import { notFound } from '../http/errors';
import { isTest } from '../../config';
import * as auth from './service';
import { clientIp, limiterIp } from '../http/origin';
import { requireAuth } from './middleware';
import { Session } from './model';
import { clearSessionCookie, revokeSession, setSessionCookie } from './session';

export const authRouter = Router();

const limited = { error: { code: 'rate_limited', message: 'محاولات كثيرة، حاول بعد قليل' } };
/**
 * A limit in production; 1000 under the tests, which share one address — unless a test sets
 * `AUTH_RATE_LIMITS=real` to check the production ceilings (core/http/security-2026-12-23.test.ts).
 */
const ceiling = (production: number) => () =>
  isTest() && process.env.AUTH_RATE_LIMITS !== 'real' ? 1000 : production;
/** The address a limit counts by: IPv4 as it is, IPv6 by its /64 (DECISIONS §48); undefined when unknown. */
const ipKey = (req: Request) => limiterIp(clientIp(req));
/** The address as the form reads it (the schema trims): " a@x" and "a@x " are one address, not two buckets. */
const emailKey = (req: Request) =>
  String((req.body as { email?: unknown })?.email ?? '')
    .trim()
    .toLowerCase();

/**
 * Login limits (go-live review E11): failures only, keyed by client IP + email, so an office behind one NAT
 * address is never locked out by successful logins; a coarse per-IP ceiling on failures catches sprays.
 * Counters live per Lambda container; the durable guard is the per-user lock in the database.
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: ceiling(10),
  skipSuccessfulRequests: true,
  // Unknown IP (viewer header missing) → key on the email alone, never on a shared placeholder (follow-up 2d).
  keyGenerator: (req) => `${ipKey(req) ?? 'ip-unknown'}|${emailKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: limited,
});
const loginIpLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: ceiling(200),
  skipSuccessfulRequests: true,
  skip: (req) => !clientIp(req), // no IP → no per-IP ceiling (would be one bucket for everyone)
  keyGenerator: (req) => ipKey(req) ?? 'ip-unknown',
  standardHeaders: false,
  legacyHeaders: false,
  message: limited,
});

/**
 * Second-factor codes (security review A2; DECISIONS §48): wrong codes only, per IP, on top of the per-session and
 * per-user locks in the database — a code accepted (or a session already verified) never counts, so one office behind
 * a NAT address is not locked out by its colleagues' good codes.
 */
const mfaLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: ceiling(30),
  skipSuccessfulRequests: true,
  skip: (req) => !clientIp(req),
  keyGenerator: (req) => ipKey(req) ?? 'ip-unknown',
  standardHeaders: true,
  legacyHeaders: false,
  message: limited,
});
/** Turning the second factor off: wrong codes per signed-in account (after requireAuth), whatever the address. */
const mfaDisableLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: ceiling(5),
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `user:${String((req as AuthedRequest).auth.user._id)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: limited,
});

/**
 * Password reset (DECISIONS §48 «حد المحاولات»). The request answers 200 whether the address exists or not, so a
 * failures-only limit would never count it: every request counts — per address and client IP (a mailbox is not
 * flooded with reset mails), per address across every IP, and per IP across addresses. Unknown IP (the viewer header
 * missing) → the address alone, never one shared bucket (follow-up 2d). Confirming a reset counts its failures per IP.
 */
const resetRequestLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: ceiling(5),
  keyGenerator: (req) => `${ipKey(req) ?? 'ip-unknown'}|${emailKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: limited,
});
const resetRequestAddressLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: ceiling(10),
  skip: (req) => !emailKey(req), // no address → the form refuses it anyway
  keyGenerator: (req) => `address:${emailKey(req)}`,
  standardHeaders: false,
  legacyHeaders: false,
  message: limited,
});
const resetRequestIpLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: ceiling(30),
  skip: (req) => !clientIp(req),
  keyGenerator: (req) => ipKey(req) ?? 'ip-unknown',
  standardHeaders: false,
  legacyHeaders: false,
  message: limited,
});
const resetConfirmLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: ceiling(10),
  skipSuccessfulRequests: true,
  skip: (req) => !clientIp(req),
  keyGenerator: (req) => ipKey(req) ?? 'ip-unknown',
  standardHeaders: true,
  legacyHeaders: false,
  message: limited,
});

const meta = (req: Request) => ({ ip: clientIp(req), userAgent: String(req.headers['user-agent'] ?? '') });

authRouter.post(
  '/login',
  loginIpLimiter,
  loginLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as { email: string; password: string };
    const result = await auth.login(email, password, meta(req));
    setSessionCookie(res, result.token, result.maxAgeMs);
    // The httpOnly cookie is the only carrier of the session token (review D23).
    res.json({ mfa: result.mfa, user: await auth.toCurrentUser(result.user) });
  }),
);

authRouter.post(
  '/logout',
  requireAuth({ allowMfaPending: true }),
  asyncHandler(async (req: AuthedRequest, res) => {
    await auth.logout(req.auth.session, req.auth.user, meta(req));
    clearSessionCookie(res);
    res.status(204).end();
  }),
);

authRouter.get(
  '/me',
  requireAuth({ allowMfaPending: true }),
  asyncHandler(async (req: AuthedRequest, res) => {
    const user = await auth.toCurrentUser(req.auth.user);
    const pending =
      user.mfaEnabled && !req.auth.session.mfaVerified
        ? 'required'
        : user.mfaRequired && !user.mfaEnabled
          ? 'enroll_required'
          : 'none';
    res.json({ user, mfa: pending, mustChangePassword: req.auth.user.mustChangePassword });
  }),
);

authRouter.post(
  '/mfa/verify',
  mfaLimiter,
  requireAuth({ allowMfaPending: true }),
  validate(mfaCodeSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    await auth.verifyMfa(req.auth.user, req.auth.session, (req.body as { code: string }).code, meta(req));
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/mfa/enroll/start',
  requireAuth({ allowMfaPending: true }),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await auth.startMfaEnrollment(req.auth.user, req.auth.session));
  }),
);

authRouter.post(
  '/mfa/enroll/confirm',
  mfaLimiter,
  requireAuth({ allowMfaPending: true }),
  validate(mfaCodeSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    await auth.confirmMfaEnrollment(
      req.auth.user,
      req.auth.session,
      (req.body as { code: string }).code,
      actorFrom(req),
    );
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/mfa/disable',
  requireAuth(),
  mfaDisableLimiter,
  validate(mfaCodeSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    await auth.disableMfa(req.auth.user, (req.body as { code: string }).code, actorFrom(req));
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/password/change',
  requireAuth({ allowMfaPending: true }),
  validate(changePasswordSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
    await auth.changePassword(req.auth.user, req.auth.session, currentPassword, newPassword, meta(req));
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/password/forgot',
  resetRequestIpLimiter,
  resetRequestAddressLimiter,
  resetRequestLimiter,
  validate(forgotPasswordSchema),
  asyncHandler(async (req, res) => {
    const out = await auth.requestPasswordReset((req.body as { email: string }).email, meta(req));
    res.json({ ok: true, ...out });
  }),
);

authRouter.post(
  '/password/reset',
  resetConfirmLimiter,
  validate(resetPasswordSchema),
  asyncHandler(async (req, res) => {
    const { token, newPassword } = req.body as { token: string; newPassword: string };
    await auth.resetPassword(token, newPassword, meta(req));
    res.json({ ok: true });
  }),
);

authRouter.get(
  '/sessions',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const items = await auth.listSessions(String(req.auth.user._id));
    res.json({
      items: items.map((s) => ({ ...s, current: String(s._id) === String(req.auth.session._id) })),
    });
  }),
);

authRouter.delete(
  '/sessions/:id',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const s = await Session.findOne({ _id: req.params.id, userId: req.auth.user._id });
    if (!s) throw notFound();
    await revokeSession(s, 'revoked_by_user');
    res.status(204).end();
  }),
);
