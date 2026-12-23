import { SUS_RECEIPT_SOURCE_AR, SUS_REPORTS, SUS_REQUEST_STATE_AR, susReportFiltersSchema, type SusReportFilters, type SusRequestState } from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { riyadhPeriod } from '../../core/kpi/service';
import { dayEnd, dayStart, riyadhDay } from './access';
import { volunteeringRows } from './community.service';
import { computeImpact } from './impact.service';
import { SUS_AGREEMENT_KIND_AR, SUS_AGREEMENT_STATE_AR, SUS_GRANT_STATE_AR, SUS_PARTNERSHIP_STATE_AR, type SusAgreementState, type SusGrantState, type SusPartnershipState } from '@eayni/shared';
import { userNames } from './access';
import { SusAgreement, SusCertificate, SusDestruction, SusGrant, SusInitiative, SusPartnership, SusPartnershipReview } from './model';
import { findReceipts } from '../ops/weights/receipts';
import { entityNames, materialNames } from './service';
import { receiptFilter, summarize } from './weights.service';

/**
 * Sustainability reports [SUS §4, §11] on the core export builder: field picker, preview, Excel and a printable page
 * («تصدير PDF وExcel»). «تقرير يومي وشهري وسنوي … تصنيف حسب نوع المادة والجهة والمبادرة والمنطقة … التصفية حسب التاريخ».
 * Permission `sustainability.reports:export` (the manager and the executive). Weights are exported in kilograms and tons.
 */
type Row = Record<string, unknown>;
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const date = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'date' });
const money = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'money', sensitive: true, format: (v) => (typeof v === 'number' ? v / 100 : '') });
const LABEL = new Map<string, string>(SUS_REPORTS.map((r) => [r.resource, r.labelAr]));

function filtersOf(raw: Record<string, unknown>): SusReportFilters {
  const parsed = susReportFiltersSchema.safeParse(raw);
  if (!parsed.success) throw badRequest('فلاتر التقرير غير صحيحة');
  if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return parsed.data;
}
const register = (resource: string, fields: ExportField[], query: (f: SusReportFilters, limit: number) => Promise<Row[]>) =>
  registerExportResource({ resource, labelAr: LABEL.get(resource) ?? resource, permissionResource: 'sustainability.reports', fields, query: ({ filters, limit }) => query(filtersOf(filters), limit) });

export const SUSTAINABILITY_REPORT_RESOURCES = SUS_REPORTS.map((r) => r.resource);

export function registerSustainabilityReports(): void {
  // «تقرير يومي من قسم التشغيل يوضح عمليات الاستلام والأوزان» [SUS §10]: one row per receipt line.
  register(
    'sustainability.report.receipts_daily',
    [date('receivedOn', 'تاريخ الاستلام'), plain('number', 'رقم سجل الوزن'), plain('sourceAr', 'المصدر'), plain('sourceNumber', 'رقم المبادرة / الطلب'), plain('sourceLabel', 'المبادرة'), plain('entityName', 'الجهة'), plain('region', 'المنطقة'), plain('materialName', 'نوع المادة'), plain('weightKg', 'الوزن (كجم)'), plain('byName', 'سجّله'), plain('notes', 'ملاحظات')],
    async (f, limit) => {
      const rows = await findReceipts(receiptFilter(f), { sort: { receivedOn: 1, at: 1 }, limit });
      const [entities, materials] = await Promise.all([entityNames(rows.map((r) => r.entityId)), materialNames()]);
      return rows.flatMap((r) =>
        r.lines
          .filter((l) => !f.materialCode || l.materialCode === f.materialCode)
          .map((l) => ({ receivedOn: r.receivedOn, number: r.number, sourceAr: SUS_RECEIPT_SOURCE_AR[r.sourceType as keyof typeof SUS_RECEIPT_SOURCE_AR], sourceNumber: r.sourceNumber ?? '', sourceLabel: r.sourceType === 'initiative' ? (r.sourceLabel ?? '') : '', entityName: entities.get(String(r.entityId)) ?? '', region: r.region, materialName: materials.get(l.materialCode) ?? l.materialCode, weightKg: l.weightKg, byName: r.byName ?? '', notes: r.notes ?? '' })),
      );
    },
  );
  // «إجمالي الكميات حسب نوع المادة والشهر» [SUS §11].
  const totals = (group: 'month' | 'year') => async (f: SusReportFilters) => {
    const s = await summarize({ ...f, ...(f.year && !f.from && !f.to ? { from: `${f.year}-01-01`, to: `${f.year}-12-31` } : {}), groupBy: group });
    return s.items.flatMap((g) => g.byMaterial.map((m) => ({ period: g.label, materialName: m.materialName, kg: m.kg, tons: m.kg / 1000 })));
  };
  const totalFields = (labelAr: string) => [plain('period', labelAr), plain('materialName', 'نوع المادة'), plain('kg', 'الكمية (كجم)'), plain('tons', 'الكمية (طن)')];
  register('sustainability.report.weights_monthly', totalFields('الشهر'), totals('month'));
  register('sustainability.report.weights_yearly', totalFields('السنة'), totals('year'));
  // «تقارير … الأثر البيئي» [SUS §4]: tons × the factor in force, with the factor, its unit, source and methodology.
  register(
    'sustainability.report.impact',
    [plain('period', 'الشهر'), plain('materialName', 'نوع المادة'), plain('tons', 'الكمية (طن)'), plain('indicator', 'مؤشر الأثر'), plain('factor', 'معامل الأثر'), plain('value', 'قيمة مؤشر الأثر'), plain('unit', 'وحدة القياس'), plain('source', 'المصدر'), plain('methodology', 'المنهجية')],
    async (f) => {
      const to = (f.to ?? riyadhDay(new Date())).slice(0, 7);
      const from = f.from ? f.from.slice(0, 7) : f.year ? `${f.year}-01` : `${to.slice(0, 4)}-01`;
      const impact = await computeImpact(from, f.year && !f.to ? `${f.year}-12` : to > riyadhPeriod() ? riyadhPeriod() : to);
      const name = new Map(impact.indicators.map((i) => [i.code, i.nameAr]));
      return impact.months.flatMap((m) =>
        m.materials
          .filter((r) => !f.materialCode || r.materialCode === f.materialCode)
          .flatMap((r) => r.impact.map((x) => ({ period: m.period, materialName: r.materialName, tons: r.kg / 1000, indicator: name.get(x.indicatorCode) ?? x.indicatorCode, factor: x.factor?.value ?? 'لم يُعتمد معامل الأثر', value: x.value ?? '', unit: x.factor?.unit ?? '', source: x.factor?.source ?? '', methodology: x.factor?.methodology ?? '' }))),
      );
    },
  );
  // «تقارير المبادرات والكميات» [SUS §4] and the free destruction requests [SUS §9].
  const requests = (kind: 'initiative' | 'destruction') => async (f: SusReportFilters, limit: number) => {
    const filter: Record<string, unknown> = { deletedAt: null };
    if (f.from || f.to) filter.createdAt = { ...(f.from ? { $gte: dayStart(f.from) } : {}), ...(f.to ? { $lt: dayEnd(f.to) } : {}) };
    if (f.entityId) filter.entityId = f.entityId;
    if (f.region) filter.region = f.region;
    if (f.materialCode) filter.materialCodes = f.materialCode;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows: any[] = await (kind === 'initiative' ? SusInitiative : (SusDestruction as never as typeof SusInitiative)).find(filter).sort({ createdAt: 1 }).limit(limit).lean();
    const [entities, materials] = await Promise.all([entityNames(rows.map((r) => r.entityId)), materialNames()]);
    return rows.map((r) => ({
      number: r.number,
      nameAr: r.nameAr ?? '',
      entityName: entities.get(String(r.entityId)) ?? '',
      region: r.region,
      materials: (r.materialCodes as string[]).map((c) => materials.get(c) ?? c).join('، '),
      requestedDate: kind === 'initiative' ? r.visitDate : r.requestedPickupDate,
      estimatedKg: r.estimatedQuantityKg ?? '',
      scheduledAt: r.ops?.scheduledAt ?? '',
      completedAt: r.ops?.completedAt ?? '',
      receivedKg: r.receivedKg ?? 0,
      stateAr: SUS_REQUEST_STATE_AR[kind][r.state as SusRequestState],
      requesterName: r.requesterName ?? '',
      createdAt: r.createdAt,
    }));
  };
  register(
    'sustainability.report.initiatives',
    [plain('number', 'رقم المبادرة'), plain('nameAr', 'اسم المبادرة'), plain('entityName', 'الجهة المستفيدة'), plain('region', 'المنطقة'), plain('materials', 'نوع المواد'), date('requestedDate', 'تاريخ الزيارة'), date('scheduledAt', 'الموعد المحدد'), date('completedAt', 'تاريخ الاستلام'), plain('receivedKg', 'الوزن المستلم (كجم)'), plain('stateAr', 'الحالة'), plain('requesterName', 'سجّلها'), date('createdAt', 'تاريخ التسجيل')],
    requests('initiative'),
  );
  register(
    'sustainability.report.destruction',
    [plain('number', 'رقم الطلب'), plain('entityName', 'اسم الجهة'), plain('region', 'المنطقة'), plain('materials', 'نوع المواد'), plain('estimatedKg', 'الكمية التقديرية (كجم)'), date('requestedDate', 'موعد الاستلام المطلوب'), date('scheduledAt', 'الموعد المحدد'), date('completedAt', 'تاريخ الاستلام'), plain('receivedKg', 'الوزن المستلم (كجم)'), plain('stateAr', 'الحالة'), date('createdAt', 'تاريخ التسجيل')],
    requests('destruction'),
  );
  register(
    'sustainability.report.certificates',
    [plain('code', 'رقم الشهادة'), plain('number', 'المرجع الداخلي'), date('issuedAt', 'تاريخ الإصدار'), plain('entityName', 'الجهة'), plain('initiativeNumber', 'رقم المبادرة'), plain('initiativeName', 'المبادرة'), plain('weightKg', 'الوزن (كجم)'), plain('issuedByName', 'أصدرها'), plain('sentTo', 'أُرسلت إلى')],
    async (f, limit) => {
      const filter: Record<string, unknown> = {};
      if (f.from || f.to) filter.issuedAt = { ...(f.from ? { $gte: dayStart(f.from) } : {}), ...(f.to ? { $lt: dayEnd(f.to) } : {}) };
      if (f.entityId) filter.entityId = f.entityId;
      const rows = await SusCertificate.find(filter).sort({ issuedAt: 1 }).limit(limit).lean();
      // NUM2 [DECISIONS §47]: the official code; a certificate issued before the policy has none and shows its record number.
      return rows.map((c) => ({ code: c.code ?? c.number, number: c.number, issuedAt: c.issuedAt, entityName: c.entityName ?? '', initiativeNumber: c.initiativeNumber ?? '', initiativeName: c.initiativeName ?? '', weightKg: c.weightKg, issuedByName: c.issuedByName ?? '', sentTo: (c.sendLog ?? []).map((s) => s.to).join('، ') }));
    },
  );

  // «سجل الشراكات والاتفاقيات» [SUS §4]: one row per agreement, and one for a partnership that has none yet.
  register(
    'sustainability.report.partnerships',
    [plain('number', 'رقم الشراكة'), plain('titleAr', 'الشراكة'), plain('entityName', 'الجهة'), plain('kind', 'النوع'), plain('stateAr', 'حالة الشراكة'), plain('ownerName', 'مسؤول المتابعة'), date('startDate', 'بداية الشراكة'), date('nextReviewOn', 'التقييم القادم'), plain('agreementCode', 'الرمز الرسمي للوثيقة'), plain('agreementNumber', 'المرجع الداخلي للوثيقة'), plain('agreementKind', 'نوع الوثيقة'), plain('agreementTitle', 'عنوان الوثيقة'), plain('agreementState', 'حالة الوثيقة'), date('agreementStart', 'بداية الوثيقة'), date('agreementEnd', 'نهاية الوثيقة'), plain('decidedByName', 'اعتمدها')],
    async (f, limit) => {
      const filter: Record<string, unknown> = { deletedAt: null };
      if (f.entityId) filter.entityId = f.entityId;
      const rows = await SusPartnership.find(filter).sort({ createdAt: 1 }).limit(limit).lean();
      const [entities, people, agreements] = await Promise.all([entityNames(rows.map((r) => r.entityId)), userNames(rows.map((r) => r.ownerUserId)), SusAgreement.find({ deletedAt: null, partnershipId: { $in: rows.map((r) => r._id) }, state: { $ne: 'superseded' } }).sort({ createdAt: 1 }).lean()]);
      return rows.flatMap((p) => {
        const base = { number: p.number, titleAr: p.titleAr, entityName: entities.get(String(p.entityId)) ?? '', kind: p.kind ?? '', stateAr: SUS_PARTNERSHIP_STATE_AR[p.state as SusPartnershipState], ownerName: people.get(String(p.ownerUserId)) ?? '', startDate: p.startDate ?? '', nextReviewOn: p.nextReviewOn ?? '' };
        const own = agreements.filter((a) => String(a.partnershipId) === String(p._id));
        return own.length ? own.map((a) => ({ ...base, agreementCode: a.code ?? '', agreementNumber: a.number, agreementKind: SUS_AGREEMENT_KIND_AR[a.kind], agreementTitle: a.title, agreementState: SUS_AGREEMENT_STATE_AR[a.state as SusAgreementState], agreementStart: a.startDate ?? '', agreementEnd: a.endDate ?? '', decidedByName: a.decidedByName ?? '' })) : [base];
      });
    },
  );
  // «تقارير تقييم الشراكات نصف السنوية» [SUS §4].
  register(
    'sustainability.report.partnership_reviews',
    [plain('number', 'رقم الشراكة'), plain('titleAr', 'الشراكة'), plain('entityName', 'الجهة'), date('periodFrom', 'من'), date('periodTo', 'إلى'), plain('summary', 'ملخص التقييم'), plain('achievements', 'المنجزات'), plain('obstacles', 'المعوقات'), plain('recommendation', 'التوصية'), plain('byName', 'أعدّه'), date('at', 'تاريخ التقييم')],
    async (f, limit) => {
      const filter: Record<string, unknown> = {};
      if (f.from || f.to) filter.at = { ...(f.from ? { $gte: dayStart(f.from) } : {}), ...(f.to ? { $lt: dayEnd(f.to) } : {}) };
      const rows = await SusPartnershipReview.find(filter).sort({ at: 1 }).limit(limit).lean();
      const ps = await SusPartnership.find({ _id: { $in: rows.map((r) => r.partnershipId) }, ...(f.entityId ? { entityId: f.entityId } : {}) }).select('number titleAr entityId').lean();
      const by = new Map(ps.map((p) => [String(p._id), p]));
      const entities = await entityNames(ps.map((p) => p.entityId));
      return rows.filter((r) => by.has(String(r.partnershipId))).map((r) => {
        const p = by.get(String(r.partnershipId))!;
        return { number: p.number, titleAr: p.titleAr, entityName: entities.get(String(p.entityId)) ?? '', periodFrom: r.periodFrom, periodTo: r.periodTo, summary: r.summary, achievements: r.achievements ?? '', obstacles: r.obstacles ?? '', recommendation: r.recommendation, byName: r.byName ?? '', at: r.at };
      });
    },
  );
  // Grants and funding applications [SUS §2.2, §3].
  register(
    'sustainability.report.grants',
    [plain('number', 'رقم الطلب'), plain('programName', 'البرنامج / الفرصة'), plain('funderName', 'الجهة المانحة'), date('deadline', 'موعد التقديم'), plain('stateAr', 'الحالة'), plain('ownerName', 'المسؤول'), date('submittedOn', 'تاريخ التقديم'), money('requestedHalalas', 'المبلغ المطلوب'), money('awardedHalalas', 'قيمة المنحة حسب خطاب المنحة'), date('decidedOn', 'تاريخ النتيجة')],
    async (f, limit) => {
      const filter: Record<string, unknown> = { deletedAt: null };
      if (f.entityId) filter.funderEntityId = f.entityId;
      if (f.year) filter.$or = [{ decidedOn: new RegExp(`^${f.year}`) }, { decidedOn: null }];
      const rows = await SusGrant.find(filter).sort({ createdAt: 1 }).limit(limit).lean();
      const [entities, people] = await Promise.all([entityNames(rows.map((r) => r.funderEntityId)), userNames(rows.map((r) => r.ownerUserId))]);
      return rows.map((g) => ({ number: g.number, programName: g.programName, funderName: entities.get(String(g.funderEntityId)) ?? '', deadline: g.deadline ?? '', stateAr: SUS_GRANT_STATE_AR[g.state as SusGrantState], ownerName: people.get(String(g.ownerUserId)) ?? '', submittedOn: g.application?.submittedOn ?? '', requestedHalalas: g.requestedHalalas ?? '', awardedHalalas: g.awardedHalalas ?? '', decidedOn: g.decidedOn ?? '' }));
    },
  );

  // «تقارير التطوع والمستفيدين» [SUS §4, §12]: opportunities, volunteers, achievement of the target, beneficiaries, results.
  register(
    'sustainability.report.volunteering',
    [plain('number', 'رقم الفرصة'), plain('nameAr', 'اسم الفرصة التطوعية'), plain('platform', 'منصة النشر'), date('startDate', 'تاريخ البداية'), date('endDate', 'تاريخ النهاية'), plain('durationDays', 'المدة (أيام)'), plain('region', 'المنطقة'), plain('departments', 'الأقسام المرتبطة'), plain('stateAr', 'حالة الفرصة'), plain('targetVolunteers', 'العدد المستهدف من المتطوعين'), plain('registeredVolunteers', 'عدد المتطوعين'), plain('actualParticipants', 'العدد الفعلي للمشاركين'), plain('achievement', 'نسبة تحقيق العدد المستهدف (%)'), plain('beneficiaries', 'عدد المستفيدين'), plain('expectedResult', 'النتيجة المتوقعة'), plain('actualResult', 'النتيجة الفعلية'), plain('expenses', 'المصروفات')],
    async (f) =>
      (await volunteeringRows({ year: f.year ?? (f.from ? Number(f.from.slice(0, 4)) : undefined), region: f.region })).map((v) => ({ ...v, departments: v.departmentNames.join('، '), registeredVolunteers: v.registeredVolunteers ?? '', actualParticipants: v.actualParticipants ?? '', achievement: v.achievementBp === null ? '' : v.achievementBp / 100, beneficiaries: v.beneficiaries ?? '', expenses: 'من المالية — لا توجد بيانات بعد' })),
  );
}
