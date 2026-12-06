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
import { actOnCase } from './modules/procurement/cases.service';
import { addQuote, recommend } from './modules/procurement/quotes.service';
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
  return { ...it1, ...it2 };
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
