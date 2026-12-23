import type { RoleAssignment, SusRequestActionInput } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { Attachment } from './core/files/model';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import { riyadhDate } from './core/dates/businessDays';
import type { AuthedRequest } from './core/http/context';
import { SusCertificate, SusEntity, SusInitiative } from './modules/sustainability/model';
import { WeightReceipt } from './modules/ops/weights/model';
import { correctReceipt, createReceipt } from './modules/sustainability/weights.service';
import { decideRevenue, enterRevenue, issueCertificate } from './modules/sustainability/outcomes.service';
import { addReview, agreementAction, createAgreement, createPartnership, saveFeasibility, setPartnershipState } from './modules/sustainability/partnerships.service';
import { createGrant, setGrantState } from './modules/sustainability/grants.service';
import { SusPartnership } from './modules/sustainability/model';
import { createLead } from './modules/crm/service';
import { createVolunteering, setVolunteeringState, updateVolunteering, uploadPlan } from './modules/sustainability/community.service';
import { SusVolunteering } from './modules/sustainability/model';
import { createEntity } from './modules/sustainability/service';
import { createDestruction, createInitiative, requestAction, requestContainer } from './modules/sustainability/requests.service';
import { issueReport } from './modules/sustainability/issuedReports';
import { riyadhPeriod } from './core/kpi/service';

/**
 * Sample Sustainability data for local testing [SUS §5, §6, §9]: four entities on the party master, an initiative in
 * every state (with weights on the finished ones and a container request sent to Sales) and free destruction requests
 * along their route. Idempotent; everything goes through the module's services, so the sample obeys the same rules as
 * real data. **Every name is invented** (public repository rule): no real partner, donor or government entity.
 * People come from seedHr: the manager and a member of «التنمية المستدامة والشراكات», the manager and a member of «التشغيل».
 */
export async function seedSustainability(): Promise<{ entities: number; initiatives: number; destruction: number; su2: number; su3: number; su4: number }> {
  const base = await seedSu1();
  return { ...base, su2: await seedSu2(), su3: await seedSu3(), su4: await seedSu4() };
}

async function seedSu1(): Promise<{ entities: number; initiatives: number; destruction: number }> {
  const none = { entities: 0, initiatives: 0, destruction: 0 };
  if (await SusEntity.countDocuments()) return none;
  const [sus, ops] = await Promise.all([Department.findOne({ code: 'sustainability' }), Department.findOne({ code: 'ops' })]);
  if (!sus || !ops) return none;
  const people = async (dept: InstanceType<typeof Department>) => {
    const users = await User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).sort({ createdAt: 1 });
    const isManager = (u: InstanceType<typeof User>) => String(dept.managerUserId ?? '') === String(u._id) || (u.roles as RoleAssignment[]).some((r) => r.role === 'department_manager');
    // Operations acts through its desk («موظف التشغيل», DECISIONS §28 Q11); field staff have no stage rights.
    const desk = (u: InstanceType<typeof User>) => (u.roles as RoleAssignment[]).some((r) => r.role === 'ops_staff');
    return { manager: users.find(isManager), staff: users.find((u) => !isManager(u) && desk(u)) ?? users.find((u) => !isManager(u)) };
  };
  const [s, o] = await Promise.all([people(sus), people(ops)]);
  if (!s.manager || !s.staff || !o.manager || !o.staff) return none;

  const reqOf = async (u: InstanceType<typeof User>): Promise<AuthedRequest> => {
    const deptId = u.departmentId ? String(u.departmentId) : undefined;
    const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, 'sustainability.initiatives', 'view', String(u._id));
    return {
      auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
      authz: { resource: 'sustainability.initiatives', action: 'view', scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
      ip: '127.0.0.1',
      headers: {},
    } as unknown as AuthedRequest;
  };
  const [asManager, asStaff, asOpsManager, asOps] = await Promise.all([reqOf(s.manager), reqOf(s.staff), reqOf(o.manager), reqOf(o.staff)]);
  let fileNo = 0;
  const photo = async () =>
    String((await Attachment.create({ key: `seed/sustainability-${++fileNo}.jpg`, originalName: `صورة-استلام-${fileNo}.jpg`, mimeType: 'image/jpeg', size: 2048, status: 'uploaded', uploadedBy: o.staff!._id, uploadedAt: new Date() }))._id);
  const now = new Date();
  const day = (offset: number) => riyadhDate(new Date(now.getTime() + offset * 86_400_000));
  const at = (offset: number, hour = 9) => new Date(`${day(offset)}T${String(hour).padStart(2, '0')}:00:00+03:00`).toISOString();

  // ---- Entities: one party each [SUS §2.2, §6.1; FIN §8] ------------------------------------------------
  const entity = async (legalNameAr: string, sector: string, region: string, city: string, n: number) =>
    (await createEntity(asStaff, { legalNameAr, sector, region, city, confirmSameName: false, contacts: [{ name: `مسؤول تجريبي ${n}`, mobile: `050000000${n}` }], notes: 'جهة تجريبية للعرض — ليست جهة حقيقية' }))._id;
  const charity = await entity('جمعية تجريبية ١ لرعاية الأسر', 'غير ربحي', 'الرياض', 'الرياض', 1);
  const school = await entity('مدرسة تجريبية ٢ الأهلية', 'قطاع خاص', 'مكة المكرمة', 'جدة', 2);
  const agency = await entity('جهة حكومية تجريبية ٣', 'حكومي', 'المنطقة الشرقية', 'الدمام', 3);
  const company = await entity('شركة تجريبية ٤ للتجزئة', 'قطاع خاص', 'القصيم', 'بريدة', 4);

  // ---- Initiatives: one in every state [SUS §6] ------------------------------------------------------------
  const initiative = async (as: AuthedRequest, nameAr: string, entityId: string, region: string, n: number, materialCodes: string[], visit: number, vehicleRequested = false) =>
    (await createInitiative(as, { nameAr, entityId, contact: { name: `مسؤول تجريبي ${n}`, mobile: `050000000${n}`, altPhone: `011000000${n}` }, location: 'مقر الجهة — البوابة الرئيسية', region, materialCodes, vehicleRequested, visitDate: day(visit), entityWorkingHours: '8 ص – 2 م', notes: undefined, attachmentIds: [] }))._id;
  const step = (as: AuthedRequest, id: string, input: Partial<SusRequestActionInput> & { action: SusRequestActionInput['action'] }) => requestAction(as, 'initiative', id, input as SusRequestActionInput);
  const receipt = async (offset: number, lines: { materialCode: string; weightKg: number }[]) => ({ receivedAt: day(offset), lines, photoAttachmentIds: [await photo()], notes: undefined });

  await initiative(asStaff, 'جمع الملابس الشتوية', charity, 'الرياض', 1, ['clothes'], 6, true); // جديد
  const reviewing = await initiative(asStaff, 'يوم التدوير المدرسي', school, 'مكة المكرمة', 2, ['paper'], 9);
  await step(asOps, reviewing, { action: 'ops_review' });
  const scheduled = await initiative(asManager, 'تدوير أرشيف ورقي', agency, 'المنطقة الشرقية', 3, ['paper'], 4, true);
  await step(asOpsManager, scheduled, { action: 'ops_schedule', scheduledAt: at(4, 10), assigneeUserId: String(o.staff._id) });
  const running = await initiative(asStaff, 'جمع الملابس — فرع ثانٍ', charity, 'الرياض', 1, ['clothes'], 0);
  await step(asOps, running, { action: 'ops_schedule', scheduledAt: at(0, 8) });
  await step(asOps, running, { action: 'ops_start' });
  const postponed = await initiative(asStaff, 'حملة موظفي الشركة', company, 'القصيم', 4, ['clothes', 'paper'], 2);
  await step(asOps, postponed, { action: 'ops_schedule', scheduledAt: at(2, 11) });
  await step(asOps, postponed, { action: 'ops_postpone', reason: 'تعطل السيارة المخصصة للمنطقة' });
  const rejected = await initiative(asStaff, 'جمع من موقع بعيد', company, 'القصيم', 4, ['paper'], 12);
  await step(asOpsManager, rejected, { action: 'ops_reject', reason: 'الموقع خارج نطاق الخدمة حالياً؛ يُرجى تحديد نقطة تجميع داخل المدينة' });
  const cancelled = await initiative(asManager, 'مبادرة أُلغيت', school, 'مكة المكرمة', 2, ['clothes'], 15);
  await step(asManager, cancelled, { action: 'cancel', reason: 'اعتذرت الجهة عن الموعد' });
  // Finished initiatives with weights in this month and the last two, so the reports of SU2 have something to add up.
  const done: [string, string, string, number, number, { materialCode: string; weightKg: number }[]][] = [
    ['جمع الملابس — رمضان', charity, 'الرياض', 1, -3, [{ materialCode: 'clothes', weightKg: 240 }]],
    ['تدوير الكتب المدرسية', school, 'مكة المكرمة', 2, -34, [{ materialCode: 'paper', weightKg: 410 }, { materialCode: 'clothes', weightKg: 60 }]],
    ['تنظيف المستودع', agency, 'المنطقة الشرقية', 3, -62, [{ materialCode: 'paper', weightKg: 150 }]],
  ];
  let withContainer = '';
  for (const [nameAr, entityId, region, n, offset, lines] of done) {
    const id = await initiative(asStaff, nameAr, entityId, region, n, lines.map((l) => l.materialCode), offset);
    await step(asOps, id, { action: 'ops_schedule', scheduledAt: at(offset, 9), assigneeUserId: String(o.staff._id) });
    await step(asOps, id, { action: 'ops_complete', receipt: await receipt(offset, lines) });
    withContainer ||= id;
  }
  // «إذا طلبت الجهة توفير حاوية للتجميع» → a follow-up for Sales [SUS §6.2].
  await requestContainer(asStaff, withContainer, { containerType: 'حاوية ملابس', count: 2, note: 'عند مدخل المقر' });

  // ---- Free destruction requests [SUS §9] -------------------------------------------------------------------
  const destruction = async (entityId: string, region: string, n: number, kg: number, pickup: number) =>
    (await createDestruction(asStaff, { entityId, contact: { name: `مسؤول تجريبي ${n}`, mobile: `050000000${n}` }, materialCodes: ['paper'], estimatedQuantityKg: kg, location: 'مستودع الجهة', region, requestedPickupDate: day(pickup), notes: undefined, attachmentIds: [] }))._id;
  const dStep = (as: AuthedRequest, id: string, input: Partial<SusRequestActionInput> & { action: SusRequestActionInput['action'] }) => requestAction(as, 'destruction', id, input as SusRequestActionInput);
  await destruction(agency, 'المنطقة الشرقية', 3, 500, 7);
  const dScheduled = await destruction(company, 'القصيم', 4, 200, 5);
  await dStep(asOps, dScheduled, { action: 'ops_review', assessmentNote: 'نحو 200 كجم مستندات في صناديق مغلقة', pickupMethod: 'سيارة نقل صغيرة' });
  await dStep(asOps, dScheduled, { action: 'ops_schedule', scheduledAt: at(5, 13) });
  const dDone = await destruction(school, 'مكة المكرمة', 2, 300, -10);
  await dStep(asOps, dDone, { action: 'ops_schedule', scheduledAt: at(-10, 9) });
  await dStep(asOps, dDone, { action: 'ops_complete', receipt: { receivedAt: day(-10), lines: [{ materialCode: 'paper', weightKg: 285 }], photoAttachmentIds: [], notes: undefined } });

  return { entities: 4, initiatives: 10, destruction: 3 };
}

/**
 * SU2 samples [SUS §6.2, §10]: a direct delivery from an entity through the weights form, one corrected receipt, a
 * certificate, and initiative revenue in its two states (approved; awaiting the Finance manager). **No impact factor
 * and no KPI target is seeded** — both wait for the owner's figures (DECISIONS §26 Q3, Q4).
 */
async function seedSu2(): Promise<number> {
  if (await SusCertificate.countDocuments()) return 0;
  const done = await SusInitiative.find({ deletedAt: null, state: 'done' }).sort({ createdAt: 1 }).limit(3);
  const [sus, ops] = await Promise.all([Department.findOne({ code: 'sustainability' }), Department.findOne({ code: 'ops' })]);
  if (done.length < 2 || !sus || !ops) return 0;
  const reqOf = async (u: InstanceType<typeof User>): Promise<AuthedRequest> => {
    const deptId = u.departmentId ? String(u.departmentId) : undefined;
    return { auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never }, authz: { resource: 'sustainability.receipts', action: 'view', scope: 'all', departmentIds: [] }, ip: '127.0.0.1', headers: {} } as unknown as AuthedRequest;
  };
  const managerOf = async (dept: InstanceType<typeof Department>) => (await User.find({ departmentId: dept._id, status: 'active', deletedAt: null })).find((u) => (u.roles as RoleAssignment[]).some((r) => r.role === 'department_manager'));
  const [susManager, opsManager, financeStaff, financeManager] = await Promise.all([managerOf(sus), managerOf(ops), User.findOne({ 'roles.role': 'finance_staff', status: 'active' }), User.findOne({ 'roles.role': 'finance_manager', status: 'active' })]);
  if (!susManager || !opsManager) return 0;
  const asOps = await reqOf(opsManager);
  const today = riyadhDate(new Date());
  const entity = await SusEntity.findOne({ deletedAt: null }).sort({ createdAt: 1 });
  if (entity) await createReceipt(asOps, { sourceType: 'entity', entityId: String(entity._id), receivedAt: today, lines: [{ materialCode: 'clothes', weightKg: 95 }], photoAttachmentIds: [], notes: 'تسليم مباشر من الجهة إلى المستودع' });
  const wrong = await WeightReceipt.findOne({ sourceType: 'initiative', sourceId: done[1]._id, supersededById: null });
  if (wrong) await correctReceipt(asOps, String(wrong._id), { receivedAt: wrong.receivedOn, lines: wrong.lines.map((l, i) => ({ materialCode: l.materialCode, weightKg: i === 0 ? l.weightKg - 10 : l.weightKg })), reason: 'خطأ في قراءة الميزان عند التسجيل' });
  await issueCertificate(await reqOf(susManager), String(done[0]._id));
  let n = 3;
  if (financeStaff && financeManager) {
    const asStaff = await reqOf(financeStaff);
    const approved = await enterRevenue(asStaff, String(done[0]._id), { amountHalalas: 360_00, basis: 'بيع الملابس المستلمة وفق قائمة الأسعار المعتمدة (بيانات تجريبية)' });
    await decideRevenue(await reqOf(financeManager), approved._id, { decision: 'approve' });
    await enterRevenue(asStaff, String(done[1]._id), { amountHalalas: 245_00, basis: 'بيع الورق المستلم (بيانات تجريبية)' });
    n += 2;
  }
  return n;
}

/**
 * SU3 samples [SUS §2.2]: partnerships in every state (one with a review due, one waiting for the executive's approval
 * of its MoU), grants along their route (one accepted with its award letter), and a lead Customer Service referred to
 * the department. Invented names and amounts only.
 */
async function seedSu3(): Promise<number> {
  if (await SusPartnership.countDocuments()) return 0;
  const [sus, cs] = await Promise.all([Department.findOne({ code: 'sustainability' }), Department.findOne({ code: 'cs' })]);
  const entities = await SusEntity.find({ deletedAt: null }).sort({ createdAt: 1 }).limit(4);
  if (!sus || entities.length < 4) return 0;
  const members = await User.find({ departmentId: sus._id, status: 'active', deletedAt: null }).sort({ createdAt: 1 });
  const manager = members.find((u) => (u.roles as RoleAssignment[]).some((r) => r.role === 'department_manager'));
  const staff = members.find((u) => u !== manager);
  const executive = await User.findOne({ 'roles.role': 'executive', status: 'active' });
  if (!manager || !staff || !executive) return 0;
  const reqOf = async (u: InstanceType<typeof User>): Promise<AuthedRequest> => {
    const deptId = u.departmentId ? String(u.departmentId) : undefined;
    return { auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never }, authz: { resource: 'sustainability.partnerships', action: 'view', scope: 'all', departmentIds: [] }, ip: '127.0.0.1', headers: {} } as unknown as AuthedRequest;
  };
  const [asManager, asStaff, asExecutive] = await Promise.all([reqOf(manager), reqOf(staff), reqOf(executive)]);
  let n = 0;
  const file = async (u: InstanceType<typeof User>, name: string) =>
    String((await Attachment.create({ key: `seed/sustainability-doc-${Date.now()}-${++n}.pdf`, originalName: `${name}.pdf`, mimeType: 'application/pdf', size: 2048, status: 'uploaded', uploadedBy: u._id, uploadedAt: new Date() }))._id);
  const day = (offset: number) => riyadhDate(new Date(Date.now() + offset * 86_400_000));
  const [charity, school, agency, company] = entities.map((e) => String(e._id));
  const make = async (entityId: string, titleAr: string, owner: InstanceType<typeof User>) => (await createPartnership(asManager, { entityId, titleAr, ownerUserId: String(owner._id), attachmentIds: [] }))._id;
  const study = (id: string) => saveFeasibility(asStaff, id, { summary: 'نقاط تجميع في مرافق الجهة وحملات توعوية مشتركة (بيانات تجريبية).', addedValue: 'زيادة الكميات المستلمة وتوسيع الوصول المجتمعي.', attachmentIds: [] });
  const sign = async (id: string, kind: 'mou' | 'agreement', title: string, start: number, end: number, as = asStaff) => {
    const a = await createAgreement(as, id, { kind, title, fileAttachmentId: await file(as.auth.user as InstanceType<typeof User>, title), endDate: day(end) });
    await agreementAction(asManager, a._id, { action: 'submit' });
    await agreementAction(asExecutive, a._id, { action: 'approve' });
    await agreementAction(as, a._id, { action: 'sign', signedAttachmentId: await file(as.auth.user as InstanceType<typeof User>, `${title} — موقعة`), startDate: day(start) });
  };

  await make(company, 'شراكة مع قطاع التجزئة (محتملة)', staff); // محتملة
  await study(await make(school, 'برنامج المدارس الخضراء', staff)); // قيد الدراسة
  const waiting = await make(agency, 'تعاون في إدارة النفايات الورقية', staff);
  await study(waiting);
  const mou = await createAgreement(asStaff, waiting, { kind: 'mou', title: 'مذكرة تفاهم لإعادة تدوير الورق', fileAttachmentId: await file(staff, 'مذكرة تفاهم'), endDate: day(365) });
  await agreementAction(asManager, mou._id, { action: 'submit' }); // بانتظار الاعتماد — for the executive's queue
  const active = await make(charity, 'شراكة جمع الملابس', staff);
  await study(active);
  await sign(active, 'agreement', 'اتفاقية تعاون لجمع الملابس', -200, 165); // فعالة منذ 200 يوم → التقييم مستحق
  const reviewed = await make(school, 'شراكة التوعية البيئية', manager);
  await sign(reviewed, 'mou', 'مذكرة تفاهم للتوعية', -400, 330, asManager);
  await addReview(asManager, reviewed, { periodFrom: day(-400), periodTo: day(-1), summary: 'نُفذت الفعاليات المتفق عليها (بيانات تجريبية).', achievements: 'ثلاث فعاليات توعوية', obstacles: 'تأخر بعض التصاريح', recommendation: 'استمرار', attachmentIds: [] });
  const paused = await make(company, 'شراكة متوقفة مؤقتاً', staff);
  await setPartnershipState(asManager, paused, { state: 'active', note: 'تعاون قائم دون اتفاقية مكتوبة', startDate: day(-90) });
  await setPartnershipState(asStaff, paused, { state: 'paused', note: 'بطلب الجهة حتى إشعار آخر' });

  // Grants: opportunity (deadline in five days), submitted, accepted with its award letter, rejected.
  const grant = async (programName: string, deadline: number | undefined, requestedHalalas: number) =>
    (await createGrant(asStaff, { funderEntityId: agency, programName, deadline: deadline === undefined ? undefined : day(deadline), ownerUserId: String(staff._id), requestedHalalas, attachmentIds: [] }))._id;
  await grant('برنامج دعم تجريبي ١', 5, 250_000_00);
  const submitted = await grant('برنامج دعم تجريبي ٢', 20, 400_000_00);
  await setGrantState(asStaff, submitted, { state: 'submitted', applicationReference: 'REF-DEMO-2' });
  const accepted = await grant('منحة تجريبية ٣', undefined, 300_000_00);
  await setGrantState(asStaff, accepted, { state: 'submitted', applicationReference: 'REF-DEMO-3' });
  await setGrantState(asStaff, accepted, { state: 'accepted', awardedHalalas: 180_000_00, awardDocumentId: await file(staff, 'خطاب منحة تجريبي') });
  const rejected = await grant('منحة تجريبية ٤', undefined, 100_000_00);
  await setGrantState(asStaff, rejected, { state: 'submitted' });
  await setGrantState(asStaff, rejected, { state: 'rejected', note: 'لم تُستوفَ شروط البرنامج (تجريبي)' });

  // A lead Customer Service referred to the department [CS §6.8].
  const agent = cs ? await User.findOne({ departmentId: cs._id, status: 'active', deletedAt: null }) : null;
  if (agent) await createLead(await reqOf(agent), { customerName: 'جهة مهتمة تجريبية ٥', contactName: 'مسؤول تجريبي ٥', phone: '0500000005', interest: 'مبادرة لجمع الملابس في مقر الجهة', channel: 'الهاتف الموحد', targetDepartment: 'sustainability', attachmentIds: [] });
  return 6;
}

/**
 * SU4 samples [SUS §12, §5.5]: volunteering opportunities in every state (counts only — no volunteer data) and the two
 * plan files. **No awareness figure and no target is seeded**: the manager enters them from the approved plan.
 * NUM2 [POL-ADM-001; DECISIONS §47]: last month's «التقرير الشهري» issued by the manager through «إصدار نهائي», so it
 * carries its code `RPT-MON-…`; the agreements approved in SU3 and the certificate of SU2 took theirs through their own
 * services, and the MoU still awaiting the executive has none.
 */
async function seedSu4(): Promise<number> {
  if (await SusVolunteering.countDocuments()) return 0;
  const [sus, marketing, ops] = await Promise.all(['sustainability', 'marketing', 'ops'].map((code) => Department.findOne({ code })));
  if (!sus) return 0;
  const members = await User.find({ departmentId: sus._id, status: 'active', deletedAt: null }).sort({ createdAt: 1 });
  const manager = members.find((u) => (u.roles as RoleAssignment[]).some((r) => r.role === 'department_manager'));
  const staff = members.find((u) => u !== manager);
  if (!manager || !staff) return 0;
  const reqOf = async (u: InstanceType<typeof User>): Promise<AuthedRequest> => {
    const deptId = u.departmentId ? String(u.departmentId) : undefined;
    return { auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never }, authz: { resource: 'sustainability.volunteering', action: 'view', scope: 'all', departmentIds: [] }, ip: '127.0.0.1', headers: {} } as unknown as AuthedRequest;
  };
  const [asManager, asStaff] = await Promise.all([reqOf(manager), reqOf(staff)]);
  const day = (offset: number) => riyadhDate(new Date(Date.now() + offset * 86_400_000));
  const linked = [marketing, ops].filter(Boolean).map((d) => String(d!._id));
  const make = async (nameAr: string, start: number, days: number, targetVolunteers: number, region: string, departmentIds: string[] = []) =>
    (await createVolunteering(asStaff, { nameAr, idea: 'مشاركة المتطوعين في فرز المواد وتوعية الزوار (بيانات تجريبية).', description: undefined, platform: 'المنصة الوطنية للعمل التطوعي', platformReference: `DEMO-${Math.abs(start)}`, platformUrl: undefined, startDate: day(start), endDate: day(start + days - 1), targetVolunteers, departmentIds, expectedResult: 'فرز المواد المستلمة وتوعية المشاركين', region, notes: undefined, attachmentIds: [] }))._id;
  await make('يوم تطوعي لفرز الملابس — قادم', 20, 1, 25, 'الرياض', linked); // مخططة
  const published = await make('حملة توعية في المدارس', 10, 3, 40, 'مكة المكرمة', linked.slice(0, 1));
  await setVolunteeringState(asStaff, published, { state: 'published' });
  await updateVolunteering(asStaff, published, { registeredVolunteers: 31 });
  const running = await make('أسبوع التدوير التطوعي', -1, 5, 30, 'المنطقة الشرقية', linked);
  await setVolunteeringState(asStaff, running, { state: 'in_progress' });
  await updateVolunteering(asStaff, running, { registeredVolunteers: 28 });
  const done = await make('يوم تطوعي لفرز الملابس', -40, 1, 20, 'الرياض', linked);
  await setVolunteeringState(asStaff, done, { state: 'in_progress' });
  await updateVolunteering(asStaff, done, { registeredVolunteers: 24, actualParticipants: 18, actualResult: 'فُرز نحو 1.5 طن من الملابس (بيانات تجريبية).', beneficiaries: 120 });
  await setVolunteeringState(asStaff, done, { state: 'completed' });
  const cancelled = await make('فرصة ملغاة', 5, 1, 15, 'القصيم');
  await setVolunteeringState(asManager, cancelled, { state: 'cancelled', note: 'اعتذار الجهة المستضيفة' });

  const year = Number(day(0).slice(0, 4));
  const file = async (name: string) => String((await Attachment.create({ key: `seed/sustainability-plan-${Date.now()}-${name}.pdf`, originalName: `${name}.pdf`, mimeType: 'application/pdf', size: 2048, status: 'uploaded', uploadedBy: manager._id, uploadedAt: new Date() }))._id);
  await uploadPlan(asManager, { kind: 'operating', title: `الخطة التشغيلية ${year} (ملف تجريبي)`, fromYear: year, toYear: year, fileAttachmentId: await file('operating') });
  await uploadPlan(asManager, { kind: 'strategic', title: 'الخطة الاستراتيجية (ملف تجريبي)', fromYear: year, toYear: year + 4, fileAttachmentId: await file('strategic') });
  const [y, m] = riyadhPeriod().split('-').map(Number);
  await issueReport(asManager, { kind: 'monthly', period: m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` });
  return 8;
}
