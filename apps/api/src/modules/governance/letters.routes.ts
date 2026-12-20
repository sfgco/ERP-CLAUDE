import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  govLetterEditSchema,
  govLetterInputSchema,
  govLetterListQuerySchema,
  govReturnSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import { noStore } from '../../core/http/cache';
import { sendHtml } from '../../core/templates/render';
import { requireManager } from './access';
import * as letters from './letters.service';
import { docxFileName, letterDocx, letterHtml, letterParts } from './letters.output';

/**
 * «الخطابات الصادرة» [DECISIONS §34 GOV-r د], mounted at `/api/v1/governance/letters`. Who may call a route is checked
 * before its body is read (403 before 400); a letter outside the caller's circle answers 404.
 */
export const lettersRouter = Router();
type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    res.status(status).json(await fn(req as AuthedRequest));
  });
const gate =
  (check: (req: AuthedRequest) => unknown): RequestHandler =>
  (req, _res, next) => {
    Promise.resolve()
      .then(() => check(req as AuthedRequest))
      .then(() => next(), next);
  };
const step = (s: Parameters<typeof letters.requireStep>[2]) =>
  gate((req) => letters.requireStep(req, req.params.id, s));
const r = lettersRouter;

r.get(
  '/meta',
  ...authed,
  json((req) => letters.lettersMeta(req)),
);
// Settings: read by Governance and the executive, edited by the Governance manager (as the other Governance settings).
r.get(
  '/settings',
  ...authed,
  json((req) => letters.listLetterSettings(req)),
);
r.put(
  '/settings/:key',
  ...authed,
  gate((req) => requireManager(req, 'تعديل إعدادات الخطابات الصادرة')),
  validate(
    z.object(
      { value: z.unknown() },
      { required_error: 'القيمة مطلوبة', invalid_type_error: 'القيمة مطلوبة' },
    ),
  ),
  json((req) => letters.setLetterSetting(req, req.params.key, (req.body as { value: unknown }).value)),
);

r.get(
  '/',
  ...authed,
  noStore,
  validate(govLetterListQuerySchema, 'query'),
  json((req) => letters.listLetters(req, req.query as never)),
);
r.post(
  '/',
  ...authed,
  gate((req) => letters.requireAuthor(req)),
  validate(govLetterInputSchema),
  json((req) => letters.createLetter(req, req.body), 201),
);
r.get(
  '/:id',
  ...authed,
  noStore,
  json((req) => letters.getLetter(req, req.params.id)),
);
r.put(
  '/:id',
  ...authed,
  step('edit'),
  validate(govLetterEditSchema),
  json((req) => letters.editLetter(req, req.params.id, req.body)),
);
r.post(
  '/:id/hold',
  ...authed,
  step('hold'),
  json((req) => letters.holdLetterNumber(req, req.params.id)),
);
r.post(
  '/:id/submit',
  ...authed,
  step('submit'),
  json((req) => letters.submitLetter(req, req.params.id)),
);
r.post(
  '/:id/forward',
  ...authed,
  step('forward'),
  json((req) => letters.forwardLetter(req, req.params.id)),
);
r.post(
  '/:id/return',
  ...authed,
  step('return_any'),
  validate(govReturnSchema),
  json((req) => letters.returnLetter(req, req.params.id, (req.body as { reason: string }).reason)),
);
r.post(
  '/:id/approve',
  ...authed,
  step('approve'),
  json((req) => letters.approveLetter(req, req.params.id)),
);
r.post(
  '/:id/cancel',
  ...authed,
  step('cancel'),
  json((req) => letters.cancelLetter(req, req.params.id)),
);

// ---- The outputs: the print page and the editable Word file, each logged in the letter's log ---------------------
r.get(
  '/:id/print',
  ...authed,
  asyncHandler(async (req, res) => {
    const l = await letters.loadForOutput(req as AuthedRequest, req.params.id);
    const html = letterHtml(await letterParts(l));
    await letters.logOutput(req as AuthedRequest, l, 'printed');
    res.setHeader('Cache-Control', 'no-store');
    sendHtml(res, html);
  }),
);
r.get(
  '/:id/docx',
  ...authed,
  asyncHandler(async (req, res) => {
    const l = await letters.loadForOutput(req as AuthedRequest, req.params.id);
    const parts = await letterParts(l);
    const buffer = await letterDocx(parts);
    await letters.logOutput(req as AuthedRequest, l, 'downloaded');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="letter.docx"; filename*=UTF-8''${encodeURIComponent(docxFileName(parts))}`,
    );
    res.send(buffer);
  }),
);
