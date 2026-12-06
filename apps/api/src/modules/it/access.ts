import type { ClientSession } from 'mongoose';
import type { AuthedRequest } from '../../core/http/context';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { ItEvent } from './model';

/**
 * Who is who in IT [IT §7; docs/IT_PLAN.md §5; DECISIONS §32 Q28]. «موظف التقنية» and «مدير التقنية» are implied by
 * membership of the department `it` (or granted explicitly); the executive reads; everyone else is refused with the
 * reason. Every rule is enforced in the services (golden rule 1).
 */
export const OID = /^[0-9a-f]{24}$/i;
export const IT_ROLE_CODES = ['it_staff', 'it_manager'] as const;

export interface ItReach {
  userId: string;
  staff: boolean;
  manager: boolean;
  executive: boolean;
  /** IT and the executive (read-only). */
  reader: boolean;
}

export function itReach(req: AuthedRequest): ItReach {
  const codes = req.auth.roleCodes ?? [];
  const manager = codes.includes('it_manager');
  const staff = manager || codes.includes('it_staff');
  const executive = codes.includes('executive');
  return { userId: String(req.auth.user._id), staff, manager, executive, reader: staff || executive };
}

/** The members of IT: the department's active members, its managers and anyone holding an IT role. */
export async function itUserIds(managersOnly = false): Promise<string[]> {
  const dept = await Department.findOne({ code: 'it', deletedAt: null }).select('_id').lean();
  const [members, byRole, managers] = await Promise.all([
    dept && !managersOnly ? User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).select('_id').lean() : [],
    User.find({ status: 'active', deletedAt: null, 'roles.role': managersOnly ? 'it_manager' : { $in: IT_ROLE_CODES } })
      .select('_id')
      .lean(),
    dept ? departmentManagerUserIds(String(dept._id)) : [],
  ]);
  return [...new Set([...members.map((u) => String(u._id)), ...byRole.map((u) => String(u._id)), ...managers])];
}
export async function itPeople(): Promise<{ userId: string; fullNameAr: string; manager: boolean }[]> {
  const [ids, managerIds] = await Promise.all([itUserIds(), itUserIds(true)]);
  const users = await User.find({ _id: { $in: ids } }).select('displayNameAr').sort({ displayNameAr: 1 }).lean();
  return users.map((u) => ({ userId: String(u._id), fullNameAr: u.displayNameAr, manager: managerIds.includes(String(u._id)) }));
}

export async function userNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((x) => OID.test(x));
  if (!unique.length) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select('displayNameAr').lean();
  return new Map(users.map((u) => [String(u._id), u.displayNameAr]));
}
export async function departmentNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((x) => OID.test(x));
  if (!unique.length) return new Map();
  const rows = await Department.find({ _id: { $in: unique } }).select('nameAr').lean();
  return new Map(rows.map((d) => [String(d._id), d.nameAr]));
}

/** IT's own append-only log on a file (the source keeps its own log). */
export async function logItEvent(
  req: AuthedRequest,
  e: { sourceType: string; sourceId: string; type: string; from?: string; to?: string; note?: string },
  session?: ClientSession,
): Promise<void> {
  await ItEvent.create([{ ...e, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }], session ? { session } : {});
}
export async function itEventsOf(sourceType: string, sourceId: string) {
  const rows = await ItEvent.find({ sourceType, sourceId }).sort({ at: 1, _id: 1 }).lean();
  return rows.map((r) => ({ type: r.type, from: r.from ?? null, to: r.to ?? null, note: r.note ?? null, byName: r.byName ?? '', at: r.at }));
}
