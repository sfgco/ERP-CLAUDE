import type { ClientSession } from 'mongoose';
import { LEGAL_DEPARTMENT_CODE, type RoleAssignment } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { getSetting } from '../../core/settings/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { LegalEvent, LegalRequest } from './model';
import type { Id } from '../../db';

/**
 * Who is who in Legal [LEG §1, §1.4; docs/LEGAL_PLAN.md §5; DECISIONS §33 a, d, Q5–Q8, Q25]:
 * - «الموظف القانوني» (`legal_officer`, implied for every member of the department `legal`) and «مدير الشؤون القانونية»
 *   (`legal_manager`, implied for its manager) read every request of the four departments and work them;
 * - an active member of one of the four departments (by code, `legal.senderDepartmentCodes`) sends; he reads his own
 *   requests; the department's manager reads every request of the department he manages («كل قسم فقط يظهر له خانته»);
 * - the executive and the system admin read nothing of Legal (answer d).
 * Every rule is enforced in the services (golden rule 1); a request outside the caller's circle answers 404.
 */
export const OID = /^[0-9a-f]{24}$/i;
export const LEGAL_ROLE_CODES = ['legal_officer', 'legal_manager'] as const;

export interface LegalReach {
  userId: string;
  nameAr: string;
  /** Legal: the officer or the manager. */
  officer: boolean;
  manager: boolean;
  /** The caller's own department when it is one of the four (he may send for it). */
  senderDepartmentId: string | null;
  senderDepartmentNameAr: string | null;
  /** The departments the caller manages (he reads all their requests and edits and resends them — Q7, Q8). */
  managedDepartmentIds: string[];
  executive: boolean;
  admin: boolean;
}

/** The departments a user manages: a scoped seat names its department, an unscoped one means his own. */
function managedBy(roles: RoleAssignment[], ownDepartmentId: string | null): string[] {
  const out = new Set<string>();
  for (const r of roles) {
    if (r.role !== 'department_manager') continue;
    if (r.departmentId) out.add(String(r.departmentId));
    else if (ownDepartmentId) out.add(ownDepartmentId);
  }
  return [...out];
}

export async function senderDepartmentCodes(): Promise<string[]> {
  return (await getSetting('legal.senderDepartmentCodes')) as string[];
}

export async function legalReach(req: AuthedRequest): Promise<LegalReach> {
  const codes = req.auth.roleCodes ?? [];
  const manager = codes.includes('legal_manager');
  const officer = manager || codes.includes('legal_officer');
  const user = req.auth.user;
  const ownDepartmentId = user.departmentId ? String(user.departmentId) : null;
  const managed = managedBy((user.roles ?? []) as RoleAssignment[], ownDepartmentId);
  // Only the four departments count: a Sales manager manages no request and has no place here (answer d).
  const ids = [...new Set([...(ownDepartmentId ? [ownDepartmentId] : []), ...managed])].filter((x) => OID.test(x));
  const [depts, allowed] = await Promise.all([
    ids.length ? Department.find({ _id: { $in: ids }, deletedAt: null }).select('code nameAr').lean() : [],
    senderDepartmentCodes(),
  ]);
  const sending = new Map(depts.filter((d) => allowed.includes(d.code)).map((d) => [String(d._id), d.nameAr]));
  const senderDepartmentId = ownDepartmentId && sending.has(ownDepartmentId) ? ownDepartmentId : null;
  return {
    userId: String(user._id),
    nameAr: user.displayNameAr,
    officer,
    manager,
    senderDepartmentId,
    senderDepartmentNameAr: senderDepartmentId ? sending.get(senderDepartmentId)! : null,
    managedDepartmentIds: managed.filter((id) => sending.has(id)),
    executive: codes.includes('executive'),
    admin: codes.includes('system_admin'),
  };
}

/** Anyone with a place in Legal: Legal itself, a sender, or the manager of a department with requests. */
export function hasLegalPlace(r: LegalReach): boolean {
  return r.officer || !!r.senderDepartmentId || r.managedDepartmentIds.length > 0;
}

/** The sending departments' Arabic names in the setting's order, as the org chart names them (Q5). */
export async function senderDepartmentNamesAr(): Promise<string[]> {
  const codes = await senderDepartmentCodes();
  const rows = codes.length ? await Department.find({ code: { $in: codes }, deletedAt: null }).select('code nameAr').lean() : [];
  const byCode = new Map(rows.map((d) => [d.code, d.nameAr]));
  return codes.map((c) => byCode.get(c)).filter((x): x is string => !!x);
}

/**
 * The reason a caller with no place in Legal is refused (403 before 400). Opening Legal's pages and sending are told
 * apart (the owner's walk 2026-12-07, point 5a): a Sales employee who opens «الطلبات القانونية» reads who the requests
 * are for; one who sends reads who may send. The departments are named from the setting, not hard-coded.
 */
export async function noPlaceMessage(r: LegalReach, mode: 'view' | 'send' = 'view'): Promise<string> {
  if (r.executive) return 'الطلبات القانونية للشؤون القانونية والإدارة المرسلة فقط، ولا تطّلع عليها الإدارة التنفيذية';
  if (r.admin) return 'الطلبات القانونية للشؤون القانونية والإدارة المرسلة فقط، ولا يطّلع عليها مدير النظام';
  const names = (await senderDepartmentNamesAr()).join(' و');
  if (mode === 'send') return names ? `إرسال الطلبات القانونية متاح لإدارات ${names} فقط` : 'إرسال الطلبات القانونية متاح للإدارات المرسلة المحددة في إعدادات الشؤون القانونية فقط';
  return names ? `الطلبات القانونية للشؤون القانونية والإدارات المرسلة فقط: ${names}` : 'الطلبات القانونية للشؤون القانونية والإدارات المرسلة فقط';
}

/** The circle of one request: Legal, its requester, and the managers of its department. */
export function inCircle(r: LegalReach, doc: { requesterUserId: unknown; departmentId: unknown }): boolean {
  return r.officer || String(doc.requesterUserId) === r.userId || r.managedDepartmentIds.includes(String(doc.departmentId));
}
/** Who may edit and resend: the requester or a manager of the request's department (Q8). */
export function canResend(r: LegalReach, doc: { requesterUserId: unknown; departmentId: unknown }): boolean {
  return String(doc.requesterUserId) === r.userId || r.managedDepartmentIds.includes(String(doc.departmentId));
}

/** A request inside the caller's circle, or 404. */
export async function loadInCircle(req: AuthedRequest, id: string) {
  const r = await legalReach(req);
  if (!hasLegalPlace(r)) throw forbidden(await noPlaceMessage(r));
  if (!OID.test(id)) throw notFound('الطلب القانوني غير موجود');
  const doc = await LegalRequest.findById(id);
  if (!doc || !inCircle(r, doc)) throw notFound('الطلب القانوني غير موجود');
  return { r, doc };
}

/** Record access for the files of a request and of an inbound mail (core files route). */
export async function canReadRequestFiles(req: AuthedRequest, requestId: string): Promise<boolean> {
  if (!OID.test(requestId)) return false;
  const r = await legalReach(req);
  if (r.officer) return true;
  const doc = await LegalRequest.findById(requestId).select('requesterUserId departmentId').lean();
  return !!doc && inCircle(r, doc);
}

/** Legal's people: the department's active members, its managers and anyone holding a Legal role. */
export async function legalUserIds(managersOnly = false): Promise<string[]> {
  const dept = await Department.findOne({ code: LEGAL_DEPARTMENT_CODE, deletedAt: null }).select('_id').lean();
  const [members, byRole, managers] = await Promise.all([
    dept && !managersOnly ? User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).select('_id').lean() : [],
    User.find({ status: 'active', deletedAt: null, 'roles.role': managersOnly ? 'legal_manager' : { $in: LEGAL_ROLE_CODES } })
      .select('_id')
      .lean(),
    dept ? departmentManagerUserIds(String(dept._id)) : [],
  ]);
  return [...new Set([...members.map((u) => String(u._id)), ...byRole.map((u) => String(u._id)), ...managers])];
}

/** The people told about a request on the department's side (§1.7): the requester and the department's managers. */
export async function departmentSideUserIds(doc: { requesterUserId: unknown; departmentId: unknown }): Promise<string[]> {
  const managers = await departmentManagerUserIds(String(doc.departmentId));
  return [...new Set([String(doc.requesterUserId), ...managers])];
}

export async function departmentNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((x) => OID.test(x));
  if (!unique.length) return new Map();
  const rows = await Department.find({ _id: { $in: unique } }).select('nameAr').lean();
  return new Map(rows.map((d) => [String(d._id), d.nameAr]));
}

/** The request's own append-only log. */
export async function logLegalEvent(
  e: { requestId: Id; type: string; from?: string | null; to?: string | null; version?: number | null; note?: string; byUserId?: Id | null; byNameAr?: string },
  session?: ClientSession,
): Promise<void> {
  await LegalEvent.create([{ ...e, at: new Date() }], session ? { session } : {});
}
