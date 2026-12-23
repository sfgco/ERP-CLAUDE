import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config';
import { logger } from '../../logger';
import { SESSION_COOKIE } from '../auth/session';
import { forbidden } from './errors';

/**
 * Cross-site request forgery guard, on top of the SameSite=Lax session cookie (DECISIONS §48 «CSRF»).
 *
 * Every write (POST, PUT, PATCH, DELETE) under /api/v1 and /api/portal must come from the web app's own origin:
 * - `Origin` present → it must be an allowed origin (APP_URL's, CSRF_ALLOWED_ORIGINS, and outside production the
 *   loopback aliases of APP_URL's — localhost, 127.0.0.1 and [::1] on the same port). `Origin: null` (a sandboxed
 *   frame, a file, a cross-site redirect) is not allowed.
 * - `Origin` absent → the origin of `Referer` decides the same way.
 * - Both absent → only a request without the session cookie passes: a client that sends no browser headers and no
 *   cookie (a test, a script) carries no credential a forged page could borrow. A cookie without either header is
 *   refused, since every browser sends `Origin` with these methods. A native phone app that keeps the login's cookie
 *   in a jar is refused too: it is decided with the phone sign-in (DECISIONS §46 «جاهزية الـAPI», §48) — a Bearer
 *   token and no cookie, or its origin in CSRF_ALLOWED_ORIGINS.
 * Reads (GET, HEAD, OPTIONS) are never blocked. CSRF_EXEMPT_PATHS lists the routes that skip the check — signed inbound
 * webhooks, which a provider's server calls without a browser; there is none yet.
 */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const CSRF_EXEMPT_PATHS: readonly string[] = [];
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** The origins a write may come from, as `scheme://host[:port]`. */
export function allowedOrigins(): Set<string> {
  const { APP_URL, CSRF_ALLOWED_ORIGINS, NODE_ENV } = env();
  const out = new Set<string>();
  const app = originOf(APP_URL);
  if (app) {
    out.add(app);
    const u = new URL(app);
    if (NODE_ENV !== 'production' && LOOPBACK.has(u.hostname))
      for (const host of LOOPBACK) out.add(`${u.protocol}//${host}${u.port ? `:${u.port}` : ''}`);
  }
  for (const item of (CSRF_ALLOWED_ORIGINS ?? '').split(',')) {
    const o = originOf(item.trim());
    if (o) out.add(o);
  }
  return out;
}

const header = (req: Request, name: string): string | undefined => {
  const v = req.headers[name];
  return typeof v === 'string' ? v : undefined;
};

export function requireSameOrigin(req: Request, _res: Response, next: NextFunction): void {
  if (!WRITE_METHODS.has(req.method) || CSRF_EXEMPT_PATHS.includes(req.originalUrl.split('?')[0]))
    return next();
  const origin = header(req, 'origin');
  const referer = header(req, 'referer');
  let source: string | undefined;
  if (origin !== undefined) source = origin === 'null' ? 'null' : (originOf(origin) ?? 'invalid');
  else if (referer !== undefined) source = originOf(referer) ?? 'invalid';
  if (source === undefined) {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
    if (!cookies?.[SESSION_COOKIE]) return next();
    source = 'none';
  } else if (allowedOrigins().has(source)) return next();
  logger.warn(
    { method: req.method, path: req.originalUrl.split('?')[0], origin: source },
    'cross-origin write refused',
  );
  next(forbidden('تعذّر قبول الطلب لأنه لم يصدر من واجهة النظام', 'cross_origin_refused'));
}
