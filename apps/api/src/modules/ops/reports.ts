import { Types } from 'mongoose';
import {
  OPS_CONTAINER_STATUS_AR,
  OPS_DEPARTMENT_AR,
  OPS_MOVEMENT_AR,
  OPS_PHASE_AR,
  OPS_RECEIPT_SOURCE_AR,
  OPS_REPORTS,
  OPS_VISIT_STATE_AR,
  OPS_VISIT_TYPE_AR,
  opsReportFiltersSchema,
  type OpsContainerStatus,
  type OpsMovementKind,
  type OpsPhase,
  type OpsReceiptSource,
  type OpsVisitState,
  type OpsVisitType,
} from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { dayEnd, dayStart, userNames } from './access';
import { OpsContainer, OpsContainerMovement, OpsJob, OpsVehicle, OpsVehicleBooking, OpsVisit } from './model';
import { registerDailyWeightsExport } from './weights/export';
import { materialNames } from './weights/materials';
import { WeightReceipt } from './weights/model';

/**
 * «التقارير» [OPS §6; DECISIONS §28 Q16]: the seven reports of the spec on the core export builder (field picker,
 * preview, Excel, printable page for PDF). Permission `ops.reports:export` — the Operations manager and the executive.
 * «تدعم التقارير التصفية حسب الفترة والمنطقة والمدينة ونوع الخدمة والموظف».
 */
type Row = Record<string, unknown>;
interface F {
  from?: string;
  to?: string;
  region?: string;
  city?: string;
  service?: string;
  employee?: string;
}
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const datetime = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'datetime' });
const LABEL = new Map<string, string>(OPS_REPORTS.map((r) => [r.resource, r.labelAr]));
function filtersOf(raw: Record<string, unknown>): F {
  const p = opsReportFiltersSchema.safeParse(raw);
  if (!p.success) throw badRequest('فلاتر التقرير غير صحيحة');
  if (p.data.from && p.data.to && p.data.from > p.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return p.data as F;
}
const window = (f: F, field: string) => (f.from || f.to ? { [field]: { ...(f.from ? { $gte: dayStart(f.from) } : {}), ...(f.to ? { $lt: dayEnd(f.to) } : {}) } } : {});
const register = (resource: string, fields: ExportField[], query: (f: F, limit: number) => Promise<Row[]>) =>
  registerExportResource({ resource, labelAr: LABEL.get(resource) ?? resource, permissionResource: 'ops.reports', fields, query: ({ filters, limit }) => query(filtersOf(filters), limit) });
const jobWhere = (f: F, extra: Row = {}): Row => ({
  ...window(f, 'referredAt'),
  ...(f.region ? { 'site.region': f.region } : {}),
  ...(f.city ? { 'site.city': f.city } : {}),
  ...(f.service ? { serviceType: f.service } : {}),
  ...(f.employee ? { assigneeUserId: new Types.ObjectId(f.employee) } : {}),
  ...extra,
});
const visitWhere = (f: F, extra: Row = {}): Row => ({
  deletedAt: null,
  ...window(f, 'scheduledStart'),
  ...(f.region ? { 'site.region': f.region } : {}),
  ...(f.city ? { 'site.city': f.city } : {}),
  ...(f.employee ? { assigneeUserIds: new Types.ObjectId(f.employee) } : {}),
  ...extra,
});
const ar = (m: Record<string, string>, k: unknown) => m[String(k)] ?? String(k ?? '');

export const OPS_REPORT_RESOURCES = OPS_REPORTS.map((r) => r.resource);

export function registerOpsReports(): void {
  // The export of the daily report page, beside the seven reports (DECISIONS §44 N6).
  registerDailyWeightsExport();
  // 1. «تقرير الطلبات التشغيلية حسب القسم والحالة»
  register(
    'ops.report.requests',
    [plain('number', 'رقم الطلب'), datetime('referredAt', 'تاريخ الإحالة'), plain('department', 'القسم المحيل'), plain('beneficiary', 'الجهة المستفيدة'), plain('service', 'نوع الخدمة'), plain('region', 'المنطقة'), plain('city', 'المدينة'), plain('assignee', 'الموظف المسؤول عن التنفيذ'), plain('state', 'حالة الطلب'), plain('phase', 'الوضع لدى التشغيل'), plain('late', 'متأخر عن الجدولة')],
    async (f, limit) => {
      const rows = await OpsJob.find(jobWhere(f)).sort({ departmentCode: 1, referredAt: 1 }).limit(limit).lean();
      const names = await userNames(rows.map((j) => j.assigneeUserId));
      const now = new Date();
      return rows.map((j) => ({ number: j.number, referredAt: j.referredAt, department: ar(OPS_DEPARTMENT_AR, j.departmentCode), beneficiary: j.beneficiary?.name ?? '', service: j.serviceAr ?? '', region: j.site?.region ?? '', city: j.site?.city ?? '', assignee: j.assigneeUserId ? (names.get(String(j.assigneeUserId)) ?? '') : '', state: j.stateAr ?? j.state, phase: OPS_PHASE_AR[j.phase as OpsPhase], late: j.scheduleDueAt && j.scheduleDueAt < now ? 'نعم' : '' }));
    },
  );
  // 2. «تقرير الزيارات الميدانية»
  const visitFields = [plain('number', 'رقم الزيارة'), datetime('scheduledStart', 'تاريخ ووقت الزيارة'), plain('type', 'نوع الزيارة'), plain('request', 'رقم الطلب'), plain('department', 'القسم المحيل'), plain('beneficiary', 'الجهة'), plain('region', 'المنطقة'), plain('city', 'المدينة'), plain('people', 'الموظف أو الفريق المسؤول'), plain('state', 'حالة الزيارة'), plain('reason', 'السبب'), datetime('finishedAt', 'وقت الإنهاء'), plain('notes', 'ملاحظات وتوصيات الموظف')];
  const visitRows = async (rows: Awaited<ReturnType<typeof findVisits>>) => {
    const names = await userNames(rows.flatMap((v) => v.assigneeUserIds));
    return rows.map((v) => ({ number: v.number, scheduledStart: v.scheduledStart, type: OPS_VISIT_TYPE_AR[v.type as OpsVisitType], request: v.sourceNumber ?? '', department: ar(OPS_DEPARTMENT_AR, v.departmentCode), beneficiary: v.beneficiaryName ?? '', region: v.site?.region ?? '', city: v.site?.city ?? '', people: v.assigneeUserIds.map((u) => names.get(String(u)) ?? '').join('، '), state: OPS_VISIT_STATE_AR[v.state as OpsVisitState], reason: v.reason ?? '', finishedAt: v.finishedAt ?? null, notes: [v.notes, v.recommendations].filter(Boolean).join(' — ') }));
  };
  const findVisits = (where: Row, limit: number) => OpsVisit.find(where).sort({ scheduledStart: 1 }).limit(limit).lean();
  register('ops.report.visits', visitFields, async (f, limit) => visitRows(await findVisits(visitWhere(f, f.service ? { type: f.service } : {}), limit)));
  // 3. «تقرير الأوزان والمواد المستلمة» — the source by its Arabic name, as the daily report shows it (DECISIONS §44 N6).
  register(
    'ops.report.weights',
    [plain('receivedOn', 'تاريخ الاستلام'), plain('number', 'رقم السجل'), plain('source', 'المصدر'), plain('sourceNumber', 'رقم الطلب'), plain('label', 'الجهة'), plain('region', 'المنطقة'), plain('material', 'نوع المادة'), plain('kg', 'الوزن (كجم)'), plain('by', 'سجّله')],
    async (f, limit) => {
      const where: Row = { supersededById: null, ...(f.from || f.to ? { receivedOn: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {}), ...(f.region ? { region: f.region } : {}), ...(f.employee ? { byUserId: new Types.ObjectId(f.employee) } : {}), ...(f.service ? { sourceType: f.service } : {}) };
      const [rows, names] = await Promise.all([WeightReceipt.find(where).sort({ receivedOn: 1 }).limit(limit).lean(), materialNames()]);
      return rows.flatMap((r) => r.lines.map((l) => ({ receivedOn: r.receivedOn, number: r.number, source: OPS_RECEIPT_SOURCE_AR[r.sourceType as OpsReceiptSource] ?? r.sourceType, sourceNumber: r.sourceNumber ?? '', label: r.sourceLabel ?? '', region: r.region ?? '', material: names.get(l.materialCode) ?? l.materialCode, kg: l.weightKg, by: r.byName ?? '' })));
    },
  );
  // 4. «تقرير مخزون الحاويات وحركتها»
  register(
    'ops.report.containers',
    [plain('number', 'رقم الحاوية'), plain('type', 'نوع الحاوية'), plain('status', 'الحالة'), plain('region', 'المنطقة'), plain('city', 'المدينة'), plain('holder', 'الجهة المستلمة'), datetime('at', 'تاريخ الحركة'), plain('movement', 'الحركة'), plain('by', 'بواسطة'), plain('note', 'الحالة / السبب')],
    async (f, limit) => {
      const containers = await OpsContainer.find({ deletedAt: null, ...(f.region ? { 'location.region': f.region } : {}), ...(f.city ? { 'location.city': f.city } : {}), ...(f.service ? { typeLabel: f.service } : {}) }).lean();
      const byId = new Map(containers.map((c) => [String(c._id), c]));
      const moves = await OpsContainerMovement.find({ containerId: { $in: containers.map((c) => c._id) }, ...window(f, 'at'), ...(f.employee ? { byUserId: new Types.ObjectId(f.employee) } : {}) }).sort({ at: 1 }).limit(limit).lean();
      return moves.map((m) => {
        const c = byId.get(String(m.containerId))!;
        return { number: c.number, type: c.typeLabel, status: OPS_CONTAINER_STATUS_AR[c.status as OpsContainerStatus], region: c.location?.region ?? '', city: c.location?.city ?? '', holder: c.holder?.name ?? '', at: m.at, movement: OPS_MOVEMENT_AR[m.kind as OpsMovementKind], by: m.byName ?? '', note: [m.condition, m.reason].filter(Boolean).join(' — ') };
      });
    },
  );
  // 5. «تقرير السيارات والمهام التشغيلية»
  register(
    'ops.report.vehicles',
    [plain('plate', 'رقم المركبة'), plain('type', 'نوع المركبة'), plain('region', 'المنطقة'), plain('status', 'حالة المركبة'), datetime('from', 'من'), datetime('to', 'إلى'), plain('booking', 'حالة الحجز'), plain('visit', 'الزيارة'), plain('driver', 'السائق')],
    async (f, limit) => {
      const vehicles = await OpsVehicle.find({ deletedAt: null, ...(f.region ? { $or: [{ homeRegion: f.region }, { 'serviceAreas.region': f.region }] } : {}) }).lean();
      const vmap = new Map(vehicles.map((v) => [String(v._id), v]));
      const bookings = await OpsVehicleBooking.find({ vehicleId: { $in: vehicles.map((v) => v._id) }, ...window(f, 'from'), ...(f.employee ? { driverUserId: new Types.ObjectId(f.employee) } : {}) }).sort({ from: 1 }).limit(limit).lean();
      const [visits, names] = await Promise.all([OpsVisit.find({ _id: { $in: bookings.map((b) => b.visitId).filter(Boolean) } }).select('number').lean(), userNames(bookings.map((b) => b.driverUserId))]);
      const vnum = new Map(visits.map((v) => [String(v._id), v.number]));
      return bookings.map((b) => {
        const v = vmap.get(String(b.vehicleId))!;
        return { plate: v.plate, type: v.typeLabel, region: v.homeRegion ?? '', status: v.status, from: b.from, to: b.to, booking: b.state, visit: b.visitId ? (vnum.get(String(b.visitId)) ?? '') : '', driver: b.driverUserId ? (names.get(String(b.driverUserId)) ?? '') : '' };
      });
    },
  );
  // 6. «تقرير عمليات بيع السكراب» — the steps on visits; the agreed price is Sales' (not in this report).
  register(
    'ops.report.scrap',
    [plain('number', 'رقم الطلب'), datetime('referredAt', 'تاريخ الإحالة'), plain('beneficiary', 'الجهة'), plain('region', 'المنطقة'), plain('state', 'حالة الطلب'), plain('inspections', 'زيارات المعاينة'), plain('pickups', 'زيارات الجمع'), plain('kg', 'الوزن الفعلي (كجم)')],
    async (f, limit) => {
      const jobs = await OpsJob.find(jobWhere({ ...f, service: undefined }, { serviceType: 'scrap' })).sort({ referredAt: 1 }).limit(limit).lean();
      const ids = jobs.map((j) => j.sourceId);
      const [visits, kg] = await Promise.all([
        OpsVisit.aggregate<{ _id: { s: Types.ObjectId; t: string }; n: number }>([{ $match: { sourceId: { $in: ids }, state: 'done', deletedAt: null } }, { $group: { _id: { s: '$sourceId', t: '$type' }, n: { $sum: 1 } } }]),
        WeightReceipt.aggregate<{ _id: Types.ObjectId; kg: number }>([{ $match: { sourceId: { $in: ids }, supersededById: null } }, { $group: { _id: '$sourceId', kg: { $sum: '$totalKg' } } }]),
      ]);
      const n = (s: unknown, t: string) => visits.find((v) => String(v._id.s) === String(s) && v._id.t === t)?.n ?? 0;
      const kgOf = new Map(kg.map((x) => [String(x._id), x.kg]));
      return jobs.map((j) => ({ number: j.number, referredAt: j.referredAt, beneficiary: j.beneficiary?.name ?? '', region: j.site?.region ?? '', state: j.stateAr ?? j.state, inspections: n(j.sourceId, 'inspect'), pickups: n(j.sourceId, 'collect'), kg: kgOf.get(String(j.sourceId)) ?? 0 }));
    },
  );
  // 7. «تقرير التأخير وأسباب عدم التنفيذ» — requests late to schedule, visits not done / postponed / cancelled with their reason.
  register(
    'ops.report.delays',
    [plain('kind', 'النوع'), plain('number', 'الرقم'), plain('request', 'رقم الطلب'), plain('beneficiary', 'الجهة'), plain('region', 'المنطقة'), datetime('due', 'الموعد'), plain('state', 'الحالة'), plain('reason', 'السبب')],
    async (f, limit) => {
      const now = new Date();
      const lateJobs = await OpsJob.find(jobWhere(f, { scheduleDueAt: { $lt: now } })).limit(limit).lean();
      const visits = await OpsVisit.find(visitWhere(f, { state: { $in: ['not_done', 'postponed', 'cancelled'] } })).limit(limit).lean();
      return [
        ...lateJobs.map((j) => ({ kind: 'طلب متأخر عن الجدولة', number: j.number, request: j.number, beneficiary: j.beneficiary?.name ?? '', region: j.site?.region ?? '', due: j.scheduleDueAt, state: j.stateAr ?? j.state, reason: '' })),
        ...visits.map((v) => ({ kind: `زيارة ${OPS_VISIT_TYPE_AR[v.type as OpsVisitType]}`, number: v.number, request: v.sourceNumber ?? '', beneficiary: v.beneficiaryName ?? '', region: v.site?.region ?? '', due: v.scheduledStart, state: OPS_VISIT_STATE_AR[v.state as OpsVisitState], reason: v.reason ?? '' })),
      ].slice(0, limit);
    },
  );
}
