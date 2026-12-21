import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';

/** What a caller may send as its own request id: short, no spaces or control characters (it lands in logs and the audit). */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * One id per request, sent back as `X-Request-Id` on every answer — errors included — so a phone app or the web can
 * quote it when something fails, and the same id is in the API log and on the audit entry (docs/MOBILE_PLAN.md
 * «جاهزية الـAPI»). A caller's own id is kept when it is safe; otherwise a new UUID replaces it.
 */
export const requestId: RequestHandler = (req, res, next) => {
  const given = req.headers[REQUEST_ID_HEADER];
  const id = typeof given === 'string' && SAFE_REQUEST_ID.test(given) ? given : randomUUID();
  req.headers[REQUEST_ID_HEADER] = id;
  res.set('X-Request-Id', id);
  next();
};
