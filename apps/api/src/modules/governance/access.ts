import type { ClientSession } from 'mongoose';
import { GOV_DEPARTMENT_CODE, type RoleAssignment } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { forbidden } from '../../core/http/errors';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { GovEvent } from './model';
import type { Id } from '../../db';

/**
 * Who is who in Governance [GOV §2; docs/GOV_PLAN.md §11; DECISIONS §34 Q1, Q2, Q21, Q27]:
 * - «موظف الحوكمة والرقابة» (`gov_staff`, implied for every member of the department `governance`) and «مدير الحوكمة
 *   والرقابة» (`gov_manager`, implied for its manager) send tasks, notices and notes, approve replies and distribute
 *   targets; only the manager edits the group's settings;
 * - the executive reads the dashboards, the registers and the targets, and writes nothing (Q21);
 * - a responsible employee reads and answers only what concerns him.
 * Every rule is enforced in the services (golden rule 1); a record outside the caller's circle answers 404.
 */
export const OID = /^[0-9a-f]{24}$/i;

export interface GovReach {
  userId: string;
  nameAr: string;
  departmentId: string | null;
  /** A member of Governance (staff or manager). */
  member: boolean;
  manager: boolean;
  executive: boolean;
  /** The departments the caller manages (a department manager's own targets and notes). */
  managedDepartmentIds: string[];
}

/** The departments a user manages: a scoped seat names its department, an unscoped one means his own. */
export function managedBy(roles: RoleAssignment[], ownDepartmentId: string | null): string[] {
  const out = new Set<string>();
  for (const r of roles) {
    if (r.role !== 'department_manager') continue;
    if (r.departmentId) out.add(String(r.departmentId));
    else if (ownDepartmentId) out.add(ownDepartmentId);
  }
  return [...out].filter((x) => OID.test(x));
}

export function govReach(req: AuthedRequest): GovReach {
  const codes = req.auth.roleCodes ?? [];
  const manager = codes.includes('gov_manager');
  const user = req.auth.user;
  const departmentId = user.departmentId ? String(user.departmentId) : null;
  return {
    userId: String(user._id),
    nameAr: user.displayNameAr,
    departmentId,
    member: manager || codes.includes('gov_staff'),
    manager,
    executive: codes.includes('executive'),
    managedDepartmentIds: managedBy((user.roles ?? []) as RoleAssignment[], departmentId),
  };
}

/** A Governance step (send, approve, close, distribute): members of Governance only — 403 before 400. */
export function requireMember(req: AuthedRequest, step: string): GovReach {
  const r = govReach(req);
  if (!r.member) throw forbidden(r.executive ? `الإدارة التنفيذية تطّلع على أعمال الحوكمة ولا تنفّذها: ${step}` : `هذه الخطوة لقسم الحوكمة والرقابة فقط: ${step}`);
  return r;
}
export function requireManager(req: AuthedRequest, step: string): GovReach {
  const r = govReach(req);
  if (!r.manager) throw forbidden(`هذه الخطوة لمدير الحوكمة والرقابة فقط: ${step}`);
  return r;
}
/** The dashboards and registers: Governance and the executive (Q21). */
export function requireReader(req: AuthedRequest, what: string): GovReach {
  const r = govReach(req);
  if (!r.member && !r.executive) throw forbidden(`${what} لقسم الحوكمة والرقابة والإدارة التنفيذية فقط`);
  return r;
}

/** Every active member of Governance (notified of replies, changes and alerts). */
export async function governanceUserIds(): Promise<string[]> {
  const dept = await Department.findOne({ code: GOV_DEPARTMENT_CODE, deletedAt: null }).select('_id').lean();
  if (!dept) return [];
  const users = await User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).select('_id').lean();
  return users.map((u) => String(u._id));
}
/** The manager(s) of Governance. */
export async function governanceManagerIds(): Promise<string[]> {
  const dept = await Department.findOne({ code: GOV_DEPARTMENT_CODE, deletedAt: null }).select('_id').lean();
  if (!dept) return [];
  const id = String(dept._id);
  const users = await User.find({
    status: 'active',
    deletedAt: null,
    $or: [{ roles: { $elemMatch: { role: 'department_manager', departmentId: id } } }, { departmentId: id, roles: { $elemMatch: { role: 'department_manager', departmentId: null } } }],
  })
    .select('_id')
    .lean();
  return users.map((u) => String(u._id));
}

/**
 * Every active member of a department by its code — Business Development hears of the one store's changes and alerts
 * as Governance does (bd-b2, port P1/P4 of docs/BD_PLAN.md; DECISIONS §35 Q10, Q28).
 */
export async function departmentMemberIds(code: string): Promise<string[]> {
  const dept = await Department.findOne({ code, deletedAt: null }).select('_id').lean();
  if (!dept) return [];
  const users = await User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).select('_id').lean();
  return users.map((u) => String(u._id));
}

export async function departmentNames(ids: unknown[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.map(String))].filter((x) => OID.test(x));
  const rows = uniq.length ? await Department.find({ _id: { $in: uniq } }).select('nameAr').lean() : [];
  return new Map(rows.map((d) => [String(d._id), d.nameAr]));
}

export async function logEvent(
  e: { recordType: 'task' | 'notice' | 'note'; recordId: Id; type: string; userId?: Id; actionSeq?: number; note?: string; attachmentIds?: Id[]; byUserId?: Id; byName?: string; at?: Date },
  session?: ClientSession,
): Promise<void> {
  await GovEvent.create([{ ...e, at: e.at ?? new Date() }], session ? { session } : {});
}
