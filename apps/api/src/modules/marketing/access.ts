import type { RoleAssignment } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { effectivePermission, type Effective } from '../../core/rbac/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { MktProject } from './model';

/**
 * Who may do what in Marketing [MKT §14, §7.1 «تحديد صلاحيات الاطلاع والتعديل حسب المستخدم»; DECISIONS §25 Q13].
 * Every rule is enforced here, in the API (golden rule 1); a record outside the caller's reach answers 404.
 */
export type Act = 'view' | 'create' | 'edit' | 'approve' | 'delete' | 'export';

export async function marketingDepartmentId(): Promise<string> {
  const d = await Department.findOne({ code: 'marketing', deletedAt: null }).select('_id').lean();
  if (!d) throw badRequest('قسم التسويق غير معرّف في الهيكل التنظيمي');
  return String(d._id);
}

export const perm = (req: AuthedRequest, resource: string, action: Act): Promise<Effective | null> =>
  effectivePermission(
    req.auth.user.roles as RoleAssignment[],
    req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined,
    resource,
    action,
    String(req.auth.user._id),
  );

/** The grant reaches the whole department (or everything), not only the caller's own projects. */
export const isWide = (eff: Effective | null, departmentId: string): boolean =>
  !!eff && (eff.scope === 'all' || (eff.scope === 'department' && eff.departmentIds.includes(departmentId)));

export async function wide(req: AuthedRequest, resource: string, action: Act): Promise<boolean> {
  return isWide(await perm(req, resource, action), await marketingDepartmentId());
}
export async function assertWide(req: AuthedRequest, resource: string, action: Act, message?: string): Promise<void> {
  if (!(await wide(req, resource, action))) throw forbidden(message);
}

type ProjectLike = { _id: unknown; ownerUserId: unknown; memberUserIds?: unknown[] | null; departmentId: unknown };
export const onProject = (userId: unknown, p: Pick<ProjectLike, 'ownerUserId' | 'memberUserIds'>): boolean =>
  String(p.ownerUserId) === String(userId) || (p.memberUserIds ?? []).some((m) => String(m) === String(userId));

/**
 * May the caller use `resource:action` on this project? Wide grants cover every project of the department; an `own`
 * grant covers the projects the caller owns or is a member of.
 */
export async function canOnProject(req: AuthedRequest, resource: string, action: Act, p: ProjectLike): Promise<boolean> {
  const eff = await perm(req, resource, action);
  if (!eff) return false;
  if (isWide(eff, String(p.departmentId))) return true;
  return onProject(req.auth.user._id, p);
}

/** The project when the caller may at least see its basic card; 404 otherwise. */
export async function loadProject(req: AuthedRequest, id: string) {
  if (!/^[0-9a-f]{24}$/i.test(id)) throw notFound();
  const p = await MktProject.findOne({ _id: id, deletedAt: null });
  if (!p || !(await canOnProject(req, 'marketing.projects', 'view', p))) throw notFound();
  return p;
}

/** The project when the caller may use `resource:action` inside its file; 404 when the file is closed to them. */
export async function loadProjectFor(req: AuthedRequest, id: string, resource: string, action: Act) {
  const p = await loadProject(req, id);
  if (!(await canOnProject(req, resource, action, p))) {
    // Reading a closed file is «not found»; an action the caller has no right to on a card they can see is 403.
    if (action === 'view') throw notFound();
    throw forbidden();
  }
  return p;
}

/** Project ids the caller may use `resource:action` on: `null` = every project of the department. */
export async function reachableProjectIds(req: AuthedRequest, resource: string, action: Act = 'view'): Promise<string[] | null> {
  const eff = await perm(req, resource, action);
  if (!eff) return [];
  if (isWide(eff, await marketingDepartmentId())) return null;
  const me = req.auth.user._id;
  const rows = await MktProject.find({ deletedAt: null, $or: [{ ownerUserId: me }, { memberUserIds: me }] })
    .select('_id')
    .lean();
  return rows.map((r) => String(r._id));
}
export const projectFilter = (ids: string[] | null, field = 'projectId'): Record<string, unknown> =>
  ids === null ? {} : { [field]: { $in: ids } };

/** Marketing managers: the department's managers plus explicit `marketing_manager` holders. */
export async function marketingManagerUserIds(): Promise<string[]> {
  const deptId = await marketingDepartmentId();
  const [explicit, managers, dept] = await Promise.all([
    User.find({
      status: 'active',
      deletedAt: null,
      $or: [
        { roles: { $elemMatch: { role: 'marketing_manager', departmentId: deptId } } },
        { departmentId: deptId, roles: { $elemMatch: { role: 'marketing_manager', departmentId: null } } },
      ],
    })
      .select('_id')
      .lean(),
    departmentManagerUserIds(deptId),
    Department.findById(deptId).select('managerUserId').lean(),
  ]);
  return [
    ...new Set([
      ...explicit.map((u) => String(u._id)),
      ...managers,
      ...(dept?.managerUserId ? [String(dept.managerUserId)] : []),
    ]),
  ];
}

export async function executiveUserIds(): Promise<string[]> {
  const rows = await User.find({ status: 'active', deletedAt: null, 'roles.role': 'executive' }).select('_id').lean();
  return rows.map((u) => String(u._id));
}

/** Active members of the Marketing department (pickers, validation of owners and members). */
export async function marketingMembers(): Promise<{ userId: string; fullNameAr: string }[]> {
  const deptId = await marketingDepartmentId();
  const rows = await User.find({ departmentId: deptId, status: 'active', deletedAt: null })
    .select('displayNameAr')
    .sort({ displayNameAr: 1 })
    .lean();
  return rows.map((u) => ({ userId: String(u._id), fullNameAr: u.displayNameAr }));
}
export async function assertMarketingMembers(userIds: readonly string[], path: string): Promise<void> {
  const unique = [...new Set(userIds)];
  if (!unique.length) return;
  const allowed = new Set((await marketingMembers()).map((m) => m.userId));
  if (unique.some((u) => !allowed.has(u)))
    throw badRequest('الموظف ليس من قسم التسويق', [{ path, message: 'اختر من موظفي قسم التسويق' }]);
}

export async function userNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select('displayNameAr').lean();
  return new Map(users.map((u) => [String(u._id), u.displayNameAr]));
}
