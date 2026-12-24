import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { zodMessages } from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import type { AuthedRequest } from '../http/context';
import { requireAuth } from '../auth/middleware';
import { searchByNumber } from './numberSearch';

/**
 * Search by document number in the top bar [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §3.1]. Any signed-in staff user may
 * call it; every result passes its own module's access check. Staff realm only: `/api/portal/*` has no such route.
 */
export const recordsRouter = Router();

/** 60 searches a minute per user (Q19), keyed on the user, after sign-in. */
const searchLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  keyGenerator: (req) => `search|${String((req as AuthedRequest).auth?.user?._id ?? 'anonymous')}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'محاولات كثيرة، حاول بعد قليل' } },
});

const byNumberQuerySchema = z.object({
  n: z.string(zodMessages('اكتب رقم المستند')).trim().min(1, 'اكتب رقم المستند').max(64, 'رقم المستند أطول من المعتاد'),
});

recordsRouter.get(
  '/by-number',
  requireAuth(),
  searchLimiter,
  validate(byNumberQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await searchByNumber(req, (req.query as unknown as { n: string }).n));
  }),
);
