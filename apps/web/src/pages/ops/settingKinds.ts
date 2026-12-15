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
} as const satisfies Record<(typeof OPS_MANAGER_SETTINGS)[number], string>;

export type OpsSettingKind = (typeof OPS_SETTING_KIND)[keyof typeof OPS_SETTING_KIND];

export function opsSettingKind(key: string): OpsSettingKind {
  return (OPS_SETTING_KIND as Record<string, OpsSettingKind>)[key] ?? 'number';
}
