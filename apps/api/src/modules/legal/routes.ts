import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  legalAttachInboundSchema,
  legalCompleteInputSchema,
  legalDiscardInboundSchema,
  legalInboundMailSchema,
  legalListQuerySchema,
  legalReplyInputSchema,
  legalRequestInputSchema,
  legalResendInputSchema,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import type { AuthedRequest } from '../../core/http/context';
import { requireAuth } from '../../core/auth/middleware';
import * as svc from './service';
import { legalSummary } from './reports';
import * as inbound from './inbound';
import * as states from './states';
import { requireResender, resendRequest } from './resend';

/**
 * Legal Affairs API [LEG; docs/LEGAL_PLAN.md], mounted at `/api/v1/legal`. Who may call a route is checked before its
 * body or query is read, so a caller without the right is told so (403) whatever he sent; a request outside the
 * caller's circle answers 404 (golden rule 1; answer d).
 */
export const legalRouter = Router();
type Handler = (req: AuthedRequest) => Promise<unknown>;
const authed: RequestHandler[] = [requireAuth()];
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    const out = await fn(req as AuthedRequest);
    if (out === undefined) res.status(204).end();
    else res.status(status).json(out);
  });
/** 403 before 400: the check runs before `validate`. */
const gate =
  (check: (req: AuthedRequest) => Promise<unknown>): RequestHandler =>
  (req, _res, next) => {
    check(req as AuthedRequest).then(() => next(), next);
  };
const place = gate((req) => svc.requirePlace(req));
const sender = gate((req) => svc.requireSender(req));
const officer = (step: string) => gate((req) => svc.requireOfficer(req, step));
const manager = () => gate((req) => svc.requireLegalManager(req));
/** The dev simulator: refused in production with the reason, before the body is read. */
const devOnly: RequestHandler = (_req, _res, next) => {
  try {
    inbound.requireDevMail();
    next();
  } catch (e) {
    next(e);
  }
};
const inboundQuery = z.object({ match: z.enum(['unmatched', 'all'], { errorMap: () => ({ message: 'القائمة: غير المطابقة أو الكل' }) }).default('unmatched') });
const r = legalRouter;

// ---- l1: meta, «الطلبات القانونية», «طلب قانوني جديد», the request page, «البريد الصادر», settings ---------------
r.get('/meta', ...authed, json((req) => svc.legalMeta(req)));
r.get('/requests', ...authed, place, validate(legalListQuerySchema, 'query'), json((req) => svc.listRequests(req, req.query as never)));
r.post('/requests', ...authed, sender, validate(legalRequestInputSchema), json((req) => svc.createRequest(req, req.body), 201));
r.get('/requests/:id', ...authed, place, json((req) => svc.getRequest(req, req.params.id)));
r.post('/requests/:id/send-again', ...authed, officer('إعادة إرسال البريد إلى الممثل القانوني'), json((req) => svc.sendAgain(req, req.params.id)));
r.get('/outbox', ...authed, officer('البريد الصادر'), json((req) => svc.listOutbox(req)));
r.get('/outbox/:id', ...authed, officer('البريد الصادر'), json((req) => svc.getOutboxMessage(req, req.params.id)));
r.get('/settings', ...authed, officer('إعدادات الشؤون القانونية'), json((req) => svc.listLegalSettings(req)));
r.put('/settings/:key', ...authed, manager(), validate(z.object({ value: z.unknown() })), json((req) => svc.setLegalSetting(req, req.params.key, (req.body as { value: unknown }).value)));

// ---- l2: the officer's steps, the inbound port and «ردود غير مطابقة» [LEG §1.2, §1.7, §3; answer c] --------------
r.post('/requests/:id/start-review', ...authed, officer('بدء المراجعة'), json((req) => states.startReview(req, req.params.id)));
r.post('/requests/:id/reply', ...authed, officer('الرد القانوني داخل المنصة'), validate(legalReplyInputSchema), json((req) => states.officerReply(req, req.params.id, req.body)));
r.post('/requests/:id/complete', ...authed, officer('إكمال الطلب'), validate(legalCompleteInputSchema), json((req) => states.completeRequest(req, req.params.id, req.body)));
r.get('/inbound', ...authed, officer('«ردود غير مطابقة»'), validate(inboundQuery, 'query'), json((req) => inbound.listInbound(req, (req.query as { match: 'unmatched' | 'all' }).match)));
r.post('/inbound/simulate', ...authed, officer('محاكاة رد الممثل القانوني'), devOnly, validate(legalInboundMailSchema), json((req) => inbound.simulateInbound(req, req.body), 201));
r.get('/inbound/:id', ...authed, officer('«ردود غير مطابقة»'), json((req) => inbound.getInbound(req, req.params.id)));
r.post('/inbound/:id/attach', ...authed, officer('إرفاق الرد بطلب'), validate(legalAttachInboundSchema), json((req) => inbound.attachInbound(req, req.params.id, req.body)));
r.post('/inbound/:id/discard', ...authed, officer('استبعاد الرد'), validate(legalDiscardInboundSchema), json((req) => inbound.discardInbound(req, req.params.id, req.body)));

// ---- l3: «تعديل وإعادة إرسال» with the version history [LEG §1.5, §1.6, §3] -------------------------------------
const resender = gate((req) => requireResender(req, req.params.id));
r.post('/requests/:id/resend', ...authed, resender, validate(legalResendInputSchema), json((req) => resendRequest(req, req.params.id, req.body)));

// ---- l4: «ملخص الطلبات القانونية» [LEG §1.8; plan §7.2] — the registers live on the core export builder ----------
r.get('/summary', ...authed, place, json((req) => legalSummary(req)));
