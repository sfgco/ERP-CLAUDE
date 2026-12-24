import { Types } from 'mongoose';
import {
  LEGAL_DELIVERY_AR,
  LEGAL_MESSAGE_KIND_AR,
  LEGAL_OPEN_STATES,
  LEGAL_PRIORITY_AR,
  LEGAL_REQUEST_TYPES,
  LEGAL_REQUEST_TYPE_AR,
  LEGAL_STATES,
  LEGAL_STATE_AR,
  legalReportFiltersSchema,
  type LegalDelivery,
  type LegalMessageKind,
  type LegalNoReplyDays,
  type LegalPriority,
  type LegalReportFilters,
  type LegalRequestType,
  type LegalState,
  zodIssues,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest } from '../../core/http/errors';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { businessDaysBetween, loadHolidaySet, riyadhDayRange } from '../../core/dates/businessDays';
import { getSetting } from '../../core/settings/service';
import { departmentNames, legalUserIds, logLegalEvent } from './access';
import { LegalInbound, LegalMessage, LegalRequest } from './model';
import { requirePlace, tell } from './service';

/**
 * Legal l4 [LEG §1.8; docs/LEGAL_PLAN.md §7; DECISIONS §33 Q19, Q20]: the summary of counts (no KPI, no target, no
 * average — the spec names none), the two registers on the core export builder (Legal only), and the no-reply alert,
 * silent while the legal manager has not set its days.
 */
type R = Record<string, unknown>;

// ---- «ملخص الطلبات القانونية» [plan §7.2] ---------------------------------------------------------------------
export async function legalSummary(req: AuthedRequest) {
  const r = await requirePlace(req);
  const circle: R = r.officer
    ? {}
    : { $or: [{ requesterUserId: new Types.ObjectId(r.userId) }, ...(r.managedDepartmentIds.length ? [{ departmentId: { $in: r.managedDepartmentIds.map((x) => new Types.ObjectId(x)) } }] : [])] };
  const [byStateDept, byType, urgentOpen, waiting] = await Promise.all([
    LegalRequest.aggregate<{ _id: { state: string; departmentId: Types.ObjectId }; n: number }>([{ $match: circle }, { $group: { _id: { state: '$state', departmentId: '$departmentId' }, n: { $sum: 1 } } }]),
    LegalRequest.aggregate<{ _id: string; n: number }>([{ $match: circle }, { $group: { _id: '$type', n: { $sum: 1 } } }]),
    LegalRequest.countDocuments({ ...circle, priority: 'urgent', state: { $in: LEGAL_OPEN_STATES } }),
    r.officer ? LegalInbound.countDocuments({ match: 'unmatched' }) : Promise.resolve(null),
  ]);
  const names = await departmentNames(byStateDept.map((x) => x._id.departmentId));
  const byState = Object.fromEntries(LEGAL_STATES.map((s) => [s, byStateDept.filter((x) => x._id.state === s).reduce((a, x) => a + x.n, 0)]));
  const deptIds = [...new Set(byStateDept.map((x) => String(x._id.departmentId)))];
  return {
    officer: r.officer,
    total: Object.values(byState).reduce((a, n) => a + n, 0),
    states: LEGAL_STATES.map((s) => ({ code: s, labelAr: LEGAL_STATE_AR[s], n: byState[s] })),
    departments: deptIds
      .map((id) => ({
        id,
        nameAr: names.get(id) ?? '',
        byState: Object.fromEntries(LEGAL_STATES.map((s) => [s, byStateDept.find((x) => String(x._id.departmentId) === id && x._id.state === s)?.n ?? 0])),
      }))
      .sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar')),
    types: LEGAL_REQUEST_TYPES.map((t) => ({ code: t, labelAr: LEGAL_REQUEST_TYPE_AR[t], n: byType.find((x) => x._id === t)?.n ?? 0 })),
    urgentOpen,
    unmatchedWaiting: waiting,
  };
}

// ---- The two registers [plan §7.3] — `legal.reports:export` (Legal only) ---------------------------------------
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const date = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'date' });
const datetime = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'datetime' });

function filtersOf(raw: R): LegalReportFilters {
  const p = legalReportFiltersSchema.safeParse(raw ?? {});
  if (!p.success) throw badRequest(zodIssues(p.error.issues)[0]?.message ?? 'فلاتر التقرير غير صحيحة');
  if (p.data.from && p.data.to && p.data.from > p.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return p.data;
}
function requestFilter(f: LegalReportFilters): R {
  const out: R = {};
  const range = riyadhDayRange(f.from || undefined, f.to || undefined);
  if (range) out.sentAt = range;
  if (f.departmentId) out.departmentId = new Types.ObjectId(f.departmentId);
  if (f.type) out.type = f.type;
  if (f.state) out.state = f.state;
  return out;
}

export function registerLegalReports(): void {
  registerExportResource({
    resource: 'legal.report.requests',
    labelAr: 'سجل الطلبات القانونية',
    permissionResource: 'legal.reports',
    fields: [
      plain('number', 'رقم الطلب'),
      plain('departmentAr', 'الإدارة المرسلة'),
      plain('requesterNameAr', 'اسم مقدم الطلب'),
      date('sentAt', 'تاريخ الإرسال'),
      plain('typeAr', 'نوع الطلب'),
      plain('title', 'عنوان الطلب'),
      plain('priorityAr', 'الأولوية'),
      plain('stateAr', 'حالة الطلب'),
      plain('version', 'النسخة الحالية'),
      plain('replyCount', 'عدد الردود القانونية'),
      datetime('firstReplyAt', 'أول رد قانوني'),
      datetime('lastReplyAt', 'آخر رد قانوني'),
      date('completedAt', 'تاريخ الاكتمال'),
    ],
    query: async ({ filters, limit }) => {
      const rows = await LegalRequest.find(requestFilter(filtersOf(filters))).sort({ sentAt: -1 }).limit(limit).lean();
      const names = await departmentNames(rows.map((d) => d.departmentId));
      return rows.map((d) => ({
        number: d.number,
        departmentAr: names.get(String(d.departmentId)) ?? '',
        requesterNameAr: d.requesterNameAr,
        sentAt: d.sentAt,
        typeAr: d.type === 'other' && d.typeOther ? `${LEGAL_REQUEST_TYPE_AR.other} — ${d.typeOther}` : LEGAL_REQUEST_TYPE_AR[d.type as LegalRequestType],
        title: d.title,
        priorityAr: LEGAL_PRIORITY_AR[d.priority as LegalPriority],
        stateAr: LEGAL_STATE_AR[d.state as LegalState],
        version: d.version,
        replyCount: d.replyCount ?? 0,
        firstReplyAt: d.firstReplyAt ?? null,
        lastReplyAt: d.lastReplyAt ?? null,
        completedAt: d.completedAt ?? null,
      }));
    },
  });
  registerExportResource({
    resource: 'legal.report.correspondence',
    labelAr: 'سجل المراسلات القانونية',
    permissionResource: 'legal.reports',
    // No body and no file names: the register says what moved, when and how; the text stays on the request.
    fields: [
      plain('number', 'رقم الطلب'),
      plain('directionAr', 'الاتجاه'),
      plain('kindAr', 'نوع المراسلة'),
      plain('from', 'من'),
      plain('to', 'إلى'),
      datetime('at', 'التاريخ'),
      plain('deliveryAr', 'حالة الإرسال'),
      plain('version', 'النسخة'),
      plain('attachments', 'عدد المرفقات'),
    ],
    query: async ({ filters, limit }) => {
      const f = filtersOf(filters);
      const reqFilter = requestFilter({ ...f, from: undefined, to: undefined });
      const range = riyadhDayRange(f.from || undefined, f.to || undefined);
      const scoped = Object.keys(reqFilter).length ? (await LegalRequest.find(reqFilter).select('_id').lean()).map((d) => d._id) : null;
      const rows = await LegalMessage.find({ ...(scoped ? { requestId: { $in: scoped } } : {}), ...(range ? { at: range } : {}) })
        .sort({ at: -1 })
        .limit(limit)
        .lean();
      return rows.map((m) => ({
        number: m.number,
        directionAr: m.direction === 'out' ? 'صادر إلى الممثل القانوني' : 'وارد',
        kindAr: LEGAL_MESSAGE_KIND_AR[m.kind as LegalMessageKind],
        from: m.kind === 'officer_reply' ? m.byNameAr : m.from,
        to: (m.to ?? []).join('، '),
        at: m.at,
        deliveryAr: LEGAL_DELIVERY_AR[m.delivery as LegalDelivery],
        version: m.version,
        attachments: (m.attachmentIds ?? []).length,
      }));
    },
  });
}

// ---- «تأخر الرد القانوني» [plan §7.4; Q20] --------------------------------------------------------------------
/**
 * Daily: an open request with no legal reply since its last send, older than the business days the legal manager set
 * for its priority, tells Legal once per version. Nothing happens while the days are empty (owner's value).
 */
export async function runLegalNoReplyAlerts(now: Date = new Date()): Promise<number> {
  const days = ((await getSetting('legal.noReplyAlertDays')) ?? {}) as LegalNoReplyDays;
  const priorities = (Object.keys(days) as (keyof LegalNoReplyDays)[]).filter((p) => (days[p] ?? 0) > 0);
  if (!priorities.length) return 0;
  const rows = await LegalRequest.find({ state: { $in: LEGAL_OPEN_STATES }, priority: { $in: priorities } }).lean();
  let told = 0;
  const [legal, holidays] = await Promise.all([legalUserIds(), loadHolidaySet()]);
  for (const d of rows) {
    if ((d.alertedVersion ?? 0) >= d.version) continue;
    // A reply after the last send answers this version.
    if (d.lastReplyAt && d.lastReplyAt >= d.lastSentAt) continue;
    const limit = days[d.priority as keyof LegalNoReplyDays]!;
    if (businessDaysBetween(d.lastSentAt, now, holidays) <= limit) continue;
    const claimed = await LegalRequest.updateOne({ _id: d._id, alertedVersion: { $lt: d.version } }, { $set: { alertedVersion: d.version } });
    if (!claimed.modifiedCount) continue;
    await logLegalEvent({ requestId: d._id, type: 'no_reply_alert', version: d.version, note: `${limit} يوم عمل دون رد` });
    await tell(legal, 'legal.request.no_reply', d as never, `${LEGAL_PRIORITY_AR[d.priority as LegalPriority]}: أكثر من ${limit} يوم عمل دون رد`);
    told += 1;
  }
  return told;
}
