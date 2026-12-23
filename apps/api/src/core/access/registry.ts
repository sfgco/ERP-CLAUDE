import type { AuthedRequest } from '../http/context';

/**
 * Record-level access registry (security review A3/A4). The module that owns a record type registers
 * a checker; files, documents and comments that hang on a record ask it before serving anything.
 * Unknown types fall back to "scope 'all' on the calling resource only".
 */
export type RecordAccessChecker = (
  req: AuthedRequest,
  recordId: string,
  ctx?: AccessContext,
) => Promise<boolean>;
const checkers = new Map<string, RecordAccessChecker>();
const sensitiveOwnerTypes = new Set<string>();

export function registerRecordAccess(recordType: string, fn: RecordAccessChecker): void {
  checkers.set(recordType, fn);
}

/** Whether the owning module registered a check for the type (the number search is fail-closed on types without one). */
export function hasRecordAccess(recordType: string): boolean {
  return checkers.has(recordType);
}

export async function canAccessRecord(
  req: AuthedRequest,
  recordType: string,
  recordId: string,
  ctx?: AccessContext,
): Promise<boolean> {
  const fn = checkers.get(recordType);
  if (fn) return fn(req, recordId, ctx);
  return req.authz?.scope === 'all';
}

/**
 * A record's own page may admit fewer readers than its files: Finance opens the files of a Sales request Operations
 * reported to it, not the request's page. The owning module registers the page's own check where the two differ; the
 * record check answers otherwise. Asked before a link to the page is drawn (QA-c SAL-4, OPS-3); a checker that fails
 * answers no, so one module's error never fails the page that asks.
 */
const pageCheckers = new Map<string, RecordAccessChecker>();
export function registerRecordPageAccess(recordType: string, fn: RecordAccessChecker): void {
  pageCheckers.set(recordType, fn);
}
/** Whether the owning module said who opens the record's page (its page check or its record check). */
export function hasRecordPageAccess(recordType: string): boolean {
  return pageCheckers.has(recordType) || checkers.has(recordType);
}
export async function canOpenRecordPage(
  req: AuthedRequest,
  recordType: string,
  recordId: string,
): Promise<boolean> {
  const fn = pageCheckers.get(recordType) ?? checkers.get(recordType);
  if (!fn) return false;
  try {
    return await fn(req, recordId);
  } catch {
    return false;
  }
}

/** Owner types whose attachments are always sensitive (audited downloads), decided by the server, not the client. */
export function registerSensitiveOwnerType(ownerType: string): void {
  sensitiveOwnerTypes.add(ownerType);
}
export function isSensitiveOwnerType(ownerType?: string | null): boolean {
  return !!ownerType && sensitiveOwnerTypes.has(ownerType);
}

/**
 * Who may read SENSITIVE attachments / documents of an owner type (go-live review E2): the owning module
 * registers it (HR: the employee themself or a role allowed to see sensitive employee fields). Without a
 * registration, record access alone decides.
 */
export type SensitiveViewer = (req: AuthedRequest, ownerId: string) => Promise<boolean>;
const sensitiveViewers = new Map<string, SensitiveViewer>();
export function registerSensitiveViewer(ownerType: string, fn: SensitiveViewer): void {
  sensitiveViewers.set(ownerType, fn);
}
export async function canViewSensitive(
  req: AuthedRequest,
  ownerType: string,
  ownerId: string,
): Promise<boolean> {
  const fn = sensitiveViewers.get(ownerType);
  return fn ? fn(req, ownerId) : canAccessRecord(req, ownerType, ownerId);
}

/** Record access with the attachment in hand (checkers may narrow by attachment, e.g. a direct manager and a secondment report). */
export interface AccessContext {
  attachmentId?: string;
}

/**
 * Archived records [FIN §13 «أرشيف إلكتروني للمستندات»]: a module may declare that the files of a record are locked —
 * a closed financial request, a ledger payment's proof — and the files route then refuses to delete them, whoever
 * uploaded them. A record type with no lock behaves as before.
 */
export type RecordLock = (ownerId: string) => Promise<boolean>;
const locks = new Map<string, RecordLock>();
export function registerRecordLock(ownerType: string, fn: RecordLock): void {
  locks.set(ownerType, fn);
}
export async function isRecordLocked(ownerType?: string | null, ownerId?: string | null): Promise<boolean> {
  const fn = ownerType ? locks.get(ownerType) : undefined;
  return !!fn && !!ownerId && fn(ownerId);
}
