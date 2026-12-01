import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { departmentManagerUserIds } from '../../core/tasks/jobs';

/**
 * Who is who in Operations [OPS §7; DECISIONS §28 Q11]. Imports core only, so the modules that built the thin
 * Operations stages (Sales, Sustainability, Customer Service) can call it without an import cycle.
 *
 *  - the desk (`ops_staff` granted by the system admin, plus «مدير التشغيل») receives referrals, schedules and assigns;
 *  - every active member of the department is at least «الموظف الميداني» and reaches only what is assigned to them.
 */
export async function opsDepartmentId(): Promise<string | null> {
  const d = await Department.findOne({ code: 'ops', deletedAt: null }).select('_id').lean();
  return d ? String(d._id) : null;
}

/** «مدير التشغيل»: the department's managers plus explicit `ops_manager` holders. */
export async function opsManagerUserIds(): Promise<string[]> {
  const id = await opsDepartmentId();
  const [explicit, managers, dept] = await Promise.all([
    User.find({ status: 'active', deletedAt: null, 'roles.role': 'ops_manager' }).select('_id').lean(),
    id ? departmentManagerUserIds(id) : Promise.resolve([] as string[]),
    id ? Department.findById(id).select('managerUserId').lean() : Promise.resolve(null),
  ]);
  return [...new Set([...explicit.map((u) => String(u._id)), ...managers, ...(dept?.managerUserId ? [String(dept.managerUserId)] : [])])];
}

/** The Operations desk: «موظف التشغيل» and «مدير التشغيل» — who receives every referral notice (not field staff). */
export async function opsDeskUserIds(): Promise<string[]> {
  const staff = await User.find({ status: 'active', deletedAt: null, 'roles.role': 'ops_staff' }).select('_id').lean();
  return [...new Set([...staff.map((u) => String(u._id)), ...(await opsManagerUserIds())])];
}

/** Every active member of the department (field staff included), plus the desk. */
export async function opsPeopleIds(): Promise<string[]> {
  const id = await opsDepartmentId();
  const members = id ? await User.find({ departmentId: id, status: 'active', deletedAt: null }).select('_id').lean() : [];
  return [...new Set([...members.map((u) => String(u._id)), ...(await opsDeskUserIds())])];
}

/** People Operations work can be assigned to, with their names (for pickers). */
export async function opsPeople(): Promise<{ userId: string; fullNameAr: string; desk: boolean }[]> {
  const [ids, desk] = await Promise.all([opsPeopleIds(), opsDeskUserIds()]);
  const rows = await User.find({ _id: { $in: ids }, status: 'active', deletedAt: null }).select('displayNameAr').sort({ displayNameAr: 1 }).lean();
  const deskSet = new Set(desk);
  return rows.map((u) => ({ userId: String(u._id), fullNameAr: u.displayNameAr, desk: deskSet.has(String(u._id)) }));
}
