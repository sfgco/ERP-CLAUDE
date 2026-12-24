import type { FilterQuery } from 'mongoose';
import {
  arabicSearchRegex,
  codingRegisterQuerySchema,
  type CodingRegisterQuery,
  zodIssues,
} from '@eayni/shared';
import type { Authz } from '../http/context';
import { badRequest } from '../http/errors';
import { resolveTeamUserIds } from '../rbac/scope';
import { riyadhDayRange } from '../dates/businessDays';
import { DocumentCode, type DocumentCodeDoc } from './model';
import { viewsOf } from './service';

/**
 * «سجل الترميز» [the owner's request for NUM1; POL-ADM-001 control 7]: every issued number with its document's type and
 * classification, issue date, responsible department, state and page — searched and exported. What a caller reads is
 * the server's decision (C10): `all` for Governance and the executive, `department` for a department manager (his
 * department's numbers only).
 */
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export type RegisterFilters = Omit<CodingRegisterQuery, 'page' | 'limit'>;
export const registerFiltersSchema = codingRegisterQuerySchema.omit({ page: true, limit: true });

/** The export builder's filters, checked as the list's are. */
export function parseRegisterFilters(raw: unknown): RegisterFilters {
  const r = registerFiltersSchema.safeParse(raw ?? {});
  if (!r.success)
    throw badRequest(
      'عوامل تصفية سجل الترميز غير صالحة',
      zodIssues(r.error.issues).map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  return r.data;
}

async function scopeOf(
  authz: Pick<Authz, 'scope' | 'departmentIds'>,
  userId: string,
): Promise<FilterQuery<DocumentCodeDoc>> {
  if (authz.scope === 'all') return {};
  if (authz.scope === 'department') return { departmentId: { $in: authz.departmentIds } };
  const ids = authz.scope === 'team' ? [userId, ...(await resolveTeamUserIds(userId))] : [userId];
  return { 'issuedBy.userId': { $in: ids } };
}

export async function registerFilter(
  q: Partial<RegisterFilters>,
  authz: Pick<Authz, 'scope' | 'departmentIds'>,
  userId: string,
): Promise<FilterQuery<DocumentCodeDoc>> {
  const and: FilterQuery<DocumentCodeDoc>[] = [await scopeOf(authz, userId)];
  const text = q.q?.trim();
  if (text) {
    const word = arabicSearchRegex(text);
    and.push({
      $or: [
        { code: { $regex: escape(text.toUpperCase()) } },
        { title: word },
        { 'incoming.originalNumber': { $regex: escape(text), $options: 'i' } },
        { 'incoming.senderName': word },
      ],
    });
  }
  if (q.type) and.push({ type: q.type });
  if (q.classification) and.push({ classification: q.classification });
  if (q.departmentId) and.push({ departmentId: q.departmentId });
  if (q.state) and.push({ state: q.state });
  const range = riyadhDayRange(q.from || undefined, q.to || undefined);
  if (range) and.push({ issuedAt: range });
  return { $and: and };
}

export async function listRegister(q: CodingRegisterQuery, authz: Authz, userId: string) {
  const filter = await registerFilter(q, authz, userId);
  const [rows, total] = await Promise.all([
    DocumentCode.find(filter)
      .sort({ issuedAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    DocumentCode.countDocuments(filter),
  ]);
  return { items: await viewsOf(rows), total, page: q.page, limit: q.limit };
}

/** One number inside the caller's reach, or null (a number outside it is not found — 404, never a hint). */
export async function registerRow(code: string, authz: Authz, userId: string) {
  const filter = await registerFilter({}, authz, userId);
  const row = await DocumentCode.findOne({
    $and: [filter, { code: String(code).trim().toUpperCase() }],
  }).lean();
  return row ? (await viewsOf([row]))[0]! : null;
}

/** The export's rows: the same filter and reach as the list. */
export async function exportRegister(filters: unknown, authz: Authz, userId: string, limit: number) {
  const q = parseRegisterFilters(filters);
  const rows = await DocumentCode.find(await registerFilter(q, authz, userId))
    .sort({ issuedAt: -1, _id: -1 })
    .limit(limit)
    .lean();
  return viewsOf(rows);
}
