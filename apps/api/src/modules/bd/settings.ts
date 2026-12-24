import { BD_SETTING_KEYS, SETTING_DEFINITIONS, type SettingKey, zodIssues } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { notFound } from '../../core/http/errors';
import { getSettingMeta, setSetting } from '../../core/settings/service';
import { requireManager, requireReader } from './access';
import { refuse } from './errors';

/**
 * «إعدادات تطوير الأعمال» [BD §5, §6; plan §13, §14; DECISIONS §35 Q27–Q34, Q38]: the alert thresholds and the KPI window —
 * empty until the owner gives them («مؤقت حتى اعتماد المالك»), an empty threshold never alerts — and BD's two lists. BD and the
 * executive read them; BD's manager edits them here (the platform settings screen refuses this group — Q38).
 */
export async function listBdSettings(req: AuthedRequest) {
  const r = requireReader(req, 'إعدادات تطوير الأعمال');
  return {
    canEdit: r.manager,
    items: await Promise.all(
      BD_SETTING_KEYS.map(async (key) => {
        const d = SETTING_DEFINITIONS[key as SettingKey];
        const m = await getSettingMeta(key as SettingKey);
        return { key, labelAr: d.labelAr, descriptionAr: d.descriptionAr ?? '', kind: Array.isArray(d.default) ? 'list' : 'number', value: m.value, provisional: !!m.provisional };
      }),
    ),
  };
}
export async function setBdSetting(req: AuthedRequest, key: string, value: unknown) {
  requireManager(req, 'تعديل إعدادات تطوير الأعمال');
  if (!(BD_SETTING_KEYS as readonly string[]).includes(key)) throw notFound('الإعداد غير موجود');
  if (value === undefined) throw refuse([{ path: 'value', message: 'القيمة مطلوبة' }]);
  const parsed = SETTING_DEFINITIONS[key as SettingKey].schema.safeParse(value);
  if (!parsed.success) throw refuse(zodIssues(parsed.error.issues).map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })), 'القيمة غير صحيحة');
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  return listBdSettings(req);
}
