import { Router } from 'express';
import { z } from 'zod';
import { arabicSearchRegex, paginationSchema, partyBankChangeSchema, partyBankDecisionSchema, partyCreateSchema, partyStatusSchema, partyUpdateSchema } from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import type { AuthedRequest } from '../http/context';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { Party } from './model';
import * as fin from './finance.service';

/**
 * The party master [FIN §8]. Reading: whoever holds `parties:view` — identity and tax registration only. Writing, bank
 * data and its change log: the Finance roles (`parties:edit`; the Finance manager also `parties:approve`). The system
 * admin and the executive read names and registration, never bank data (FIN §12, §13).
 */
export const partiesRouter = Router();
const listQuery = paginationSchema.extend({
  q: z.string().trim().max(120).optional(),
  role: z.enum(['customer', 'supplier', 'partner']).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
const view = [requireAuth(), authorize('parties', 'view')];
const edit = [requireAuth(), authorize('parties', 'edit')];

partiesRouter.get(
  '/',
  ...view,
  validate(listQuery, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = req.query as unknown as z.infer<typeof listQuery>;
    const filter: Record<string, unknown> = { deletedAt: null };
    if (q.role) filter.roles = q.role;
    if (q.status) filter.status = q.status;
    if (q.q)
      filter.$or = [
        { legalNameAr: arabicSearchRegex(q.q) },
        { crNumber: q.q },
        { unifiedNumber: q.q },
        { vatNumber: q.q },
      ];
    const [items, total, finance] = await Promise.all([
      Party.find(filter)
        .sort({ legalNameAr: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      Party.countDocuments(filter),
      fin.mayEditParties(req),
    ]);
    res.json({ items: items.map((p) => fin.partyView(p as never, finance)), total, page: q.page, limit: q.limit, canEdit: finance });
  }),
);
partiesRouter.post('/', ...edit, validate(partyCreateSchema), asyncHandler(async (req: AuthedRequest, res) => void res.status(201).json(await fin.createParty(req, req.body))));
partiesRouter.get('/:id', ...view, asyncHandler(async (req: AuthedRequest, res) => void res.json(await fin.getParty(req, req.params.id))));
partiesRouter.patch('/:id', ...edit, validate(partyUpdateSchema), asyncHandler(async (req: AuthedRequest, res) => void res.json(await fin.updateParty(req, req.params.id, req.body))));
partiesRouter.post(
  '/:id/status',
  requireAuth(),
  authorize('parties', 'approve'),
  validate(partyStatusSchema),
  asyncHandler(async (req: AuthedRequest, res) => void res.json(await fin.setPartyStatus(req, req.params.id, req.body.status, req.body.reason))),
);
partiesRouter.get('/:id/bank-changes', ...edit, asyncHandler(async (req: AuthedRequest, res) => void res.json(await fin.listBankChanges(req, req.params.id))));
partiesRouter.post('/:id/bank-changes', ...edit, validate(partyBankChangeSchema), asyncHandler(async (req: AuthedRequest, res) => void res.status(201).json(await fin.proposeBankChange(req, req.params.id, req.body))));
partiesRouter.post(
  '/:id/bank-changes/:changeId/decision',
  ...edit,
  validate(partyBankDecisionSchema),
  asyncHandler(async (req: AuthedRequest, res) => void res.json(await fin.decideBankChange(req, req.params.id, req.params.changeId, req.body.decision, req.body.reason))),
);
partiesRouter.get('/:id/bank', ...edit, asyncHandler(async (req: AuthedRequest, res) => void res.json(await fin.revealPartyIban(req, req.params.id))));
