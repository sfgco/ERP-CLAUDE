import type { OPS_MANAGER_SETTINGS } from '@eayni/shared';

/**
 * How each «إعدادات التشغيل» key is edited [OPS §7; ERP-002]. Every key of OPS_MANAGER_SETTINGS has an explicit kind
 * (apps/web/src/test/qa-2026-12-14.test.ts checks it against each setting's default): guessing from the stored value
 * broke the page when O3 added the two name lists to an editor written for numbers and the cities map.
 */
export const OPS_SETTING_KIND = {
  'ops.cities': 'cities',
  'ops.scheduleWithinBusinessDays': 'number',
  'ops.lateGraceHours': 'number',
  'ops.visitReminderMinutes': 'numberList',
  'ops.requireLocation': 'boolean',
  'ops.containerTypes': 'textList',
  'ops.vehicleTypes': 'textList',
  // OR6 [DECISIONS §44 Q25, Q27, Q48; O8]: the monthly report's areas and the items of «الكرتون والورق».
  'ops.reportAreas': 'areas',
  'ops.reportPaperItems': 'itemList',
  // OR10 [DECISIONS §44 N11, Q43]: the visit's photo fields per type.
  'ops.visitPhotoFields': 'photoFields',
} as const satisfies Record<(typeof OPS_MANAGER_SETTINGS)[number], string>;

export type OpsSettingKind = (typeof OPS_SETTING_KIND)[keyof typeof OPS_SETTING_KIND];

export function opsSettingKind(key: string): OpsSettingKind {
  return (OPS_SETTING_KIND as Record<string, OpsSettingKind>)[key] ?? 'number';
}
