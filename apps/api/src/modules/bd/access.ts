import { BD_DEPARTMENT_CODE, type RoleAssignment } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { forbidden } from '../../core/http/errors';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { managedBy } from '../governance/access';

/**
 * Who is who in Business Development [BD §1; docs/BD_PLAN.md §15; DECISIONS §35 Q9, Q21, Q36, Q38]:
 * - «موظف تطوير الأعمال» (`bd_staff`, implied for every member of `business_development`) and «مدير تطوير الأعمال»
 *   (`bd_manager`, implied for its manager) read every department through BD's door and keep BD's records; only the
 *   manager approves (plans, development opportunities, recommendations, a project's completion) and edits the settings;
 * - the executive reads BD's dashboard, registers, KPIs and alerts and writes nothing (Q36);
 * - a responsible employee or a department's manager reads and answers only what concerns him.
 * Every rule is enforced in the services (golden rule 1); a record outside the caller's circle answers 404.
 */
export const OID = /^[0-9a-f]{24}$/i;

export interface BdReach {
  userId: string;
  nameAr: string;
  departmentId: string | null;
  /** A member of Business Development (staff or manager). */
  member: boolean;
  manager: boolean;
  executive: boolean;
  /** The departments the caller manages. */
  managedDepartmentIds: string[];
}

export function bdReach(req: AuthedRequest): BdReach {
  const codes = req.auth.roleCodes ?? [];
  const manager = codes.includes('bd_manager');
  const user = req.auth.user;
  const departmentId = user.departmentId ? String(user.departmentId) : null;
  return {
    userId: String(user._id),
    nameAr: user.displayNameAr,
    departmentId,
    member: manager || codes.includes('bd_staff'),
    manager,
    executive: codes.includes('executive'),
    managedDepartmentIds: managedBy((user.roles ?? []) as RoleAssignment[], departmentId),
  };
}

/** A BD step (record, assign, hand over): members of Business Development only — 403 before 400. */
export function requireMember(req: AuthedRequest, step: string): BdReach {
  const r = bdReach(req);
  if (!r.member) throw forbidden(r.executive ? `الإدارة التنفيذية تطّلع على أعمال تطوير الأعمال ولا تنفّذها: ${step}` : `هذه الخطوة لقسم تطوير الأعمال فقط: ${step}`);
  return r;
}
/** An approval or a setting: the BD manager only (Q21, Q38). */
export function requireManager(req: AuthedRequest, step: string): BdReach {
  const r = bdReach(req);
  if (!r.manager) throw forbidden(r.member ? `هذه الخطوة لمدير تطوير الأعمال فقط: ${step}` : r.executive ? `الإدارة التنفيذية تطّلع على أعمال تطوير الأعمال ولا تنفّذها: ${step}` : `هذه الخطوة لمدير تطوير الأعمال فقط: ${step}`);
  return r;
}
/** The dashboard, the registers, the KPIs and the alerts: Business Development and the executive (Q36). */
export function requireReader(req: AuthedRequest, what: string): BdReach {
  const r = bdReach(req);
  if (!r.member && !r.executive) throw forbidden(`${what} لقسم تطوير الأعمال والإدارة التنفيذية فقط`);
  return r;
}
/** The door to the other departments [BD §1, §2]: Business Development's own members (plan §15.2). */
export function requireDoor(req: AuthedRequest, what: string): BdReach {
  const r = bdReach(req);
  if (!r.member) throw forbidden(`${what} لقسم تطوير الأعمال فقط`);
  return r;
}

export async function bdDepartmentId(): Promise<string | null> {
  const d = await Department.findOne({ code: BD_DEPARTMENT_CODE, deletedAt: null }).select('_id').lean();
  return d ? String(d._id) : null;
}
/** Every active member of Business Development (told of changes, hand-overs and alerts). */
export async function bdUserIds(): Promise<string[]> {
  const id = await bdDepartmentId();
  if (!id) return [];
  const users = await User.find({ departmentId: id, status: 'active', deletedAt: null }).select('_id').lean();
  return users.map((u) => String(u._id));
}
/** The manager(s) of Business Development. */
export async function bdManagerIds(): Promise<string[]> {
  const id = await bdDepartmentId();
  if (!id) return [];
  const users = await User.find({
    status: 'active',
    deletedAt: null,
    $or: [{ roles: { $elemMatch: { role: 'department_manager', departmentId: id } } }, { departmentId: id, roles: { $elemMatch: { role: 'department_manager', departmentId: null } } }],
  })
    .select('_id')
    .lean();
  return users.map((u) => String(u._id));
}
