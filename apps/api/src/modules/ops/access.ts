import type { ClientSession } from 'mongoose';
import { opsStageRelations, type RoleAssignment } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { perRequest } from '../../core/http/requestMemo';
import { forbidden } from '../../core/http/errors';
import { effectivePermission, type Effective } from '../../core/rbac/service';
import { User } from '../../core/auth/model';
import { OpsJobEvent } from './model';
import type { Id } from '../../db';

/**
 * Who may do what in Operations [OPS §7; DECISIONS §28 Q11]. Enforced here whatever the grants say (golden rule 1).
 *  - desk: «موظف التشغيل» / «مدير التشغيل» — the intake, assignment, scheduling, the Operations actions on sources;
 *  - manager: «مدير التشغيل» — resources (add / import / retire), teams, reports;
 *  - field: «الموظف الميداني» — only what is assigned to them (404 otherwise);
 *  - reader: the executive (all, read-only).
 */
export type Act = 'view' | 'create' | 'edit' | 'approve' | 'delete' | 'export';
export const OID = /^[0-9a-f]{24}$/i;

export const perm = (req: AuthedRequest, resource: string, action: Act): Promise<Effective | null> =>
  effectivePermission(req.auth.user.roles as RoleAssignment[], req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined, resource, action, String(req.auth.user._id));

export interface OpsReach {
  desk: boolean;
  manager: boolean;
  field: boolean;
  /** Reads everything of Operations (desk, or an all-scope grant such as the executive's). */
  reader: boolean;
  userId: string;
}
/** Read once per request and resource when a route's gate already asked (core/http/requestMemo); computed each call otherwise. */
export function opsReach(req: AuthedRequest, resource = 'ops.jobs'): Promise<OpsReach> {
  return perRequest(req, `ops.reach:${resource}`, () => computeOpsReach(req, resource));
}
async function computeOpsReach(req: AuthedRequest, resource: string): Promise<OpsReach> {
  const rel = opsStageRelations(req.auth.roleCodes);
  const desk = rel.includes('ops_staff');
  const all = (await perm(req, resource, 'view'))?.scope === 'all';
  return { desk, manager: rel.includes('ops_manager'), field: req.auth.roleCodes.includes('ops_field'), reader: desk || all, userId: String(req.auth.user._id) };
}
export async function assertDesk(req: AuthedRequest, message?: string): Promise<OpsReach> {
  const r = await opsReach(req);
  if (!r.desk) throw forbidden(message ?? 'هذا الإجراء لموظفي التشغيل ومديره');
  return r;
}
export async function assertManager(req: AuthedRequest, message?: string): Promise<OpsReach> {
  const r = await opsReach(req);
  if (!r.manager) throw forbidden(message ?? 'هذا الإجراء لمدير التشغيل');
  return r;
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

export async function logJobEvent(req: AuthedRequest | null, e: { jobId: Id; type: string; from?: string; to?: string; note?: string }, session?: ClientSession): Promise<void> {
  await OpsJobEvent.create([{ ...e, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date() }], { session });
}
