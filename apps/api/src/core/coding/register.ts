import type { FilterQuery } from 'mongoose';
import {
  arabicSearchRegex,
  codingRegisterQuerySchema,
  type CodingRegisterQuery,
  type RoleAssignment,
  zodIssues,
} from '@eayni/shared';
import type { AuthedRequest, Authz } from '../http/context';
import { badRequest } from '../http/errors';
import { resolveTeamUserIds } from '../rbac/scope';
import { effectivePermission } from '../rbac/service';
import { riyadhDayRange } from '../dates/businessDays';
import { DocumentCode, type DocumentCodeDoc } from './model';
import { viewsOf, type CodeView } from './service';
import { isSensitiveCodedType, openLinkFor, sensitiveCodedTypes } from './access';

/**
 * «سجل الترميز» [the owner's request for NUM1; POL-ADM-001 control 7; DECISIONS §47 C10, §52 ز]: every issued number with
 * its document's type and classification, issue date, responsible department, state and page — searched and exported.
 * What a caller reads is the server's decision:
 * - the rows: every department's staff, Governance and the executive read the whole register (§52 ز); an export reads the
 *   export's reach (C10: Governance and the executive every number, a department manager his department's);
 * - a row's link: only when the caller may open the document itself, by the owning module's own check (access.ts);
 * - a row's content (title, issuer, reasons, the sender of an incoming document): for one who may open the document, and
 *   for C10's readers in their reach (`coding.register.details`) unless the type is sensitive. Any other row shows only
 *   its code, its type and classification, its department, its dates and its state («restricted»).
 */
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Reach = Pick<Authz, 'scope' | 'departmentIds'>;
export interface RegisterReader {
  /** The rows the caller reads. */
  list: Reach;
  /** The rows he reads in full whatever the document's own check says (C10's readers), or null. */
  details: Reach | null;
  userId: string;
  /** The caller, for each document's own check; without it no row has a link. */
  req?: AuthedRequest;
}

/** The grant of C10's readers: the rows read in full whatever the document's own check (roles.ts). */
export const REGISTER_DETAILS_RESOURCE = 'coding.register.details';

/**
 * The caller's reach on the register: `view` the rows he reads (null — 403), `details` the rows he reads in full. §52 ز
 * «لجميع الأقسام»: whoever belongs to a department reads every row; an account with no department (a technical account)
 * reads the register only as one of C10's readers (the executive), never by the base role alone.
 */
export async function readerReachOf(
  req: AuthedRequest,
): Promise<{ view: Reach | null; details: Reach | null }> {
  const user = req.auth.user;
  const roles = user.roles as RoleAssignment[];
  const dept = user.departmentId ? String(user.departmentId) : undefined;
  const uid = String(user._id);
  const [view, details] = await Promise.all([
    effectivePermission(roles, dept, 'coding.register', 'view', uid),
    effectivePermission(roles, dept, REGISTER_DETAILS_RESOURCE, 'view', uid),
  ]);
  return { view: view && (dept || details) ? view : null, details };
}

/** A row as the caller reads it: its link only if he may open the document; `restricted` when its content is held back. */
export type RegisterRow = Omit<CodeView, 'link'> & { link: string | null; restricted: boolean };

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

async function scopeOf(authz: Reach, userId: string): Promise<FilterQuery<DocumentCodeDoc>> {
  if (authz.scope === 'all') return {};
  if (authz.scope === 'department') return { departmentId: { $in: authz.departmentIds } };
  const ids = authz.scope === 'team' ? [userId, ...(await resolveTeamUserIds(userId))] : [userId];
  return { 'issuedBy.userId': { $in: ids } };
}

/** The rows whose content the reader sees by his details grant (never a sensitive type), as a filter; null when none. */
async function detailsFilter(reader: RegisterReader): Promise<FilterQuery<DocumentCodeDoc> | null> {
  if (!reader.details) return null;
  const sensitive = sensitiveCodedTypes();
  const reach = await scopeOf(reader.details, reader.userId);
  return sensitive.length ? { $and: [reach, { documentType: { $nin: sensitive } }] } : reach;
}

export async function registerFilter(
  q: Partial<RegisterFilters>,
  reader: RegisterReader,
): Promise<FilterQuery<DocumentCodeDoc>> {
  const and: FilterQuery<DocumentCodeDoc>[] = [await scopeOf(reader.list, reader.userId)];
  const text = q.q?.trim();
  if (text) {
    const word = arabicSearchRegex(text);
    const byCode = { code: { $regex: escape(text.toUpperCase()) } };
    // A row's title and sender are searched only where the reader sees them by his grant: a search must not tell him which
    // restricted row names a person or a party (§52 ز). The code is searched everywhere.
    const details = await detailsFilter(reader);
    const byContent = {
      $or: [
        { title: word },
        { 'incoming.originalNumber': { $regex: escape(text), $options: 'i' } },
        { 'incoming.senderName': word },
      ],
    };
    and.push(details ? { $or: [byCode, { $and: [details, byContent] }] } : byCode);
  }
  if (q.type) and.push({ type: q.type });
  if (q.classification) and.push({ classification: q.classification });
  if (q.departmentId) and.push({ departmentId: q.departmentId });
  if (q.state) and.push({ state: q.state });
  const range = riyadhDayRange(q.from || undefined, q.to || undefined);
  if (range) and.push({ issuedAt: range });
  return { $and: and };
}

/** At most `n` checks at a time: each row asks its document's own module. */
async function mapLimit<T, R>(items: readonly T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const k = next++;
      out[k] = await fn(items[k]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** Only the code, the type and classification, the department, the dates and the state (§52 ز). */
function restrict(v: CodeView): RegisterRow {
  return {
    ...v,
    documentType: '',
    documentId: '',
    title: '',
    link: null,
    issuedBy: { userId: null, nameAr: '' },
    amendmentReason: '',
    cancelledBy: null,
    cancelReason: '',
    incoming: null,
    restricted: true,
  };
}

/** The rows as this reader reads them: each with its link or none, its content or only its code and state. */
export async function presentRows(
  rows: readonly (DocumentCodeDoc & { _id?: unknown })[],
  reader: RegisterReader,
): Promise<RegisterRow[]> {
  const views = await viewsOf(rows);
  const details = reader.details;
  const team =
    details && (details.scope === 'team' || details.scope === 'own')
      ? new Set([reader.userId, ...(details.scope === 'team' ? await resolveTeamUserIds(reader.userId) : [])])
      : null;
  const byGrant = (v: CodeView) =>
    !!details &&
    !isSensitiveCodedType(v.documentType) &&
    (details.scope === 'all' ||
      (details.scope === 'department' && details.departmentIds.includes(v.departmentId)) ||
      (!!team && !!v.issuedBy.userId && team.has(v.issuedBy.userId)));
  return mapLimit(views, 8, async (v): Promise<RegisterRow> => {
    const link = reader.req ? await openLinkFor(reader.req, v) : null;
    return link || byGrant(v) ? { ...v, link, restricted: false } : restrict(v);
  });
}

export async function listRegister(q: CodingRegisterQuery, reader: RegisterReader) {
  const filter = await registerFilter(q, reader);
  const [rows, total] = await Promise.all([
    DocumentCode.find(filter)
      .sort({ issuedAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    DocumentCode.countDocuments(filter),
  ]);
  return { items: await presentRows(rows, reader), total, page: q.page, limit: q.limit };
}

/** One number inside the caller's reach, or null (a number outside it is not found — 404, never a hint). */
export async function registerRow(code: string, reader: RegisterReader): Promise<RegisterRow | null> {
  const filter = await registerFilter({}, reader);
  const row = await DocumentCode.findOne({
    $and: [filter, { code: String(code).trim().toUpperCase() }],
  }).lean();
  return row ? (await presentRows([row], reader))[0]! : null;
}

/** The export's rows: the same filter and presentation as the list, in the export's reach. */
export async function exportRegister(filters: unknown, reader: RegisterReader, limit: number) {
  const q = parseRegisterFilters(filters);
  const rows = await DocumentCode.find(await registerFilter(q, reader))
    .sort({ issuedAt: -1, _id: -1 })
    .limit(limit)
    .lean();
  return presentRows(rows, reader);
}
