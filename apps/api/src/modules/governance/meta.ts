import {
  DEPARTMENT_NAMES_AR,
  GOV_DEPARTMENT_CODE,
  GOV_PRIORITIES,
  GOV_PRIORITY_AR,
  GOV_SETTING_KEYS,
  GOV_TASK_STATUSES,
  GOV_TASK_STATUS_AR,
  SETTING_DEFINITIONS,
  type SettingKey,
  zodIssues,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { notFound } from '../../core/http/errors';
import { getSettingMeta, setSetting } from '../../core/settings/service';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { OID, govReach, requireManager, requireReader } from './access';
import { refuse } from './errors';
import { approvedAttachmentsEntry, approvedAttachmentsLibrary } from './attachments.service';

/** What the screens need to know about the caller and the lists [GOV §2; plan §12]. */
export async function govMeta(req: AuthedRequest) {
  const r = govReach(req);
  const departments = await Department.find({ deletedAt: null, active: { $ne: false } })
    .select('nameAr code')
    .sort({ nameAr: 1 })
    .lean();
  return {
    member: r.member,
    manager: r.manager,
    executive: r.executive,
    reader: r.member || r.executive,
    // g4 [answer a]: a department manager reads and changes his own department's targets.
    targetsReader: r.member || r.executive || r.managedDepartmentIds.length > 0,
    // BD-r د: «المرفقات الإدارية المعتمدة» in the menu — Governance, the executive, and every employee once something is shared
    // with their department (Business Development's members find it in their own menu).
    attachments: await approvedAttachmentsEntry(req),
    // GOV-r ج: the «الحوكمة» menu — one entry per category the caller reads something in (all five for the keepers).
    library: await approvedAttachmentsLibrary(req),
    // GOV-r د «الخطابات الصادرة» [DECISIONS §34 GOV-r]: Governance, the executive and every department manager.
    letters: r.member || r.executive || r.managedDepartmentIds.length > 0,
    // NUM2 G9 «الوارد» [DECISIONS §47 «الوارد» I9]: the same readers — a department manager reads what is referred to him.
    incoming: r.member || r.executive || r.managedDepartmentIds.length > 0,
    departmentNameAr: DEPARTMENT_NAMES_AR[GOV_DEPARTMENT_CODE as keyof typeof DEPARTMENT_NAMES_AR] ?? 'الحوكمة والرقابة',
    noPlaceAr: r.member || r.executive ? null : 'لوحات الحوكمة وسجلاتها لقسم الحوكمة والرقابة والإدارة التنفيذية؛ تجد ما أُسند إليك في «مهامي» وفي «مهامي من الحوكمة»',
    departments: departments.map((d) => ({ id: String(d._id), nameAr: d.nameAr, code: d.code ?? '' })),
    priorities: GOV_PRIORITIES.map((code) => ({ code, labelAr: GOV_PRIORITY_AR[code] })),
    taskStatuses: GOV_TASK_STATUSES.map((code) => ({ code, labelAr: GOV_TASK_STATUS_AR[code] })),
  };
}

/** «الموظف المسؤول»: the active employees of the chosen department, by name only (no personal data). */
export async function departmentPeople(_req: AuthedRequest, departmentId: string) {
  if (!OID.test(departmentId)) throw refuse([{ path: 'departmentId', message: 'اختر الإدارة' }]);
  const users = await User.find({ departmentId, status: 'active', deletedAt: null }).select('displayNameAr').sort({ displayNameAr: 1 }).lean();
  return { items: users.map((u) => ({ userId: String(u._id), nameAr: u.displayNameAr })) };
}

export async function listGovSettings(req: AuthedRequest) {
  const r = requireReader(req, 'إعدادات الحوكمة والرقابة');
  return {
    canEdit: r.manager,
    items: await Promise.all(
      GOV_SETTING_KEYS.map(async (key) => {
        const d = SETTING_DEFINITIONS[key as SettingKey];
        const m = await getSettingMeta(key as SettingKey);
        return { key, labelAr: d.labelAr, descriptionAr: d.descriptionAr ?? '', value: m.value, provisional: !!m.provisional };
      }),
    ),
  };
}
export async function setGovSetting(req: AuthedRequest, key: string, value: unknown) {
  requireManager(req, 'تعديل إعدادات الحوكمة والرقابة');
  if (!(GOV_SETTING_KEYS as readonly string[]).includes(key)) throw notFound('الإعداد غير موجود');
  if (value === undefined) throw refuse([{ path: 'value', message: 'القيمة مطلوبة' }]);
  const parsed = SETTING_DEFINITIONS[key as SettingKey].schema.safeParse(value);
  if (!parsed.success) throw refuse(zodIssues(parsed.error.issues).map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })), 'القيمة غير صحيحة');
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  return listGovSettings(req);
}
