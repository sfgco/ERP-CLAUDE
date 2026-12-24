import type { ClientSession } from 'mongoose';
import type { AuditAction } from '@eayni/shared';
import type { Actor } from '../http/context';
import { AuditLog } from './model';

export interface AuditEntry {
  action: AuditAction;
  resource: string;
  resourceId?: string;
  before?: unknown;
  after?: unknown;
  sensitive?: boolean;
  meta?: Record<string, unknown>;
}

const STRIP = new Set(['passwordHash', 'totpSecret', 'totpPendingSecret', 'tokenHash', '__v']);

function clean(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const src =
    typeof (value as { toObject?: () => unknown }).toObject === 'function'
      ? ((value as { toObject: () => Record<string, unknown> }).toObject() as Record<string, unknown>)
      : (value as Record<string, unknown>);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (STRIP.has(k)) continue;
    out[k] = v;
  }
  return out;
}

export function changedFields(before: unknown, after: unknown): string[] {
  const b = (clean(before) ?? {}) as Record<string, unknown>;
  const a = (clean(after) ?? {}) as Record<string, unknown>;
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  const out: string[] = [];
  for (const k of keys) {
    if (k === 'updatedAt' || k === 'createdAt') continue;
    if (JSON.stringify(b[k]) !== JSON.stringify(a[k])) out.push(k);
  }
  return out;
}

// ---- The document number the log screen shows (QA ADM-1, owner 2026-12-24) -------------------------------------------
/**
 * The fields of an entry's own snapshot that carry the record's reference number, in order: the numbering service's
 * `number` (`CSR-2026-00001`, `PRQ-…`), the employee number, and a `code` only when it has a reference number's shape
 * (`CTR-SRV-2026-00001`) — a technical code (`business_development`, `pos_1_1`) is not a document number.
 */
const NUMBER_FIELDS = ['number', 'employeeNumber'] as const;
const REFERENCE_CODE = /^[A-Z][A-Z0-9]*(?:[-/][A-Z0-9]+)+$/;
const SNAPSHOTS = ['after', 'before', 'meta'] as const;
const MAX_NUMBER_LENGTH = 60;

/** The document number an entry carries in its own snapshot (after, then before, then meta), or null. */
export function documentNumberOf(entry: {
  before?: unknown;
  after?: unknown;
  meta?: unknown;
}): string | null {
  for (const part of SNAPSHOTS) {
    const o = entry[part];
    if (!o || typeof o !== 'object' || Array.isArray(o)) continue;
    const rec = o as Record<string, unknown>;
    for (const k of NUMBER_FIELDS) {
      const v = typeof rec[k] === 'string' ? (rec[k] as string).trim() : '';
      if (v && v.length <= MAX_NUMBER_LENGTH) return v;
    }
    const code = rec.code;
    if (typeof code === 'string' && code.length <= MAX_NUMBER_LENGTH && REFERENCE_CODE.test(code))
      return code;
  }
  return null;
}

/**
 * The same choice as `documentNumberOf`, as an aggregation expression over one entry — the same rules (a string, trimmed,
 * not empty, at most 60 characters; a code of a reference number's shape), so an empty or over-long value on one field
 * never hides a valid one on the next.
 */
function documentNumberExpr(): Record<string, unknown> {
  const isString = (path: string) => ({ $eq: [{ $type: path }, 'string'] });
  const str = (path: string) => ({
    $cond: [
      isString(path),
      {
        $let: {
          vars: { t: { $trim: { input: path } } },
          in: {
            $cond: [
              {
                $and: [
                  { $gt: [{ $strLenCP: '$$t' }, 0] },
                  { $lte: [{ $strLenCP: '$$t' }, MAX_NUMBER_LENGTH] },
                ],
              },
              '$$t',
              null,
            ],
          },
        },
      },
      null,
    ],
  });
  const ref = (path: string) => ({
    $cond: [
      isString(path),
      {
        $cond: [
          {
            $and: [
              { $regexMatch: { input: path, regex: REFERENCE_CODE.source } },
              { $lte: [{ $strLenCP: path }, MAX_NUMBER_LENGTH] },
            ],
          },
          path,
          null,
        ],
      },
      null,
    ],
  });
  return {
    $ifNull: [
      ...SNAPSHOTS.flatMap((s) => [...NUMBER_FIELDS.map((k) => str(`$${s}.${k}`)), ref(`$${s}.code`)]),
      null,
    ],
  };
}

/**
 * Each entry with its `documentNumber`: its own snapshot's number, else the number the same record's earliest entry
 * carries (an update or a transition rarely repeats it; the record's creation does) — read from this collection only,
 * one query for the page, so no module's model is imported. Null when neither has one: the screen then shows the short
 * internal id. Bounded by the page (≤ 200 entries).
 */
export async function withDocumentNumbers<
  T extends {
    resource: string;
    resourceId?: string | null;
    before?: unknown;
    after?: unknown;
    meta?: unknown;
  },
>(items: T[]): Promise<(T & { documentNumber: string | null })[]> {
  const key = (resource: string, resourceId: unknown) => `${resource}\u0000${String(resourceId)}`;
  const own = items.map((i) => documentNumberOf(i));
  const missing = items.filter((i, n) => !own[n] && i.resourceId);
  const found = new Map<string, string>();
  if (missing.length) {
    const rows = await AuditLog.aggregate<{ _id: { resource: string; resourceId: string }; n: string }>([
      {
        $match: {
          resourceId: { $in: [...new Set(missing.map((i) => String(i.resourceId)))] },
          resource: { $in: [...new Set(missing.map((i) => i.resource))] },
          // A record's views pile up and never carry its number (QA ADM-1 review).
          action: { $ne: 'view' },
        },
      },
      { $project: { resource: 1, resourceId: 1, at: 1, n: documentNumberExpr() } },
      { $match: { n: { $nin: [null, ''] } } },
      { $sort: { at: 1 } },
      { $group: { _id: { resource: '$resource', resourceId: '$resourceId' }, n: { $first: '$n' } } },
    ]);
    for (const r of rows) {
      const n = String(r.n).trim();
      if (n && n.length <= MAX_NUMBER_LENGTH) found.set(key(r._id.resource, r._id.resourceId), n);
    }
  }
  return items.map((i, n) => ({
    ...i,
    documentNumber: own[n] ?? (i.resourceId ? (found.get(key(i.resource, i.resourceId)) ?? null) : null),
  }));
}

/** Write one audit record. Called by every service that mutates data, and by sensitive reads. */
export async function recordAudit(actor: Actor, entry: AuditEntry, session?: ClientSession): Promise<void> {
  const before = clean(entry.before);
  const after = clean(entry.after);
  await AuditLog.create(
    [
      {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRoles: actor.roleCodes,
        system: actor.system ?? false,
        action: entry.action,
        resource: entry.resource,
        resourceId: entry.resourceId,
        before,
        after,
        changedFields: entry.action === 'update' ? changedFields(before, after) : [],
        sensitive: entry.sensitive ?? false,
        ip: actor.ip,
        requestId: actor.requestId,
        meta: entry.meta,
      },
    ],
    { session },
  );
}
