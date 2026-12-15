import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CS_CHANNEL_AR,
  CS_IMPORTANCE_AR,
  CS_PROVISIONAL_TRANSFER_STATES,
  CS_TRANSFER_STATE_AR,
  CS_CONVERSATION_STATE_AR,
  CS_CONVERSATION_TYPE_AR,
  CS_PRIORITY_AR,
  DEFAULT_CS_PLATFORMS,
  DEPARTMENT_MANAGER_IMPLIED_ROLES,
  DEPARTMENT_MEMBER_IMPLIED_ROLES,
  NOTIFICATION_TITLES_AR,
  NOTIFICATION_TYPES,
  NUMBER_PREFIXES,
  SETTING_DEFINITIONS,
} from '@eayni/shared';
import { webBadgeLabel } from '../../test/webLocale';

/**
 * CS §6.12 hygiene «إشعارات تلقائية عند التحويل والتحديث والتأخير»: every notification the module relies on has a type
 * in the registry, an Arabic title, a badge label in the web locale and at least one place in the API that emits it.
 * A pure source check (no database). The same file pins the lists the spec gives verbatim and the values it does not
 * give (DECISIONS §27: nothing invented).
 */
const TYPES: [string, string][] = [
  ['cs.conversation.assigned', 'توزيع المحادثات على موظفي خدمة العملاء [CS §6.4]'],
  ['cs.conversation.reassigned_away', 'إعادة إسناد المحادثة — الموظف السابق [CS §6.4]'],
  ['cs.conversation.response_overdue', 'الطلبات التي تجاوزت المدة المستهدفة — الرد الأول [CS §6.10]'],
  ['cs.conversation.resolution_overdue', 'الطلبات التي تجاوزت المدة المستهدفة — المعالجة [CS §6.10]'],
  ['cs.transfer.created', 'إشعار القسم المستلم بوجود طلب جديد [CS §6.7.6]'],
  ['cs.transfer.assigned', 'الأقسام المستلمة: الاطلاع على الطلبات المحالة إليها [CS §6.12]'],
  ['cs.transfer.updated', 'إشعارات تلقائية عند التحديث [CS §6.12]'],
  ['cs.transfer.result', 'استقبال نتيجة المعالجة وإفادة العميل [CS §6.7.8]'],
  ['cs.transfer.returned', 'نسبة الطلبات المحولة للقسم الصحيح من أول مرة [CS §6.11]'],
  ['cs.transfer.sent_back', 'الإغلاق بعد التأكد من معالجة المشكلة [CS §6.7.9]'],
  ['cs.transfer.overdue', 'إشعارات تلقائية عند التأخير [CS §6.12]'],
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

describe('Customer Service notifications and verbatim lists [CS §6.4, §6.5, §6.12]', () => {
  const code = sources(API_SRC).join('\n');
  const cs = sources(join(API_SRC, 'modules', 'cs')).join('\n');
  const locale = JSON.parse(readFileSync(WEB_LOCALE, 'utf8')) as { notifications: { types: Record<string, unknown> }; cs: Record<string, Record<string, unknown>> };

  it.each(TYPES)('%s — %s: registered, titled in Arabic, labelled in the web, emitted by the API', (type) => {
    expect(NOTIFICATION_TYPES as readonly string[]).toContain(type);
    expect(NOTIFICATION_TITLES_AR[type as (typeof NOTIFICATION_TYPES)[number]]).toMatch(/[؀-ۿ]/);
    expect(webBadgeLabel(locale.notifications.types, type), `web badge label for ${type}`).toMatch(/[؀-ۿ]/);
    expect(code.includes(`'${type}'`), `no API code emits ${type}`).toBe(true);
  });

  it('the lists of CS §6.5 in the spec\'s words and order', () => {
    expect(Object.values(CS_CONVERSATION_STATE_AR)).toEqual(['جديد', 'قيد المعالجة', 'بانتظار رد', 'محال لقسم آخر', 'مكتمل', 'مغلق']);
    expect(Object.values(CS_CONVERSATION_TYPE_AR)).toEqual(['شكوى', 'اقتراح', 'استفسار', 'طلب خدمة', 'متابعة طلب سابق', 'طلب فاتورة أو عقد أو تقرير', 'عميل محتمل', 'غير مصنف']);
    expect(Object.values(CS_PRIORITY_AR)).toEqual(['عالية', 'متوسطة', 'منخفضة']);
    // «واتساب، اتصال، بريد، منصة اجتماعية، تطبيق» of §6.5, plus the website of §6.4.
    expect(Object.values(CS_CHANNEL_AR)).toEqual(['واتساب', 'اتصال', 'بريد', 'منصة اجتماعية', 'تطبيق', 'الموقع الإلكتروني']);
    expect(DEFAULT_CS_PLATFORMS).toEqual(['Instagram', 'X', 'Snapchat']);
    expect(locale.cs.conv).toMatchObject({ number: 'رقم المحادثة', subject: 'موضوع المحادثة', details: 'تفاصيل الطلب', channel: 'قناة التواصل', type: 'نوع الطلب', priority: 'الأولوية', assignee: 'الموظف المسؤول', state: 'حالة الطلب', resolution: 'نتيجة المعالجة', rating: 'تقييم الخدمة' });
  });

  it('C2: transfer states, the six departments of §6.7 and their examples; the lead entity types of §6.8 — provisional lists flagged', () => {
    expect(Object.values(CS_TRANSFER_STATE_AR)).toEqual(['جديد', 'قيد المعالجة', 'بانتظار رد', 'مكتمل', 'معاد إلى خدمة العملاء', 'مغلق']);
    expect(CS_PROVISIONAL_TRANSFER_STATES).toEqual(['returned']);
    expect(Object.values(CS_IMPORTANCE_AR)).toEqual(['عالٍ', 'متوسط', 'منخفض']);
    expect(SETTING_DEFINITIONS['cs.transferDepartments'].default).toEqual(['sales', 'sustainability', 'ops', 'finance', 'it', 'marketing']);
    expect(SETTING_DEFINITIONS['cs.transferTopics']).toMatchObject({ provisional: true, default: { ops: ['تأخر الجمع', 'الزيارات', 'الحاويات', 'استلام المواد'], it: ['مشاكل التطبيق', 'الحسابات', 'تسجيل الدخول والأعطال'] } });
    expect(SETTING_DEFINITIONS['crm.leadEntityTypes']).toMatchObject({ provisional: true, default: ['فرد', 'شركة', 'جهة حكومية', 'جمعية', 'مؤسسة'] });
    // The customer keeps the SAL §4.1 list (DECISIONS §27 Q10).
    expect(SETTING_DEFINITIONS['crm.organizationTypes'].default).toEqual(['حكومي', 'خاص', 'عام']);
  });

  it('roles, prefixes and what the owner has not given: targets empty, rating threshold provisional, no audio recording', () => {
    expect(DEPARTMENT_MANAGER_IMPLIED_ROLES.cs).toBe('cs_manager');
    expect(DEPARTMENT_MEMBER_IMPLIED_ROLES.cs).toBe('cs_agent');
    // `CSR` is «بيع حاويات» (DECISIONS §27 Q19).
    expect([NUMBER_PREFIXES.csConversation, NUMBER_PREFIXES.csTransfer, NUMBER_PREFIXES.csReactivation, NUMBER_PREFIXES.containerSale]).toEqual(['CNV', 'TRF', 'RAC', 'CSR']);
    for (const key of ['cs.responseTargetMinutes', 'cs.resolutionTargetMinutes'] as const) expect(SETTING_DEFINITIONS[key].default).toEqual({ high: null, medium: null, low: null });
    expect(SETTING_DEFINITIONS['cs.workingHours'].default).toBeNull();
    expect(SETTING_DEFINITIONS['cs.repeatComplaintDays'].default).toBeNull();
    expect(SETTING_DEFINITIONS['cs.satisfiedFromScore']).toMatchObject({ default: 4, provisional: true });
    // Q13: a call is a written log; nothing records or stores audio.
    expect(cs).not.toMatch(/recordingUrl|audio|\.mp3|\.wav/i);
    // Q1: no real channel adapter is registered by the module.
    expect(code).not.toMatch(/registerChannelAdapter\(\{/);
    // Messages are append-only: the model is never updated except to attach the follow-up task or the provider's id.
    expect(cs).not.toMatch(/CsMessage\.(deleteOne|deleteMany|findByIdAndDelete|findOneAndDelete)/);
  });
});
