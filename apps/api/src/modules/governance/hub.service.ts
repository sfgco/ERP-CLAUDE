import { BD_DEPARTMENT_CODE, DEPARTMENT_NAMES_AR, EMPLOYEE_STATUS_AR, GOV_DEPARTMENT_CODE, type EmployeeStatus, type GovEmployeesQuery, type GovHubReportInput } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { buildRows, getExportResource, listExportResources, toXlsx, type ExportResource } from '../../core/export/service';
import { escapeHtml } from '../../core/templates/render';
import { riyadhDate, riyadhDayRange } from '../../core/dates/businessDays';
import { Department } from '../../core/org/model';
import { Notification } from '../../core/notifications/model';
import { GovNote, GovTask } from './model';
import { departmentNames, requireReader } from './access';
import { refuse } from './errors';
import * as ports from './ports';
import { hubLabelsFor, labelCells } from './hubLabels';

/**
 * The read-only hub «الاطلاع على الإدارات / الموظفين / التقارير» [GOV §1.1, §2; answer b; plan §10]. Governance reads every
 * department through this one door, never through the module screens (its roles hold no grant on them). What it may not
 * read is decided here once:
 *  - Legal's reports and the accounts register are never listed (answer b: no other department's legal requests);
 *  - personal-data columns are left out by key — phone, mobile, email, address, location and coordinates, identity,
 *    national ID, iqama, passport, birth date, religion, pregnancy, IBAN and bank (plan §10); salaries stay (Q22);
 *  - the free text of customer conversations and communication logs is left out (Q23);
 *  - every run is audited as a view of `governance.hub`.
 */

// ---- What is excluded ------------------------------------------------------------------------------------------------
export const excludedReport = (resource: string) => resource === 'users' || resource.startsWith('legal.');
/**
 * GOV-r (b) [DECISIONS §34, the reviewer's note of 2026-12-20]: Governance reads no attendance — every report HR files
 * under its attendance reports (`hr.attendance.reports`: the punches, lateness, absence, hours and overtime, corrections,
 * the monthly sheets) — and no warning's details: «الإنذارات والإجراءات الإدارية» is out, the count per employee stays.
 */
export const GOV_WARNINGS_REPORT = 'hr.discipline';
export const attendanceReport = (resource: string) => {
  try {
    return getExportResource(resource).permissionResource === 'hr.attendance.reports';
  } catch {
    return false; // not a report at all: «التقرير غير موجود» follows
  }
};
export const governanceExcluded = (resource: string) =>
  excludedReport(resource) || attendanceReport(resource) || resource === GOV_WARNINGS_REPORT;
const PERSONAL = ['phone', 'mobile', 'email', 'address', 'location', 'coord', 'latitude', 'longitude', 'geo', 'gps', 'identity', 'nationalid', 'iqama', 'passport', 'birth', 'religion', 'pregnan', 'iban', 'bank', 'accountnumber', 'accountno'];
const FREE_TEXT = ['body', 'message', 'text', 'summary', 'details', 'note', 'content', 'reply', 'description', 'transcript'];
const flat = (key: string) => key.toLowerCase().replace(/[^a-z]/g, '');
/** A column Governance never sees: personal data anywhere; free text in customer conversations and communication logs (Q23). */
export function personalField(resource: string, key: string): boolean {
  const k = flat(key);
  if (k === 'lat' || k === 'lng' || PERSONAL.some((p) => k.includes(p))) return true;
  const conversational = resource.startsWith('cs.report.') || /communication/i.test(resource) || k.includes('communication');
  return conversational && FREE_TEXT.some((p) => k.includes(p));
}

/** Which department a report belongs to: its resource prefix. */
const OWNER: [RegExp, string][] = [
  [/^(hr\.|employees$|employee_reports$)/, 'hr'],
  [/^sales\./, 'sales'],
  [/^cs\./, 'cs'],
  [/^ops\./, 'ops'],
  [/^procurement\./, 'procurement'],
  [/^fin\./, 'finance'],
  [/^marketing\./, 'marketing'],
  [/^sustainability\./, 'sustainability'],
  [/^it\./, 'it'],
  [/^gov\./, GOV_DEPARTMENT_CODE],
  // bd-b1 [BD; DECISIONS §35]: Business Development's registers are read like every other department's.
  [/^bd\./, BD_DEPARTMENT_CODE],
];
export const reportOwner = (resource: string) => OWNER.find(([re]) => re.test(resource))?.[1] ?? null;
const deptNameAr = (code: string) => DEPARTMENT_NAMES_AR[code as keyof typeof DEPARTMENT_NAMES_AR] ?? code;

/**
 * Who reads through this door (port P2 of docs/BD_PLAN.md, bd-b1): Governance, whose rules are above, or Business
 * Development with its own stricter ones (answers b, c of DECISIONS §35 — salaries and payroll hidden, only what [BD §2]
 * lists). The reader decides the gate, what is never listed, which columns are left out, and the audit resource; the
 * door, the masking code and the report runner stay one.
 */
export interface HubReader {
  gate: (req: AuthedRequest, what: string) => unknown;
  /** The audit resource of a read: `governance.hub`, `bd.hub`. */
  auditResource: string;
  employeesAuditResource: string;
  excluded: (resource: string) => boolean;
  personal: (resource: string, key: string) => boolean;
  excludedAr: string;
  /** Why a report is out, when a reader has more than one reason (Governance: attendance, warnings). */
  excludedReasonAr?: (resource: string) => string;
  /** «الاطلاع على الموظفين» carries HR's attendance counts (Business Development) or not (Governance — GOV-r (b)). */
  attendance: boolean;
  /** … and the count of warnings delivered to each employee, never their details (Governance — GOV-r (b)). */
  warnings: boolean;
  maskedFieldAr: (labelAr: string) => string;
  printNoteAr: string;
  legalNoticeAr: string;
}
export const GOV_HUB_READER: HubReader = {
  gate: requireReader,
  auditResource: 'governance.hub',
  employeesAuditResource: 'governance.employees',
  excluded: governanceExcluded,
  personal: personalField,
  excludedAr: 'هذا التقرير لا يُعرض للحوكمة: طلبات الشؤون القانونية وسجل الحسابات خارج الاطلاع',
  excludedReasonAr: (resource) =>
    attendanceReport(resource)
      ? 'هذا التقرير لا يُعرض للحوكمة: الحوكمة والرقابة لا تطّلع على الحضور والانصراف والتأخير'
      : resource === GOV_WARNINGS_REPORT
        ? 'هذا التقرير لا يُعرض للحوكمة: يظهر للحوكمة عدد الإنذارات لكل موظف فقط، دون تفاصيلها'
        : 'هذا التقرير لا يُعرض للحوكمة: طلبات الشؤون القانونية وسجل الحسابات خارج الاطلاع',
  attendance: false,
  warnings: true,
  maskedFieldAr: (labelAr) => `هذا الحقل من البيانات الشخصية ولا يُعرض للحوكمة: ${labelAr}`,
  printNoteAr: 'قراءة الحوكمة والرقابة — للاطلاع فقط، دون البيانات الشخصية',
  legalNoticeAr: 'طلبات الشؤون القانونية وتقاريرها لا تُعرض للحوكمة (قرار المالك ب)؛ تظهر هنا أعداد الموظفين والمهام فقط',
};

function allowed(resource: string, reader: HubReader = GOV_HUB_READER) {
  if (reader.excluded(resource)) return null;
  const r = listExportResources().find((x) => x.resource === resource);
  if (!r || !reportOwner(resource)) return null;
  const fields = r.fields.filter((f) => !reader.personal(resource, f.key));
  return { ...r, fields, omitted: r.fields.length - fields.length };
}

/** «الاطلاع على التقارير — التقارير التشغيلية والإدارية والمالية»: every department's reports, minus what is excluded. */
export async function hubReports(req: AuthedRequest, department?: string, reader: HubReader = GOV_HUB_READER) {
  await reader.gate(req, 'الاطلاع على التقارير');
  const items = listExportResources()
    .map((r) => allowed(r.resource, reader))
    .filter((r): r is NonNullable<ReturnType<typeof allowed>> => !!r)
    .map((r) => ({ resource: r.resource, labelAr: r.labelAr, departmentCode: reportOwner(r.resource)!, departmentNameAr: deptNameAr(reportOwner(r.resource)!), fields: r.fields.map((f) => ({ key: f.key, labelAr: f.labelAr })), omitted: r.omitted }))
    .filter((r) => !department || r.departmentCode === department)
    .sort((a, b) => a.departmentCode.localeCompare(b.departmentCode) || a.labelAr.localeCompare(b.labelAr, 'ar'));
  return { items };
}

const cell = (v: unknown, kind?: string) => {
  if (v === null || v === undefined || v === '') return '';
  const d = v instanceof Date ? v : kind === 'date' || kind === 'datetime' ? new Date(String(v)) : null;
  if (d && !Number.isNaN(d.getTime())) return escapeHtml(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(d));
  if (kind === 'money' && typeof v === 'number') return escapeHtml(v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  return escapeHtml(typeof v === 'object' ? JSON.stringify(v) : String(v));
};

export type HubReportOut =
  | { kind: 'json'; body: { header: string[]; columns: { key: string; labelAr: string; kind?: string }[]; rows: unknown[][]; total: number; omitted: number } }
  | { kind: 'xlsx'; fileName: string; buffer: Buffer }
  | { kind: 'pdf'; html: string };

/** Runs one department's report with its own query, read-only, its personal columns left out — and audits the read. */
export async function runHubReport(req: AuthedRequest, resource: string, input: GovHubReportInput, reader: HubReader = GOV_HUB_READER): Promise<HubReportOut> {
  await reader.gate(req, 'الاطلاع على التقارير');
  const allow = allowed(resource, reader);
  if (!allow) throw notFound(reader.excluded(resource) && listExportResources().some((x) => x.resource === resource) ? (reader.excludedReasonAr?.(resource) ?? reader.excludedAr) : 'التقرير غير موجود');
  const keys = input.fields?.length ? input.fields : allow.fields.map((f) => f.key);
  const problems = keys
    .filter((k) => !allow.fields.some((f) => f.key === k))
    .map((k) => {
      const f = getExportResource(resource).fields.find((x) => x.key === k);
      return { path: 'fields', message: f ? reader.maskedFieldAr(f.labelAr) : `حقل غير موجود في التقرير: ${k}` };
    });
  if (problems.length) throw refuse(problems);
  const def: ExportResource = getExportResource(resource);
  // The owning department decides what an oversight reader sees (Finance: as the executive) [GOV §2; DECISIONS §34].
  const rows = await def.query({ filters: input.filters, authz: { resource: def.permissionResource, action: 'export', scope: 'all', departmentIds: [] }, userId: String(req.auth.user._id), limit: input.limit, reader: 'oversight' });
  const built = await buildRows(def, keys, rows, new Set());
  const { header, columns } = built;
  // The department's own Arabic for its codes, in the preview, Excel and PDF alike [owner's walk 2026-12-09, point 2].
  const data = labelCells(built.data, columns, await hubLabelsFor(resource));
  await recordAudit(actorFrom(req), { action: input.format === 'preview' ? 'view' : 'export', resource: reader.auditResource, meta: { report: resource, fields: keys, filters: input.filters, rows: data.length, format: input.format } });
  if (input.format === 'xlsx') return { kind: 'xlsx', fileName: `${resource}.xlsx`, buffer: await toXlsx(def.labelAr, header, data) };
  if (input.format === 'pdf') {
    const table = `<table><thead><tr>${header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${data.map((r) => `<tr>${r.map((v, i) => `<td>${cell(v, columns[i]?.kind)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escapeHtml(def.labelAr)}</title><style>body{font-family:system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #ccc;padding:4px 6px;text-align:start}th{background:#f1f5f9}</style></head><body><h2>${escapeHtml(def.labelAr)}</h2><p style="color:#555">${escapeHtml(reader.printNoteAr)}</p>${table}<script>window.print()</script></body></html>`;
    return { kind: 'pdf', html };
  }
  return { kind: 'json', body: { header, columns, rows: data.slice(0, 200), total: data.length, omitted: allow.omitted } };
}

// ---- Departments -----------------------------------------------------------------------------------------------------
async function departmentFacts() {
  const now = new Date();
  const today = riyadhDate(now);
  const [heads, hr, tickets, core, govOpen, govLate, notesOpen] = await Promise.all([
    ports.headcountByDepartment(),
    ports.hrRequestFacts(now),
    ports.ticketFacts(now),
    ports.coreTaskFacts(now),
    GovTask.aggregate<{ _id: unknown; n: number }>([{ $match: { stage: { $ne: 'completed' } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    GovTask.aggregate<{ _id: unknown; n: number }>([{ $match: { stage: { $ne: 'completed' }, dueDate: { $lt: today } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    GovNote.aggregate<{ _id: unknown; n: number }>([{ $match: { state: 'open' } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
  ]);
  const m = (rows: { _id: unknown; n: number }[]) => new Map(rows.map((r) => [String(r._id), r.n]));
  const [go, gl, no] = [m(govOpen), m(govLate), m(notesOpen)];
  return (id: string) => ({
    headcount: heads.get(id) ?? 0,
    hrRequestsOpen: hr.open.get(id) ?? 0,
    hrRequestsLate: hr.late.get(id) ?? 0,
    ticketsOpen: tickets.open.get(id) ?? 0,
    ticketsLate: tickets.late.get(id) ?? 0,
    tasksOpen: core.open.get(id) ?? 0,
    tasksLate: core.late.get(id) ?? 0,
    govTasksOpen: go.get(id) ?? 0,
    govTasksLate: gl.get(id) ?? 0,
    notesOpen: no.get(id) ?? 0,
  });
}

/** «الاطلاع على الإدارات — الوصول إلى جميع أقسام الجمعية»: every department with its facts and its reports. */
export async function hubDepartments(req: AuthedRequest, reader: HubReader = GOV_HUB_READER) {
  await reader.gate(req, 'الاطلاع على الإدارات');
  const [depts, facts, reports] = await Promise.all([Department.find({ deletedAt: null }).select('code nameAr').sort({ nameAr: 1 }).lean(), departmentFacts(), hubReports(req, undefined, reader)]);
  await recordAudit(actorFrom(req), { action: 'view', resource: reader.auditResource, meta: { view: 'departments' } });
  return {
    items: depts.map((d) => ({
      _id: String(d._id),
      code: d.code,
      nameAr: d.nameAr,
      reports: reports.items.filter((r) => r.departmentCode === d.code).length,
      legalClosed: d.code === 'legal',
      ...facts(String(d._id)),
    })),
  };
}

export async function hubDepartment(req: AuthedRequest, code: string, reader: HubReader = GOV_HUB_READER) {
  await reader.gate(req, 'الاطلاع على الإدارات');
  const d = await Department.findOne({ code, deletedAt: null }).select('code nameAr').lean();
  if (!d) throw notFound('الإدارة غير موجودة');
  const [facts, reports] = await Promise.all([departmentFacts(), hubReports(req, d.code, reader)]);
  await recordAudit(actorFrom(req), { action: 'view', resource: reader.auditResource, resourceId: String(d._id), meta: { view: 'department', code } });
  return {
    _id: String(d._id),
    code: d.code,
    nameAr: d.nameAr,
    ...facts(String(d._id)),
    reports: reports.items,
    // Answer b: Governance never reads another department's legal requests.
    noticeAr: d.code === 'legal' ? reader.legalNoticeAr : null,
  };
}

// ---- Employees -------------------------------------------------------------------------------------------------------
const monthStart = (now = new Date()) => `${riyadhDate(now).slice(0, 8)}01`;

/**
 * «الاطلاع على الموظفين — متابعة المهام والأداء والالتزام» and the per-employee view of «لوحة الالتزام» [GOV §1.3, §2;
 * plan §9.2, §10]: name, number, department, position, status, his Governance tasks and actions, his platform tasks open,
 * late and done in the period, the notices he has not read — never a mobile, an address, an identity or a bank. Governance
 * adds the count of warnings delivered to him and reads no attendance (GOV-r (b)); Business Development keeps HR's
 * attendance counts for the period and no warning (its reader decides).
 */
export async function hubEmployees(req: AuthedRequest, q: GovEmployeesQuery, reader: HubReader = GOV_HUB_READER) {
  await reader.gate(req, 'الاطلاع على الموظفين');
  const now = new Date();
  const today = riyadhDate(now);
  const from = q.from ?? monthStart(now);
  const to = q.to ?? today;
  if (from > to) throw refuse([{ path: 'to', message: 'إلى تاريخ لا يسبق من تاريخ' }]);
  const { rows, total } = await ports.staffList(q);
  const userIds = rows.map((e) => e.userId).filter(Boolean);
  const uid = (e: { userId?: unknown }) => (e.userId ? String(e.userId) : '');
  const none = Promise.resolve(new Map());
  const [names, core, done, attendance, warnings, govOpen, govLate, govDone, actions, unread] = await Promise.all([
    departmentNames(rows.map((e) => e.departmentId)),
    ports.coreTasksByAssignee(userIds, now),
    ports.coreTasksDone(from, to, userIds),
    reader.attendance ? ports.attendanceByEmployee(rows.map((e) => e._id), from, to) : none,
    reader.warnings ? ports.warningsByEmployee(rows.map((e) => e._id)) : none,
    GovTask.aggregate<{ _id: unknown; n: number }>([{ $match: { stage: { $ne: 'completed' } } }, { $unwind: '$assignees' }, { $match: { 'assignees.userId': { $in: userIds }, 'assignees.state': { $ne: 'approved' } } }, { $group: { _id: '$assignees.userId', n: { $sum: 1 } } }]),
    GovTask.aggregate<{ _id: unknown; n: number }>([{ $match: { stage: { $ne: 'completed' }, dueDate: { $lt: today } } }, { $unwind: '$assignees' }, { $match: { 'assignees.userId': { $in: userIds }, 'assignees.state': { $ne: 'approved' } } }, { $group: { _id: '$assignees.userId', n: { $sum: 1 } } }]),
    // «المنجزة»: his part of a Governance task approved in the period («اعتماد الإنجاز»).
    GovTask.aggregate<{ _id: unknown; n: number }>([{ $unwind: '$assignees' }, { $match: { 'assignees.userId': { $in: userIds }, 'assignees.state': 'approved', 'assignees.approvedAt': riyadhDayRange(from, to) } }, { $group: { _id: '$assignees.userId', n: { $sum: 1 } } }]),
    GovNote.aggregate<{ _id: unknown; open: number; late: number }>([
      { $unwind: '$actions' },
      { $match: { 'actions.responsibleUserId': { $in: userIds }, 'actions.state': { $ne: 'closed' } } },
      { $group: { _id: '$actions.responsibleUserId', open: { $sum: 1 }, late: { $sum: { $cond: [{ $lt: ['$actions.deadline', today] }, 1, 0] } } } },
    ]),
    unreadNotices(userIds),
  ]);
  const m = (rows: { _id: unknown; n: number }[]) => new Map(rows.map((r) => [String(r._id), r.n]));
  const [go, gl, gd] = [m(govOpen), m(govLate), m(govDone)];
  const act = new Map(actions.map((a) => [String(a._id), a]));
  await recordAudit(actorFrom(req), { action: 'view', resource: reader.employeesAuditResource, meta: { departmentId: q.departmentId ?? null, from, to, rows: rows.length } });
  return {
    from,
    to,
    total,
    page: q.page,
    limit: q.limit,
    attendance: reader.attendance,
    warnings: reader.warnings,
    items: rows.map((e) => {
      const a = (attendance as Map<string, { late: number; absent: number; missing: number }>).get(String(e._id)) ?? { late: 0, absent: 0, missing: 0 };
      return {
        _id: String(e._id),
        employeeNumber: e.employeeNumber,
        fullNameAr: e.fullNameAr,
        departmentId: String(e.departmentId),
        departmentNameAr: names.get(String(e.departmentId)) ?? '',
        positionAr: e.positionTitleAr, // HR's own job title, read through HR [owner 2026-12-09]
        status: e.status,
        statusAr: EMPLOYEE_STATUS_AR[e.status as EmployeeStatus] ?? e.status,
        govTasksOpen: go.get(uid(e)) ?? 0,
        govTasksLate: gl.get(uid(e)) ?? 0,
        govTasksDone: gd.get(uid(e)) ?? 0,
        actionsOpen: act.get(uid(e))?.open ?? 0,
        actionsLate: act.get(uid(e))?.late ?? 0,
        tasksOpen: core.open.get(uid(e)) ?? 0,
        tasksLate: core.late.get(uid(e)) ?? 0,
        tasksDone: done.byAssignee.get(uid(e)) ?? 0,
        unreadNotices: unread.get(uid(e)) ?? 0,
        ...(reader.warnings ? { warnings: (warnings as Map<string, number>).get(String(e._id)) ?? 0 } : {}),
        ...(reader.attendance ? { lateDays: a.late, absentDays: a.absent, missingPunchDays: a.missing } : {}),
      };
    }),
  };
}

/** Governance notices a person has not opened (the recipient's notification `readAt` — Q11). */
export async function unreadNotices(userIds: unknown[]): Promise<Map<string, number>> {
  if (!userIds.length) return new Map();
  const rows = await Notification.aggregate<{ _id: unknown; n: number }>([{ $match: { type: 'gov.notice', userId: { $in: userIds }, readAt: null } }, { $group: { _id: '$userId', n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}
