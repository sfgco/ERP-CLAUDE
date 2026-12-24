import type { ClientSession } from 'mongoose';
import type { AuthedRequest } from '../../core/http/context';
import { perRequest } from '../../core/http/requestMemo';
import type { UserDoc } from '../../core/auth/model';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { riyadhDate } from '../../core/dates/businessDays';
import { FinDelegate, FinRequestEvent } from './requests.model';
import type { Id } from '../../db';

/**
 * Who is who for Finance [FIN §12; DECISIONS §29 Q4, Q5]. Finance is two explicit roles (never department membership);
 * a department manager is the `department_manager` role over a department; a delegate is a row the manager wrote.
 * Every rule is enforced in the services with these facts (golden rule 1).
 */
export const FINANCE_ROLES = ['finance_staff', 'finance_manager'] as const;
export const OID = /^[0-9a-f]{24}$/i;

type Roles = { role: string; departmentId?: unknown }[];
const rolesOf = (u: Pick<UserDoc, 'roles'>) => (u.roles ?? []) as unknown as Roles;
export const hasRole = (u: Pick<UserDoc, 'roles'>, ...codes: string[]) => rolesOf(u).some((r) => codes.includes(r.role));

/** The relations a user holds in any Finance stage, whatever the source record: one definition for every module. */
export function financeRelations(u: Pick<UserDoc, 'roles'>): string[] {
  const out: string[] = [];
  if (hasRole(u, 'finance_staff')) out.push('finance_staff');
  if (hasRole(u, 'finance_manager')) out.push('finance_manager');
  if (hasRole(u, 'executive')) out.push('executive');
  return out;
}

/** Departments the user manages: the role scoped to a department, or the role without one on a member of a department. */
export function managedDepartmentIds(u: Pick<UserDoc, 'roles' | 'departmentId'>): string[] {
  const out = new Set<string>();
  for (const r of rolesOf(u)) {
    if (r.role !== 'department_manager') continue;
    if (r.departmentId) out.add(String(r.departmentId));
    else if (u.departmentId) out.add(String(u.departmentId));
  }
  return [...out];
}
export async function delegateDepartmentIds(userId: Id, now = new Date()): Promise<string[]> {
  const today = riyadhDate(now);
  const rows = await FinDelegate.find({ userId, revokedAt: null, $or: [{ until: null }, { until: { $exists: false } }, { until: { $gte: today } }] })
    .select('departmentId')
    .lean();
  return [...new Set(rows.map((r) => String(r.departmentId)))];
}

export interface FinReach {
  userId: string;
  /** «موظف المالية» or «مدير المالية». */
  finance: boolean;
  financeManager: boolean;
  executive: boolean;
  /** Reads every department's requests: Finance and the executive (read-only). */
  reader: boolean;
  managed: string[];
  delegated: string[];
  /** Departments the user may prepare requests for: managed ∪ delegated. */
  raise: string[];
}
/** Read once per request when a route's gate already asked (core/http/requestMemo); computed each call otherwise. */
export function finReach(req: AuthedRequest): Promise<FinReach> {
  return perRequest(req, 'finance.reach', () => computeFinReach(req));
}
async function computeFinReach(req: AuthedRequest): Promise<FinReach> {
  const u = req.auth.user;
  const finance = hasRole(u, ...FINANCE_ROLES);
  const executive = hasRole(u, 'executive');
  const managed = managedDepartmentIds(u);
  const delegated = (await delegateDepartmentIds(u._id)).filter((d) => !managed.includes(d));
  return { userId: String(u._id), finance, financeManager: hasRole(u, 'finance_manager'), executive, reader: finance || executive, managed, delegated, raise: [...managed, ...delegated] };
}

export async function financeUserIds(managersOnly = false): Promise<string[]> {
  const rows = await User.find({ status: 'active', deletedAt: null, 'roles.role': managersOnly ? 'finance_manager' : { $in: FINANCE_ROLES } })
    .select('_id')
    .lean();
  return rows.map((u) => String(u._id));
}
export async function executiveUserIds(): Promise<string[]> {
  const rows = await User.find({ status: 'active', deletedAt: null, 'roles.role': 'executive' }).select('_id').lean();
  return rows.map((u) => String(u._id));
}
/** The manager(s) of a department and its active delegates — the people a request's department is told through. */
export async function departmentSideUserIds(departmentId: Id): Promise<string[]> {
  const today = riyadhDate(new Date());
  const [managers, delegates] = await Promise.all([
    departmentManagerUserIds(String(departmentId)),
    FinDelegate.find({ departmentId, revokedAt: null, $or: [{ until: null }, { until: { $exists: false } }, { until: { $gte: today } }] })
      .select('userId')
      .lean(),
  ]);
  return [...new Set([...managers, ...delegates.map((d) => String(d.userId))])];
}

export async function userNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select('displayNameAr').lean();
  return new Map(users.map((u) => [String(u._id), u.displayNameAr]));
}
export async function departmentNames(ids?: readonly unknown[]): Promise<Map<string, { nameAr: string; code: string }>> {
  const rows = await Department.find(ids ? { _id: { $in: [...new Set(ids.filter(Boolean).map(String))] } } : { deletedAt: null })
    .select('nameAr code')
    .lean();
  return new Map(rows.map((d) => [String(d._id), { nameAr: d.nameAr, code: d.code }]));
}

export async function logRequestEvent(req: AuthedRequest | null, e: { requestId: Id; type: string; fields?: string[]; note?: string }, session?: ClientSession): Promise<void> {
  await FinRequestEvent.create([{ ...e, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date() }], { session });
}
