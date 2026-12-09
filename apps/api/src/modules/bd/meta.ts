import { BD_DEPARTMENT_CODE, BD_TILES, DEPARTMENT_NAMES_AR } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { getSetting } from '../../core/settings/service';
import { OID, bdReach } from './access';
import { refuse } from './errors';

/**
 * The tiles whose screens exist on this branch [BD §1.7; plan §16]: each slice adds its own, so the menu never links to a
 * page that is not built yet. «الشؤون القانونية» opens Legal's own sender screens (answer b).
 */
export const READY_TILES = new Set<string>(['legal', 'dashboard', 'targets', 'analysis', 'projects', 'tasks', 'notices', 'plans', 'improvements', 'risks', 'growth', 'archive']);

/** What the screens need to know about the caller and the lists [BD §1.7; plan §16]. */
export async function bdMeta(req: AuthedRequest) {
  const r = bdReach(req);
  const departments = await Department.find({ deletedAt: null, active: { $ne: false } })
    .select('nameAr code')
    .sort({ nameAr: 1 })
    .lean();
  return {
    member: r.member,
    manager: r.manager,
    executive: r.executive,
    reader: r.member || r.executive,
    departmentNameAr: DEPARTMENT_NAMES_AR[BD_DEPARTMENT_CODE as keyof typeof DEPARTMENT_NAMES_AR] ?? 'تطوير الأعمال',
    noPlaceAr: r.member || r.executive ? null : 'لوحة تطوير الأعمال وسجلاته لقسم تطوير الأعمال والإدارة التنفيذية؛ تجد ما أُسند إليك في «مهامي»',
    // The executive reads; the door to the other departments is BD's own (plan §15.2). Legal's tile only for a sender.
    tiles: BD_TILES.map((t) => ({ ...t, ready: READY_TILES.has(t.key) && (t.key !== 'legal' || r.member) })),
    door: r.member,
    departments: departments.map((d) => ({ id: String(d._id), nameAr: d.nameAr, code: d.code ?? '' })),
    // b4 [Q23, Q24]: the lists BD's records use (settings «تطوير الأعمال»).
    lists: { improvementKinds: await getSetting('bd.improvementKinds'), riskLevels: await getSetting('bd.riskLevels') },
  };
}

/** «المسؤول»: the active employees of the chosen department, by name only (no personal data). */
export async function departmentPeople(_req: AuthedRequest, departmentId: string) {
  if (!OID.test(departmentId)) throw refuse([{ path: 'departmentId', message: 'اختر الإدارة' }]);
  const users = await User.find({ departmentId, status: 'active', deletedAt: null }).select('displayNameAr').sort({ displayNameAr: 1 }).lean();
  return { items: users.map((u) => ({ userId: String(u._id), nameAr: u.displayNameAr })) };
}
