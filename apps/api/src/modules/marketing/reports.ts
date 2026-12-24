import {
  LEAD_STATE_AR,
  MKT_EXPENSE_STATE_AR,
  MKT_PLAN_ITEM_STATUS_AR,
  MKT_PROJECT_STATE_AR,
  MKT_KPI_STATUS_AR,
  mktReportFiltersSchema,
  type MktReportFilters,
  type RoleAssignment,
} from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import type { AuthedRequest } from '../../core/http/context';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { roleCodesOf } from '../../core/rbac/service';
import { User } from '../../core/auth/model';
import { periodBounds, periodsBetween, riyadhPeriod } from '../../core/kpi/service';
import { projectFilter, reachableProjectIds, userNames } from './access';
import { activeMetrics, analysisCells, buildCards, type Scope } from './analysis.service';
import { MktCampaign, MktExpense, MktPlan, MktProject, MktTracking } from './model';
import { marketingLeads } from '../crm/service';
import { contentTypeLabel } from './plans.service';
import type { FieldsOf } from '../../db';

/**
 * Marketing reports [MKT §5] on the core export builder (field picker, preview, Excel, printable HTML — §15.7).
 * «قابلة للتصفية حسب المشروع، والحملة، والمنصة، والفترة الزمنية، ونوع المحتوى». Permission `marketing.reports:export`
 * (Marketing manager: the department; executive: all); every row is read through the caller's own reach on projects.
 * The campaign-results and leads reports with M3 (see MKT_REPORTS).
 */
type Row = Record<string, unknown>;
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const date = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'date' });
const money = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'money', format: (v) => (typeof v === 'number' ? v / 100 : '') });
const percent = (key: string, labelAr: string): ExportField => ({ key, labelAr: `${labelAr} (%)`, format: (v) => (typeof v === 'number' ? Math.round(v) / 100 : '') });
/** A figure in its own unit: counts as they are, rates as %, money in SAR. */
const figure = (key: string, labelAr: string): ExportField => ({
  key,
  labelAr,
  format: (v, row) => (typeof v !== 'number' ? '' : row.unit === 'bp' || row[`${key}Unit`] === 'bp' ? Math.round(v) / 100 : row.unit === 'halalas' ? v / 100 : v),
});

interface Ctx {
  req: AuthedRequest;
  f: MktReportFilters;
  periods: string[];
  scope: Scope;
  limit: number;
}
async function contextOf(filters: Record<string, unknown>, userId: string, limit: number, reader?: 'oversight'): Promise<Ctx> {
  const parsed = mktReportFiltersSchema.safeParse(filters);
  if (!parsed.success) throw badRequest('فلاتر التقرير غير صحيحة');
  const user = await User.findById(userId);
  if (!user) throw badRequest('المستخدم غير موجود');
  // An oversight reader (Governance's hub, Business Development's door) reads as the executive reads Marketing's reports,
  // read-only [GOV §2; BD §2; DECISIONS §35 P10]. In memory only.
  if (reader === 'oversight') user.set('roles', [{ role: 'employee' }, { role: 'executive' }]);
  const dept = reader === 'oversight' ? undefined : user.departmentId ? String(user.departmentId) : undefined;
  const req = { auth: { user, roleCodes: await roleCodesOf(user.roles as RoleAssignment[], dept) } } as unknown as AuthedRequest;
  const f = parsed.data;
  const to = f.to ?? riyadhPeriod();
  const from = f.from ?? to;
  if (from > to) throw badRequest('بداية الفترة بعد نهايتها');
  const reach = await reachableProjectIds(req, 'marketing.reports', 'export');
  let projectIds = reach;
  if (f.projectId) projectIds = reach === null || reach.includes(f.projectId) ? [f.projectId] : [];
  if (f.campaignId) {
    const c = await MktCampaign.findOne({ _id: f.campaignId, deletedAt: null }).select('projectId').lean();
    projectIds = c && (projectIds === null || projectIds.includes(String(c.projectId))) ? [String(c.projectId)] : [];
  }
  return { req, f, periods: periodsBetween(from, to), scope: { projectIds, campaignId: f.campaignId, platform: f.platform }, limit };
}

async function names(ids: { projects?: unknown[]; campaigns?: unknown[] }) {
  const [p, c] = await Promise.all([
    MktProject.find({ _id: { $in: (ids.projects ?? []).filter(Boolean) } }).select('nameAr number').lean(),
    MktCampaign.find({ _id: { $in: (ids.campaigns ?? []).filter(Boolean) } }).select('nameAr number').lean(),
  ]);
  return { project: new Map(p.map((x) => [String(x._id), x.nameAr])), campaign: new Map(c.map((x) => [String(x._id), x.nameAr])) };
}

/** Items of the plans in force of one kind, narrowed by the report filters and the caller's reach. */
async function planRows(c: Ctx, kind: 'annual' | 'content_month' | 'operating', years: number[], months?: { year: number; month: number }[]): Promise<Row[]> {
  const plans = await MktPlan.find({ deletedAt: null, state: 'approved', supersededById: null, kind, year: { $in: years } }).lean();
  const items = plans
    .filter((p) => !months || months.some((m) => m.year === p.year && m.month === p.month))
    .flatMap((p) => p.items.map((i) => ({ plan: p, i })))
    .filter(({ i }) => {
      const pid = i.projectId ? String(i.projectId) : null;
      if (c.scope.projectIds !== null && (!pid || !c.scope.projectIds.includes(pid))) return kind === 'annual' && c.scope.projectIds !== null && !c.f.projectId && !pid ? true : false;
      if (c.f.campaignId && String(i.campaignId ?? '') !== c.f.campaignId) return false;
      if (c.f.platform && i.platform !== c.f.platform) return false;
      if (c.f.contentType && i.contentType !== c.f.contentType) return false;
      return true;
    });
  const n = await names({ projects: items.map((x) => x.i.projectId), campaigns: items.map((x) => x.i.campaignId) });
  const owners = await userNames(items.map((x) => x.i.ownerUserId));
  return items
    .sort((a, b) => a.i.date.localeCompare(b.i.date))
    .slice(0, c.limit)
    .map(({ plan, i }) => ({
      planNumber: plan.number,
      planTitle: plan.title,
      version: plan.version ?? 1,
      approvedAt: plan.decidedAt,
      approvedBy: plan.decidedByName ?? '',
      date: new Date(`${i.date}T00:00:00+03:00`),
      month: i.date.slice(0, 7),
      title: i.title,
      platform: i.platform ?? '',
      contentType: i.contentType ? contentTypeLabel(i.contentType) : '',
      project: i.projectId ? (n.project.get(String(i.projectId)) ?? '') : '',
      campaign: i.campaignId ? (n.campaign.get(String(i.campaignId)) ?? '') : '',
      owner: i.ownerUserId ? (owners.get(String(i.ownerUserId)) ?? '') : '',
      status: MKT_PLAN_ITEM_STATUS_AR[(i.status ?? 'planned') as keyof typeof MKT_PLAN_ITEM_STATUS_AR],
      notes: i.notes ?? '',
    }));
}
const PLAN_FIELDS: ExportField[] = [plain('planNumber', 'رقم الخطة'), plain('planTitle', 'الخطة'), plain('version', 'الإصدار'), date('approvedAt', 'تاريخ الاعتماد'), plain('approvedBy', 'اعتمدها'), plain('month', 'الشهر'), date('date', 'التاريخ'), plain('title', 'البند'), plain('project', 'المشروع'), plain('campaign', 'الحملة'), plain('owner', 'المسؤول'), plain('status', 'حالة البند'), plain('notes', 'ملاحظات')];

const SUMS = ['posts', 'photos', 'videos', 'reels', 'views', 'likes', 'comments', 'shares', 'saves', 'visits', 'additions', 'leads', 'promo_customers'] as const;
const SUM_AR: Record<(typeof SUMS)[number], string> = { posts: 'عدد المنشورات', photos: 'عدد الصور', videos: 'عدد الفيديوهات', reels: 'عدد الريلز', views: 'عدد المشاهدات', likes: 'عدد الإعجابات', comments: 'عدد التعليقات', shares: 'عدد المشاركات', saves: 'عدد مرات الحفظ', visits: 'عدد الزيارات', additions: 'عدد الإضافات', leads: 'عدد العملاء المحتملين', promo_customers: 'عدد العملاء من الترويج' };
const SUM_FIELDS: ExportField[] = [...SUMS.map((s) => plain(s, SUM_AR[s])), percent('engagementBp', 'معدل التفاعل'), plain('sources', 'مصدر الأرقام')];
const SOURCE_AR: Record<string, string> = { manual: 'إدخال يدوي', imported: 'مستورد', computed: 'محسوب من النظام' };

/** Group the cells of the window by a key and sum each metric; the engagement rate is derived from the sums. */
async function grouped(c: Ctx, keyOf: (cell: { period: string; projectId: string; campaignId: string | null; platform: string | null }) => string | null) {
  const cells = (await analysisCells(c.periods, c.scope)).filter((x) => (SUMS as readonly string[]).includes(x.metricCode));
  const groups = new Map<string, { sample: (typeof cells)[number]; sums: Record<string, number>; sources: Set<string> }>();
  for (const cell of cells) {
    const k = keyOf(cell);
    if (k === null) continue;
    const g = groups.get(k) ?? { sample: cell, sums: {}, sources: new Set<string>() };
    g.sums[cell.metricCode] = (g.sums[cell.metricCode] ?? 0) + cell.value;
    g.sources.add(cell.source);
    groups.set(k, g);
  }
  return [...groups.values()].map((g) => {
    const s = g.sums;
    const interactions = (s.likes ?? 0) + (s.comments ?? 0) + (s.shares ?? 0) + (s.saves ?? 0);
    return { sample: g.sample, row: { ...Object.fromEntries(SUMS.map((m) => [m, s[m] ?? ''])), engagementBp: s.views ? Math.round((interactions * 10_000) / s.views) : '', sources: [...g.sources].map((x) => SOURCE_AR[x]).join('، ') } };
  });
}

const REPORTS: { resource: string; labelAr: string; fields: ExportField[]; rows: (c: Ctx) => Promise<Row[]> }[] = [
  {
    resource: 'marketing.report.annual_plan',
    labelAr: 'الخطة التسويقية السنوية',
    fields: PLAN_FIELDS,
    rows: (c) => planRows(c, 'annual', [c.f.year ?? Number((c.f.to ?? riyadhPeriod()).slice(0, 4))]),
  },
  {
    resource: 'marketing.report.content_calendar',
    labelAr: 'تقويم المحتوى الشهري',
    fields: [...PLAN_FIELDS.slice(0, 7), plain('platform', 'المنصة'), plain('contentType', 'نوع المحتوى'), ...PLAN_FIELDS.slice(7)],
    rows: (c) => {
      const months = c.periods.map((p) => ({ year: Number(p.slice(0, 4)), month: Number(p.slice(5)) }));
      return planRows(c, 'content_month', [...new Set(months.map((m) => m.year))], months);
    },
  },
  {
    resource: 'marketing.report.operating_plan',
    labelAr: 'الخطة التشغيلية ونسبة الالتزام',
    fields: PLAN_FIELDS,
    rows: (c) => planRows(c, 'operating', [c.f.year ?? Number((c.f.to ?? riyadhPeriod()).slice(0, 4))]),
  },
  {
    resource: 'marketing.report.campaign_monthly',
    labelAr: 'تقرير أداء شهري لكل حملة',
    fields: [plain('period', 'الشهر'), plain('campaignNumber', 'رقم الحملة'), plain('campaign', 'الحملة'), plain('project', 'المشروع'), plain('kind', 'نوع الحملة'), plain('owner', 'مسؤول الحملة'), date('startDate', 'البداية'), date('endDate', 'النهاية'), plain('reportStatus', 'التقرير التحليلي'), ...SUM_FIELDS],
    rows: async (c) => {
      const groups = await grouped(c, (x) => (x.campaignId ? `${x.period}|${x.campaignId}` : null));
      const campaigns = await MktCampaign.find({ deletedAt: null, ...projectFilter(c.scope.projectIds), ...(c.f.campaignId ? { _id: c.f.campaignId } : {}), startDate: { $lte: `${c.periods[c.periods.length - 1]}-31` }, endDate: { $gte: `${c.periods[0]}-01` } }).lean();
      const n = await names({ projects: campaigns.map((x) => x.projectId) });
      const owners = await userNames(campaigns.map((x) => x.ownerUserId));
      const out: Row[] = [];
      for (const period of c.periods)
        for (const cp of campaigns) {
          if (cp.startDate > `${period}-31` || cp.endDate < `${period}-01`) continue;
          const g = groups.find((x) => x.sample.period === period && x.sample.campaignId === String(cp._id));
          out.push({ period, campaignNumber: cp.number, campaign: cp.nameAr, project: n.project.get(String(cp.projectId)) ?? '', kind: cp.kind, owner: owners.get(String(cp.ownerUserId)) ?? '', startDate: new Date(`${cp.startDate}T00:00:00+03:00`), endDate: new Date(`${cp.endDate}T00:00:00+03:00`), reportStatus: cp.reportSubmittedAt ? 'مرفوع' : cp.reportDueAt && cp.reportDueAt < new Date() ? 'متأخر' : 'لم يُرفع', ...(g?.row ?? {}) });
        }
      return out.slice(0, c.limit);
    },
  },
  {
    resource: 'marketing.report.platform',
    labelAr: 'تقرير أداء لكل منصة تسويقية',
    fields: [plain('period', 'الشهر'), plain('platform', 'المنصة'), ...SUM_FIELDS],
    rows: async (c) =>
      (await grouped(c, (x) => `${x.period}|${x.platform ?? ''}`))
        .map((g) => ({ period: g.sample.period, platform: g.sample.platform ?? 'غير محددة المنصة', ...g.row }))
        .sort((a, b) => `${a.period}${a.platform}`.localeCompare(`${b.period}${b.platform}`))
        .slice(0, c.limit),
  },
  {
    resource: 'marketing.report.content_by_type_platform',
    labelAr: 'تقرير المحتوى المنشور حسب النوع والمنصة',
    fields: [plain('period', 'الشهر'), plain('project', 'المشروع'), plain('platform', 'المنصة'), plain('posts', 'عدد المنشورات'), plain('photos', 'عدد الصور'), plain('videos', 'عدد الفيديوهات'), plain('reels', 'عدد الريلز'), plain('sources', 'مصدر الأرقام')],
    rows: async (c) => {
      const wanted = c.f.contentType ? { photo: ['photos'], video: ['videos'], reel: ['reels'] }[c.f.contentType] ?? ['posts'] : ['posts', 'photos', 'videos', 'reels'];
      const groups = await grouped(c, (x) => `${x.period}|${x.projectId}|${x.platform ?? ''}`);
      const n = await names({ projects: groups.map((g) => g.sample.projectId) });
      return groups
        .map((g) => ({ period: g.sample.period, project: n.project.get(g.sample.projectId) ?? '', platform: g.sample.platform ?? 'غير محددة المنصة', ...Object.fromEntries(['posts', 'photos', 'videos', 'reels'].map((k) => [k, wanted.includes(k) ? (g.row as Row)[k] : ''])), sources: g.row.sources }))
        .filter((r) => ['posts', 'photos', 'videos', 'reels'].some((k) => (r as Row)[k] !== ''))
        .sort((a, b) => `${a.period}${a.project}${a.platform}`.localeCompare(`${b.period}${b.project}${b.platform}`))
        .slice(0, c.limit);
    },
  },
  {
    resource: 'marketing.report.target_vs_actual',
    labelAr: 'تقرير مقارنة المستهدف بالنتائج الفعلية',
    fields: [plain('period', 'الشهر'), plain('scope', 'النطاق'), plain('metric', 'المؤشر'), figure('target', 'المستهدف'), figure('actual', 'الفعلي'), percent('achievementBp', 'نسبة الإنجاز'), figure('remaining', 'المتبقي'), plain('status', 'حالة المؤشر'), plain('sources', 'مصدر الأرقام')],
    rows: async (c) => {
      const defs = (await activeMetrics()).filter((m) => m.kpi || m.analysis);
      const scopeName = c.f.campaignId ? ((await MktCampaign.findById(c.f.campaignId).select('nameAr').lean())?.nameAr ?? '') : c.scope.projectIds?.length === 1 ? ((await MktProject.findById(c.scope.projectIds[0]).select('nameAr').lean())?.nameAr ?? '') : 'قسم التسويق';
      const out: Row[] = [];
      for (const period of c.periods)
        for (const card of await buildCards(defs.map((m) => m.code), period, c.scope))
          out.push({ period, scope: scopeName, metric: card.nameAr, unit: card.unit, target: card.target ?? '', actual: card.actual ?? '', achievementBp: card.achievementBp ?? '', remaining: card.remaining ?? '', status: MKT_KPI_STATUS_AR[card.status], sources: card.sources.map((s) => SOURCE_AR[s]).join('، ') });
      return out.slice(0, c.limit);
    },
  },
  {
    // «تقرير المصروفات والميزانية» [MKT §5; §8.2 التقارير]: by project, campaign, type and state; actual against the budget.
    resource: 'marketing.report.expenses_budget',
    labelAr: 'تقرير المصروفات والميزانية',
    fields: [plain('number', 'رقم الطلب'), date('requestedAt', 'تاريخ الطلب'), plain('project', 'المشروع'), plain('campaign', 'الحملة'), plain('requestType', 'نوع الطلب'), plain('purpose', 'الغرض من المصروف'), plain('requester', 'مقدم الطلب'), plain('state', 'حالة الطلب'), money('amount', 'المبلغ المطلوب (ر.س)'), money('approved', 'المبلغ المعتمد (ر.س)'), money('paid', 'المصروف الفعلي (ر.س)'), date('paidAt', 'تاريخ الصرف'), money('plannedBudget', 'ميزانية المشروع المخططة (ر.س)'), money('paidToDate', 'مصروف المشروع حتى تاريخه (ر.س)'), money('remaining', 'المتبقي من الميزانية (ر.س)')],
    rows: async (c) => {
      if (c.scope.projectIds?.length === 0) return [];
      const first = c.periods[0];
      const last = c.periods[c.periods.length - 1];
      const [fy, fm] = first.split('-').map(Number);
      const [ly, lm] = last.split('-').map(Number);
      const rows = await MktExpense.find({
        deletedAt: null,
        requestedAt: { $gte: new Date(Date.UTC(fy, fm - 1, 1, -3)), $lt: new Date(Date.UTC(ly, lm, 1, -3)) },
        ...projectFilter(c.scope.projectIds),
        ...(c.f.campaignId ? { campaignId: c.f.campaignId } : {}),
        ...(c.f.requestType ? { requestType: c.f.requestType } : {}),
        // The report's filter is free text; a state the schema does not list matches nothing.
        ...(c.f.state ? { state: c.f.state as FieldsOf<typeof MktExpense>['state'] } : {}),
      })
        .sort({ requestedAt: 1 })
        .limit(c.limit)
        .lean();
      const n = await names({ projects: rows.map((r) => r.projectId), campaigns: rows.map((r) => r.campaignId) });
      const projects = await MktProject.find({ _id: { $in: rows.map((r) => r.projectId) } }).select('plannedBudgetHalalas').lean();
      const budget = new Map(projects.map((p) => [String(p._id), p.plannedBudgetHalalas ?? null]));
      const paidRows = await MktExpense.find({ deletedAt: null, state: 'paid', projectId: { $in: projects.map((p) => p._id) } }).select('projectId finance.paidAmountHalalas').lean();
      const paidToDate = new Map<string, number>();
      for (const p of paidRows) paidToDate.set(String(p.projectId), (paidToDate.get(String(p.projectId)) ?? 0) + (p.finance?.paidAmountHalalas ?? 0));
      return rows.map((r) => {
        const pid = String(r.projectId);
        const planned = budget.get(pid) ?? null;
        return {
          number: r.number,
          requestedAt: r.requestedAt,
          project: n.project.get(pid) ?? '',
          campaign: r.campaignId ? (n.campaign.get(String(r.campaignId)) ?? '') : '',
          requestType: r.requestType,
          purpose: r.purpose,
          requester: r.requesterName,
          state: MKT_EXPENSE_STATE_AR[r.state as keyof typeof MKT_EXPENSE_STATE_AR],
          amount: r.amountHalalas,
          approved: r.finance?.approvedAmountHalalas ?? '',
          paid: r.finance?.paidAmountHalalas ?? '',
          paidAt: r.finance?.paidAt ?? '',
          plannedBudget: planned ?? '',
          paidToDate: paidToDate.get(pid) ?? 0,
          remaining: planned === null ? '' : planned - (paidToDate.get(pid) ?? 0),
        };
      });
    },
  },
  {
    // «تقرير التحميلات والعملاء الجدد والطلبات الناتجة عن الحملات» [MKT §5, §2.4]: one row per campaign and month.
    resource: 'marketing.report.campaign_results',
    labelAr: 'تقرير التحميلات والعملاء الجدد والطلبات الناتجة عن الحملات',
    fields: [plain('period', 'الشهر'), plain('project', 'المشروع'), plain('campaign', 'الحملة'), plain('downloads', 'التحميلات'), plain('signups', 'التسجيلات'), plain('orders', 'الطلبات'), plain('firstOrders', 'أول طلب'), plain('promoCustomers', 'العملاء من الترويج'), plain('leads', 'العملاء المحتملون'), plain('links', 'روابط التتبع والرموز'), plain('sources', 'مصدر الأرقام')],
    rows: async (c) => {
      if (c.scope.projectIds?.length === 0) return [];
      const campaigns = await MktCampaign.find({ deletedAt: null, ...projectFilter(c.scope.projectIds), ...(c.f.campaignId ? { _id: c.f.campaignId } : {}) }).select('nameAr number projectId').lean();
      const n = await names({ projects: campaigns.map((x) => x.projectId) });
      const cells = await analysisCells(c.periods, c.scope);
      const links = await MktTracking.aggregate<{ _id: unknown; n: number }>([{ $match: { deletedAt: null, campaignId: { $in: campaigns.map((x) => x._id) } } }, { $group: { _id: '$campaignId', n: { $sum: 1 } } }]);
      const linkCount = new Map(links.map((l) => [String(l._id), l.n]));
      const SOURCE_AR: Record<string, string> = { manual: 'إدخال يدوي', imported: 'مستورد', computed: 'محسوب من النظام' };
      const out: Row[] = [];
      for (const period of c.periods)
        for (const camp of campaigns) {
          const mine = cells.filter((x) => x.period === period && x.campaignId === String(camp._id));
          const sum = (code: string) => (mine.some((x) => x.metricCode === code) ? mine.filter((x) => x.metricCode === code).reduce((s2, x) => s2 + x.value, 0) : '');
          const codes = ['downloads', 'signups', 'orders', 'first_orders', 'promo_customers', 'leads'];
          if (!mine.some((x) => codes.includes(x.metricCode))) continue;
          out.push({ period, project: n.project.get(String(camp.projectId)) ?? '', campaign: `${camp.number} — ${camp.nameAr}`, downloads: sum('downloads'), signups: sum('signups'), orders: sum('orders'), firstOrders: sum('first_orders'), promoCustomers: sum('promo_customers'), leads: sum('leads'), links: linkCount.get(String(camp._id)) ?? 0, sources: [...new Set(mine.filter((x) => codes.includes(x.metricCode)).map((x) => SOURCE_AR[x.source]))].join('، ') });
        }
      return out.slice(0, c.limit);
    },
  },
  {
    // «تقرير العملاء المحتملين المحولين إلى قسم المبيعات» [MKT §5, §4]: the lead, its campaign, and what Sales did with it.
    resource: 'marketing.report.leads_to_sales',
    labelAr: 'تقرير العملاء المحتملين المحولين إلى قسم المبيعات',
    fields: [plain('number', 'رقم العميل المحتمل'), date('referredAt', 'تاريخ الإحالة'), plain('customerName', 'العميل المحتمل'), plain('interest', 'الاهتمام'), plain('origin', 'الحملة أو المشروع'), plain('referredBy', 'المحيل'), plain('assignee', 'موظف المبيعات'), plain('state', 'الحالة'), plain('outcome', 'النتيجة'), plain('converted', 'تحوّل إلى عميل')],
    rows: async (c) => {
      const from = periodBounds(c.periods[0]).from;
      const to = periodBounds(c.periods[c.periods.length - 1]).to;
      const rows = await marketingLeads({ projectIds: c.scope.projectIds, campaignId: c.f.campaignId, from, to, limit: c.limit });
      return rows
        .filter((r) => r.targetDepartment === 'sales')
        .map((r) => ({ number: r.number, referredAt: r.referredAt, customerName: r.customerName, interest: r.interest, origin: r.marketingLabel, referredBy: r.referredByName, assignee: r.assigneeName, state: LEAD_STATE_AR[r.state as keyof typeof LEAD_STATE_AR] ?? r.state, outcome: r.outcome, converted: r.converted ? 'نعم' : 'لا' }));
    },
  },
  {
    resource: 'marketing.projects',
    labelAr: 'المشاريع التسويقية',
    fields: [plain('number', 'رقم المشروع'), plain('nameAr', 'اسم المشروع'), plain('state', 'حالة المشروع'), plain('owner', 'المسؤول عن المشروع'), plain('platforms', 'المنصات المفعلة'), date('startDate', 'تاريخ البداية'), date('endDate', 'تاريخ النهاية'), { key: 'plannedBudgetHalalas', labelAr: 'الميزانية المخططة (ر.س)', kind: 'money', format: (v) => (typeof v === 'number' ? v / 100 : '') }, plain('campaigns', 'عدد الحملات')],
    rows: async (c) => {
      const rows = await MktProject.find({ deletedAt: null, ...projectFilter(c.scope.projectIds, '_id') }).sort({ createdAt: -1 }).limit(c.limit).lean();
      const owners = await userNames(rows.map((r) => r.ownerUserId));
      const counts = await MktCampaign.aggregate<{ _id: unknown; n: number }>([{ $match: { deletedAt: null, projectId: { $in: rows.map((r) => r._id) } } }, { $group: { _id: '$projectId', n: { $sum: 1 } } }]);
      const cm = new Map(counts.map((x) => [String(x._id), x.n]));
      return rows.map((r) => ({ number: r.number, nameAr: r.nameAr, state: MKT_PROJECT_STATE_AR[r.state as keyof typeof MKT_PROJECT_STATE_AR], owner: owners.get(String(r.ownerUserId)) ?? '', platforms: (r.platforms ?? []).join('، '), startDate: new Date(`${r.startDate}T00:00:00+03:00`), endDate: r.endDate ? new Date(`${r.endDate}T00:00:00+03:00`) : '', plannedBudgetHalalas: r.plannedBudgetHalalas ?? '', campaigns: cm.get(String(r._id)) ?? 0 }));
    },
  },
];

export const MARKETING_REPORT_RESOURCES = REPORTS.map((r) => ({ resource: r.resource, labelAr: r.labelAr }));

export function registerMarketingReports(): void {
  for (const def of REPORTS)
    registerExportResource({
      resource: def.resource,
      labelAr: def.labelAr,
      permissionResource: 'marketing.reports',
      fields: def.fields,
      query: async ({ filters, userId, limit, reader }) => def.rows(await contextOf(filters, userId, limit, reader)),
    });
}
