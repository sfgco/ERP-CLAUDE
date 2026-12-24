import { Router } from 'express';
import { asyncHandler } from '../http/async';
import { AppError } from '../http/errors';
import { actorFrom, type AuthedRequest } from '../http/context';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { recordAudit } from '../audit/service';
import { sendHtml } from '../templates/render';
import { getPrintable, printRefusal } from './service';

/** Run a permission middleware inside a handler (the document's permission is known only from its kind). */
function check(req: AuthedRequest, resource: string, action: Parameters<typeof authorize>[1]): Promise<void> {
  return new Promise((resolve, reject) =>
    authorize(resource, action)(req, {} as never, (err?: unknown) => (err ? reject(err) : resolve())),
  );
}

/**
 * `GET /api/v1/print/:kind/:id` — the printable page of one document, to save as PDF [DECISIONS §52 ط]. A session is
 * required; the document's own permission is checked, then its module reads it with its own access rules. A refusal
 * keeps its status and is shown as a page, because the button opens it in a new tab. Every print is audited as a
 * download (sensitive when the document carries personal or financial data). Never cached.
 */
export const printRouter = Router();

printRouter.get(
  '/:kind/:id',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const r = req as AuthedRequest;
    res.setHeader('Cache-Control', 'no-store');
    try {
      const def = getPrintable(String(req.params.kind));
      if (def.permission) await check(r, def.permission.resource, def.permission.action);
      const out = await def.build(r, String(req.params.id));
      await recordAudit(actorFrom(r), {
        action: 'download',
        resource: def.resource,
        resourceId: out.resourceId ?? String(req.params.id),
        sensitive: !!def.sensitive,
        meta: { print: def.kind },
      });
      sendHtml(res, out.html);
    } catch (e) {
      if (e instanceof AppError && e.status !== 401) return sendHtml(res, printRefusal(e.message), e.status);
      throw e;
    }
  }),
);
