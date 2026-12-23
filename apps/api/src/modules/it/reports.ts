import { Types } from 'mongoose';
import {
  IT_ASSET_STATUS_AR,
  IT_BACKUP_KIND_AR,
  IT_BACKUP_RESULT_AR,
  IT_CONTRACT_STATE_AR,
  IT_DELIVERABLE_STATE_AR,
  IT_MAINTENANCE_AR,
  IT_PROJECT_STATE_AR,
  IT_REPORTS,
  IT_SEC_KIND_AR,
  IT_SEC_SEVERITY_AR,
  IT_SEC_STATE_AR,
  IT_SUBSCRIPTION_PERIOD_AR,
  itReportFiltersSchema,
  type ItAssetType,
  type ItCodeItem,
  type ItProjectState,
  type SettingKey,
} from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { riyadhDayEndOf, riyadhDayStartOf } from '../../core/dates/businessDays';
import { Party } from '../../core/parties/model';
import { getSetting } from '../../core/settings/service';
import { userNames } from './access';
import { ItAsset, ItMaintenance, ItSubscription } from './assets.model';
import { locationAr, locationNames } from './assets.service';
import { ItContract, ItContractRating, ItOutage, ItSystem, ItSystemRelease } from './infra.model';
import { contractState } from './infra.service';
import { ItProject } from './projects.model';
import { ItBackup, ItSecurityItem } from './security.model';
import { supportRows } from './service';

/**
 * «التقارير ومؤشرات الأداء» [IT §7.5; plan §7.3; DECISIONS §32 Q30]: the ten reports on the core export builder (field
 * picker, preview, Excel, printable page). Permission `it.reports:export` — the IT manager and the executive, scope
 * «الكل»; IT staff do not export (plan §5.2). Filters: the period and the branch. Every row is read from the record
 * that owns it; nothing is typed here, and money figures are the agreed values on IT's own records.
 */
type R = Record<string, unknown>;
interface F {
  from?: string;
  to?: string;
  branchId?: string;
}
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const date = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'date' });
const datetime = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'datetime' });
const money = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'money' });
const LABEL = new Map<string, string>(IT_REPORTS.map((r) => [r.resource, r.labelAr]));
function filtersOf(raw: R): F {
  const p = itReportFiltersSchema.safeParse(raw);
  if (!p.success) throw badRequest('فلاتر التقرير غير صحيحة');
  if (p.data.from && p.data.to && p.data.from > p.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return p.data as F;
}
const inWindow = (f: F, d: Date | string | null | undefined) => {
  if (!f.from && !f.to) return true;
  if (!d) return false;
  const t = new Date(d).getTime();
  return (!f.from || t >= riyadhDayStartOf(f.from).getTime()) && (!f.to || t <= riyadhDayEndOf(f.to).getTime());
};
const dayIn = (f: F, day: string | null | undefined) => (!f.from && !f.to) || (!!day && (!f.from || day >= f.from) && (!f.to || day <= f.to));
const register = (resource: string, fields: ExportField[], query: (f: F, limit: number) => Promise<R[]>) =>
  registerExportResource({ resource, labelAr: LABEL.get(resource) ?? resource, permissionResource: 'it.reports', fields, query: ({ filters, limit }) => query(filtersOf(filters), limit) });
const branchFilter = (f: F, path = 'location.branchId'): R => (f.branchId ? { [path]: new Types.ObjectId(f.branchId) } : {});
const typesOf = async () => new Map((((await getSetting('it.assetTypes' as SettingKey)) ?? []) as ItAssetType[]).map((t) => [t.code, t.labelAr]));
const codesOf = async (key: string) => new Map((((await getSetting(key as SettingKey)) ?? []) as ItCodeItem[]).map((t) => [t.code, t.labelAr]));
const today = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);

export function registerItReports(): void {
  // 1. «طلبات الدعم الفني» — every request of the IT inbox, one row per source record.
  register(
    'it.report.support',
    [plain('number', 'رقم الطلب'), plain('source', 'المصدر'), plain('title', 'العنوان'), plain('type', 'نوع الطلب'), plain('priority', 'الأولوية'), plain('requester', 'مقدم الطلب'), plain('department', 'القسم'), plain('status', 'حالة التقنية'), plain('state', 'حالة المصدر'), plain('assignee', 'المسؤول'), datetime('createdAt', 'تاريخ الطلب'), datetime('processingStartedAt', 'تاريخ المعالجة'), datetime('resolvedAt', 'تاريخ الحل'), datetime('closedAt', 'تاريخ الإغلاق'), plain('rating', 'التقييم'), plain('late', 'متأخر')],
    async (f, limit) =>
      (await supportRows()).rows
        .filter((r) => inWindow(f, r.createdAt))
        .slice(0, limit)
        .map((r) => ({ number: r.number, source: r.sourceAr, title: r.title, type: r.typeAr, priority: r.priorityAr, requester: r.requesterName, department: r.departmentAr, status: r.statusAr, state: r.stateAr, assignee: r.assigneeName, createdAt: r.createdAt, processingStartedAt: r.processingStartedAt, resolvedAt: r.resolvedAt, closedAt: r.closedAt, rating: r.rating ?? '', late: r.late ? 'نعم' : '' })),
  );

  // 2. «الأصول والأجهزة».
  register(
    'it.report.assets',
    [plain('number', 'رقم الأصل'), plain('type', 'النوع'), plain('brand', 'الشركة'), plain('model', 'الطراز'), plain('serialNumber', 'الرقم التسلسلي'), plain('status', 'الحالة'), plain('holder', 'الموظف المستلم'), plain('location', 'الموقع / الفرع'), date('receivedAt', 'تاريخ الاستلام'), date('warrantyStart', 'بداية الضمان'), date('warrantyEnd', 'نهاية الضمان'), money('costHalalas', 'التكلفة'), plain('retired', 'مستبعد')],
    async (f, limit) => {
      const rows = await ItAsset.find({ ...branchFilter(f) }).sort({ number: 1 }).limit(limit).lean();
      const [types, names] = await Promise.all([typesOf(), locationNames(rows.map((a) => a.location as never))]);
      return rows
        .filter((a) => dayIn(f, a.receivedAt) || (!f.from && !f.to))
        .map((a) => ({ number: a.number, type: types.get(a.typeCode) ?? a.typeCode, brand: a.brand, model: a.model, serialNumber: a.serialNumber, status: IT_ASSET_STATUS_AR[a.status as keyof typeof IT_ASSET_STATUS_AR], holder: a.holder?.name ?? '', location: locationAr(a.location as never, names), receivedAt: a.receivedAt, warrantyStart: a.warrantyStart ?? '', warrantyEnd: a.warrantyEnd ?? '', costHalalas: a.costHalalas ?? '', retired: a.retiredAt ? 'نعم' : '' }));
    },
  );

  // 3. «سجل الصيانة».
  register(
    'it.report.maintenance',
    [plain('asset', 'رقم الأصل'), plain('kind', 'نوع الصيانة'), date('day', 'التاريخ'), plain('description', 'الوصف'), plain('vendor', 'الجهة المنفذة'), plain('outcome', 'النتيجة'), money('costHalalas', 'التكلفة'), plain('by', 'سجّلها')],
    async (f, limit) => {
      const rows = await ItMaintenance.find({ ...(f.from || f.to ? { day: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {}) }).sort({ day: 1 }).limit(limit).lean();
      const assets = new Map((await ItAsset.find({ _id: { $in: rows.map((m) => m.assetId) }, ...branchFilter(f) }).select('number').lean()).map((a) => [String(a._id), a.number]));
      return rows
        .filter((m) => assets.has(String(m.assetId)))
        .map((m) => ({ asset: assets.get(String(m.assetId)), kind: IT_MAINTENANCE_AR[m.kind as keyof typeof IT_MAINTENANCE_AR], day: m.day, description: m.description, vendor: m.vendorName ?? '', outcome: m.outcome ?? '', costHalalas: m.costHalalas ?? '', by: m.recordedByName ?? '' }));
    },
  );

  // 4. «الأجهزة المسلّمة (العهد)» — the devices held now, from HR's custody through the device's holder.
  register(
    'it.report.custody',
    [plain('number', 'رقم الأصل'), plain('type', 'النوع'), plain('serialNumber', 'الرقم التسلسلي'), plain('holder', 'الموظف المستلم'), datetime('since', 'منذ'), plain('location', 'الموقع / الفرع'), plain('status', 'الحالة')],
    async (f, limit) => {
      const rows = await ItAsset.find({ holder: { $ne: null }, retiredAt: null, ...branchFilter(f) }).sort({ number: 1 }).limit(limit).lean();
      const [types, names] = await Promise.all([typesOf(), locationNames(rows.map((a) => a.location as never))]);
      return rows.filter((a) => inWindow(f, a.holder?.since)).map((a) => ({ number: a.number, type: types.get(a.typeCode) ?? a.typeCode, serialNumber: a.serialNumber, holder: a.holder?.name ?? '', since: a.holder?.since ?? '', location: locationAr(a.location as never, names), status: IT_ASSET_STATUS_AR[a.status as keyof typeof IT_ASSET_STATUS_AR] }));
    },
  );

  // 5. «الاشتراكات وميزانيتها لكل جهاز» — one row per subscription and device.
  register(
    'it.report.subscriptions',
    [plain('number', 'رقم الاشتراك'), plain('name', 'الاشتراك'), plain('kind', 'النوع'), plain('period', 'الدورة'), money('costHalalas', 'التكلفة'), date('renewalDate', 'تاريخ التجديد'), plain('device', 'الجهاز'), money('perDeviceHalalas', 'نصيب الجهاز')],
    async (f, limit) => {
      const subs = await ItSubscription.find({ deletedAt: null }).sort({ renewalDate: 1 }).limit(limit).lean();
      const [kinds, assets] = await Promise.all([codesOf('it.subscriptions.kinds'), ItAsset.find({ _id: { $in: subs.flatMap((s) => s.assetIds ?? []) }, ...branchFilter(f) }).select('number').lean()]);
      const num = new Map(assets.map((a) => [String(a._id), a.number]));
      const out: R[] = [];
      for (const s of subs.filter((x) => dayIn(f, x.renewalDate))) {
        const ids = (s.assetIds ?? []).map(String).filter((id) => num.has(id) || !f.branchId);
        const share = (id: string) => (s.split === 'per_device' ? (s.perDevice ?? []).find((p) => String(p.assetId) === id)?.halalas ?? 0 : Math.round(s.costHalalas / Math.max(1, (s.assetIds ?? []).length)));
        const base = { number: s.number ?? '', name: s.nameAr, kind: kinds.get(s.kind) ?? s.kind, period: IT_SUBSCRIPTION_PERIOD_AR[s.period as keyof typeof IT_SUBSCRIPTION_PERIOD_AR], costHalalas: s.costHalalas, renewalDate: s.renewalDate };
        if (!ids.length && !f.branchId) out.push({ ...base, device: '', perDeviceHalalas: '' });
        for (const id of ids) out.push({ ...base, device: num.get(id) ?? '', perDeviceHalalas: share(id) });
      }
      return out.slice(0, limit);
    },
  );

  // 6. «العقود وتقييمها».
  register(
    'it.report.contracts',
    [plain('code', 'الرمز الرسمي'), plain('number', 'رقم العقد'), plain('title', 'العقد'), plain('vendor', 'المورد'), plain('service', 'نوع الخدمة'), money('valueHalalas', 'قيمة العقد'), date('startDate', 'تاريخ البداية'), date('endDate', 'تاريخ الانتهاء'), plain('responseTime', 'وقت الاستجابة'), plain('state', 'حالة العقد'), plain('quality', 'جودة الخدمة (متوسط)'), plain('commitment', 'الالتزام (متوسط)'), plain('ratings', 'عدد التقييمات')],
    async (f, limit) => {
      const rows = await ItContract.find({ ...(f.branchId ? { 'locations.branchId': new Types.ObjectId(f.branchId) } : {}) }).sort({ endDate: 1 }).limit(limit).lean();
      const [parties, services, ratings, alertDays] = await Promise.all([
        Party.find({ _id: { $in: rows.map((c) => c.partyId) } }).select('legalNameAr').lean(),
        codesOf('it.contracts.services'),
        ItContractRating.find({ contractId: { $in: rows.map((c) => c._id) } }).select('contractId quality commitment').lean(),
        getSetting('it.contracts.renewalAlertDays' as SettingKey) as Promise<number | null>,
      ]);
      const party = new Map(parties.map((p) => [String(p._id), p.legalNameAr]));
      const renewed = new Set(rows.map((c) => (c.previousContractId ? String(c.previousContractId) : '')).filter(Boolean));
      return rows
        .filter((c) => dayIn(f, c.endDate) || dayIn(f, c.startDate))
        .map((c) => {
          const mine = ratings.filter((x) => String(x.contractId) === String(c._id));
          const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : '');
          const state = contractState(c, alertDays ?? null, renewed.has(String(c._id)), today());
          return { code: c.code ?? '', number: c.number, title: c.titleAr, vendor: party.get(String(c.partyId)) ?? '', service: services.get(c.serviceCode) ?? c.serviceCode, valueHalalas: c.valueHalalas, startDate: c.startDate, endDate: c.endDate, responseTime: c.responseTimeText || (c.responseHours ? `${c.responseHours} ساعة` : ''), state: IT_CONTRACT_STATE_AR[state], quality: mean(mine.map((x) => x.quality)), commitment: mean(mine.map((x) => x.commitment)), ratings: mine.length };
        });
    },
  );

  // 7. «الأنظمة وتحديثاتها» — one row per update; a system without one in the window still shows once.
  register(
    'it.report.systems',
    [plain('system', 'النظام'), plain('kind', 'النوع'), plain('critical', 'حرج'), plain('owner', 'المسؤول'), plain('currentVersion', 'الإصدار الحالي'), date('day', 'تاريخ التحديث'), plain('version', 'الإصدار'), plain('description', 'وصف التحديث'), plain('downtime', 'التوقف المخطط (دقائق)')],
    async (f, limit) => {
      const systems = await ItSystem.find({ deletedAt: null, ...(f.branchId ? { 'locations.branchId': new Types.ObjectId(f.branchId) } : {}) }).sort({ nameAr: 1 }).lean();
      const [kinds, owners, releases] = await Promise.all([codesOf('it.systems.kinds'), userNames(systems.map((s) => s.ownerUserId)), ItSystemRelease.find({ systemId: { $in: systems.map((s) => s._id) } }).sort({ day: 1 }).lean()]);
      const out: R[] = [];
      for (const s of systems) {
        const base = { system: s.nameAr, kind: kinds.get(s.kindCode) ?? s.kindCode, critical: s.critical ? 'نعم' : '', owner: s.ownerUserId ? (owners.get(String(s.ownerUserId)) ?? '') : '', currentVersion: s.version ?? '' };
        const mine = releases.filter((x) => String(x.systemId) === String(s._id) && dayIn(f, x.day));
        if (!mine.length) out.push({ ...base, day: '', version: '', description: '', downtime: '' });
        for (const x of mine) out.push({ ...base, day: x.day, version: x.version ?? '', description: x.description, downtime: x.plannedDowntimeMinutes ?? '' });
      }
      return out.slice(0, limit);
    },
  );

  // 8. «الأعطال والانقطاعات والجاهزية».
  register(
    'it.report.outages',
    [plain('number', 'رقم العطل'), plain('title', 'العنوان'), plain('kind', 'النوع'), plain('systems', 'الأنظمة المتأثرة'), datetime('startedAt', 'البداية'), datetime('endedAt', 'النهاية'), plain('minutes', 'المدة (دقائق)'), plain('cause', 'السبب'), plain('actions', 'ما تم')],
    async (f, limit) => {
      const rows = await ItOutage.find({ ...(f.branchId ? { 'location.branchId': new Types.ObjectId(f.branchId) } : {}) }).sort({ startedAt: 1 }).limit(limit).lean();
      const [kinds, systems] = await Promise.all([codesOf('it.outages.kinds'), ItSystem.find({ _id: { $in: rows.flatMap((o) => o.systemIds) } }).select('nameAr').lean()]);
      const sys = new Map(systems.map((s) => [String(s._id), s.nameAr]));
      return rows
        .filter((o) => inWindow(f, o.startedAt))
        .map((o) => ({ number: o.number, title: o.title, kind: kinds.get(o.kindCode) ?? o.kindCode, systems: o.systemIds.map((id) => sys.get(String(id)) ?? '').join('، '), startedAt: o.startedAt, endedAt: o.endedAt ?? '', minutes: o.endedAt ? Math.round((o.endedAt.getTime() - o.startedAt.getTime()) / 60_000) : '', cause: o.cause ?? '', actions: o.actions ?? '' }));
    },
  );

  // 9. «المشاريع التقنية».
  register(
    'it.report.projects',
    [plain('number', 'رقم المشروع'), plain('name', 'اسم المشروع'), plain('manager', 'مدير المشروع'), date('startDate', 'تاريخ البداية'), date('dueDate', 'تاريخ التسليم'), plain('state', 'الحالة'), money('budgetHalalas', 'الميزانية المعتمدة'), plain('deliverables', 'المخرجات المعتمدة'), plain('blockers', 'معوقات قائمة'), plain('risks', 'مخاطر قائمة'), plain('requirements', 'متطلبات لم تُوفَّر'), plain('tested', 'اختبار ناجح'), datetime('completedAt', 'تاريخ الإكمال')],
    async (f, limit) => {
      const rows = await ItProject.find({}).sort({ dueDate: 1 }).limit(limit).lean();
      const managers = await userNames(rows.map((p) => p.managerUserId));
      return rows
        .filter((p) => dayIn(f, p.dueDate) || dayIn(f, p.startDate))
        .map((p) => {
          const open = (kind: string) => (p.items ?? []).filter((i) => i.kind === kind && i.open).length;
          const d = p.deliverables ?? [];
          return { number: p.number, name: p.nameAr, manager: managers.get(String(p.managerUserId)) ?? '', startDate: p.startDate, dueDate: p.dueDate, state: IT_PROJECT_STATE_AR[p.state as ItProjectState], budgetHalalas: p.budgetHalalas ?? '', deliverables: `${d.filter((x) => x.state === 'approved').length} / ${d.length}${d.some((x) => x.state === 'submitted') ? ` (${IT_DELIVERABLE_STATE_AR.submitted})` : ''}`, blockers: open('blocker'), risks: open('risk'), requirements: open('requirement'), tested: (p.tests ?? []).some((t) => t.result === 'passed') ? 'نعم' : '', completedAt: p.completedAt ?? '' };
        });
    },
  );

  // 10. «الأمن: الثغرات والحوادث والنسخ الاحتياطي» — the register's items, then the backup runs.
  register(
    'it.report.security',
    [plain('record', 'السجل'), plain('number', 'الرقم'), plain('kind', 'النوع'), plain('title', 'العنوان / النظام'), plain('severity', 'الخطورة'), plain('state', 'الحالة / النتيجة'), date('day', 'التاريخ'), datetime('closedAt', 'تاريخ الإغلاق'), plain('restore', 'اختبار الاسترجاع'), plain('note', 'ملاحظة')],
    async (f, limit) => {
      const [items, backups] = await Promise.all([ItSecurityItem.find({}).sort({ foundOn: 1 }).limit(limit).lean(), ItBackup.find({ ...(f.from || f.to ? { day: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {}) }).sort({ day: 1 }).limit(limit).lean()]);
      const sys = new Map((await ItSystem.find({ _id: { $in: backups.map((b) => b.systemId) } }).select('nameAr').lean()).map((s) => [String(s._id), s.nameAr]));
      const a: R[] = items
        .filter((x) => dayIn(f, x.foundOn))
        .map((x) => ({ record: 'سجل الأمن', number: x.number, kind: IT_SEC_KIND_AR[x.kind as keyof typeof IT_SEC_KIND_AR], title: x.title, severity: IT_SEC_SEVERITY_AR[x.severity as keyof typeof IT_SEC_SEVERITY_AR], state: IT_SEC_STATE_AR[x.state as keyof typeof IT_SEC_STATE_AR], day: x.foundOn, closedAt: x.closedAt ?? '', restore: '', note: x.foundHow }));
      const b: R[] = backups.map((x) => ({ record: 'النسخ الاحتياطي', number: '', kind: IT_BACKUP_KIND_AR[x.kind as keyof typeof IT_BACKUP_KIND_AR], title: sys.get(String(x.systemId)) ?? '', severity: '', state: IT_BACKUP_RESULT_AR[x.result as keyof typeof IT_BACKUP_RESULT_AR], day: x.day, closedAt: '', restore: x.restoreResult ? IT_BACKUP_RESULT_AR[x.restoreResult as keyof typeof IT_BACKUP_RESULT_AR] : '', note: x.note ?? '' }));
      return [...a, ...b].slice(0, limit);
    },
  );
}
