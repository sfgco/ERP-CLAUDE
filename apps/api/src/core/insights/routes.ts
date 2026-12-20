import { Router } from 'express';
import { staleQuerySchema, weeklySummaryQuerySchema } from '@eayni/shared';
import type { z } from 'zod';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { noStore } from '../http/cache';
import type { AuthedRequest } from '../http/context';
import { requireAuth } from '../auth/middleware';
import { staleFor } from './stale';
import { listWeeklySummaries } from './weeklySummary';

/**
 * Insights read on the dashboards [DECISIONS §45]: «الطلبات الواقفة» (I8), each caller within his own lists; «الملخص
 * الأسبوعي» (I9), each reader his departments' summaries (Q14 (a)).
 */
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

insightsRouter.get(
  '/weekly',
  requireAuth(),
  noStore,
  validate(weeklySummaryQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = req.query as unknown as z.infer<typeof weeklySummaryQuerySchema>;
    res.json(await listWeeklySummaries(req, { department: q.department || undefined, page: q.page }));
  }),
);
