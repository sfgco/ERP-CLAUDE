import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUS_VOLUNTEERING_STATE_AR, createSusVolunteeringSchema, SUS_AGREEMENT_KIND_AR, SUS_GRANT_STATE_AR, SUS_PARTNERSHIP_STATE_AR, DEFAULT_SUS_INDICATORS, DEFAULT_SUS_MATERIALS, SUS_KPIS, SUS_REPORTS, susWeightsFormTitle, NOTIFICATION_TITLES_AR, NOTIFICATION_TYPES, NUMBER_PREFIXES, SETTING_DEFINITIONS, SUS_LANDING_OPTIONS, SUS_REQUEST_STATE_AR } from '@eayni/shared';
import { webBadgeLabel } from '../../test/webLocale';

/**
 * SUS §13 hygiene «إشعارات تلقائية عند تحويل الطلبات وتحديث حالتها»: every notification the module relies on has a type
 * in the registry, an Arabic title, a badge label in the web locale, and at least one place in the API that emits it.
 * A pure source check (no database). The same file pins the lists and labels the spec gives verbatim.
 */
const TYPES: [string, string][] = [
  ['sustainability.initiative.to_operations', 'إرسال إشعار إلى قسم التشغيل يتضمن بيانات المبادرة وطلب الاستلام [SUS §6.2.2]'],
  ['sustainability.initiative.scheduled', 'يقوم التشغيل بتحديد موعد الزيارة [SUS §6.2.3]'],
  ['sustainability.initiative.state_changed', 'تحديث حالة الطلب [SUS §13]'],
  ['sustainability.initiative.completed', 'رفع الصور والأوزان — تم الإنجاز بنجاح [SUS §6.2.4–6]'],
  ['sustainability.destruction.to_operations', 'تحويل طلب الإتلاف إلى التشغيل [SUS §9]'],
  ['sustainability.destruction.state_changed', 'إظهار حالة الطلب لقسم التنمية [SUS §9]'],
  ['sustainability.initiative.document_added', 'مستند جديد على المبادرة يصل التشغيل [DECISIONS §43 Q22]'],
  ['sustainability.destruction.document_added', 'مستند جديد على طلب الإتلاف يصل التشغيل [DECISIONS §43 Q22]'],
  ['sustainability.certificate.issued', 'إصدار شهادة للجهة [SUS §6.2]'],
  ['sustainability.revenue.awaiting_approval', 'إيراد مبادرة بانتظار اعتماد المالية [SUS §13, FIN §12]'],
  ['sustainability.revenue.approved', 'تظهر الإيرادات المرتبطة بالمبادرة لقسم التنمية [SUS §6.2.5]'],
  ['sustainability.partnership.assigned', 'تحديد مسؤول متابعة لكل شراكة [SUS §2.2]'],
  ['sustainability.partnership.review_due', 'تقييم الشراكات كل 6 أشهر [SUS §2.2]'],
  ['sustainability.partnership.review_overdue', 'تأخر التقييم نصف السنوي [SUS §2.2]'],
  ['sustainability.agreement.awaiting_approval', 'رفع مذكرات التفاهم والاتفاقيات للاعتماد [SUS §2.2]'],
  ['sustainability.agreement.decided', 'اعتماد الإدارة العليا [SUS §13]'],
  ['sustainability.agreement.expiring', 'اقتراب انتهاء اتفاقية [SUS §2.2]'],
  ['sustainability.grant.deadline', 'متابعة طلبات التقديم [SUS §2.2]'],
  ['sustainability.grant.decided', 'نتيجة طلب المنحة [SUS §2.2]'],
  ['sustainability.lead.assigned', 'الجهات المهتمة المحالة من خدمة العملاء [CS §6.8]'],
  ['crm.lead.referred', 'تحويل طلب متابعة إلى قسم المبيعات [SUS §6.2]'],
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

describe('Sustainability notifications and verbatim lists [SUS §5, §6.2, §9, §13]', () => {
  const code = sources(API_SRC).join('\n');
  const locale = JSON.parse(readFileSync(WEB_LOCALE, 'utf8')) as { notifications: { types: Record<string, unknown> }; sus: Record<string, Record<string, string>> };

  it.each(TYPES)('%s — %s: registered, titled in Arabic, labelled in the web, emitted by the API', (type) => {
    expect(NOTIFICATION_TYPES as readonly string[]).toContain(type);
    expect(NOTIFICATION_TITLES_AR[type as (typeof NOTIFICATION_TYPES)[number]]).toMatch(/[؀-ۿ]/);
    expect(webBadgeLabel(locale.notifications.types, type), `web badge label for ${type}`).toMatch(/[؀-ۿ]/);
    // Request notifications are built as `sustainability.${kind}.<event>`; the event name must appear in the service.
    const emitted = code.includes(`'${type}'`) || (type.startsWith('sustainability.') && code.includes('`sustainability.${kind}.') && code.includes(`'${type.split('.').pop()}'`)) || code.includes(`.${type.split('.').pop()}\``);
    expect(emitted, `no API code emits ${type}`).toBe(true);
  });

  it('the landing page options of SUS §5, in the spec order and wording', () => {
    expect(SUS_LANDING_OPTIONS.map((o) => o.labelAr)).toEqual(['المبادرات', 'الشراكات والمسؤولية المجتمعية', 'التطوع', 'التقارير ومؤشرات الأداء', 'الخطة التشغيلية والاستراتيجية', 'الشهادات والإيرادات']);
    expect(locale.sus.home.title).toBe('التنمية المستدامة والشراكات');
  });

  it('states: the OPS §2.1 list for the Operations stage and «تم الإنجاز بنجاح» for a finished initiative', () => {
    expect(Object.values(SUS_REQUEST_STATE_AR.initiative)).toEqual(['جديد', 'قيد المراجعة', 'مجدول', 'قيد التنفيذ', 'مؤجل', 'مرفوض', 'ملغي', 'تم الإنجاز بنجاح']);
    expect(SUS_REQUEST_STATE_AR.destruction.done).toBe('مكتمل');
  });

  it('the §6.1 and §9 field labels are the spec wording; no serial-number label exists', () => {
    expect(locale.sus.initiative).toMatchObject({ name: 'اسم المبادرة', entity: 'الجهة المستفيدة', materials: 'نوع المواد المطلوب استلامها', vehicle: 'طلب توفير سيارة', visitDate: 'تاريخ الزيارة', workingHours: 'وقت عمل الجهة' });
    expect(locale.sus.contact).toMatchObject({ name: 'اسم المسؤول', mobile: 'رقم الجوال', altPhone: 'رقم تواصل إضافي' });
    expect(locale.sus.destruction).toMatchObject({ title: 'طلبات إتلاف المواد مجاناً', pickupDate: 'موعد الاستلام المطلوب' });
    expect(JSON.stringify(locale.sus)).not.toMatch(/الرقم التسلسلي/);
  });

  it('the five KPIs of SUS §3 with the spec names and periods, and SR4’s «إيرادات المبادرات»; the form title of §10; nothing invented for impact', () => {
    expect(SUS_KPIS.map((k) => [k.nameAr, k.periodAr])).toEqual([['المواد المحولة عن المرادم (طن)', 'شهري'], ['الانبعاثات المتجنبة (طن CO₂e)', 'ربع سنوي'], ['عدد الشراكات الفعالة', 'ربع سنوي'], ['قيمة المنح والدعم المستقطب', 'سنوي'], ['عدد المستفيدين من برامج التوعية', 'ربع سنوي'], ['إيرادات المبادرات', 'شهري'], ['التوعية والمبادرات', 'شهري'], ['الفعاليات المجتمعية', 'سنوي'], ['الشراكات المجتمعية', 'شهري']]);
    expect(susWeightsFormTitle(2026)).toBe('أوزان الجمعيات والمبادرات 2026');
    expect(DEFAULT_SUS_INDICATORS.map((i) => i.nameAr)).toEqual(['الانبعاثات المتجنبة', 'المياه الموفرة', 'الطاقة الموفرة']);
    expect(DEFAULT_SUS_INDICATORS.some((i) => 'unit' in i || 'value' in i)).toBe(false);
    // No factor value appears anywhere in the shipped code or seed (DECISIONS §26 Q4).
    expect(code).not.toMatch(/SusImpactFactor\.(create|insertMany)\(\[?\{\s*materialCode: '/);
    expect(SETTING_DEFINITIONS['sustainability.certificateMinWeightKg'].default).toBeNull();
    for (const r of SUS_REPORTS.filter((x) => x.slice === 'SU2')) expect(code.includes(`'${r.resource}'`), r.resource).toBe(true);
  });

  it('SU3: provisional lists are flagged, the review period is the spec\'s six months, CSR requests are not built', () => {
    expect(Object.values(SUS_PARTNERSHIP_STATE_AR)).toEqual(['محتملة', 'قيد الدراسة', 'بانتظار الاعتماد', 'فعالة', 'متوقفة', 'منتهية']);
    expect(Object.values(SUS_GRANT_STATE_AR)).toEqual(['فرصة', 'قيد الإعداد', 'تم التقديم', 'مقبولة', 'مرفوضة']);
    expect(Object.values(SUS_AGREEMENT_KIND_AR)).toEqual(['مذكرة تفاهم', 'اتفاقية']);
    expect(SETTING_DEFINITIONS['sustainability.reviewRecommendations']).toMatchObject({ default: ['استمرار', 'تطوير', 'إنهاء'], provisional: true });
    expect(SETTING_DEFINITIONS['sustainability.partnershipKinds']).toMatchObject({ default: [], provisional: true });
    expect(SETTING_DEFINITIONS['sustainability.partnershipReviewMonths'].default).toBe(6);
    expect([NUMBER_PREFIXES.susPartnership, NUMBER_PREFIXES.susAgreement, NUMBER_PREFIXES.susGrant]).toEqual(['PSH', 'MOU', 'GRN']);
    // §7 «غير مفعلة حالياً» (DECISIONS §26 Q6): no CSR model, route or screen exists.
    expect(code).not.toMatch(/SusCsr|csr-requests|csrRequests/);
    for (const r of SUS_REPORTS.filter((x) => x.slice === 'SU3')) expect(code.includes(`'${r.resource}'`), r.resource).toBe(true);
  });

  it('SU4: volunteering keeps counts only and no expenses input; every report of the spec is registered', () => {
    expect(Object.values(SUS_VOLUNTEERING_STATE_AR)).toEqual(['مخططة', 'منشورة', 'قيد التنفيذ', 'مكتملة', 'ملغاة']);
    expect(NUMBER_PREFIXES.susVolunteering).toBe('VOL');
    // §12 field labels in the spec's words.
    expect(locale.sus.vol).toMatchObject({ name: 'اسم الفرصة التطوعية', platform: 'منصة النشر', target: 'العدد المستهدف من المتطوعين', actual: 'العدد الفعلي للمشاركين', registered: 'عدد المتطوعين', departments: 'الأقسام المرتبطة', state: 'حالة الفرصة', expected: 'النتيجة المتوقعة', actualResult: 'النتيجة الفعلية', expenses: 'المصروفات', achievement: 'نسبة تحقيق العدد المستهدف' });
    // Q8, Q19: the create schema has no field for volunteers' identities or for an amount.
    const keys = Object.keys((createSusVolunteeringSchema as unknown as { _def: { schema: { shape: Record<string, unknown> } } })._def.schema.shape);
    expect(keys.filter((k) => /name|identity|national|expens|amount|halalas/i.test(k))).toEqual(['nameAr']);
    for (const r of SUS_REPORTS) expect(code.includes(`'${r.resource}'`), r.resource).toBe(true);
  });

  it('prefixes, seeded materials and settings: only what the spec names; provisional lists are flagged', () => {
    expect([NUMBER_PREFIXES.susInitiative, NUMBER_PREFIXES.susDestruction, NUMBER_PREFIXES.susReceipt]).toEqual(['INI', 'FDR', 'WGT']);
    expect(DEFAULT_SUS_MATERIALS.map((m) => m.nameAr)).toEqual(['ملابس', 'ورق']);
    expect(SETTING_DEFINITIONS['sustainability.sectors']).toMatchObject({ default: ['حكومي', 'قطاع خاص', 'غير ربحي'], provisional: true });
    expect(SETTING_DEFINITIONS['sustainability.regions'].default).toHaveLength(13);
  });
});
