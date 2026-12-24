import type { ClientSession } from 'mongoose';
import type { RoleAssignment } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { effectivePermission, type Effective } from '../../core/rbac/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { CsEvent } from './model';
import type { Id } from '../../db';

/**
 * Who may do what in Customer Service [CS §6.12]. Every rule is enforced here, in the API (golden rule 1); a record
 * outside the caller's reach answers 404.
 */
export type Act = 'view' | 'create' | 'edit' | 'approve' | 'delete' | 'export';
export const OID = /^[0-9a-f]{24}$/i;

export async function departmentIdOf(code: string): Promise<string | null> {
  const d = await Department.findOne({ code, deletedAt: null }).select('_id').lean();
  return d ? String(d._id) : null;
}
export async function csDepartmentId(): Promise<string> {
  const id = await departmentIdOf('cs');
  if (!id) throw badRequest('قسم خدمة العملاء غير معرّف في الهيكل التنظيمي');
  return id;
}
export const perm = (req: AuthedRequest, resource: string, action: Act): Promise<Effective | null> =>
  effectivePermission(req.auth.user.roles as RoleAssignment[], req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined, resource, action, String(req.auth.user._id));
export const isWide = (eff: Effective | null, departmentId: string): boolean => !!eff && (eff.scope === 'all' || (eff.scope === 'department' && eff.departmentIds.includes(departmentId)));
/** Does the caller hold `resource:action` over the Customer Service department (or everything)? */
export async function wide(req: AuthedRequest, resource: string, action: Act): Promise<boolean> {
  return isWide(await perm(req, resource, action), await csDepartmentId());
}
export async function assertWide(req: AuthedRequest, resource: string, action: Act, message?: string): Promise<void> {
  if (!(await wide(req, resource, action))) throw forbidden(message);
}
export async function departmentCodeOf(req: AuthedRequest): Promise<string | undefined> {
  if (!req.auth.user.departmentId) return undefined;
  return (await Department.findById(req.auth.user.departmentId).select('code').lean())?.code;
}

export async function membersOf(code: string): Promise<string[]> {
  const id = await departmentIdOf(code);
  if (!id) return [];
  const [members, managers, dept] = await Promise.all([
    User.find({ departmentId: id, status: 'active', deletedAt: null }).select('_id').lean(),
    departmentManagerUserIds(id),
    Department.findById(id).select('managerUserId').lean(),
  ]);
  return [...new Set([...members.map((u) => String(u._id)), ...managers, ...(dept?.managerUserId ? [String(dept.managerUserId)] : [])])];
}
export async function managersOf(code: string, roleCode?: string): Promise<string[]> {
  const id = await departmentIdOf(code);
  if (!id) return [];
  const [explicit, managers, dept] = await Promise.all([
    roleCode ? User.find({ status: 'active', deletedAt: null, 'roles.role': roleCode }).select('_id').lean() : [],
    departmentManagerUserIds(id),
    Department.findById(id).select('managerUserId').lean(),
  ]);
  return [...new Set([...explicit.map((u) => String(u._id)), ...managers, ...(dept?.managerUserId ? [String(dept.managerUserId)] : [])])];
}
export const csManagerUserIds = () => managersOf('cs', 'cs_manager');
/** Active members of the Customer Service department, for «الموظف المسؤول». */
export async function csAgents(): Promise<{ userId: string; fullNameAr: string }[]> {
  const ids = await membersOf('cs');
  const rows = await User.find({ _id: { $in: ids }, status: 'active', deletedAt: null }).select('displayNameAr').sort({ displayNameAr: 1 }).lean();
  return rows.map((u) => ({ userId: String(u._id), fullNameAr: u.displayNameAr }));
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

export async function logEvent(
  req: AuthedRequest | null,
  e: { recordType: 'conversation' | 'transfer' | 'reactivation'; recordId: Id; type: string; from?: string; to?: string; note?: string; fields?: string[] },
  session?: ClientSession,
): Promise<void> {
  await CsEvent.create([{ ...e, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date() }], { session });
}
export const eventsOf = async (recordType: string, id: Id) =>
  (await CsEvent.find({ recordType, recordId: id }).sort({ at: 1 }).lean()).map((e) => ({ _id: String(e._id), type: e.type, from: e.from ?? null, to: e.to ?? null, note: e.note ?? '', fields: e.fields ?? [], byName: e.byName ?? '', at: e.at }));
