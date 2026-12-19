import { DOC_NUMBER_RECORDS, normalizeDocNumber } from '@eayni/shared';
import type { AuthedRequest } from '../http/context';
import { actorFrom } from '../http/context';
import { canAccessRecord, hasRecordAccess } from '../access/registry';
import { recordAudit } from '../audit/service';
import { Counter } from '../numbering/model';
import { Department } from '../org/model';
import { logger } from '../../logger';

/**
 * Search by document number [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §3.1] — I1.
 *
 * The module that owns a record type registers how to find the records that carry a number (`registerNumberLookup`),
 * in its own `index.ts`; only it reads its collection. The search asks the lookups registered for the prefix
 * (`DOC_NUMBER_RECORDS`), then keeps the records the caller may read through the type's record-access check — the same
 * check that guards the record's files and comments. A type with no access check is never searchable (fail closed):
 * the core fallback "scope `all` on the calling resource" does not apply here.
 *
 * «مو موجود» and «ما عندك صلاحية» are one answer: `200 { number, results: [] }`, deep-equal in both cases.
 */
export interface NumberHit {
  /** The id the type's access check reads. */
  id: string;
  /** The record's title in its module's words (never a sensitive field). */
  label: string;
  /** The page's id when it is not `id` (a department file opened by its source: `/ops/requests/:sub/:linkId`). */
  linkId?: string;
  /** The page's second key (the source type of a department file). */
  sub?: string;
  /** The department the record sits with, when it is not the module's (a ticket's target department). */
  departmentCode?: string;
}
/** Finds the records that carry an exact number; `req` lets a module pick the caller's page (a recipient's view). */
export type NumberLookup = (number: string, req: AuthedRequest) => Promise<NumberHit[]>;
interface Registration {
  departmentCode: string;
  lookup: NumberLookup;
}
const lookups = new Map<string, Registration>();

/** Register how a record type is found by its number; called once by the owning module. */
export function registerNumberLookup(type: string, departmentCode: string, lookup: NumberLookup): void {
  lookups.set(type, { departmentCode, lookup });
}
export function hasNumberLookup(type: string): boolean {
  return lookups.has(type);
}
/** A lookup over a resolver that already finds one record by id or number. */
export function singleHit(fn: (n: string) => Promise<{ id: string; label: string } | null>): NumberLookup {
  return async (n) => {
    const r = await fn(n);
    return r ? [{ id: r.id, label: r.label }] : [];
  };
}

export interface NumberResult {
  type: string;
  id: string;
  linkId?: string;
  sub?: string;
  label: string;
  departmentCode: string;
}
export interface NumberSearchResponse {
  /** The normalized number, or the prefix and sequence when no year was typed; null when the text is not a number. */
  number: string | null;
  results: NumberResult[];
}

/** Years a prefix has numbers in, from the counters (a number typed without its year — Q17). */
async function yearsOf(prefix: string, seq: number): Promise<string[]> {
  const rows = await Counter.find({ key: new RegExp(`^${prefix}-\\d{4}$`), seq: { $gte: seq } })
    .select('key')
    .lean();
  return rows.map((r) => r.key.slice(prefix.length + 1)).sort((a, b) => b.localeCompare(a));
}

async function callerDepartmentCode(req: AuthedRequest): Promise<string | null> {
  const id = req.auth.user.departmentId;
  if (!id) return null;
  const d = await Department.findById(id).select('code').lean();
  return d?.code ?? null;
}

async function allowed(req: AuthedRequest, type: string, id: string): Promise<boolean> {
  if (!hasRecordAccess(type)) return false;
  try {
    return await canAccessRecord(req, type, id);
  } catch (err) {
    logger.warn({ err, type }, 'number search: access check failed; the record is left out');
    return false;
  }
}

/**
 * The records of `types` that carry one of `numbers` and that the caller may read, the caller's own department first.
 * Every lookup runs, found or not, so the work does not depend on what the caller may see.
 */
export async function findByNumber(req: AuthedRequest, numbers: string[], types: readonly string[]): Promise<NumberResult[]> {
  const found = await Promise.all(
    numbers.flatMap((n) =>
      types.map(async (type) => {
        const reg = lookups.get(type);
        if (!reg) return [];
        let hits: NumberHit[] = [];
        try {
          hits = await reg.lookup(n, req);
        } catch (err) {
          logger.warn({ err, type }, 'number search: lookup failed');
        }
        const kept = await Promise.all(hits.map(async (h) => ((await allowed(req, type, h.id)) ? h : null)));
        return kept
          .filter((h): h is NumberHit => !!h)
          .map((h) => ({
            type,
            id: h.id,
            ...(h.linkId ? { linkId: h.linkId } : {}),
            ...(h.sub ? { sub: h.sub } : {}),
            label: h.label,
            departmentCode: h.departmentCode ?? reg.departmentCode,
          }));
      }),
    ),
  );
  const results = found.flat();
  // The caller's own department first, then the order of the prefix's table (Q18).
  const mine = await callerDepartmentCode(req);
  const rank = (r: NumberResult) => (r.departmentCode === mine ? 0 : 1);
  return results.sort((a, b) => rank(a) - rank(b));
}

export async function searchByNumber(req: AuthedRequest, raw: string): Promise<NumberSearchResponse> {
  const q = normalizeDocNumber(raw);
  const shown = q.ok ? (q.number ?? `${q.prefix}-${q.seq}`) : null;
  const types = q.ok ? (DOC_NUMBER_RECORDS[q.prefix] ?? []) : [];
  let results: NumberResult[] = [];
  if (q.ok && types.length) {
    const numbers = q.number ? [q.number] : (await yearsOf(q.prefix, Number(q.seq))).map((y) => `${q.prefix}-${y}-${q.seq}`);
    results = await findByNumber(req, numbers, types);
  }
  // One entry per search (Q19): the number and how many results, never a record's content.
  await recordAudit(actorFrom(req), {
    action: 'search',
    resource: 'records.number',
    meta: { number: shown, results: results.length },
  });
  return { number: shown, results };
}
