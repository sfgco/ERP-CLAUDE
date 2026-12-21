import type { RequestHandler } from 'express';

/**
 * A dashboard's figures are read live and never cached on the way (DECISIONS §45 Q22): «تحديث» refetches and gets the
 * numbers of now, not a stored copy. Since DECISIONS §46 «جاهزية الـAPI» it is also the default of every `/api/v1`
 * answer (app.ts), so no browser or phone keeps personal data in its HTTP cache.
 */
export const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};
