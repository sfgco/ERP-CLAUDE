import type { NextFunction, Request, Response } from 'express';
import { AppError } from './errors';

/**
 * No JSON body may hold an array longer than this (DECISIONS §48 «رسائل الأخطاء»). zod 3 checks every item of an
 * over-long array before it reports the size limit (GHSA-mrhx-c7xc-m3w5): a 2 MB `[0,0,…]` gave a million issues,
 * ~3 s and ~660 MB in one container. zod 4.6.6 stops at a list's own size limit (DECISIONS §48 «zod 4»), but a list
 * without one is still read item by item, so this limit stays before any schema. The largest list a form takes is 1,000
 * rows (the applicants' import), so 5,000 refuses only what no form sends. The local file upload streams raw bytes and is
 * not JSON.
 */
export const MAX_JSON_ARRAY_ITEMS = 5000;

/** True when the parsed value holds an array longer than `max`, at any depth (walked without recursion). */
export function hasLongArray(value: unknown, max = MAX_JSON_ARRAY_ITEMS): boolean {
  const stack: unknown[] = [value];
  while (stack.length) {
    const v = stack.pop();
    if (Array.isArray(v)) {
      if (v.length > max) return true;
      for (const item of v) if (item !== null && typeof item === 'object') stack.push(item);
    } else if (v !== null && typeof v === 'object') {
      for (const item of Object.values(v)) if (item !== null && typeof item === 'object') stack.push(item);
    }
  }
  return false;
}

/** After express.json: 413 with the app's error shape when a list in the body is too long. */
export function limitJsonArrays(req: Request, _res: Response, next: NextFunction): void {
  if (req.body !== null && typeof req.body === 'object' && hasLongArray(req.body))
    return next(new AppError(413, 'payload_too_large', 'عدد العناصر في بيانات الطلب أكبر من المسموح'));
  next();
}
