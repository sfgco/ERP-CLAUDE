import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OPS_VISIT_PHOTO_FIELDS,
  DEPARTMENT_MANAGER_IMPLIED_ROLES,
  DEPARTMENT_MEMBER_IMPLIED_ROLES,
  NOTIFICATION_TITLES_AR,
  NOTIFICATION_TYPES,
  OPS_REQUEST_STATE_AR,
  OPS_VISIT_STATE_AR,
  OPS_CONTAINER_STATUS_AR,
  OPS_VEHICLE_STATUS_AR,
  OPS_VISIT_TYPE_AR,
  NUMBER_PREFIXES,
  OPS_REPORTS,
  OPS_ROLE_AR,
  SETTING_DEFINITIONS,
  opsStageRelations,
} from '@eayni/shared';
import { webBadgeLabel } from '../../test/webLocale';

/**
 * OPS hygiene [OPS §3 «إرسال إشعارات بالتكليف والتعديل والتذكير», §7 «إشعارات تلقائية للأقسام والموظفين المعنيين»]: every
 * notification the module relies on is registered, titled in Arabic, labelled in the web and emitted by the API. The
 * same file pins the spec's lists verbatim and the values the owner has not given (DECISIONS §28: nothing invented).
 * A pure source check (no database).
 */
const TYPES: [string, string][] = [
  ['ops.job.assigned', 'الموظف المسؤول عن التنفيذ — إشعارات بالتكليف [OPS §2.1, §3]'],
  ['ops.job.late', 'الطلبات المتأخرة [OPS §5; Q10]'],
  ['ops.visit.assigned', 'إرسال إشعار للموظف المسؤول [OPS §2.4]'],
  ['ops.visit.rescheduled', 'إشعارات بالتعديل — إعادة جدولة الزيارات [OPS §3]'],
  ['ops.visit.reminder', 'إشعارات بالتذكير [OPS §3]'],
  ['ops.visit.completed', 'تحديث نتيجة الزيارة وإشعار القسم صاحب الطلب [OPS §2.4]'],
  ['ops.visit.not_done', 'توضيح سبب عدم التنفيذ [OPS §2.4]'],
  ['ops.visit.late', 'عرض المهام المتأخرة [OPS §3; Q10]'],
  ['ops.visit.cancelled', 'إلغاء الزيارات المفتوحة مع إلغاء طلبها أو سحبه [OPS §2.4; DECISIONS §50 FLW-13]'],
  ['ops.visit.finish_required', 'زيارة بأوزان على طلب أُغلق: يُنهيها المكتب [DECISIONS §50 FLW-13]'],
  ['ops.job.suspended', 'طلب موقوف بزيارات مفتوحة: يقرر المكتب [DECISIONS §50 FLW-13]'],
  ['ops.container.return_due', 'عند استعادة الحاوية — انتهاء مدة التأجير [OPS §2.3 خامساً]'],
  ['ops.vehicle.booked', 'جدول المهام والحجوزات — السائق [OPS §2.3 ثالثاً]'],
  ['ops.finance.notice', 'المالية: إشعارها بالعمليات المنفذة والأوزان والمستندات [OPS §4]'],
];

const API_SRC = join(__dirname, '..', '..');
const WEB_LOCALE = join(API_SRC, '..', '..', 'web', 'src', 'locales', 'ar', 'common.json');
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(readFileSync(p, 'utf8'));
  }
  return out;
}

describe('Operations notifications and verbatim lists [OPS §2.1, §3, §7]', () => {
  const code = sources(API_SRC).join('\n');
  const locale = JSON.parse(readFileSync(WEB_LOCALE, 'utf8')) as { notifications: { types: Record<string, unknown> } };

  it.each(TYPES)('%s — %s: registered, titled in Arabic, labelled in the web, emitted by the API', (type) => {
    expect(NOTIFICATION_TYPES as readonly string[]).toContain(type);
    expect(NOTIFICATION_TITLES_AR[type as (typeof NOTIFICATION_TYPES)[number]]).toMatch(/[؀-ۿ]/);
    expect(webBadgeLabel(locale.notifications.types, type), `web badge label for ${type}`).toMatch(/[؀-ۿ]/);
    expect(code.includes(`'${type}'`), `no API code emits ${type}`).toBe(true);
  });

  it('«حالات الطلب» of §2.1 in the spec\'s words and order; the three §7 roles', () => {
    expect(Object.values(OPS_REQUEST_STATE_AR)).toEqual(['جديد', 'قيد المراجعة', 'مجدول', 'قيد التنفيذ', 'مكتمل', 'مؤجل', 'ملغي', 'مرفوض']);
    expect(OPS_ROLE_AR).toEqual({ ops_manager: 'مدير التشغيل', ops_staff: 'موظف التشغيل', ops_field: 'الموظف الميداني' });
    expect(DEPARTMENT_MANAGER_IMPLIED_ROLES.ops).toBe('ops_manager');
    // Q11: membership gives the narrowest role; «موظف التشغيل» is granted.
    expect(DEPARTMENT_MEMBER_IMPLIED_ROLES.ops).toBe('ops_field');
    expect(opsStageRelations(['ops_field'])).toEqual([]);
    expect(opsStageRelations(['ops_staff'])).toEqual(['ops_staff']);
    expect(opsStageRelations(['ops_manager'])).toEqual(['ops_staff', 'ops_manager']);
  });

  it('O2: «حالات الزيارة» and the four visit types of §2.4 verbatim; the visit number prefix', () => {
    expect(Object.values(OPS_VISIT_STATE_AR)).toEqual(['مجدولة', 'تم تأكيدها', 'قيد التنفيذ', 'تمت', 'لم تتم', 'مؤجلة', 'ملغاة']);
    expect(Object.values(OPS_VISIT_TYPE_AR)).toEqual(['جمع', 'معاينة', 'استلام', 'تسليم']);
    expect(NUMBER_PREFIXES.opsVisit).toBe('VST');
  });

  it('O3: container and vehicle statuses of §2.3 verbatim; the two container types (provisional); vehicle types empty (Q3, Q4)', () => {
    expect(Object.values(OPS_CONTAINER_STATUS_AR)).toEqual(['متاحة', 'محجوزة', 'تم تسليمها', 'تحت الصيانة', 'غير صالحة']);
    expect(Object.values(OPS_VEHICLE_STATUS_AR)).toEqual(['متاحة', 'في مهمة', 'تحت الصيانة', 'غير متاحة']);
    expect(SETTING_DEFINITIONS['ops.containerTypes']).toMatchObject({ provisional: true, default: ['حاويات عيني للملابس', 'حاويات النفايات'] });
    expect(SETTING_DEFINITIONS['ops.vehicleTypes'].default).toEqual([]);
  });

  it('O4: the seven reports of §6 in the spec\'s words and order (Q16)', () => {
    expect(OPS_REPORTS.map((r) => r.labelAr)).toEqual(['تقرير الطلبات التشغيلية حسب القسم والحالة', 'تقرير الزيارات الميدانية', 'تقرير الأوزان والمواد المستلمة', 'تقرير مخزون الحاويات وحركتها', 'تقرير السيارات والمهام التشغيلية', 'تقرير عمليات بيع السكراب', 'تقرير التأخير وأسباب عدم التنفيذ']);
  });

  it('what the owner has not given stays empty; the 3-day rule is provisional (Q5, Q7, Q10)', () => {
    expect(SETTING_DEFINITIONS['ops.scheduleWithinBusinessDays']).toMatchObject({ default: 3, provisional: true });
    expect(SETTING_DEFINITIONS['ops.lateGraceHours'].default).toBeNull();
    expect(SETTING_DEFINITIONS['ops.visitReminderMinutes'].default).toBeNull();
    expect(SETTING_DEFINITIONS['ops.cities'].default).toEqual({});
    expect(SETTING_DEFINITIONS['ops.requireLocation'].default).toBe(false);
    // Q7: no separate photo size limit for Operations. OR10's photo fields name the fields, they limit nothing
    // (DECISIONS §44 N11).
    expect(
      Object.keys(SETTING_DEFINITIONS).filter((k) => k.startsWith('ops.') && /photo|size/i.test(k) && k !== 'ops.visitPhotoFields'),
    ).toEqual([]);
    expect(SETTING_DEFINITIONS['ops.visitPhotoFields'].default).toEqual(DEFAULT_OPS_VISIT_PHOTO_FIELDS);
  });
});
