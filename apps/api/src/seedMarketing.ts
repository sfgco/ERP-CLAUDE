import type { MktExpenseAction, MktTicketAction, RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { Attachment } from './core/files/model';
import { CalendarEvent } from './core/calendar/model';
import { nextNumber } from './core/numbering/service';
import { createTask } from './core/tasks/service';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import { periodBounds, riyadhPeriod } from './core/kpi/service';
import { riyadhDate } from './core/dates/businessDays';
import type { AuthedRequest } from './core/http/context';
import { MktProject } from './modules/marketing/model';
import {
  addContract,
  addProjectDocument,
  createCampaign,
  createProject,
  runCampaignReportJob,
  saveAccount,
  setCampaignState,
  setProjectState,
  submitCampaignReport,
} from './modules/marketing/service';
import { createContent, createPlan, getPlan, publishContent, setPlanItemStatus, transitionPlan } from './modules/marketing/plans.service';
import { createAsset, createTracking, decideContent, importTrackingResults, recordTrackingResult, referLead, submitContent } from './modules/marketing/growth.service';
import { scheduleContent } from './modules/marketing/social.service';
import { addTicketQuote, createExpense, createTicket, expenseAction, ticketAction } from './modules/marketing/requests.service';
import { importActuals, recordActual, saveAnalysisForm, saveAnalysisNote, setTarget } from './modules/marketing/analysis.service';

/**
 * Sample Marketing data for local testing [MKT §16 المرحلة الأولى]: a project in every state, platform accounts (no
 * logins — only where they are kept), contracts and documents, campaigns in every state with a report due and one
 * overdue, the three plans in every approval state, content published this month per platform and type, targets,
 * typed and imported actuals, a shared-calendar event in preparation, Marketing tasks, and (M2) expenses in every
 * state and procurement tickets along their route. Idempotent; everything goes
 * through the module's services, so the sample obeys the same rules as real data. People come from seedHr.
 */
export async function seedMarketing(): Promise<{ projects: number; campaigns: number; plans: number; content: number }> {
  const none = { projects: 0, campaigns: 0, plans: 0, content: 0 };
  if (await MktProject.countDocuments()) return none;
  const marketing = await Department.findOne({ code: 'marketing' });
  const find = (email: string) => User.findOne({ email });
  const [hind, lama, ceo, reem] = await Promise.all(['hind', 'lama', 'abdullah', 'reem'].map((n) => find(`${n}@eayni.local`)));
  if (!marketing || !hind || !lama || !ceo) return none;

  const reqOf = async (u: InstanceType<typeof User>, resource = 'marketing.projects', action: 'view' | 'create' | 'edit' | 'approve' = 'view'): Promise<AuthedRequest> => {
    const deptId = u.departmentId ? String(u.departmentId) : undefined;
    const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, resource, action, String(u._id));
    return {
      auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
      authz: { resource, action, scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
      ip: '127.0.0.1',
      headers: {},
    } as unknown as AuthedRequest;
  };
  const asHind = await reqOf(hind);
  const asLama = await reqOf(lama);
  const asCeo = await reqOf(ceo);
  let fileNo = 0;
  const file = async (u: InstanceType<typeof User>, name: string) =>
    String((await Attachment.create({ key: `seed/marketing-${++fileNo}.pdf`, originalName: `${name}.pdf`, mimeType: 'application/pdf', size: 2048, status: 'uploaded', uploadedBy: u._id, uploadedAt: new Date() }))._id);

  const now = new Date();
  const period = riyadhPeriod(now);
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5));
  const today = riyadhDate(now);
  const day = (offset: number) => riyadhDate(new Date(now.getTime() + offset * 86_400_000));
  const members = { ownerUserId: String(lama._id), memberUserIds: [] as string[] };

  // ---- Projects: one in every state [MKT §7.1] ---------------------------------------------------------
  const app = await createProject(asHind, { nameAr: 'تطبيق عيني — زيادة التحميلات', strategy: 'رفع تحميلات التطبيق وطلبات الجمع لدى الأسر والمجمعات السكنية عبر محتوى توعوي قصير وحملات رقمية قابلة للقياس.', segments: ['families', 'compounds'], platforms: ['Instagram', 'X', 'TikTok'], state: 'planned', startDate: `${year}-01-01`, endDate: `${year}-12-31`, plannedBudgetHalalas: 120_000_00, ...members });
  const schools = await createProject(asHind, { nameAr: 'برنامج المدارس الخضراء', strategy: 'حملات توعوية ميدانية في المدارس والجامعات مع مسابقة لإعادة التدوير.', segments: ['schools'], platforms: ['Instagram', 'Snapchat'], state: 'planned', startDate: `${year}-02-01`, endDate: `${year}-11-30`, plannedBudgetHalalas: 60_000_00, ownerUserId: String(hind._id), memberUserIds: [String(lama._id)] });
  const b2b = await createProject(asHind, { nameAr: 'عقود الشركات والمصانع', strategy: 'استقطاب عملاء محتملين من الشركات وتحويلهم إلى قسم المبيعات.', segments: ['companies', 'restaurants'], platforms: ['X'], state: 'planned', startDate: `${year}-03-01`, plannedBudgetHalalas: 40_000_00, ownerUserId: String(hind._id), memberUserIds: [] });
  const nationalDay = await createProject(asHind, { nameAr: 'حملة اليوم الوطني', segments: ['families'], platforms: ['Instagram'], state: 'planned', startDate: `${year}-09-01`, endDate: `${year}-09-30`, ...members });
  const expo = await createProject(asHind, { nameAr: 'معرض إعادة التدوير الدولي', segments: ['companies'], platforms: ['X'], state: 'planned', startDate: `${year}-05-01`, endDate: `${year}-05-15`, ownerUserId: String(hind._id), memberUserIds: [] });
  // A sixth project stays «مخطط».
  await createProject(asHind, { nameAr: 'برنامج الإحالة «ادعُ صديقًا»', strategy: 'يُفعَّل مع تطبيق العملاء.', segments: ['families'], platforms: ['Instagram'], state: 'planned', startDate: day(60), ownerUserId: String(hind._id), memberUserIds: [String(lama._id)] });
  await setProjectState(asHind, String(app._id), { state: 'in_progress' });
  await setProjectState(asHind, String(schools._id), { state: 'in_progress' });
  await setProjectState(asHind, String(b2b._id), { state: 'paused', reason: 'بانتظار اعتماد الميزانية المخططة' });
  await setProjectState(asHind, String(nationalDay._id), { state: 'completed' });
  await setProjectState(asHind, String(expo._id), { state: 'cancelled', reason: 'تأجيل المعرض إلى العام القادم' });
  const appId = String(app._id);
  const schoolsId = String(schools._id);

  // ---- Accounts (where the login is kept, never the login), documents, contracts [MKT §7.1] ---------------
  for (const [platform, handle] of [['Instagram', '@eayni.sample'], ['X', '@eayni_sample'], ['TikTok', '@eayni.sample.tt']] as const)
    await saveAccount(asHind, appId, { platform, handle, responsibleUserId: String(lama._id), credentialLocation: 'خزنة «حسابات التسويق» في مدير كلمات المرور المعتمد', twoFactorHolderUserId: String(hind._id), recoveryOwner: 'بريد قسم التسويق', lastRotatedAt: day(-40) });
  await addProjectDocument(asLama, appId, { type: 'profile', titleAr: 'الملف التعريفي للمشروع', attachmentId: await file(lama, 'الملف-التعريفي') });
  await addProjectDocument(asLama, appId, { type: 'profile', titleAr: 'الملف التعريفي للمشروع', attachmentId: await file(lama, 'الملف-التعريفي-محدث') });
  await addProjectDocument(asHind, appId, { type: 'official', titleAr: 'ترخيص الحملات الإعلانية', attachmentId: await file(hind, 'ترخيص'), expiryDate: new Date(now.getTime() + 25 * 86_400_000) });
  await addProjectDocument(asLama, appId, { type: 'performance_report', titleAr: 'تقرير المتابعة الشهري', attachmentId: await file(lama, 'تقرير-المتابعة') });
  await addProjectDocument(asHind, schoolsId, { type: 'event_report', titleAr: 'تقرير المشاركة في ملتقى التعليم البيئي', attachmentId: await file(hind, 'تقرير-الملتقى') });
  await addProjectDocument(asHind, schoolsId, { type: 'financial', titleAr: 'فاتورة مطبوعات المدارس', attachmentId: await file(hind, 'فاتورة-مطبوعات') });
  await addContract(asLama, appId, { kind: 'مؤثر', counterpartyName: 'مؤثر تجريبي (بيانات عيّنة)', startDate: day(-60), endDate: day(20), attachmentId: await file(lama, 'عقد-مؤثر'), notes: 'ثلاثة مقاطع قصيرة شهريًا' });
  await addContract(asHind, appId, { kind: 'جهة متعاونة', counterpartyName: 'جمعية أهلية متعاونة (بيانات عيّنة)', startDate: day(-200), endDate: day(160), attachmentId: await file(hind, 'عقد-تعاون') });

  // ---- Campaigns: planned, running, ended with report, ended with a report due, overdue, cancelled [MKT §2.3, §2.6] --
  const campaign = async (req: AuthedRequest, projectId: string, nameAr: string, kind: string, start: number, end: number, extra: Record<string, unknown> = {}) =>
    (await createCampaign(req, { projectId, nameAr, kind, segments: [], platforms: ['Instagram'], startDate: day(start), endDate: day(end), ...extra } as never))._id;
  const running = await campaign(asLama, appId, 'حمّل التطبيق واطلب أول جمع', 'رقمية', -12, 12, { platforms: ['Instagram', 'X', 'TikTok'] });
  await setCampaignState(asLama, running, { state: 'running' });
  await campaign(asHind, schoolsId, 'مسابقة المدرسة الأنظف', 'توعوية', 20, 50, { platforms: ['Snapchat'] });
  const reported = await campaign(asLama, appId, 'أسبوع إعادة التدوير', 'رقمية', -60, -40);
  const due = await campaign(asLama, appId, 'عروض نهاية الشهر', 'رقمية', -20, -3);
  const overdue = await campaign(asHind, schoolsId, 'زيارات الأحياء', 'ميدانية', -45, -15, { platforms: ['Snapchat'] });
  const cancelled = await campaign(asHind, schoolsId, 'حملة اللوحات الطرقية', 'ميدانية', 10, 30);
  await setCampaignState(asHind, cancelled, { state: 'cancelled', reason: 'خارج الميزانية المخططة' });
  for (const id of [reported, due, overdue]) await setCampaignState(id === overdue ? asHind : asLama, id, { state: 'running' });
  // The daily job ends the campaigns whose date passed, raises the report tasks and flags the overdue one.
  // (the first campaign already has its report, so only «زيارات الأحياء» is overdue)
  await submitCampaignReport(asLama, reported, { attachmentId: await file(lama, 'تقرير-أسبوع-إعادة-التدوير'), summary: 'تفاعل أعلى مع المقاطع القصيرة؛ يوصى بزيادة الريلز.' });
  await runCampaignReportJob(now);

  // ---- Plans: annual (approved), content calendar (approved), operating (approved + a new draft version), one awaiting, one returned [MKT §2.1, §6.5] --
  const approve = async (id: string) => {
    await transitionPlan(asHind, id, 'submit');
    await transitionPlan(asCeo, id, 'approve');
  };
  const annual = await createPlan(asHind, { kind: 'annual', year, title: `الخطة التسويقية السنوية ${year}`, items: [1, 3, 6, 9, 11].map((m, i) => ({ title: ['حملة بداية العام', 'حملة شهر رمضان', 'اليوم العالمي للبيئة', 'اليوم الوطني', 'حملة نهاية العام'][i], date: `${year}-${String(m).padStart(2, '0')}-01`, projectId: i === 2 ? schoolsId : appId, ownerUserId: String(lama._id) })) });
  await approve(annual._id);
  const pad = (n: number) => String(n).padStart(2, '0');
  const calItems = [
    // The first piece is dated the 1st, so «published this month» is never empty — on the first day of a month nothing
    // dated the 2nd is due yet, and the seed test failed on every 1st (found 2026-12-01).
    ['صورة: كيف تفرز منزلك', 1, 'Instagram', 'photo'], ['فيديو: رحلة الكرتون', 4, 'Instagram', 'video'], ['ريلز: ثلاث خطوات للتدوير', 6, 'Instagram', 'reel'], ['منشور: مواعيد الجمع', 8, 'X', 'post'],
    ['ريلز: تحدي الأسبوع', 10, 'TikTok', 'reel'], ['صورة: قبل وبعد', 12, 'Instagram', 'photo'], ['فيديو: شهادة عميل', 14, 'X', 'video'], ['صورة: نقاط المكافآت', 16, 'Instagram', 'photo'],
    ['ريلز: يوم في المستودع', 18, 'TikTok', 'reel'], ['منشور: شكرًا لشركائنا', 20, 'X', 'post'], ['صورة: حاويات الملابس', 22, 'Instagram', 'photo'], ['فيديو: ملخص الشهر', 26, 'Instagram', 'video'],
  ] as const;
  const calendar = await createPlan(asHind, { kind: 'content_month', year, month, title: `تقويم المحتوى — ${period}`, items: calItems.map(([title, d, platform, contentType]) => ({ title, date: `${period}-${pad(d)}`, platform, contentType, projectId: appId, campaignId: running, ownerUserId: String(lama._id) })) });
  await approve(calendar._id);
  const operating = await createPlan(asHind, { kind: 'operating', year, title: `الخطة التشغيلية لقسم التسويق ${year}`, attachmentId: await file(hind, 'الخطة-التشغيلية'), items: [['اعتماد دليل الهوية البصرية', -90], ['تجهيز مكتبة الصور', -45], ['تدريب الفريق على أدوات التحليل', -20], ['تحديث حسابات المنصات', -5], ['مراجعة نصف سنوية للخطة', 30], ['تقرير نهاية العام', 120]].filter(([, off]) => day(off as number).startsWith(String(year))).map(([title, off]) => ({ title: title as string, date: day(off as number), ownerUserId: String((off as number) % 2 ? lama._id : hind._id) })) });
  await approve(operating._id);
  const opItems = (await getPlan(asHind, operating._id)).items.filter((i) => i.date <= today);
  for (const it of opItems.slice(0, Math.max(opItems.length - 1, 0))) await setPlanItemStatus(asHind, operating._id, it._id, { status: 'done' });
  const projectPlan = await createPlan(asHind, { kind: 'operating', year, projectId: schoolsId, title: 'الخطة التشغيلية لبرنامج المدارس الخضراء', items: [{ title: 'حصر المدارس المستهدفة', date: day(15).startsWith(String(year)) ? day(15) : today, ownerUserId: String(lama._id) }] });
  await transitionPlan(asHind, projectPlan._id, 'submit'); // waits for the executive
  const nextMonth = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  const nextCal = await createPlan(asHind, { kind: 'content_month', year: nextMonth.y, month: nextMonth.m, title: `تقويم المحتوى — ${nextMonth.y}-${pad(nextMonth.m)}`, items: [{ title: 'صورة افتتاحية للشهر', date: `${nextMonth.y}-${pad(nextMonth.m)}-03`, platform: 'Instagram', contentType: 'photo', projectId: appId }] });
  await transitionPlan(asHind, nextCal._id, 'submit');
  await transitionPlan(asCeo, nextCal._id, 'return', 'أضيفوا محتوى للمدارس والجامعات');

  // ---- Content: published this month per platform and type, plus drafts [MKT §4 ملاحظة تقنية] ---------------
  const calendarItems = (await getPlan(asHind, calendar._id)).items;
  const from = periodBounds(period).from.getTime();
  let published = 0;
  for (const it of calendarItems.filter((i) => i.date <= today).slice(0, 9)) {
    const c = await createContent(asLama, { projectId: appId, campaignId: running, platform: it.platform!, contentType: it.contentType!, title: it.title, attachmentIds: [], planId: calendar._id, planItemId: it._id });
    const at = new Date(Math.min(new Date(`${it.date}T12:00:00+03:00`).getTime(), now.getTime() - 60_000));
    await decideContent(asHind, c._id, { approve: true });
    await publishContent(asHind, c._id, { publishedAt: at.getTime() < from ? new Date(from + 60_000) : at });
    published++;
  }
  await createContent(asLama, { projectId: appId, platform: 'Instagram', contentType: 'photo', title: 'مسودة: صورة يوم التطوع', attachmentIds: [] });
  await createContent(asLama, { projectId: schoolsId, platform: 'Snapchat', contentType: 'video', title: 'مسودة: فيديو المدرسة الفائزة', attachmentIds: [] });

  // ---- Targets and actuals: typed, imported, and a change with its reason [MKT §4, §12] -----------------
  await saveAnalysisForm(asHind, appId, ['posts', 'photos', 'videos', 'reels', 'views', 'likes', 'comments', 'shares', 'saves', 'visits', 'additions', 'leads', 'promo_customers']);
  await setTarget(asHind, { metricCode: 'posts', period, scope: 'department', value: 20 });
  await setTarget(asHind, { metricCode: 'posts', period, scope: 'project', scopeId: appId, value: 12 });
  await setTarget(asHind, { metricCode: 'views', period, scope: 'project', scopeId: appId, value: 40_000 });
  await setTarget(asHind, { metricCode: 'views', period, scope: 'project', scopeId: appId, value: 50_000, reason: 'إضافة حملة «حمّل التطبيق»' });
  await setTarget(asHind, { metricCode: 'leads', period, scope: 'project', scopeId: appId, value: 30 });
  await setTarget(asHind, { metricCode: 'downloads', period, scope: 'department', value: 1_500 });
  for (const [metricCode, platform, value] of [['views', 'Instagram', 18_500], ['likes', 'Instagram', 940], ['comments', 'Instagram', 120], ['shares', 'Instagram', 85], ['saves', 'Instagram', 210], ['views', 'X', 6_200], ['likes', 'X', 180], ['leads', 'Instagram', 14], ['promo_customers', 'Instagram', 6], ['visits', 'Instagram', 1_300], ['additions', 'Instagram', 420]] as const)
    await recordActual(asLama, { metricCode, period, projectId: appId, campaignId: running, platform, value, source: 'manual' });
  await importActuals(asLama, { projectId: appId, period, sourceDetail: 'ملف تصدير TikTok Analytics (بيانات عيّنة)', rows: [{ metricCode: 'views', campaignId: running, platform: 'TikTok', value: 21_400 }, { metricCode: 'likes', campaignId: running, platform: 'TikTok', value: 1_650 }, { metricCode: 'shares', campaignId: running, platform: 'TikTok', value: 240 }] });
  for (const [metricCode, value] of [['downloads', 980], ['eligible_downloads', 900], ['first_orders', 245], ['orders', 310]] as const)
    await recordActual(asLama, { metricCode, period, projectId: appId, campaignId: running, value, source: 'manual', note: 'من لوحة المتجر — إدخال يدوي' });
  await saveAnalysisNote(asLama, appId, { period, topRegions: ['المنطقة الشرقية', 'الرياض'], notes: 'المقاطع القصيرة على TikTok تحقق أعلى مشاهدة؛ يوصى بزيادة الريلز وتقليل المنشورات النصية.' });

  // ---- Shared calendar and tasks [MKT §9, §11] -----------------------------------------------------------
  const sharing = await Department.find({ code: { $in: ['marketing', 'sales', 'sustainability'] } }).select('_id').lean();
  const ev = await CalendarEvent.create({
    number: await nextNumber('event'),
    title: 'ملتقى الاستدامة السنوي',
    type: 'event',
    startAt: new Date(now.getTime() + 12 * 86_400_000),
    endAt: new Date(now.getTime() + 12 * 86_400_000 + 6 * 3_600_000),
    location: 'مركز المعارض — الدمام',
    description: 'جناح مشترك لعيني: عرض الحاويات، تسجيل الشركات المهتمة، مسابقة للزوار.',
    ownerId: (reem ?? hind)._id,
    participantIds: [lama._id],
    departmentIds: sharing.map((d) => d._id),
    shared: true,
    eventKind: 'مؤتمر',
    responsibleDepartmentId: marketing._id,
    prepRequirements: 'رول أب عدد 2، مطبوعات تعريفية 500 نسخة، هدايا للزوار، شاشة عرض.',
    prepStartAt: new Date(now.getTime() + 2 * 86_400_000),
    prepStatus: 'قيد التجهيز',
    reminderMinutes: [1440, 60],
  });
  const tasksReq = await reqOf(hind, 'tasks', 'create');
  await createTask(tasksReq, { title: 'طباعة الرول أب والمطبوعات للملتقى', assigneeId: String(lama._id), priority: 'high', startAt: now, dueAt: new Date(now.getTime() + 6 * 86_400_000), source: { type: 'calendar_event', id: String(ev._id) }, attachmentIds: [] });
  await createTask(tasksReq, { title: 'مراجعة نصوص حملة «حمّل التطبيق»', assigneeId: String(lama._id), priority: 'medium', startAt: now, dueAt: new Date(now.getTime() + 3 * 86_400_000), source: { type: 'marketing_campaign', id: running }, attachmentIds: [] });
  await createTask(tasksReq, { title: 'تحديث الملف التعريفي للمشروع', assigneeId: String(hind._id), priority: 'low', dueAt: new Date(now.getTime() + 9 * 86_400_000), source: { type: 'marketing_project', id: appId }, attachmentIds: [] });

  // ---- M2: expenses in every state and procurement tickets along their route [MKT §8, §10] ----------------
  const [fin, finStaff, proc] = await Promise.all(['abdulaziz', 'shahad', 'nasser'].map((n) => find(`${n}@eayni.local`)));
  if (fin && finStaff && proc) {
    const asFin = await reqOf(fin);
    const asFinStaff = await reqOf(finStaff);
    const asProc = await reqOf(proc);
    const spend = async (who: AuthedRequest, body: { requestType: string; purpose: string; amountHalalas: number; campaignId?: string }) =>
      (await createExpense(who, { projectId: appId, attachmentIds: [], ...body }))._id;
    const step = (who: AuthedRequest, id: string, action: MktExpenseAction, extra: Record<string, unknown> = {}) => expenseAction(who, id, { action, ...extra });
    // «تم الصرف» twice (one on the running campaign), so the spend card, CAC and the budget report have figures.
    for (const [requestType, purpose, amountHalalas, campaignId] of [['إعلانات ممولة', 'إعلانات ممولة لحملة «حمّل التطبيق» على Instagram و TikTok', 12_000_00, running], ['إنتاج محتوى', 'تصوير ومونتاج ثلاثة مقاطع ريلز', 4_500_00, undefined]] as const) {
      const id = await spend(asLama, { requestType, purpose, amountHalalas, campaignId });
      await step(asHind, id, 'submit');
      await step(asFin, id, 'finance_approve', { notes: 'ضمن الميزانية المخططة للمشروع' });
      await step(asFinStaff, id, 'start_payment');
      await step(asFinStaff, id, 'mark_paid', { paymentProofAttachmentId: await file(finStaff, 'إثبات تحويل') });
    }
    await spend(asLama, { requestType: 'مطبوعات', purpose: 'بروشورات تعريفية 1000 نسخة', amountHalalas: 1_800_00 }); // جديد
    await step(asHind, await spend(asLama, { requestType: 'مؤثرون ومشاهير', purpose: 'تعاون مع مؤثر لمدة أسبوع', amountHalalas: 9_000_00 }), 'submit'); // بانتظار اعتماد المالية
    const needsInfo = await spend(asLama, { requestType: 'اشتراكات وأدوات', purpose: 'اشتراك سنوي في أداة جدولة المحتوى', amountHalalas: 2_400_00 });
    await step(asHind, needsInfo, 'submit');
    await step(asFinStaff, needsInfo, 'finance_return', { reason: 'أرفقوا عرض السعر من المزوّد' }); // يحتاج استكمال بيانات
    const approvedOnly = await spend(asHind, { requestType: 'فعاليات ومعارض', purpose: 'رسوم المشاركة في ملتقى الاستدامة', amountHalalas: 6_000_00 });
    await step(asHind, approvedOnly, 'submit');
    await step(asFin, approvedOnly, 'finance_approve', { approvedAmountHalalas: 5_500_00 }); // معتمد — ملتزم به
    const rejected = await spend(asLama, { requestType: 'أخرى', purpose: 'هدايا إضافية خارج الخطة', amountHalalas: 3_000_00 });
    await step(asHind, rejected, 'submit');
    await step(asFin, rejected, 'finance_reject', { reason: 'خارج بنود الميزانية المخططة' });
    await step(asLama, await spend(asLama, { requestType: 'مطبوعات', purpose: 'لوحات إضافية — أُلغيت', amountHalalas: 700_00 }), 'cancel', { reason: 'تغيّرت خطة الحملة' });

    const raise = async (who: AuthedRequest, body: Record<string, unknown>) =>
      (await createTicket(who, { requestType: 'مطبوعات', quantity: 1, neededBy: day(14), attachmentIds: [], description: '', ...body } as never))._id;
    const move = (who: AuthedRequest, id: string, action: MktTicketAction, extra: Record<string, unknown> = {}) => ticketAction(who, id, { action, ...extra });
    const quote = async (id: string, supplierName: string, amountHalalas: number, deliveryDays: number) =>
      (await addTicketQuote(asProc, id, { supplierName, amountHalalas, attachmentId: await file(proc, `عرض سعر ${supplierName}`), deliveryDays })).quotes.at(-1)!._id;
    await raise(asLama, { projectId: appId, description: 'ملصقات للحاويات بشعار التطبيق', quantity: 300, unit: 'ملصق' }); // جديد
    const reviewing = await raise(asLama, { eventId: String(ev._id), requestType: 'هدايا دعائية', description: 'هدايا للزوار في ملتقى الاستدامة', quantity: 500, unit: 'قطعة', specifications: 'حقيبة قماشية بشعار عيني' });
    await move(asHind, reviewing, 'submit');
    await quote(reviewing, 'مورد الهدايا (عيّنة)', 7_500_00, 10); // قيد المراجعة مع عرض واحد
    const atFinance = await raise(asHind, { eventId: String(ev._id), requestType: 'تجهيزات فعاليات', description: 'شاشة عرض وتجهيز الجناح', quantity: 1, unit: 'جناح' });
    await move(asHind, atFinance, 'submit');
    await quote(atFinance, 'مؤسسة التجهيزات (عيّنة)', 14_000_00, 7);
    const cheaper = await quote(atFinance, 'شركة المعارض (عيّنة)', 12_500_00, 9);
    await move(asProc, atFinance, 'send_to_finance', { quoteId: cheaper, notes: 'الأقل سعراً والمدة مناسبة' }); // بانتظار اعتماد المالية
    const delivered = await raise(asLama, { projectId: appId, description: 'رول أب عدد 2 ومطبوعات تعريفية 500 نسخة', quantity: 502, unit: 'قطعة', specifications: 'رول أب 85×200، بروشور A5' });
    await move(asHind, delivered, 'submit');
    const q = await quote(delivered, 'مطبعة العيّنة', 3_200_00, 4);
    await move(asProc, delivered, 'send_to_finance', { quoteId: q });
    await move(asFin, delivered, 'finance_approve', { quoteId: q });
    await move(asProc, delivered, 'start_execution');
    await move(asProc, delivered, 'mark_processing');
    await move(asProc, delivered, 'deliver', { notes: 'سُلّمت في المقر الرئيسي' }); // تم التسليم — بانتظار تأكيد الاستلام
  }

  // ---- M3: tracking links and a promo code with results, leads to Sales, content in approval, asset library ----
  const utm = (label: string, platform: string, source: string, content: string) =>
    createTracking(asLama, running, { kind: 'utm', label, platform, baseUrl: 'https://example.com/app', utmSource: source, utmMedium: 'social', utmCampaign: 'app-first-pickup', utmContent: content });
  const ig = await utm('رابط Instagram — ستوري', 'Instagram', 'instagram', 'story');
  const tk = await utm('رابط TikTok — مقطع قصير', 'TikTok', 'tiktok', 'short-video');
  const promo = await createTracking(asLama, running, { kind: 'promo', label: 'رمز أول جمع', promoCode: 'FIRST10', notes: 'خصم رمزي على أول طلب جمع (بيانات عيّنة)' });
  for (const [id, metricCode, value] of [[ig._id, 'downloads', 420], [ig._id, 'signups', 310], [ig._id, 'orders', 95], [promo._id, 'orders', 140], [promo._id, 'first_orders', 120]] as const)
    await recordTrackingResult(asLama, id, { period, metricCode, value });
  await importTrackingResults(asLama, running, { period, sourceDetail: 'ملف تصدير أداة الإسناد (بيانات عيّنة)', rows: [{ trackingId: tk._id, metricCode: 'downloads', value: 560 }, { trackingId: tk._id, metricCode: 'signups', value: 380 }, { code: 'story', metricCode: 'downloads', value: 445 }] });
  await referLead(asLama, { campaignId: running, customerName: 'شركة تعبئة وتغليف (بيانات عيّنة)', contactName: 'مسؤول المرافق', phone: '+966500000001', interest: 'عقد فرز للورق والكرتون في المصنع' });
  await referLead(asHind, { projectId: appId, customerName: 'مجمع سكني (بيانات عيّنة)', interest: 'حاويات فرز للمجمع وتوعية السكان' });
  const waiting = await createContent(asLama, { projectId: appId, campaignId: running, platform: 'TikTok', contentType: 'reel', title: 'ريلز: كيف تطلب الجمع من التطبيق', attachmentIds: [] });
  await submitContent(asLama, waiting._id); // بانتظار الاعتماد
  const refused = await createContent(asLama, { projectId: appId, platform: 'X', contentType: 'post', title: 'منشور: عرض خاص لنهاية الشهر', attachmentIds: [] });
  await submitContent(asLama, refused._id);
  await decideContent(asHind, refused._id, { approve: false, reason: 'الألوان لا تطابق دليل الهوية البصرية' }); // مرفوض
  await createAsset(asHind, { kind: 'brand_guide', title: 'دليل الهوية البصرية لعيني', description: 'الألوان والخطوط واستخدامات الشعار (ملف عيّنة)', tags: ['هوية'], attachmentId: await file(hind, 'دليل-الهوية-البصرية') });
  await createAsset(asHind, { kind: 'logo', title: 'شعار عيني — النسخة الأفقية', tags: ['شعار'], attachmentId: await file(hind, 'شعار-عيني') });
  await createAsset(asHind, { kind: 'template', title: 'قالب منشور Instagram', tags: ['Instagram', 'قالب'], attachmentId: await file(hind, 'قالب-منشور'), projectId: appId });
  await createAsset(asLama, { kind: 'image', title: 'صور حملة «حمّل التطبيق»', tags: ['حملة'], attachmentId: await file(lama, 'صور-الحملة'), projectId: appId }); // بانتظار الاعتماد

  // ---- M4: approved material scheduled for tomorrow (a reminder to publish by hand; no account is linked in the sample) ----
  const scheduled = await createContent(asLama, { projectId: appId, campaignId: running, platform: 'Instagram', contentType: 'video', title: 'فيديو: جولة في مركز الفرز', attachmentIds: [] });
  await decideContent(asHind, scheduled._id, { approve: true });
  await scheduleContent(asHind, scheduled._id, { scheduledAt: new Date(now.getTime() + 86_400_000), auto: false });
  return { projects: 6, campaigns: 6, plans: 5, content: published + 5 };
}
