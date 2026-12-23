import { Router, type RequestHandler } from 'express';
import {
  meetingMinutesContentSchema,
  meetingMinutesCreateSchema,
  meetingMinutesListQuerySchema,
  meetingMinutesReasonSchema,
  meetingMinutesStepSchema,
} from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import type { AuthedRequest } from '../http/context';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import * as minutes from './minutes.service';

/**
 * «محاضر الاجتماعات» [EP §13; DECISIONS §47 NUM2 M1–M10], mounted on the calendar router (`/api/v1/calendar`). Every
 * route needs a session and the `calendar.minutes` grant; a step's gate is checked before its body is read (403 before
 * 400), and the service decides each record by its people.
 */
export const minutesRouter = Router();
type Handler = (req: AuthedRequest) => Promise<unknown>;
const json = (fn: Handler, status = 200): RequestHandler =>
  asyncHandler(async (req, res) => {
    res.status(status).json(await fn(req as AuthedRequest));
  });
const step =
  (s: minutes.MinutesStep): RequestHandler =>
  (req, _res, next) => {
    minutes.requireMinutesStep(req as AuthedRequest, String(req.params.id), s).then(() => next(), next);
  };
const reasonOf = (req: AuthedRequest) => (req.body as { reason: string }).reason;
const r = minutesRouter;

/** «محاضر الاجتماعات»: the minutes the caller reads. */
r.get(
  '/minutes',
  requireAuth(),
  authorize('calendar.minutes', 'view'),
  validate(meetingMinutesListQuerySchema, 'query'),
  json((req) => minutes.listMinutes(req, req.query as never)),
);
r.get(
  '/minutes/:id',
  requireAuth(),
  authorize('calendar.minutes', 'view'),
  json((req) => minutes.getMinutes(req, String(req.params.id))),
);
/** «حفظ المسودة»: the organizer's content, whole (strict: no code, number or state). */
r.put(
  '/minutes/:id',
  requireAuth(),
  authorize('calendar.minutes', 'edit'),
  step('organizer'),
  validate(meetingMinutesContentSchema),
  json((req) => minutes.saveMinutes(req, String(req.params.id), req.body)),
);
r.post(
  '/minutes/:id/submit',
  requireAuth(),
  authorize('calendar.minutes', 'edit'),
  step('organizer'),
  validate(meetingMinutesStepSchema),
  json((req) => minutes.submitMinutes(req, String(req.params.id))),
);
r.post(
  '/minutes/:id/approve',
  requireAuth(),
  authorize('calendar.minutes', 'approve'),
  step('manager'),
  validate(meetingMinutesStepSchema),
  json((req) => minutes.approveMinutes(req, String(req.params.id))),
);
r.post(
  '/minutes/:id/return',
  requireAuth(),
  authorize('calendar.minutes', 'approve'),
  step('manager'),
  validate(meetingMinutesReasonSchema),
  json((req) => minutes.returnMinutes(req, String(req.params.id), reasonOf(req))),
);
r.post(
  '/minutes/:id/cancel',
  requireAuth(),
  authorize('calendar.minutes', 'view'),
  step('cancel'),
  validate(meetingMinutesReasonSchema),
  json((req) => minutes.cancelMinutes(req, String(req.params.id), reasonOf(req))),
);
/** «إصدار معدّل»: a new draft from approved minutes, with the reason. */
r.post(
  '/minutes/:id/amend',
  requireAuth(),
  authorize('calendar.minutes', 'create'),
  step('organizer'),
  validate(meetingMinutesReasonSchema),
  json((req) => minutes.amendMinutes(req, String(req.params.id), reasonOf(req)), 201),
);

/** «محضر الاجتماع» in the meeting's details: its minutes the caller reads and whether he may write them. */
r.get(
  '/events/:id/minutes',
  requireAuth(),
  authorize('calendar.minutes', 'view'),
  json((req) => minutes.minutesOfEvent(req, String(req.params.id))),
);
r.post(
  '/events/:id/minutes',
  requireAuth(),
  authorize('calendar.minutes', 'create'),
  (req, _res, next) => {
    minutes.requireMeetingOrganizer(req as AuthedRequest, String(req.params.id)).then(() => next(), next);
  },
  validate(meetingMinutesCreateSchema),
  json((req) => minutes.createMinutes(req, String(req.params.id), req.body), 201),
);
