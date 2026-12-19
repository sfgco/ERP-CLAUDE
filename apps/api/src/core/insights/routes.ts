import { Router } from 'express';
import { staleQuerySchema } from '@eayni/shared';
import type { z } from 'zod';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { noStore } from '../http/cache';
import type { AuthedRequest } from '../http/context';
import { requireAuth } from '../auth/middleware';
import { staleFor } from './stale';

/** Insights read on the dashboards [DECISIONS §45]: «الطلبات الواقفة» (I8), each caller within his own lists. */
export const insightsRouter = Router();

insightsRouter.get(
  '/stale',
  requireAuth(),
  noStore,
  validate(staleQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = req.query as unknown as z.infer<typeof staleQuerySchema>;
    res.json(await staleFor(req, { department: q.department, page: q.page }));
  }),
);
