import { Router } from 'express';
import { z } from 'zod';
import { SETTING_DEFINITIONS, SETTING_KEYS, type SettingKey } from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { actorFrom, type AuthedRequest } from '../http/context';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { confirmSetting, listSettings, setSetting } from './service';
import { forbidden } from '../http/errors';

/**
 * Finance settings — the lists, the authority matrix and the limits — are edited from «إعدادات المالية» by the
 * Finance manager and the executive: «مسؤول النظام … دون صلاحية اعتماد مالي تلقائية» [FIN §12; DECISIONS §29 Q3].
 */
function assertNotFinance(key: SettingKey): void {
  if (SETTING_DEFINITIONS[key].group === 'finance') throw forbidden('إعدادات المالية تُعدَّل من صفحة «إعدادات المالية» بصلاحيات المالية والإدارة التنفيذية');
  // Legal l1 [DECISIONS §33 d]: the system admin does not reach Legal; its settings are the legal manager's.
  if (SETTING_DEFINITIONS[key].group === 'legal') throw forbidden('إعدادات الشؤون القانونية تُعدَّل من صفحة «إعدادات الشؤون القانونية» بصلاحية مدير الشؤون القانونية');
  // Governance g1 [DECISIONS §34 Q27]: the Governance manager's settings.
  if (SETTING_DEFINITIONS[key].group === 'governance') throw forbidden('إعدادات الحوكمة والرقابة تُعدَّل من صفحة «إعدادات الحوكمة والرقابة» بصلاحية مدير الحوكمة والرقابة');
  // Business Development b4 [DECISIONS §35 Q38]: the BD manager's settings.
  if (SETTING_DEFINITIONS[key].group === 'business_development') throw forbidden('إعدادات تطوير الأعمال تُعدَّل من صفحة «إعدادات تطوير الأعمال» بصلاحية مدير تطوير الأعمال');
  // The price list [DECISIONS §51]: «المشتريات بس تعدّل الأسعار» — the markup and the VAT rule move every price.
  if (key.startsWith('procurement.prices.')) throw forbidden('إعدادات قائمة الأسعار تُعدَّل من صفحة «إعدادات المشتريات» بصلاحية مدير المشتريات');
  // NUM1 [POL-ADM-001; DECISIONS §47 C1]: who manages the coding registry is changed by a registry editor only.
  if (SETTING_DEFINITIONS[key].group === 'coding') throw forbidden('إعدادات الترميز تُعدَّل من شاشة «الترميز» بصلاحية من يدير التصنيفات');
}
import { notifySystemAdmins } from '../notifications/alerts';

export const settingsRouter = Router();

settingsRouter.get(
  '/',
  requireAuth(),
  authorize('settings', 'view'),
  asyncHandler(async (_req, res) => {
    res.json({ items: await listSettings() });
  }),
);

settingsRouter.put(
  '/:key',
  requireAuth(),
  authorize('settings', 'edit'),
  validate(z.object({ key: z.enum(SETTING_KEYS as [SettingKey, ...SettingKey[]]) }), 'params'),
  validate(z.object({ value: z.unknown() })),
  asyncHandler(async (req: AuthedRequest, res) => {
    const key = req.params.key as SettingKey;
    assertNotFinance(key);
    const value = await setSetting(key, (req.body as { value: unknown }).value, actorFrom(req));
    // Authentication policy changes reach every other system admin (review D24).
    if (key.startsWith('auth.'))
      await notifySystemAdmins({
        bodyAr: `تم تغيير إعداد المصادقة ${key} بواسطة ${req.auth.user.email}`,
        link: '/admin/settings',
        data: { kind: 'setting', key, value },
        excludeUserId: String(req.auth.user._id),
      });
    res.json({ key, value });
  }),
);

/** «تأكيد» a provisional default once the HR team decided (DECISIONS §21); the value itself is unchanged. */
settingsRouter.post(
  '/:key/confirm',
  requireAuth(),
  authorize('settings', 'edit'),
  validate(z.object({ key: z.enum(SETTING_KEYS as [SettingKey, ...SettingKey[]]) }), 'params'),
  asyncHandler(async (req: AuthedRequest, res) => {
    assertNotFinance(req.params.key as SettingKey);
    await confirmSetting(req.params.key as SettingKey, actorFrom(req));
    res.json({ key: req.params.key, provisional: false });
  }),
);
