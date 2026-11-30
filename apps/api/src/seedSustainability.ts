import type { RoleAssignment, SusRequestActionInput } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { Attachment } from './core/files/model';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import { riyadhDate } from './core/dates/businessDays';
import type { AuthedRequest } from './core/http/context';
import { SusCertificate, SusEntity, SusInitiative, SusReceipt } from './modules/sustainability/model';
import { correctReceipt, createReceipt } from './modules/sustainability/weights.service';
import { decideRevenue, enterRevenue, issueCertificate } from './modules/sustainability/outcomes.service';
import { createEntity } from './modules/sustainability/service';
import { createDestruction, createInitiative, requestAction, requestContainer } from './modules/sustainability/requests.service';

/**
 * Sample Sustainability data for local testing [SUS §5, §6, §9]: four entities on the party master, an initiative in
 * every state (with weights on the finished ones and a container request sent to Sales) and free destruction requests
 * along their route. Idempotent; everything goes through the module's services, so the sample obeys the same rules as
 * real data. **Every name is invented** (public repository rule): no real partner, donor or government entity.
 * People come from seedHr: the manager and a member of «التنمية المستدامة والشراكات», the manager and a member of «التشغيل».
 */
export async function seedSustainability(): Promise<{ entities: number; initiatives: number; destruction: number; su2: number }> {
  const base = await seedSu1();
  return { ...base, su2: await seedSu2() };
}

async function seedSu1(): Promise<{ entities: number; initiatives: number; destruction: number }> {
  const none = { entities: 0, initiatives: 0, destruction: 0 };
  if (await SusEntity.countDocuments()) return none;
  const [sus, ops] = await Promise.all([Department.findOne({ code: 'sustainability' }), Department.findOne({ code: 'ops' })]);
  if (!sus || !ops) return none;
  const people = async (dept: InstanceType<typeof Department>) => {
    const users = await User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).sort({ createdAt: 1 });
    const isManager = (u: InstanceType<typeof User>) => String(dept.managerUserId ?? '') === String(u._id) || (u.roles as RoleAssignment[]).some((r) => r.role === 'department_manager');
    return { manager: users.find(isManager), staff: users.find((u) => !isManager(u)) };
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
  const wrong = await SusReceipt.findOne({ sourceType: 'initiative', sourceId: done[1]._id, supersededById: null });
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
