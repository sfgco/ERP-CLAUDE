import type { ClientSession } from 'mongoose';
import type { PrcSourceType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { perRequest } from '../../core/http/requestMemo';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { delegateDepartmentIds, managedDepartmentIds } from '../finance/access';
import { PrcEvent } from './model';
import type { Id } from '../../db';

/**
 * Who is who for Procurement [PRC §9; docs/PRC_PLAN.md §5; DECISIONS §31 Q2, Q7]. Procurement is two roles, implied
 * by membership of the department `procurement` (or granted explicitly); the requesting side is the department
 * manager — the `department_manager` role over a department — and the delegates he already named for Finance
 * («الموظف المفوض», FIN §12), who prepare drafts but never send. Every rule is enforced in the services (golden rule 1).
 */
export const OID = /^[0-9a-f]{24}$/i;
export const PROCUREMENT_ROLE_CODES = ['procurement_staff', 'procurement_manager'] as const;

export interface PrcReach {
  userId: string;
  /** «موظف المشتريات» or «مدير المشتريات». */
  staff: boolean;
  manager: boolean;
  executive: boolean;
  /** Reads Procurement's inbox over every source: Procurement and the executive (read-only). */
  reader: boolean;
  /** Departments the caller manages (sends their requests). */
  managed: string[];
  /** Departments that named the caller as a delegate (prepares drafts only). */
  delegated: string[];
  /** Departments the caller may prepare purchase requests for: managed ∪ delegated. */
  raise: string[];
  /** P2: a Finance role — reads the requests that reached Finance and decides them under `assertFinanceStep`. */
  financeStaff: boolean;
  financeManager: boolean;
}

/** Read once per request when a route's gate already asked (core/http/requestMemo); computed each call otherwise. */
export function prcReach(req: AuthedRequest): Promise<PrcReach> {
  return perRequest(req, 'procurement.reach', () => computePrcReach(req));
}
async function computePrcReach(req: AuthedRequest): Promise<PrcReach> {
  const u = req.auth.user;
  const codes = req.auth.roleCodes ?? [];
  const staff = codes.includes('procurement_staff') || codes.includes('procurement_manager');
  const manager = codes.includes('procurement_manager');
  const executive = codes.includes('executive');
  const managed = managedDepartmentIds(u);
  const delegated = (await delegateDepartmentIds(u._id)).filter((d) => !managed.includes(d));
  return {
    userId: String(u._id),
    staff,
    manager,
    executive,
    reader: staff || executive,
    managed,
    delegated,
    raise: [...managed, ...delegated],
    financeStaff: codes.includes('finance_staff'),
    financeManager: codes.includes('finance_manager'),
  };
}

/** Members of Procurement: the department's active members, its managers and anyone holding a Procurement role. */
export async function procurementUserIds(managersOnly = false): Promise<string[]> {
  const dept = await Department.findOne({ code: 'procurement', deletedAt: null }).select('_id').lean();
  const [members, byRole, managers] = await Promise.all([
    dept && !managersOnly ? User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).select('_id').lean() : [],
    User.find({ status: 'active', deletedAt: null, 'roles.role': managersOnly ? 'procurement_manager' : { $in: PROCUREMENT_ROLE_CODES } })
      .select('_id')
      .lean(),
    dept ? departmentManagerUserIds(String(dept._id)) : [],
  ]);
  return [...new Set([...members.map((u) => String(u._id)), ...byRole.map((u) => String(u._id)), ...managers])];
}
/** The people a buyer may be chosen from, with their names. */
export async function procurementPeople(): Promise<{ userId: string; fullNameAr: string; manager: boolean }[]> {
  const [ids, managerIds] = await Promise.all([procurementUserIds(), procurementUserIds(true)]);
  const users = await User.find({ _id: { $in: ids } }).select('displayNameAr').sort({ displayNameAr: 1 }).lean();
  return users.map((u) => ({ userId: String(u._id), fullNameAr: u.displayNameAr, manager: managerIds.includes(String(u._id)) }));
}

export async function userNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((x) => OID.test(x));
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

/** One append-only row of «سجل الإجراءات» on a source (plan §3.9). */
export async function logPrcEvent(
  req: AuthedRequest | null,
  e: { sourceType: PrcSourceType; sourceId: Id; type: string; from?: string; to?: string; note?: string; fields?: string[] },
  session?: ClientSession,
): Promise<void> {
  await PrcEvent.create([{ ...e, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date() }], { session });
}
export async function prcEventsOf(sourceType: PrcSourceType, sourceId: Id) {
  return (await PrcEvent.find({ sourceType, sourceId }).sort({ at: 1 }).lean()).map((e) => ({
    _id: String(e._id),
    type: e.type,
    from: e.from ?? null,
    to: e.to ?? null,
    note: e.note ?? '',
    fields: e.fields ?? [],
    byName: e.byName ?? '',
    at: e.at,
  }));
}
