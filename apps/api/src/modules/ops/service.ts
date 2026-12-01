import { OPS_MANAGER_SETTINGS, SETTING_DEFINITIONS, type OpsTeamInput, type SettingKey } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { getSettingMeta, setSetting } from '../../core/settings/service';
import { OID, assertManager, opsReach, userNames } from './access';
import { OpsTeam } from './model';
import { opsPeopleIds } from './people';

/**
 * Department settings and teams [OPS §7 «مدير التشغيل: إدارة … الموظفين والجدولة»; DECISIONS §28 Q5, Q10, Q12].
 */
const MANAGER_KEYS = OPS_MANAGER_SETTINGS as readonly string[];
export async function listOpsSettings(req: AuthedRequest) {
  const r = await opsReach(req);
  if (!r.desk) throw forbidden('إعدادات قسم التشغيل');
  return {
    canEdit: r.manager,
    items: await Promise.all(
      MANAGER_KEYS.map(async (key) => {
        const d = SETTING_DEFINITIONS[key as SettingKey];
        const meta = await getSettingMeta(key as SettingKey);
        return { key, labelAr: d.labelAr, descriptionAr: d.descriptionAr ?? '', value: meta.value, provisional: !!meta.provisional };
      }),
    ),
  };
}
export async function setOpsSetting(req: AuthedRequest, key: string, value: unknown) {
  await assertManager(req, 'إعدادات القسم لمدير التشغيل');
  if (!MANAGER_KEYS.includes(key)) throw notFound();
  const parsed = SETTING_DEFINITIONS[key as SettingKey].schema.safeParse(value);
  if (!parsed.success) throw badRequest('القيمة غير صحيحة', parsed.error.issues.map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })));
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  return listOpsSettings(req);
}

// ---- Teams (Q12) ------------------------------------------------------------------------------------
export async function listTeams(req: AuthedRequest) {
  const r = await opsReach(req);
  if (!r.reader) throw forbidden();
  const rows = await OpsTeam.find({ deletedAt: null }).sort({ nameAr: 1 }).lean();
  const names = await userNames(rows.flatMap((t) => [t.leaderUserId, ...t.memberUserIds]));
  return {
    canEdit: r.manager,
    items: rows.map((t) => ({
      _id: String(t._id),
      nameAr: t.nameAr,
      active: t.active,
      leaderUserId: t.leaderUserId ? String(t.leaderUserId) : null,
      leaderName: t.leaderUserId ? (names.get(String(t.leaderUserId)) ?? '') : '',
      members: t.memberUserIds.map((m) => ({ userId: String(m), fullNameAr: names.get(String(m)) ?? '' })),
    })),
  };
}
async function assertPeople(input: OpsTeamInput) {
  const ids = await opsPeopleIds();
  for (const u of [...input.memberUserIds, ...(input.leaderUserId ? [input.leaderUserId] : [])])
    if (!ids.includes(u)) throw badRequest('أعضاء الفريق من موظفي التشغيل', [{ path: 'memberUserIds', message: 'اختر من موظفي التشغيل' }]);
}
export async function saveTeam(req: AuthedRequest, id: string | null, input: OpsTeamInput) {
  await assertManager(req, 'إدارة الفرق لمدير التشغيل');
  await assertPeople(input);
  const members = [...new Set([...input.memberUserIds, ...(input.leaderUserId ? [input.leaderUserId] : [])])];
  if (id) {
    if (!OID.test(id)) throw notFound();
    const before = await OpsTeam.findOne({ _id: id, deletedAt: null }).lean();
    if (!before) throw notFound();
    await OpsTeam.updateOne({ _id: id }, { $set: { ...input, memberUserIds: members } });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'ops.teams', resourceId: id, before, after: input });
  } else {
    const t = await OpsTeam.create({ ...input, memberUserIds: members });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.teams', resourceId: String(t._id), after: input });
  }
  return listTeams(req);
}
/** Teams of a user (the field screen shows the visits of their teams too). */
export async function teamIdsOf(userId: string): Promise<string[]> {
  return (await OpsTeam.find({ deletedAt: null, active: true, memberUserIds: userId }).select('_id').lean()).map((t) => String(t._id));
}
