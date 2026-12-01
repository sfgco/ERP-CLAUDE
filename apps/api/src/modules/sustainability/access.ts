import { opsStageRelations, type RoleAssignment } from '@eayni/shared';
import { opsDeskUserIds } from '../ops/people';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { effectivePermission, type Effective } from '../../core/rbac/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';

/**
 * Who may do what in Sustainability [SUS §13]. Every rule is enforced here, in the API (golden rule 1); a record outside
 * the caller's reach answers 404.
 */
export type Act = 'view' | 'create' | 'edit' | 'approve' | 'delete' | 'export';
export const OID = /^[0-9a-f]{24}$/i;

export async function departmentIdOf(code: string): Promise<string | null> {
  const d = await Department.findOne({ code, deletedAt: null }).select('_id').lean();
  return d ? String(d._id) : null;
}
export async function sustainabilityDepartmentId(): Promise<string> {
  const id = await departmentIdOf('sustainability');
  if (!id) throw badRequest('قسم التنمية المستدامة والشراكات غير معرّف في الهيكل التنظيمي');
  return id;
}

export const perm = (req: AuthedRequest, resource: string, action: Act): Promise<Effective | null> =>
  effectivePermission(
    req.auth.user.roles as RoleAssignment[],
    req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined,
    resource,
    action,
    String(req.auth.user._id),
  );
export const isWide = (eff: Effective | null, departmentId: string): boolean =>
  !!eff && (eff.scope === 'all' || (eff.scope === 'department' && eff.departmentIds.includes(departmentId)));
export async function wide(req: AuthedRequest, resource: string, action: Act): Promise<boolean> {
  return isWide(await perm(req, resource, action), await sustainabilityDepartmentId());
}
export async function assertWide(req: AuthedRequest, resource: string, action: Act, message?: string): Promise<void> {
  if (!(await wide(req, resource, action))) throw forbidden(message);
}
/** May the caller use `resource:action` on a record registered by / assigned to these users? */
export async function canOn(req: AuthedRequest, resource: string, action: Act, ownerIds: readonly unknown[]): Promise<boolean> {
  const eff = await perm(req, resource, action);
  if (!eff) return false;
  if (isWide(eff, await sustainabilityDepartmentId())) return true;
  return ownerIds.some((o) => o && String(o) === String(req.auth.user._id));
}

export async function departmentCodeOf(req: AuthedRequest): Promise<string | undefined> {
  if (!req.auth.user.departmentId) return undefined;
  return (await Department.findById(req.auth.user.departmentId).select('code').lean())?.code;
}
/**
 * Relations of the receiving departments (thin stages): members of Operations (`ops_staff`, and `ops_manager` for its
 * manager) — the same rule the Sales stage uses — and Finance by role.
 */
export async function stageRelations(req: AuthedRequest): Promise<string[]> {
  const rel: string[] = [];
  const codes = req.auth.roleCodes;
  // O1 [OPS §7, DECISIONS §28 Q11]: the Operations desk (`ops_staff`, «مدير التشغيل»), not field staff.
  rel.push(...opsStageRelations(codes));
  if (codes.includes('finance_staff') || codes.includes('finance_manager')) rel.push('finance_staff');
  if (codes.includes('finance_manager')) rel.push('finance_manager');
  return rel;
}

async function membersOf(code: string): Promise<string[]> {
  const id = await departmentIdOf(code);
  if (!id) return [];
  const [members, managers, dept] = await Promise.all([
    User.find({ departmentId: id, status: 'active', deletedAt: null }).select('_id').lean(),
    departmentManagerUserIds(id),
    Department.findById(id).select('managerUserId').lean(),
  ]);
  return [...new Set([...members.map((u) => String(u._id)), ...managers, ...(dept?.managerUserId ? [String(dept.managerUserId)] : [])])];
}
/** Referral notices go to the Operations desk (DECISIONS §28 Q11). */
export const operationsUserIds = () => opsDeskUserIds();
export const sustainabilityMemberIds = () => membersOf('sustainability');

/** Sustainability managers: the department's managers plus explicit `sustainability_manager` holders. */
export async function sustainabilityManagerUserIds(): Promise<string[]> {
  const deptId = await sustainabilityDepartmentId();
  const [explicit, managers, dept] = await Promise.all([
    User.find({ status: 'active', deletedAt: null, 'roles.role': 'sustainability_manager' }).select('_id').lean(),
    departmentManagerUserIds(deptId),
    Department.findById(deptId).select('managerUserId').lean(),
  ]);
  return [...new Set([...explicit.map((u) => String(u._id)), ...managers, ...(dept?.managerUserId ? [String(dept.managerUserId)] : [])])];
}
export async function executiveUserIds(): Promise<string[]> {
  const rows = await User.find({ status: 'active', deletedAt: null, 'roles.role': 'executive' }).select('_id').lean();
  return rows.map((u) => String(u._id));
}
export async function financeUserIds(manager = false): Promise<string[]> {
  const rows = await User.find({ status: 'active', deletedAt: null, 'roles.role': { $in: manager ? ['finance_manager'] : ['finance_staff', 'finance_manager'] } }).select('_id').lean();
  return rows.map((u) => String(u._id));
}
export async function userNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select('displayNameAr').lean();
  return new Map(users.map((u) => [String(u._id), u.displayNameAr]));
}

/** Riyadh is UTC+3 with no daylight saving. */
export const riyadhDay = (d: Date): string => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
export const dayStart = (day: string): Date => new Date(`${day}T00:00:00+03:00`);
export const dayEnd = (day: string): Date => new Date(dayStart(day).getTime() + 24 * 3600_000);
