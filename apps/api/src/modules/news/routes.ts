import { Router } from 'express';
import { z } from 'zod';
import { arabicSearchRegex, createNewsSchema, listNewsQuerySchema, newsDecisionSchema, newsSeenSchema, updateNewsSchema, type CreateNewsInput, type NewsSeenInput } from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import { Attachment } from '../../core/files/model';
import { Department } from '../../core/org/model';
import { News } from './model';
import * as svc from './service';
import { markSeen, recordOpened } from './notices';

export const newsRouter = Router();

newsRouter.get(
  '/departments',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    // EP6: whether this user may issue a circular (the executive only — the server checks it again on every write).
    res.json({ items: await svc.publishableDepartments(req.auth.user), canCircular: svc.mayIssueCircular(req) });
  }),
);

newsRouter.get(
  '/',
  requireAuth(),
  authorize('news', 'view'),
  validate(listNewsQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = req.query as unknown as z.infer<typeof listNewsQuerySchema>;
    const now = new Date();
    const filter: Record<string, unknown> = { deletedAt: null, ...(await svc.visibilityFilter(req.auth.user, req.authz!, now)) };
    if (q.view === 'feed') Object.assign(filter, { state: 'published', publishFrom: { $lte: now }, $and: [{ $or: [{ publishTo: null }, { publishTo: { $gte: now } }] }] });
    if (q.view === 'archive') Object.assign(filter, { $and: [{ $or: [{ state: 'archived' }, { state: 'published', publishTo: { $lt: now } }] }] });
    if (q.view === 'pending') filter.state = 'pending_approval';
    if (q.view === 'manage') filter.state = { $ne: 'archived' };
    if (q.departmentCode) filter.departmentCode = q.departmentCode;
    // EP6: an item with no kind is «خبر».
    if (q.kind === 'circular') filter.kind = 'circular';
    if (q.kind === 'news') filter.kind = { $ne: 'circular' };
    if (q.q) filter.title = arabicSearchRegex(q.q);
    const sort: Record<string, 1 | -1> = q.view === 'feed' ? { pinned: -1, publishedAt: -1 } : { updatedAt: -1 };
    const [items, total] = await Promise.all([
      News.find(filter).sort(sort).skip((q.page - 1) * q.limit).limit(q.limit).select('-body').lean(),
      News.countDocuments(filter),
    ]);
    const depts = await Department.find({ _id: { $in: items.map((i) => i.departmentId) } }).select('nameAr').lean();
    const names = new Map(depts.map((d) => [String(d._id), d.nameAr]));
    res.json({ items: items.map((i) => ({ ...i, departmentName: names.get(String(i.departmentId)) })), total, page: q.page, limit: q.limit });
  }),
);

/**
 * DECISIONS §52 ب: the page marks what it showed as seen — the items of the top notice (`ids`), or every item still
 * unseen when the first-entry list is closed (`all`). Only the viewer's own live, unseen items are written.
 */
newsRouter.post(
  '/seen',
  requireAuth(),
  authorize('news', 'view'),
  validate(newsSeenSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await markSeen(req.auth.user, req.body as NewsSeenInput));
  }),
);

newsRouter.post(
  '/',
  requireAuth(),
  authorize('news', 'create'),
  validate(createNewsSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await svc.createNews(req, req.body as CreateNewsInput));
  }),
);

newsRouter.get(
  '/:id',
  requireAuth(),
  authorize('news', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const n = await svc.findVisible(req, req.params.id);
    const [attachments, dept, audience, caps, hist] = await Promise.all([
      Attachment.find({ _id: { $in: [...n.attachmentIds, ...(n.coverAttachmentId ? [n.coverAttachmentId] : [])] } }).select('originalName mimeType size').lean(),
      Department.findById(n.departmentId).select('nameAr').lean(),
      // DECISIONS §52 ب: an item for several departments names them.
      n.audienceAll ? [] : Department.find({ _id: { $in: n.audienceDepartmentIds } }).select('nameAr').sort({ code: 1 }).lean(),
      svc.viewerCapabilities(req.auth.user, n, req),
      svc.history(String(n._id)),
      // Opening an item is seeing it (DECISIONS §52 ب).
      recordOpened(req.auth.user, n),
    ]);
    res.json({
      ...n.toObject(),
      attachments,
      departmentName: dept?.nameAr,
      audienceDepartmentNames: audience.map((d) => d.nameAr),
      ...caps,
      history: hist,
    });
  }),
);

newsRouter.patch(
  '/:id',
  requireAuth(),
  authorize('news', 'view'),
  validate(updateNewsSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.updateNews(req, await svc.findVisible(req, req.params.id), req.body as Partial<CreateNewsInput>));
  }),
);

newsRouter.post('/:id/submit', requireAuth(), authorize('news', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await svc.submitNews(req, await svc.findVisible(req, req.params.id)));
}));

newsRouter.post(
  '/:id/decide',
  requireAuth(),
  authorize('news', 'view'),
  validate(newsDecisionSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { approve, reason } = req.body as z.infer<typeof newsDecisionSchema>;
    res.json(await svc.decideNews(req, await svc.findVisible(req, req.params.id), approve, reason));
  }),
);

newsRouter.post('/:id/archive', requireAuth(), authorize('news', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await svc.archiveNews(req, await svc.findVisible(req, req.params.id)));
}));

newsRouter.post(
  '/:id/pin',
  requireAuth(),
  authorize('news', 'view'),
  validate(z.object({ pinned: z.boolean() })),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await svc.setPinned(req, await svc.findVisible(req, req.params.id), (req.body as { pinned: boolean }).pinned));
  }),
);
