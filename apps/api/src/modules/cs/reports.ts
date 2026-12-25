import { CS_CHANNEL_AR, CS_CONVERSATION_STATE_AR, CS_CONVERSATION_TYPE_AR, CS_PRIORITY_AR, CS_REPORTS, CS_SHARE_ACTION_AR, CS_SHARE_KIND_AR, CS_TRANSFER_STATE_AR, DEPARTMENT_NAMES_AR, LEAD_STATE_AR, MKT_SEGMENT_AR, csReportFiltersSchema, type CsChannel, type CsConversationType } from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { csCustomerCards, csDepartmentCustomers, csReferredLeads } from '../crm/service';
import { csDepartmentId, dayEnd, dayStart, userNames } from './access';
import { loadClock, workingMinutesBetween } from './clock';
import { CsConversation, CsInactivity, CsShareLog, CsTransfer } from './model';

/**
 * Customer Service reports [CS §6.12 «دعم تصدير التقارير بصيغتي Excel وPDF»; DECISIONS §27 Q17] on the core export
 * builder: field picker, preview, Excel and a printable page. Permission `cs.reports:export` (the manager and the
 * executive). Filters: period, channel, type, agent, department.
 */
type Row = Record<string, unknown>;
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const datetime = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'datetime' });
const LABEL = new Map<string, string>(CS_REPORTS.map((r) => [r.resource, r.labelAr]));
interface F {
  from?: string;
  to?: string;
  channel?: CsChannel;
  type?: CsConversationType;
  assignee?: string;
  department?: string;
}
function filtersOf(raw: Record<string, unknown>): F {
  const parsed = csReportFiltersSchema.safeParse(raw);
  if (!parsed.success) throw badRequest('فلاتر التقرير غير صحيحة');
  if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return parsed.data as F;
}
const window = (f: F, field: string) => (f.from || f.to ? { [field]: { ...(f.from ? { $gte: dayStart(f.from) } : {}), ...(f.to ? { $lt: dayEnd(f.to) } : {}) } } : {});
const register = (resource: string, fields: ExportField[], query: (f: F, limit: number) => Promise<Row[]>) =>
  registerExportResource({ resource, labelAr: LABEL.get(resource) ?? resource, permissionResource: 'cs.reports', fields, query: ({ filters, limit }) => query(filtersOf(filters), limit) });
const conversationsOf = async (f: F, limit: number, extra: Row = {}) =>
  CsConversation.find({ deletedAt: null, ...window(f, 'receivedAt'), ...(f.channel ? { channel: f.channel } : {}), ...(f.type ? { type: f.type } : {}), ...(f.assignee ? { assigneeUserId: f.assignee } : {}), ...extra })
    .sort({ receivedAt: 1 })
    .limit(limit)
    .lean();

export const CS_REPORT_RESOURCES = CS_REPORTS.map((r) => r.resource);

export function registerCsReports(): void {
  const convFields = [plain('number', 'رقم المحادثة'), datetime('receivedAt', 'وقت الوصول'), plain('customer', 'العميل'), plain('channel', 'قناة التواصل'), plain('type', 'نوع الطلب'), plain('subject', 'الموضوع'), plain('priority', 'الأولوية'), plain('assignee', 'الموظف المسؤول'), plain('state', 'حالة الطلب'), plain('transferredTo', 'القسم المحال إليه'), plain('resolution', 'نتيجة المعالجة'), plain('rating', 'تقييم الخدمة')];
  const convRows = async (rows: Awaited<ReturnType<typeof conversationsOf>>) => {
    const [customers, people] = await Promise.all([csCustomerCards(rows.map((c) => c.customerId)), userNames(rows.map((c) => c.assigneeUserId))]);
    return rows.map((c) => ({
      number: c.number,
      receivedAt: c.receivedAt,
      customer: (c.customerId ? customers.get(String(c.customerId))?.nameAr : c.contact?.name) ?? '',
      channel: CS_CHANNEL_AR[c.channel as keyof typeof CS_CHANNEL_AR] + (c.platform ? ` — ${c.platform}` : ''),
      type: CS_CONVERSATION_TYPE_AR[c.type as keyof typeof CS_CONVERSATION_TYPE_AR],
      subject: c.subject,
      priority: CS_PRIORITY_AR[c.priority as keyof typeof CS_PRIORITY_AR],
      assignee: c.assigneeUserId ? (people.get(String(c.assigneeUserId)) ?? '') : '',
      state: CS_CONVERSATION_STATE_AR[c.state as keyof typeof CS_CONVERSATION_STATE_AR],
      transferredTo: c.transferredToCode ? ((DEPARTMENT_NAMES_AR as Record<string, string>)[c.transferredToCode] ?? c.transferredToCode) : '',
      resolution: c.resolution ?? '',
      rating: c.rating?.score ?? '',
      repeated: c.repeatedComplaint ? 'نعم' : '',
    }));
  };
  register('cs.report.conversations', convFields, async (f, limit) => convRows(await conversationsOf(f, limit)));
  register('cs.report.complaints', [...convFields, plain('repeated', 'شكوى متكررة')], async (f, limit) => convRows(await conversationsOf({ ...f, type: 'complaint' }, limit)));
  register(
    'cs.report.transfers',
    [plain('number', 'رقم الطلب'), datetime('transferredAt', 'تاريخ التحويل'), plain('customer', 'اسم العميل'), plain('toDepartment', 'القسم المستلم'), plain('topic', 'نوع الطلب'), plain('importance', 'مستوى الأهمية'), plain('followUp', 'الموظف المسؤول عن المتابعة'), plain('targetDate', 'الموعد المستهدف للمعالجة'), plain('state', 'حالة الطلب'), plain('result', 'نتيجة المعالجة'), plain('misrouted', 'ليس للقسم الصحيح')],
    async (f, limit) => {
      const rows = await CsTransfer.find({ deletedAt: null, ...window(f, 'transferredAt'), ...(f.department ? { toDepartmentCode: f.department } : {}) }).sort({ transferredAt: 1 }).limit(limit).lean();
      const people = await userNames(rows.map((t) => t.followUpUserId));
      return rows.map((t) => ({ number: t.number, transferredAt: t.transferredAt, customer: t.customerName ?? '', toDepartment: (DEPARTMENT_NAMES_AR as Record<string, string>)[t.toDepartmentCode] ?? t.toDepartmentCode, topic: t.topic, importance: CS_PRIORITY_AR[t.priority as keyof typeof CS_PRIORITY_AR], followUp: people.get(String(t.followUpUserId)) ?? '', targetDate: t.targetDate ?? '', state: CS_TRANSFER_STATE_AR[t.state as keyof typeof CS_TRANSFER_STATE_AR], result: t.result ?? '', misrouted: t.misrouted?.at ? 'نعم' : '' }));
    },
  );
  register(
    'cs.report.leads',
    [plain('number', 'رقم العميل المحتمل'), datetime('referredAt', 'تاريخ الإحالة'), plain('customerName', 'اسم العميل أو الجهة'), plain('entityType', 'نوع الجهة'), plain('region', 'المنطقة'), plain('city', 'المدينة'), plain('interest', 'الخدمة أو مجال الاهتمام'), plain('channel', 'مصدر العميل'), plain('target', 'القسم المحال إليه'), plain('assignee', 'الموظف المسؤول'), plain('state', 'حالة العميل المحتمل'), plain('outcome', 'نتيجة المتابعة'), plain('referredBy', 'أحاله')],
    async (f, limit) =>
      (await csReferredLeads({ departmentId: await csDepartmentId(), from: f.from, to: f.to, target: f.department })).slice(0, limit).map((l) => ({ ...l, target: (DEPARTMENT_NAMES_AR as Record<string, string>)[l.targetDepartment] ?? l.targetDepartment, assignee: l.assigneeName, referredBy: l.referredByName, state: LEAD_STATE_AR[l.state as keyof typeof LEAD_STATE_AR] ?? l.state })),
  );
  register(
    'cs.report.response_times',
    [plain('number', 'رقم المحادثة'), datetime('receivedAt', 'وقت الوصول'), plain('channel', 'قناة التواصل'), plain('priority', 'الأولوية'), plain('assignee', 'الموظف المسؤول'), plain('responseHours', 'زمن الرد الأول (ساعة)'), plain('resolutionHours', 'زمن المعالجة (ساعة، دون انتظار رد العميل)'), plain('waitedHours', 'انتظار رد العميل (ساعة)'), plain('withinTarget', 'ضمن المدة المستهدفة')],
    async (f, limit) => {
      const rows = await conversationsOf(f, limit);
      const hours = (await loadClock()).hours;
      const people = await userNames(rows.map((c) => c.assigneeUserId));
      const h = (m: number) => Math.round((m / 60) * 10) / 10;
      return rows.map((c) => ({
        number: c.number,
        receivedAt: c.receivedAt,
        channel: CS_CHANNEL_AR[c.channel as keyof typeof CS_CHANNEL_AR],
        priority: CS_PRIORITY_AR[c.priority as keyof typeof CS_PRIORITY_AR],
        assignee: c.assigneeUserId ? (people.get(String(c.assigneeUserId)) ?? '') : '',
        responseHours: c.firstResponseAt ? h(workingMinutesBetween(c.receivedAt, c.firstResponseAt, hours)) : '',
        resolutionHours: c.completedAt ? h(Math.max(0, workingMinutesBetween(c.receivedAt, c.completedAt, hours) - (c.waitedMs ?? 0) / 60_000)) : '',
        waitedHours: h((c.waitedMs ?? 0) / 60_000),
        withinTarget: !c.hadResolveTarget ? 'لم تُحدد' : c.completedAt && c.resolveDueAt && c.completedAt <= c.resolveDueAt ? 'نعم' : c.completedAt ? 'لا' : '',
      }));
    },
  );
  register(
    'cs.report.satisfaction',
    [plain('number', 'رقم المحادثة'), datetime('ratedAt', 'تاريخ التقييم'), plain('type', 'نوع الطلب'), plain('channel', 'قناة التواصل'), plain('assignee', 'الموظف المسؤول'), plain('score', 'التقييم (من 5)'), plain('comment', 'تعليق العميل'), plain('source', 'مصدر التقييم')],
    async (f, limit) => {
      const rows = await CsConversation.find({ deletedAt: null, 'rating.score': { $gte: 1 }, ...window(f, 'rating.at'), ...(f.assignee ? { assigneeUserId: f.assignee } : {}) }).sort({ 'rating.at': 1 }).limit(limit).lean();
      const people = await userNames(rows.map((c) => c.assigneeUserId));
      return rows.map((c) => ({ number: c.number, ratedAt: c.rating?.at, type: CS_CONVERSATION_TYPE_AR[c.type as keyof typeof CS_CONVERSATION_TYPE_AR], channel: CS_CHANNEL_AR[c.channel as keyof typeof CS_CHANNEL_AR], assignee: c.assigneeUserId ? (people.get(String(c.assigneeUserId)) ?? '') : '', score: c.rating?.score, comment: c.rating?.comment ?? '', source: c.rating?.source === 'recorded_by_agent' ? 'سُجّل بواسطة الموظف' : (c.rating?.source ?? '') }));
    },
  );
  register(
    'cs.report.customers',
    [plain('number', 'رقم العميل'), datetime('createdAt', 'تاريخ التسجيل'), plain('nameAr', 'الاسم'), plain('kind', 'النوع'), plain('segment', 'الشريحة'), plain('region', 'المنطقة'), plain('city', 'المدينة'), plain('owner', 'الموظف المسؤول')],
    async (f, limit) =>
      (await csDepartmentCustomers({ from: f.from, to: f.to, limit })).map((c) => ({ number: c.number, createdAt: c.createdAt, nameAr: c.nameAr, kind: c.kind === 'individual' ? 'فرد' : 'شركة أو جهة', segment: c.segment ? (MKT_SEGMENT_AR[c.segment as keyof typeof MKT_SEGMENT_AR] ?? c.segment) : '', region: c.region ?? '', city: c.city ?? '', owner: c.ownerName })),
  );
  register(
    'cs.report.inactive_customers',
    [plain('number', 'رقم العميل'), plain('nameAr', 'الاسم'), datetime('lastActivityAt', 'آخر نشاط'), datetime('flaggedAt', 'تاريخ التنبيه'), datetime('reactivatedAt', 'تاريخ إعادة التنشيط')],
    async (f, limit) => {
      const rows = await CsInactivity.find({ ...window(f, 'flaggedAt') }).sort({ flaggedAt: 1 }).limit(limit).lean();
      const cards = await csCustomerCards(rows.map((r) => r.customerId));
      return rows.map((r) => ({ number: cards.get(String(r.customerId))?.number ?? '', nameAr: cards.get(String(r.customerId))?.nameAr ?? '', lastActivityAt: r.lastActivityAt, flaggedAt: r.flaggedAt, reactivatedAt: r.reactivatedAt ?? '' }));
    },
  );
  register(
    'cs.report.share_log',
    [datetime('at', 'الوقت'), plain('action', 'العملية'), plain('kind', 'نوع المعلومة'), plain('recordNumber', 'رقم السجل'), plain('customer', 'العميل'), plain('channel', 'القناة'), plain('byName', 'الموظف'), plain('note', 'ملاحظة')],
    async (f, limit) => {
      const rows = await CsShareLog.find({ ...window(f, 'at') }).sort({ at: 1 }).limit(limit).lean();
      const cards = await csCustomerCards(rows.map((r) => r.customerId));
      return rows.map((r) => ({ at: r.at, action: CS_SHARE_ACTION_AR[r.action as keyof typeof CS_SHARE_ACTION_AR], kind: CS_SHARE_KIND_AR[r.dataKind as keyof typeof CS_SHARE_KIND_AR] ?? r.dataKind, recordNumber: r.recordNumber ?? '', customer: cards.get(String(r.customerId))?.nameAr ?? '', channel: r.channel ? (CS_CHANNEL_AR[r.channel as keyof typeof CS_CHANNEL_AR] ?? r.channel) : '', byName: r.byName ?? '', note: r.note ?? '' }));
    },
  );
}
