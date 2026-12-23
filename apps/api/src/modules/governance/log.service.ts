import {
  GOV_ACTION_STATE_AR,
  GOV_LOG_TYPE_AR,
  GOV_NOTE_EVENT_AR,
  GOV_NOTE_KIND_AR,
  GOV_NOTE_STATE_AR,
  GOV_NOTICE_TYPE_AR,
  GOV_PRIORITY_AR,
  GOV_RECIPIENT_KIND_AR,
  GOV_TASK_EVENT_AR,
  GOV_TASK_STATUS_AR,
  normalizeArabic,
  TARGET_UNIT_AR,
  targetDisplayValue,
  type TargetUnit,
  type GovActionState,
  type GovLogQuery,
  type GovLogType,
  type GovNoteKind,
  type GovNoteState,
  type GovNoticeType,
  type GovPriority,
  type GovRecipientKind,
} from '@eayni/shared';
import { Types, type FilterQuery } from 'mongoose';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { registerExportResource } from '../../core/export/service';
import { GovEvent, GovNote, GovNotice, GovTask } from './model';
import { departmentNames, requireReader } from './access';
import { statusOf } from './tasks.service';
import { listGovTargets } from './targets.service';
import { systemReader } from './actuals';

/**
 * «الاحتفاظ بسجل جميع المهام والإشعارات والإجراءات المتخذة، مع إمكانية البحث وتصدير التقارير» [GOV §1.11, §2 «تصدير
 * التقارير — Excel وPDF»; plan §14]. One register over the four kinds of Governance record, each with its last event; the
 * same rows go to the core export builder as `gov.tasks`, `gov.notices`, `gov.notes`, `gov.actions` and `gov.targets`
 * (permission `governance.reports`: Governance and the executive).
 */
export interface LogRow {
  type: GovLogType;
  typeAr: string;
  id: string;
  number: string;
  title: string;
  departmentIds: string[];
  departmentNameAr: string;
  people: string;
  stateAr: string;
  late: boolean;
  open: boolean;
  at: Date;
  due: string | null;
  byName: string;
  link: string;
  lastEventAr?: string;
  lastEventAt?: Date | null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const window = (q: Pick<GovLogQuery, 'from' | 'to'>) => (q.from || q.to ? { ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } : {}) } : null);
const CAP = 2000;

async function collect(q: GovLogQuery, now = new Date()): Promise<LogRow[]> {
  const today = riyadhDate(now);
  const words = q.q ? escape(normalizeArabic(q.q).toLowerCase()) : null;
  const numberLike = q.q ? escape(q.q.trim()) : null;
  const text = () => (words ? { $or: [{ searchText: { $regex: words } }, { number: { $regex: numberLike, $options: 'i' } }] } : {});
  const w = window(q);
  const want = (t: GovLogType) => !q.type || q.type === t;
  const rows: LogRow[] = [];

  if (want('task')) {
    const f: FilterQuery<unknown> = { ...text() };
    if (q.departmentId) f.departmentId = q.departmentId;
    if (q.userId) f['assignees.userId'] = q.userId;
    if (w) f.assignedAt = w;
    if (q.late) Object.assign(f, { stage: { $ne: 'completed' }, dueDate: { $lt: today } });
    if (q.open && !q.late) f.stage = { $ne: 'completed' };
    const tasks = await GovTask.find(f).sort({ assignedAt: -1 }).limit(CAP).lean();
    for (const t of tasks) {
      const status = statusOf(t as never, now);
      rows.push({
        type: 'task',
        typeAr: GOV_LOG_TYPE_AR.task,
        id: String(t._id),
        number: t.number,
        title: t.title,
        departmentIds: [String(t.departmentId)],
        departmentNameAr: '',
        people: t.assignees.map((a) => a.nameAr).join('، '),
        stateAr: `${GOV_TASK_STATUS_AR[status]} · ${GOV_PRIORITY_AR[t.priority as GovPriority]}`,
        late: status === 'late',
        open: t.stage !== 'completed',
        at: t.assignedAt,
        due: t.dueDate,
        byName: t.createdByName,
        link: `/governance/tasks/${t._id}`,
      });
    }
  }
  if (want('notice') && !q.late) {
    const f: FilterQuery<unknown> = { ...text() };
    if (q.departmentId) f.recipientDepartmentIds = q.departmentId;
    if (q.userId) f.deliveredUserIds = q.userId;
    if (w) f.sentAt = w;
    // A notice is never «open» or «late»: it is sent once (Q13).
    const notices = q.open ? [] : await GovNotice.find(f).sort({ sentAt: -1 }).limit(CAP).lean();
    for (const n of notices)
      rows.push({
        type: 'notice',
        typeAr: GOV_LOG_TYPE_AR.notice,
        id: String(n._id),
        // A circular by its official code (POL-ADM-001; DECISIONS §47 NUM2 G5), any other notice by its number.
        number: n.code ?? n.number,
        title: n.title,
        departmentIds: (n.recipientDepartmentIds ?? []).map(String),
        departmentNameAr: n.recipientKind === 'all' ? GOV_RECIPIENT_KIND_AR.all : '',
        people: `${GOV_RECIPIENT_KIND_AR[n.recipientKind as GovRecipientKind]} · ${(n.deliveredUserIds ?? []).length}`,
        stateAr: GOV_NOTICE_TYPE_AR[n.type as GovNoticeType],
        late: false,
        open: false,
        at: n.sentAt,
        due: null,
        byName: n.sentByName,
        link: `/governance/notices/${n._id}`,
      });
  }
  if (want('note') || want('action')) {
    const f: FilterQuery<unknown> = { ...text() };
    if (q.departmentId) f.departmentId = q.departmentId;
    const notes = await GovNote.find(f).sort({ createdAt: -1 }).limit(CAP).lean();
    for (const n of notes) {
      const inWindow = (d: Date | undefined) => !w || ((!w.$gte || (d && d >= w.$gte)) && (!w.$lte || (d && d <= w.$lte)));
      if (want('note') && !q.late && (!q.open || n.state === 'open') && (!q.userId || String(n.employeeUserId ?? '') === q.userId || n.actions.some((a) => String(a.responsibleUserId) === q.userId)) && inWindow(n.createdAt))
        rows.push({
          type: 'note',
          typeAr: GOV_LOG_TYPE_AR.note,
          id: String(n._id),
          number: n.number,
          title: n.title,
          departmentIds: [String(n.departmentId)],
          departmentNameAr: '',
          people: n.employeeName ?? '',
          stateAr: `${GOV_NOTE_STATE_AR[n.state as GovNoteState]} · ${GOV_NOTE_KIND_AR[n.kind as GovNoteKind]}`,
          late: false,
          open: n.state === 'open',
          at: n.createdAt as Date,
          due: null,
          byName: n.createdByName,
          link: `/governance/notes/${n._id}`,
        });
      if (want('action'))
        for (const a of n.actions) {
          const late = a.state !== 'closed' && a.deadline < today;
          if ((q.late && !late) || (q.open && a.state === 'closed') || (q.userId && String(a.responsibleUserId) !== q.userId) || !inWindow(a.requestedAt)) continue;
          // A word search on a note's actions also looks at the required action itself.
          if (words && !(n.searchText ?? '').includes(normalizeArabic(q.q!).toLowerCase()) && !normalizeArabic(a.required).toLowerCase().includes(normalizeArabic(q.q!).toLowerCase()) && !n.number.toLowerCase().includes(q.q!.trim().toLowerCase())) continue;
          rows.push({
            type: 'action',
            typeAr: GOV_LOG_TYPE_AR.action,
            id: `${n._id}:${a.seq}`,
            number: `${n.number}/${a.seq}`,
            title: a.required,
            departmentIds: [String(n.departmentId)],
            departmentNameAr: '',
            people: a.responsibleName,
            stateAr: late ? 'متأخر' : GOV_ACTION_STATE_AR[a.state as GovActionState],
            late,
            open: a.state !== 'closed',
            at: a.requestedAt,
            due: a.deadline,
            byName: n.createdByName,
            link: `/governance/notes/${n._id}`,
          });
        }
    }
  }
  const names = await departmentNames(rows.flatMap((r) => r.departmentIds));
  for (const r of rows) if (!r.departmentNameAr) r.departmentNameAr = r.departmentIds.map((d) => names.get(d) ?? '').filter(Boolean).join('، ');
  return rows.sort((a, b) => b.at.getTime() - a.at.getTime());
}

const EVENT_AR: Record<string, string> = { ...GOV_TASK_EVENT_AR, ...GOV_NOTE_EVENT_AR, sent: 'أُرسل' };

/** «السجل» [GOV §1.11]: search by number, words (normalised Arabic), department, employee, type, state and period. */
export async function govLog(req: AuthedRequest, q: GovLogQuery) {
  requireReader(req, 'السجل');
  const all = await collect(q);
  const page = all.slice((q.page - 1) * q.limit, q.page * q.limit);
  const ids = [...new Set(page.map((r) => r.id.split(':')[0]))];
  const events = await GovEvent.aggregate<{ _id: unknown; type: string; at: Date }>([{ $match: { recordId: { $in: ids.map((i) => new Types.ObjectId(i)) } } }, { $sort: { at: -1 } }, { $group: { _id: '$recordId', type: { $first: '$type' }, at: { $first: '$at' } } }]);
  const last = new Map(events.map((e) => [String(e._id), e]));
  await recordAudit(actorFrom(req), { action: 'view', resource: 'governance.log', meta: { q: q.q ?? null, type: q.type ?? null, rows: all.length } });
  return {
    items: page.map((r) => {
      const e = last.get(r.id.split(':')[0]);
      return { ...r, lastEventAr: e ? (EVENT_AR[e.type] ?? e.type) : '', lastEventAt: e?.at ?? null };
    }),
    total: all.length,
    page: q.page,
    limit: q.limit,
    counts: { task: all.filter((r) => r.type === 'task').length, notice: all.filter((r) => r.type === 'notice').length, note: all.filter((r) => r.type === 'note').length, action: all.filter((r) => r.type === 'action').length },
  };
}

// ---- Export builder resources [GOV §2 «تصدير التقارير — Excel وPDF»; plan §14] --------------------------------------------
const logFilters = (filters: Record<string, unknown>, type: GovLogType): GovLogQuery => {
  const s = (k: string) => (typeof filters[k] === 'string' && filters[k] ? String(filters[k]) : undefined);
  return { type, q: s('q'), departmentId: s('departmentId'), userId: s('userId'), from: s('from'), to: s('to'), late: filters.late === true || filters.late === 'true', open: filters.open === true || filters.open === 'true', page: 1, limit: CAP };
};
const LOG_FIELDS = (extra: { key: string; labelAr: string; kind?: 'date' | 'datetime' }[] = []) => [
  { key: 'number', labelAr: 'الرقم' },
  { key: 'title', labelAr: 'العنوان' },
  { key: 'departmentNameAr', labelAr: 'الإدارة' },
  { key: 'people', labelAr: 'المعنيون' },
  { key: 'stateAr', labelAr: 'الحالة' },
  { key: 'at', labelAr: 'التاريخ', kind: 'datetime' as const },
  ...extra,
  { key: 'byName', labelAr: 'بواسطة' },
];

export function registerGovExports(): void {
  const log = (resource: string, type: GovLogType, labelAr: string, extra: { key: string; labelAr: string; kind?: 'date' | 'datetime' }[] = []) =>
    registerExportResource({
      resource,
      labelAr,
      permissionResource: 'governance.reports',
      fields: LOG_FIELDS(extra),
      query: async ({ filters, limit }) => (await collect(logFilters(filters, type))).slice(0, limit) as unknown as Record<string, unknown>[],
    });
  log('gov.tasks', 'task', 'سجل مهام الحوكمة والرقابة', [{ key: 'due', labelAr: 'تاريخ التسليم', kind: 'date' }]);
  log('gov.notices', 'notice', 'سجل الإشعارات والتعاميم');
  log('gov.notes', 'note', 'سجل الملاحظات الرقابية');
  log('gov.actions', 'action', 'سجل الإجراءات التصحيحية', [{ key: 'due', labelAr: 'موعد المعالجة', kind: 'date' }]);
  registerExportResource({
    resource: 'gov.targets',
    labelAr: 'المستهدفات ونسب الإنجاز والفجوات',
    permissionResource: 'governance.reports',
    fields: [
      { key: 'number', labelAr: 'رقم المستهدف' },
      { key: 'periodAr', labelAr: 'الفترة' },
      { key: 'departmentNameAr', labelAr: 'الإدارة' },
      { key: 'siteNameAr', labelAr: 'المنطقة' },
      { key: 'measureAr', labelAr: 'المؤشر' },
      // In the unit a person reads (SAR, percent), as on «المستهدفات» [owner's walk 2026-12-09, point 2].
      { key: 'minValue', labelAr: 'الحد الأدنى', format: shown },
      { key: 'maxValue', labelAr: 'الحد الأعلى', format: shown },
      { key: 'actual', labelAr: 'الفعلي', format: shown },
      { key: 'achievement', labelAr: 'نسبة الإنجاز %' },
      { key: 'gap', labelAr: 'الفجوة', format: shown },
      { key: 'statusAr', labelAr: 'الحالة' },
      { key: 'unit', labelAr: 'الوحدة', format: (v) => TARGET_UNIT_AR[v as TargetUnit] ?? v },
    ],
    query: async ({ filters, limit }) => {
      const s = (k: string) => (typeof filters[k] === 'string' && filters[k] ? String(filters[k]) : undefined);
      const out = await listGovTargets(systemReaderAsGovernance(), { period: s('period'), year: s('year') ? Number(s('year')) : undefined, departmentId: s('departmentId'), page: 1, limit: Math.min(limit, 1000), mine: false } as never);
      return out.items.map((t) => ({ ...t, achievement: t.achievementBp === null ? null : t.achievementBp / 100 })) as unknown as Record<string, unknown>[];
    },
  });
}
const shown = (v: unknown, row: Record<string, unknown>) => (typeof v === 'number' ? targetDisplayValue(v, String(row.unit ?? '')) : (v ?? ''));
/** The export runs after the core route has checked `governance.reports:export`; the targets list then reads every target. */
function systemReaderAsGovernance(): AuthedRequest {
  const r = systemReader() as unknown as { auth: { roleCodes: string[] } };
  r.auth.roleCodes = ['executive'];
  return r as unknown as AuthedRequest;
}
