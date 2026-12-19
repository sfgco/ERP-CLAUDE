import type { RequestHandler } from 'express';

/**
 * A dashboard's figures are read live and never cached on the way (DECISIONS §45 Q22): «تحديث» refetches and gets the
 * numbers of now, not a stored copy.
 */
export const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};
