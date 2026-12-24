import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { zodIssues } from '@eayni/shared';
import { logger } from '../../logger';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'غير مصرّح', code = 'unauthorized') =>
  new AppError(401, code, message);
export const forbidden = (message = 'ليست لديك صلاحية لهذا الإجراء', code = 'forbidden') =>
  new AppError(403, code, message);
export const notFound = (message = 'السجل غير موجود') => new AppError(404, 'not_found', message);
export const conflict = (message: string, details?: unknown) =>
  new AppError(409, 'conflict', message, details);

/**
 * The headline of a refused form says why (Finance phase 2 walk, point 6 — as d4cbc93 did for payments): the first
 * field message the schema wrote in Arabic, with the line it belongs to; zod's own English defaults keep the generic
 * «بيانات غير صالحة». Every message stays in `details[]` on its field.
 */
function headlineOf(issues: ZodError['issues']): string {
  const issue = issues.find((i) => /[\u0600-\u06FF]/.test(i.message));
  if (!issue) return 'بيانات غير صالحة';
  const index = issue.path.find((p) => typeof p === 'number');
  return typeof index === 'number' ? `${issue.message} (البند ${index + 1})` : issue.message;
}

/** At most this many field messages in a validation answer; `detailsTotal` then says how many there were. */
export const MAX_DETAILS = 50;

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(notFound('المسار غير موجود'));

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof ZodError) {
    // The first MAX_DETAILS issues only, with their count: a list of thousands of bad items must not become an answer
    // of megabytes (DECISIONS §48 «رسائل الأخطاء»).
    // The issues as zod 3 listed them (DECISIONS §48 «zod 4»): a wrong kind of value answers once, not once more for its length.
    const issues = zodIssues(err.issues);
    const total = issues.length;
    res.status(400).json({
      error: {
        code: 'validation_error',
        message: headlineOf(issues),
        details: issues.slice(0, MAX_DETAILS).map((i) => ({ path: i.path.join('.'), message: i.message })),
        ...(total > MAX_DETAILS ? { detailsTotal: total } : {}),
      },
    });
    return;
  }
  const e = err as { name?: string; code?: number; keyValue?: unknown; message?: string; type?: string };
  // The JSON body parser's refusals are the caller's mistake, not the server's (DECISIONS §46 «جاهزية الـAPI»).
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'invalid_json', message: 'صيغة بيانات الطلب غير صحيحة' } });
    return;
  }
  if (e?.type === 'entity.too.large') {
    res
      .status(413)
      .json({ error: { code: 'payload_too_large', message: 'حجم بيانات الطلب أكبر من المسموح' } });
    return;
  }
  // Other refusals of Express and its parsers carry their own 4xx status (an address that cannot be decoded, such as
  // `/api/v1/tasks/%E0%A4%A`; a charset the parser does not know): a client error with a generic message — never
  // their own text, which repeats the request (DECISIONS §48 «رسائل الأخطاء»).
  const status = (err as { status?: unknown }).status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: { code: 'bad_request', message: 'طلب غير صالح' } });
    return;
  }
  if (e?.name === 'MongoServerError' && e.code === 11000) {
    res
      .status(409)
      .json({ error: { code: 'duplicate', message: 'القيمة مستخدمة مسبقًا', details: e.keyValue } });
    return;
  }
  if (e?.name === 'CastError') {
    res.status(400).json({ error: { code: 'bad_request', message: 'معرّف غير صالح' } });
    return;
  }
  logger.error({ err, url: req.originalUrl, requestId: req.headers['x-request-id'] }, 'unhandled error');
  res.status(500).json({ error: { code: 'internal', message: 'حدث خطأ غير متوقع' } });
};
