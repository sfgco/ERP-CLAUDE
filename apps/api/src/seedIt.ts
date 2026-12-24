import type { CreateCsConversationInput, RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import type { AuthedRequest } from './core/http/context';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import { Customer } from './modules/crm/model';
import { CsTransfer } from './modules/cs/model';
import { createConversation } from './modules/cs/conversations.service';
import { assignTransfer, createTransfer, transferAction } from './modules/cs/transfers.service';
import { Offboarding } from './modules/hr/offboarding.model';
import { ItCase } from './modules/it/model';
import { updateSupport } from './modules/it/service';
import { Attachment } from './core/files/model';
import { Branch, Site } from './core/org/model';
import { Party } from './core/parties/model';
import { createParty } from './core/parties/finance.service';
import { Employee } from './modules/hr/model';
import { ItAsset } from './modules/it/assets.model';
import { addMaintenance, createAsset, createSubscription, moveAsset, registerFromReceipt } from './modules/it/assets.service';
import { createRequest, requestAction } from './modules/procurement/requests.service';
import { itCaseUpdateSchema, itContractInputSchema, itContractRatingSchema, itContractRenewSchema, itOutageEndSchema, itOutageInputSchema, itOutageNoteSchema, itSystemInputSchema, itSystemReleaseSchema } from '@eayni/shared';
import { ItContract, ItSystem } from './modules/it/infra.model';
import { addRelease, createContract, createOutage, createSystem, endOutage, markContract, noteOutage, rateContract, renewContract } from './modules/it/infra.service';
import { Ticket } from './modules/tickets/model';
import { actOnCase } from './modules/procurement/cases.service';
import { createTaskSchema, itDeliverableDecisionSchema, itProjectInputSchema, itProjectItemInputSchema, itProjectTestSchema } from '@eayni/shared';
import { ItProject } from './modules/it/projects.model';
import * as projects from './modules/it/projects.service';
import { changeStatus, createTask } from './core/tasks/service';
import { addQuote, recommend } from './modules/procurement/quotes.service';
import { itAccessReviewInputSchema, itBackupInputSchema, itSecurityActionSchema, itSecurityItemInputSchema } from '@eayni/shared';
import { ItSecurityItem } from './modules/it/security.model';
import { actOnSecurityItem, addAccessReview, addBackup, createSecurityItem } from './modules/it/security.service';
import { actOnCase as finActOnCase } from './modules/finance/cases.service';
import { issueOrder, recordReceipt } from './modules/procurement/orders.service';

/**
 * IT sample data [IT §7.1; DECISIONS §32]. Every name, customer and reason here is invented — the repository is public
 * and carries no real account, system or access detail.
 *
 * What it adds to what the other seeds already left in IT's inbox (the employees' IT tickets of `seedTickets` in every
 * state, and the approved end of service of `seedH3b` waiting for its accounts to be closed): two Customer Service
 * transfers to «التقنية» — one «جديد», one taken and started by IT staff — and the closing checklist begun on the end
 * of service. No target time is seeded: those are the owner's (Q3).
 */
async function reqOf(u: InstanceType<typeof User>, resource = 'cs.conversations', scopeAll = false): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, resource, 'view', String(u._id));
  return {
    auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
    authz: { resource, action: 'view', scope: scopeAll ? 'all' : (eff?.scope ?? 'own'), departmentIds: eff?.departmentIds ?? [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}
const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });

export async function seedIt(): Promise<Record<string, number>> {
  const it1 = await seedItIt1();
  const it2 = await seedItIt2();
  const it3 = await seedItIt3();
  const it4 = await seedItIt4();
  const it5 = await seedItIt5();
  return { ...it1, ...it2, ...it3, ...it4, ...it5 };
}

async function seedItIt1(): Promise<Record<string, number>> {
  const out = { itTransfers: 0, itCases: 0 };
  const [arwa, mohammed, turki] = await Promise.all(['arwa', 'mohammed', 'turki'].map(byEmail));
  if (!arwa || !mohammed || !turki) return out;
  if (!(await CsTransfer.exists({ toDepartmentCode: 'it' }))) {
    const asAgent = await reqOf(arwa);
    const customers = await Customer.find({ deletedAt: null }).sort({ createdAt: 1 }).limit(2).lean();
    if (customers.length) {
      const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
      const open = (input: Partial<CreateCsConversationInput> & Pick<CreateCsConversationInput, 'channel' | 'type' | 'subject' | 'details'>) =>
        createConversation(asAgent, { priority: 'medium', attachmentIds: [], customerId: String(customers[0]._id), ...input } as CreateCsConversationInput);
      // «جديد» — the app's login code does not arrive.
      const c1 = await open({ channel: 'whatsapp', type: 'complaint', subject: 'رمز التحقق لا يصل', details: 'يحاول العميل الدخول إلى التطبيق ولا يصله رمز التحقق.', priority: 'high' });
      await createTransfer(asAgent, c1._id, { toDepartment: 'it', topic: 'تسجيل الدخول والأعطال', priority: 'high', description: 'رمز التحقق لا يصل إلى جوال العميل عند تسجيل الدخول إلى التطبيق.', targetDate: day(1), attachmentIds: [] });
      // «قيد المعالجة» — taken and started by turki.
      const c2 = await open({ customerId: String(customers[customers.length - 1]._id), channel: 'email', type: 'inquiry', subject: 'دمج حسابين للعميل', details: 'لدى العميل حسابان في التطبيق برقمين مختلفين.' });
      const t2 = await createTransfer(asAgent, c2._id, { toDepartment: 'it', topic: 'الحسابات', priority: 'medium', description: 'يطلب العميل دمج حسابيه في التطبيق في حساب واحد.', attachmentIds: [] });
      const asTurki = await reqOf(turki);
      await assignTransfer(asTurki, String(t2._id), String(turki._id));
      await transferAction(asTurki, String(t2._id), { action: 'start' });
      out.itTransfers = 2;
    }
  }
  // The closing checklist begun on the approved end of service: e-mail and the system account closed.
  const eos = await Offboarding.findOne({ deletedAt: null, state: 'approved', 'it.requestedAt': { $ne: null }, 'steps.it_closure.done': { $ne: true } }).lean();
  if (eos && !(await ItCase.exists({ sourceType: 'offboarding', sourceId: eos._id }))) {
    await updateSupport(await reqOf(mohammed, 'it.support'), 'offboarding', String(eos._id), {
      checklist: [
        { code: 'email', done: true, note: 'حُوِّل البريد إلى المدير المباشر' },
        { code: 'system_account', done: true },
      ],
      notes: 'بانتظار آخر يوم عمل لإغلاق الشبكة والطابعات',
    });
    out.itCases = 1;
  }
  return out;
}

const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

/**
 * it2 [IT §7.3, closing note; DECISIONS §32 Q11–Q16, Q21]: a register of invented devices in every state — handed over
 * through HR's custody (one to the employee whose service is ending, so his IT step shows it), one needing maintenance,
 * one damaged, one retired — a maintenance log, a subscription spread over three laptops, and an IT laptop order received
 * through Procurement's own steps with one unit still waiting in «أجهزة مستلمة بانتظار التسجيل». Warranty, preventive
 * and renewal days stay empty (Q16): nothing alerts.
 */
async function seedItIt2(): Promise<Record<string, number>> {
  const out = { itAssets: 0, itSubscriptions: 0, itOrders: 0 };
  if (await ItAsset.exists({})) return out;
  const [faisal, mohammed, turki, omar, khalid, fahad, nasser, talal, abdulaziz, shahad] = await Promise.all(
    ['faisal', 'mohammed', 'turki', 'omar', 'khalid', 'fahad', 'nasser', 'talal', 'abdulaziz', 'shahad'].map(byEmail),
  );
  if (!faisal || !mohammed || !turki) return out;
  const [asFaisal, asMohammed, asTurki] = await Promise.all([reqOf(faisal, 'it.assets', true), reqOf(mohammed, 'it.assets', true), reqOf(turki, 'it.assets', true)]);
  const branches = await Branch.find({ deletedAt: null }).sort({ createdAt: 1 }).limit(2).lean();
  const sites = branches.length ? await Site.find({ branchId: branches[0]._id, deletedAt: null }).limit(1).lean() : [];
  const at = (i: number) => (branches[i] ? { branchId: String(branches[i]._id), ...(i === 0 && sites[0] ? { siteId: String(sites[0]._id) } : {}) } : null);
  const empOf = async (u: InstanceType<typeof User> | null) => (u ? ((await Employee.findOne({ userId: u._id }).select('_id').lean())?._id ?? null) : null);
  const add = async (as: AuthedRequest, input: Parameters<typeof createAsset>[1]) => (await createAsset(as, input))._id;
  const L = (serial: string, extra: Partial<Parameters<typeof createAsset>[1]> = {}) =>
    ({ typeCode: 'laptop', brand: 'شركة مصنعة تجريبية', model: 'لابتوب 14 بوصة', serialNumber: serial, receivedAt: day(-400), warrantyStart: day(-400), warrantyEnd: day(330), location: at(0), attachmentIds: [], ...extra }) as Parameters<typeof createAsset>[1];

  const laptops = [await add(asMohammed, L('DEMO-LT-0001')), await add(asMohammed, L('DEMO-LT-0002')), await add(asMohammed, L('DEMO-LT-0003', { warrantyEnd: day(-20) }))];
  const desktop = await add(asTurki, { typeCode: 'computer', brand: 'شركة مصنعة تجريبية', model: 'جهاز مكتبي', serialNumber: 'DEMO-PC-0001', receivedAt: day(-700), location: at(0), attachmentIds: [] });
  const printer = await add(asTurki, { typeCode: 'printer', brand: 'شركة طابعات تجريبية', model: 'ليزر ملونة', serialNumber: 'DEMO-PR-0001', receivedAt: day(-500), location: at(0), attachmentIds: [] });
  const screen = await add(asTurki, { typeCode: 'screen', model: 'شاشة 24 بوصة', serialNumber: 'DEMO-SC-0001', receivedAt: day(-500), attachmentIds: [] });
  await add(asTurki, { typeCode: 'router', brand: 'شركة شبكات تجريبية', model: 'راوتر الفرع', serialNumber: 'DEMO-RT-0001', receivedAt: day(-800), location: at(0), attachmentIds: [] });
  await add(asTurki, { typeCode: 'wifi', model: 'نقطة اتصال سقفية', serialNumber: 'DEMO-AP-0001', receivedAt: day(-800), location: at(1) ?? at(0), attachmentIds: [] });
  // An old device imported with the tag it already carries, its cost typed by the IT manager (Q11, Q15).
  const old = await add(asFaisal, { tag: 'OLD-0007', typeCode: 'computer', model: 'جهاز مكتبي قديم', serialNumber: 'DEMO-PC-0099', receivedAt: day(-2200), costHalalas: 2_100_00, attachmentIds: [] });

  // Hand-overs through HR's custody (Q14): the ordinary employee, a department manager, and the employee leaving.
  const [omarEmp, khalidEmp, fahadEmp] = await Promise.all([empOf(omar), empOf(khalid), empOf(fahad)]);
  if (omarEmp) await moveAsset(asMohammed, laptops[0], { kind: 'assign', employeeId: String(omarEmp), note: 'للعمل الميداني' });
  if (khalidEmp) await moveAsset(asTurki, desktop, { kind: 'assign', employeeId: String(khalidEmp) });
  if (fahadEmp) await moveAsset(asTurki, laptops[1], { kind: 'assign', employeeId: String(fahadEmp) });
  // States and the maintenance log.
  await moveAsset(asTurki, printer, { kind: 'status', status: 'needs_maintenance', reason: 'تسحب الورق مائلاً' });
  await addMaintenance(asTurki, printer, { kind: 'corrective', day: day(-3), description: 'تنظيف بكرات سحب الورق', byUserId: String(turki._id), outcome: 'تحسن جزئي — بانتظار قطعة', attachmentIds: [] } as never);
  await addMaintenance(asMohammed, desktop, { kind: 'preventive', day: day(-60), description: 'تنظيف داخلي وتحديث النظام', byUserId: String(mohammed._id), attachmentIds: [] } as never);
  await moveAsset(asTurki, screen, { kind: 'status', status: 'damaged', reason: 'كسر في الشاشة أثناء النقل' });
  await moveAsset(asFaisal, old, { kind: 'retire', reason: 'انتهى عمره التشغيلي ولا تتوفر قطع غيار' });
  out.itAssets = await ItAsset.countDocuments();

  // A subscription on the three laptops, split equally (Q21).
  await createSubscription(asMohammed, { nameAr: 'ترخيص حزمة البرامج المكتبية (تجريبي)', kind: 'ترخيص برنامج', period: 'yearly', costHalalas: 1_350_00, startDate: day(-200), renewalDate: day(165), assetIds: laptops, split: 'equal', perDevice: [], notes: 'قيمة تجريبية' });
  out.itSubscriptions = 1;

  // Three laptops bought through Procurement's own steps, received; two registered, one left in the queue (Q13).
  if (nasser && abdulaziz && shahad) {
    try {
      const buyer = talal ?? nasser;
      const [asF, asBuyer, asNasser, asAziz, asShahad] = await Promise.all([reqOf(faisal, 'procurement.requests', true), reqOf(buyer, 'procurement.requests', true), reqOf(nasser, 'procurement.requests', true), reqOf(abdulaziz, 'procurement.requests', true), reqOf(shahad, 'parties', true)]);
      const crNumber = '1010000877';
      const partyId =
        String((await Party.findOne({ crNumber }).select('_id').lean())?._id ?? '') ||
        String(((await createParty(asShahad, { legalNameAr: 'شركة الحلول التقنية التجريبية', roles: ['supplier'], crNumber, nationalAddress: 'عنوان تجريبي — الرياض', confirmSameName: true })) as { _id: string })._id);
      let n = 0;
      const file = async (name: string) =>
        String((await Attachment.create({ key: `seed/it-${Date.now()}-${++n}.pdf`, originalName: name, mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: buyer._id, uploadedAt: new Date() }))._id);
      const id = (await createRequest(asF, { typeCode: 'devices', items: [{ description: 'لابتوب للموظفين الجدد', quantity: 3, unit: 'جهاز', specifications: 'ذاكرة 16 جيجا، قرص 512' }], neededBy: day(10), priority: 'medium' } as never))._id;
      await requestAction(asF, id, { action: 'send' } as never);
      await actOnCase(asBuyer, 'prc_request', id, { action: 'take', values: {} } as never);
      const net = 11_400_00;
      const tab = await addQuote(asBuyer, 'prc_request', id, { supplier: { partyId }, netHalalas: net, vatRateBp: 1500, vatHalalas: Math.round(net * 0.15), totalHalalas: net + Math.round(net * 0.15), deliveryDays: 7, validUntil: day(30), attachmentId: await file('عرض-سعر.pdf') } as never);
      const quoteId = tab.quotes[tab.quotes.length - 1]._id;
      await recommend(asBuyer, 'prc_request', id, { quoteId, reason: 'العرض المطابق للمواصفات' } as never);
      await actOnCase(asNasser, 'prc_request', id, { action: 'send_to_finance', values: {} } as never);
      await finActOnCase(asAziz, 'prc_request', id, { action: 'finance_approve', values: { quoteId } } as never);
      const o = await issueOrder(asNasser, 'prc_request', id, { lines: [{ description: 'لابتوب للموظفين الجدد', quantity: 3, unit: 'جهاز', unitPriceHalalas: 3_800_00 }], vatRatePercent: 15, expectedDeliveryDate: day(5), deliveryPlace: 'مكتب التقنية — المقر (تجريبي)', paymentTerms: 'خلال 30 يوماً من الاستلام' } as never);
      await recordReceipt(asBuyer, String(o._id), { receivedAt: day(-1), lines: [{ lineId: String(o.lines[0]._id), received: 3, rejected: 0 }], documentAttachmentIds: [await file('محضر-استلام.pdf')] } as never);
      await registerFromReceipt(asMohammed, { orderId: String(o._id), lineId: String(o.lines[0]._id), typeCode: 'laptop', brand: 'شركة مصنعة تجريبية', model: 'لابتوب 14 بوصة', location: at(0), warrantyEnd: day(729), serialNumbers: ['DEMO-LT-0101', 'DEMO-LT-0102'] });
      out.itOrders = 1;
      out.itAssets = await ItAsset.countDocuments();
    } catch (e) {
      // The sample order needs Procurement's seeded people; without them the register's own samples stand.
      console.warn('seedIt: the sample IT order was skipped —', (e as Error).message);
    }
  }
  return out;
}

/**
 * it3 [IT §7.4, §7.5, §7.6; DECISIONS §32 Q17–Q20, Q22–Q24]: invented vendors on the party master and their contracts in
 * every state — an internet line and a hosting contract running and rated, a maintenance contract expired and renewed
 * (the old one kept as it was), a development contract the IT manager marked for renewal with his reason — the systems
 * with their owner, contract and updates, one outage ended with its cause and the vendor's answer, and one still open
 * on the customer app with an IT ticket linked to it. Contract values are agreements, not spending (golden rule 5);
 * the renewal alert days stay empty (Q20): nothing is flagged by days. No access detail or account is recorded.
 * NUM2 [POL-ADM-001; DECISIONS §47 «NUM2: التقنية»]: every contract goes through `createContract` / `renewContract`, so
 * each takes its official code at its recording, in its service's default classification (the internet line, hosting
 * and development `CTR-SUP`; the printers' maintenance and its renewal `CTR-MNT`); the old maintenance contract keeps its
 * code «معتمد». No code is written here by hand.
 */
async function seedItIt3(): Promise<Record<string, number>> {
  const out = { itContracts: 0, itContractCodes: 0, itSystems: 0, itOutages: 0 };
  if (await ItContract.exists({})) return out;
  const [faisal, mohammed, turki, shahad] = await Promise.all(['faisal', 'mohammed', 'turki', 'shahad'].map(byEmail));
  if (!faisal || !mohammed || !turki) return out;
  const [asFaisal, asMohammed, asTurki] = await Promise.all([reqOf(faisal, 'it.contracts', true), reqOf(mohammed, 'it.systems', true), reqOf(turki, 'it.systems', true)]);
  const branches = await Branch.find({ deletedAt: null }).sort({ createdAt: 1 }).limit(2).lean();
  const sites = branches.length ? await Site.find({ branchId: branches[0]._id, deletedAt: null }).limit(1).lean() : [];
  const loc = (i: number, site = false) => (branches[i] ? [{ branchId: String(branches[i]._id), siteId: site && i === 0 && sites[0] ? String(sites[0]._id) : null }] : []);

  // Vendors are suppliers of the one party master (PRC §3; Q17) — added by Finance, as a «طلب إضافة مورد» would.
  const vendor = async (legalNameAr: string, crNumber: string) => {
    const found = await Party.findOne({ crNumber }).select('_id').lean();
    if (found) return String(found._id);
    if (!shahad) return String((await Party.create({ legalNameAr, normalizedName: legalNameAr, roles: ['supplier'], crNumber }))._id);
    const made = (await createParty(await reqOf(shahad, 'parties', true), { legalNameAr, roles: ['supplier'], crNumber, nationalAddress: 'عنوان تجريبي — الرياض', confirmSameName: true })) as { _id: string };
    return String(made._id);
  };
  const [netCo, hostCo, fixCo, devCo] = [
    await vendor('شركة اتصالات تجريبية للإنترنت', '1010000881'),
    await vendor('مزود استضافة سحابية تجريبي', '1010000882'),
    await vendor('مؤسسة صيانة الطابعات التجريبية', '1010000883'),
    await vendor('شركة تطوير برمجيات تجريبية', '1010000884'),
  ];
  const contract = async (input: Record<string, unknown>) => (await createContract(asFaisal, itContractInputSchema.parse({ contact: { name: 'مسؤول حساب تجريبي', jobTitle: 'مدير حساب' }, attachmentIds: [], ...input }))) as { _id: string };
  const internet = await contract({ partyId: netCo, serviceCode: 'internet', titleAr: 'خط إنترنت الفرع الرئيسي (تجريبي)', valueHalalas: 18_000_00, startDate: day(-160), endDate: day(205), responseTimeText: 'خلال أربع ساعات', responseHours: 4, locations: loc(0) });
  const hosting = await contract({ partyId: hostCo, serviceCode: 'hosting', titleAr: 'استضافة الموقع الإلكتروني والتطبيق (تجريبي)', valueHalalas: 24_000_00, startDate: day(-90), endDate: day(275), responseTimeText: 'خلال ساعتين للأعطال الحرجة', responseHours: 2 });
  const oldFix = await contract({ partyId: fixCo, serviceCode: 'maintenance', titleAr: 'صيانة الطابعات والأجهزة المكتبية (تجريبي)', valueHalalas: 6_000_00, startDate: day(-375), endDate: day(-10), responseTimeText: 'يوم عمل واحد', responseHours: 24, locations: loc(0) });
  await renewContract(asFaisal, oldFix._id, itContractRenewSchema.parse({ startDate: day(-9), endDate: day(356), valueHalalas: 6_600_00, responseTimeText: 'يوم عمل واحد', attachmentIds: [], notes: 'تجديد بزيادة تجريبية' }));
  const dev = await contract({ partyId: devCo, serviceCode: 'development', titleAr: 'تطوير وصيانة تطبيق العملاء (تجريبي)', valueHalalas: 60_000_00, startDate: day(-200), endDate: day(165) });
  await markContract(asFaisal, dev._id, { needsRenewal: true, reason: 'نراجع نطاق العمل قبل التجديد ونقارن بعروض أخرى' });
  await rateContract(asFaisal, internet._id, itContractRatingSchema.parse({ quality: 4, commitment: 3, note: 'انقطاعات قليلة واستجابة مقبولة' }));
  await rateContract(asFaisal, hosting._id, itContractRatingSchema.parse({ quality: 5, commitment: 5 }));
  out.itContracts = await ItContract.countDocuments();
  out.itContractCodes = await ItContract.countDocuments({ code: { $exists: true } });

  // Systems with their IT owner and contract (Q22); the internet line sits on the branch card (§7.6).
  const system = async (as: AuthedRequest, input: Record<string, unknown>) => (await createSystem(as, itSystemInputSchema.parse(input))) as { _id: string };
  const line = await system(asTurki, { nameAr: 'خط الإنترنت — الفرع الرئيسي', kindCode: 'internet', ownerUserId: String(turki._id), contractId: internet._id, locations: loc(0) });
  if (branches[1]) await system(asTurki, { nameAr: 'خط الإنترنت — الفرع الثاني', kindCode: 'internet', ownerUserId: String(turki._id), locations: loc(1) });
  const site = await system(asMohammed, { nameAr: 'الموقع الإلكتروني للجمعية', kindCode: 'website', ownerUserId: String(mohammed._id), contractId: hosting._id, hosting: 'استضافة سحابية لدى المورد', version: '3.2', critical: true });
  const app = await system(asMohammed, { nameAr: 'تطبيق العملاء', kindCode: 'app', ownerUserId: String(mohammed._id), contractId: dev._id, hosting: 'استضافة سحابية لدى المورد', version: '1.8.0', critical: true });
  await system(asTurki, { nameAr: 'نظام الميزان في موقع الفرز', kindCode: 'internal', ownerUserId: String(turki._id), locations: loc(0, true), version: '2.0' });
  await addRelease(asMohammed, site._id, itSystemReleaseSchema.parse({ day: day(-30), version: '3.2', description: 'تحديث صفحة الخدمات وإصلاح نموذج التواصل', plannedDowntimeMinutes: 15 }));
  await addRelease(asMohammed, app._id, itSystemReleaseSchema.parse({ day: day(-7), version: '1.8.0', description: 'إصدار يضيف تتبع طلب الجمع' }));
  out.itSystems = 4 + (branches[1] ? 1 : 0);

  // An internet outage last week, ended with its cause and the vendor's answer within the agreed four hours (Q19, Q24).
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const cut = (await createOutage(asTurki, itOutageInputSchema.parse({ kindCode: 'internet', title: 'انقطاع الإنترنت في الفرع الرئيسي', startedAt: ago(150), systemIds: [line._id], location: loc(0)[0] ?? null, details: 'توقف الخط بالكامل' }))) as { _id: string };
  await noteOutage(asTurki, cut._id, itOutageNoteSchema.parse({ note: 'اتصلنا بالمورد وفُتح بلاغ لديه', contractId: internet._id, vendorCalledAt: ago(149.5) }));
  await noteOutage(asTurki, cut._id, itOutageNoteSchema.parse({ note: 'وصل فني المورد', vendorAnsweredAt: ago(147) }));
  await endOutage(asTurki, cut._id, itOutageEndSchema.parse({ endedAt: ago(145), cause: 'قطع في كابل الألياف خارج المبنى', actions: 'استبدل المورد الكابل وأعاد الخدمة' }));
  // The customer app is down now; an IT ticket about it is linked to the outage under its own number.
  const down = (await createOutage(asMohammed, itOutageInputSchema.parse({ kindCode: 'system', title: 'تطبيق العملاء لا يفتح لبعض المستخدمين', startedAt: ago(0.75), systemIds: [app._id], details: 'رسالة خطأ عند تسجيل الدخول' }))) as { _id: string };
  out.itOutages = 2;
  const ticket = await Ticket.findOne({ departmentCode: 'it', state: { $nin: ['closed', 'resolved', 'awaiting_confirmation'] } }).sort({ createdAt: -1 }).select('_id').lean();
  if (ticket) {
    try {
      await updateSupport(await reqOf(mohammed, 'it.support'), 'ticket', String(ticket._id), itCaseUpdateSchema.parse({ outageId: down._id }));
    } catch (e) {
      console.warn('seedIt: linking the sample ticket to the outage was skipped —', (e as Error).message);
    }
  }
  return out;
}

/**
 * it4 — «إدارة المشاريع» [IT §7.2; DECISIONS §32 Q7–Q10]. The spec's own example «تطوير نظام ERP» in progress (tasks in
 * the one store — two done, one late — a blocker, a risk, requirements, a failed test, one deliverable approved by the
 * executive and one waiting for him), a planned network project and a completed one. Budgets are invented information;
 * no spending is typed — Finance's requests linked to a project carry it.
 */
async function seedItIt4(): Promise<Record<string, number>> {
  const out = { itProjects: 0, itProjectTasks: 0 };
  // Resumable: each project is found by its name and only what it lacks is added.
  if (await ItProject.exists({ nameAr: 'نظام حجز قاعات الاجتماعات', state: 'completed' })) return out;
  const [faisal, mohammed, turki, abdullah] = await Promise.all(['faisal', 'mohammed', 'turki', 'abdullah'].map(byEmail));
  if (!faisal || !mohammed || !turki) return out;
  const [asFaisal, asMohammed] = await Promise.all([reqOf(faisal, 'it.projects', true), reqOf(mohammed, 'it.projects', true)]);
  const asExec = abdullah ? await reqOf(abdullah, 'it.projects', true) : null;
  const tasksReq = await reqOf(mohammed, 'tasks', true);
  const make = async (body: Record<string, unknown>) => {
    const found = await ItProject.findOne({ nameAr: body.nameAr as string }).select('_id').lean();
    if (found) return projects.getProject(asFaisal, String(found._id));
    out.itProjects += 1;
    return projects.createProject(asFaisal, itProjectInputSchema.parse(body));
  };
  const task = async (p: { number: string }, title: string, assignee: InstanceType<typeof User>, dueOffset: number, done = false) => {
    const t = await createTask(tasksReq, createTaskSchema.parse({ title, assigneeId: String(assignee._id), dueAt: new Date(Date.now() + dueOffset * 86_400_000).toISOString(), source: { type: 'it_project', id: p.number } }));
    out.itProjectTasks += 1;
    if (done) await changeStatus(tasksReq, t as never, 'done');
    return t;
  };
  const item = (req: AuthedRequest, id: string, kind: string, title: string, details?: string) => projects.addProjectItem(req, id, itProjectItemInputSchema.parse({ kind, title, ...(details ? { details } : {}) }));

  // 1. «تطوير نظام ERP» — the spec's example, in progress.
  const erp = await make({
    nameAr: 'تطوير نظام ERP',
    description: 'نظام موحد لإدارات الجمعية يربط الطلبات بين الأقسام ويعرض مؤشرات الأداء لكل إدارة',
    managerUserId: String(mohammed._id),
    startDate: day(-60),
    dueDate: day(60),
    budgetHalalas: 15_000_000,
  });
  if (erp.state === 'planned') await projects.setProjectState(asMohammed, erp._id, { state: 'in_progress' });
  if (!erp.items.length) {
    await task(erp, 'تحليل متطلبات الأقسام', turki, -40, true);
    await task(erp, 'تصميم قاعدة البيانات', mohammed, -25, true);
    await task(erp, 'ربط بوابة الموظفين بالأقسام', turki, -3);
    await task(erp, 'بناء شاشات الموارد البشرية', turki, 10);
    await task(erp, 'تدريب المستخدمين', mohammed, 50);
    await item(asMohammed, erp._id, 'blocker', 'تأخر توريد خادم الاختبار', 'ينتظر طلب الشراء اعتماد المالية');
    await item(asMohammed, erp._id, 'risk', 'تغيّر متطلبات بعض الأقسام أثناء التنفيذ', 'احتمال متوسط؛ قد يؤخر التسليم أسبوعين');
    const req1 = await item(asMohammed, erp._id, 'requirement', 'صلاحيات الوصول إلى بيئة الاختبار');
    await item(asMohammed, erp._id, 'requirement', 'بيانات موظفين تجريبية من الموارد البشرية');
    await projects.closeProjectItem(asMohammed, erp._id, req1.items[0]._id, { note: 'وفّرها مدير التقنية' });
    await projects.addProjectTest(asMohammed, erp._id, itProjectTestSchema.parse({ day: day(-5), scope: 'اختبار وحدة الموارد البشرية', result: 'failed', notes: 'خطأ في حساب رصيد الإجازات' }));
    const withD = await projects.addDeliverable(asMohammed, erp._id, { title: 'وثيقة المتطلبات المعتمدة', dueDate: day(-30) });
    await projects.addDeliverable(asMohammed, erp._id, { title: 'النسخة التجريبية الأولى', dueDate: day(20) });
    const withAll = await projects.addDeliverable(asMohammed, erp._id, { title: 'دليل المستخدم', dueDate: day(55) });
    await projects.submitDeliverable(asMohammed, erp._id, withD.deliverables[0]._id, { note: 'وُقّعت من الأقسام', attachmentIds: [] });
    if (asExec) await projects.decideDeliverable(asExec, erp._id, withD.deliverables[0]._id, itDeliverableDecisionSchema.parse({ approve: true }));
    await projects.submitDeliverable(asMohammed, erp._id, withAll.deliverables[1]._id, { note: 'منشورة على خادم الاختبار', attachmentIds: [] });
  }

  // 2. A planned network project, managed by another IT member.
  await make({
    nameAr: 'تحديث شبكة الفرع الرئيسي',
    description: 'استبدال الموجهات ونقاط الواي فاي القديمة وتوحيد إعداداتها',
    managerUserId: String(turki._id),
    startDate: day(10),
    dueDate: day(40),
    budgetHalalas: 3_000_000,
  });

  // 3. A completed project: tested, delivered and approved.
  const rooms = await make({
    nameAr: 'نظام حجز قاعات الاجتماعات',
    description: 'حجز القاعات من البوابة بدل الجداول المشتركة',
    managerUserId: String(mohammed._id),
    startDate: day(-120),
    dueDate: day(-30),
    budgetHalalas: 800_000,
  });
  if (rooms.state === 'planned') await projects.setProjectState(asMohammed, rooms._id, { state: 'in_progress' });
  if (rooms.deliverables.length) return out;
  await task(rooms, 'بناء شاشة الحجز', mohammed, -60, true);
  await projects.addProjectTest(asMohammed, rooms._id, itProjectTestSchema.parse({ day: day(-40), scope: 'اختبار القبول مع الإدارة', result: 'passed' }));
  const rd = await projects.addDeliverable(asMohammed, rooms._id, { title: 'النظام منشوراً في البوابة' });
  await projects.submitDeliverable(asMohammed, rooms._id, rd.deliverables[0]._id, { attachmentIds: [] });
  if (asExec) {
    await projects.decideDeliverable(asExec, rooms._id, rd.deliverables[0]._id, itDeliverableDecisionSchema.parse({ approve: true }));
    await projects.setProjectState(asMohammed, rooms._id, { state: 'completed' });
  }
  return out;
}

/**
 * it5 — «الأمن والصلاحيات» [IT §7.5; DECISIONS §32 Q25–Q27]. A vulnerability being worked on, one closed with what was
 * done, a closed incident; backup runs of the two critical systems (one failure with its reason) and one access review of
 * every account but the reviewer's. No frequency, review cycle or target is seeded: those are the owner's.
 */
async function seedItIt5(): Promise<Record<string, number>> {
  const out = { itSecurityItems: 0, itBackups: 0, itAccessReviews: 0 };
  if (await ItSecurityItem.exists({})) return out;
  const [faisal, mohammed, turki] = await Promise.all(['faisal', 'mohammed', 'turki'].map(byEmail));
  if (!faisal || !mohammed || !turki) return out;
  const [asFaisal, asMohammed, asTurki] = await Promise.all([reqOf(faisal, 'it.security', true), reqOf(mohammed, 'it.security', true), reqOf(turki, 'it.security', true)]);
  const systems = await ItSystem.find({ critical: true, deletedAt: null }).sort({ nameAr: 1 }).select('_id nameAr').lean();
  const ids = systems.map((x) => String(x._id));
  const item = async (as: AuthedRequest, input: Record<string, unknown>) => (await createSecurityItem(as, itSecurityItemInputSchema.parse({ systemIds: [], assetIds: [], ...input }))) as { _id: string };
  const act = (as: AuthedRequest, id: string, action: string, note?: string) => actOnSecurityItem(as, id, itSecurityActionSchema.parse({ action, note }));

  const old = await item(asMohammed, { kind: 'vulnerability', title: 'إصدار قديم من مكتبة تسجيل الدخول في الموقع', severity: 'high', foundOn: day(-12), foundHow: 'فحص دوري للثغرات', ownerUserId: String(mohammed._id), systemIds: ids.slice(0, 1) });
  await act(asMohammed, old._id, 'start', 'طُلب من مزود الاستضافة جدولة التحديث');
  const port = await item(asTurki, { kind: 'vulnerability', title: 'منفذ إدارة مفتوح على جهاز الشبكة في الفرع', severity: 'medium', foundOn: day(-20), foundHow: 'مراجعة إعدادات الشبكة', ownerUserId: String(turki._id) });
  await act(asTurki, port._id, 'close', 'أُغلق المنفذ وقُيّد الوصول إلى شبكة الإدارة وأعيد الفحص');
  const phish = await item(asMohammed, { kind: 'incident', title: 'رسالة تصيّد وصلت إلى عدة موظفين', severity: 'medium', foundOn: day(-5), foundHow: 'بلاغ موظف', ownerUserId: String(mohammed._id), details: 'رسالة تنتحل جهة خدمات وتطلب تحديث كلمة المرور' });
  await act(asMohammed, phish._id, 'start', 'حُظر المرسل في البريد');
  await act(asMohammed, phish._id, 'close', 'حُذفت الرسالة من الصناديق، ولم يُدخل أحد بياناته، وأُرسل تنبيه توعوي للموظفين');
  out.itSecurityItems = 3;

  // Backup runs: appended, never changed (Q26). «فائت» stays off until the IT manager gives each system its days.
  const run = async (as: AuthedRequest, input: Record<string, unknown>) => {
    await addBackup(as, itBackupInputSchema.parse(input));
    out.itBackups += 1;
  };
  for (const [i, id] of ids.slice(0, 2).entries()) {
    await run(asTurki, { systemId: id, day: day(-7), kind: 'full', result: 'success', restoreResult: i === 0 ? 'success' : null });
    await run(asTurki, { systemId: id, day: day(-2), kind: 'incremental', result: i === 0 ? 'success' : 'failed', note: i === 0 ? undefined : 'انتهت مساحة التخزين لدى المزود قبل اكتمال النسخة' });
    if (i === 1) await run(asTurki, { systemId: id, day: day(-1), kind: 'incremental', result: 'success', note: 'أُعيد التشغيل بعد توسيع المساحة' });
  }

  // One review of every account but the reviewer's (Q27); the changes it led to are made in the users screen.
  await addAccessReview(asFaisal, itAccessReviewInputSchema.parse({ day: day(-3), scope: 'all', findings: 'حسابان لموظفين في إجازة طويلة بصلاحيات لا يحتاجانها الآن، ولا حسابات مشتركة', actions: 'طُلب من مدير النظام سحب الصلاحيتين حتى العودة', nextReviewOn: day(87) }));
  out.itAccessReviews = 1;
  return out;
}
