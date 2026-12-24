import type { RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import type { AuthedRequest } from './core/http/context';
import { roleCodesOf } from './core/rbac/service';
import { PrcRequest } from './modules/procurement/model';
import { createRequest, requestAction } from './modules/procurement/requests.service';
import { actOnCase, rebuildCases } from './modules/procurement/cases.service';
import { PrcQuote } from './modules/procurement/quotes.model';
import { addQuote, createRfq, recommend, recordRfqSend } from './modules/procurement/quotes.service';
import { createSupplierRequest, updateProfile } from './modules/procurement/suppliers.service';
import { actOnCase as finActOnCase, saveFigures } from './modules/finance/cases.service';
import { Attachment } from './core/files/model';
import { Party } from './core/parties/model';
import { createParty } from './core/parties/finance.service';
import { clearSettingsCache, getSetting } from './core/settings/service';
import { Setting } from './core/settings/model';
import { PrcOrder, PrcReceipt } from './modules/procurement/orders.model';
import { amendOrder, confirmReceipt, issueOrder, recordOrderSend, recordReceipt, recordReturn, startSupply } from './modules/procurement/orders.service';
import { linkInvoice, raiseInvoice, sendInvoice } from './modules/procurement/invoices.service';
import { PrcSupplierEvaluation } from './modules/procurement/evaluations.model';
import { evaluateOrder } from './modules/procurement/evaluations.service';
import { FinRequest } from './modules/finance/requests.model';
import { actRequest as actFinRequest, createRequest as createFinRequest } from './modules/finance/requests.service';
import { recordPayment } from './modules/finance/payments.service';
import { seedPriceList } from './seedPrices';

/**
 * Procurement sample data, slice P1 [PRC §2–§4, §9, §10.1; DECISIONS §31]. Every item, need and reason here is
 * invented — the repository is public and carries no real supplier or account data.
 *
 * What it leaves behind: purchase requests in every P1 state, each step taken by the user who may take it — two drafts
 * (one prepared by Operations' «الموظف المفوض» and waiting for his manager, one of Marketing's manager), two «جديد» (one
 * of them past its need date, so the inbox shows «متأخر»), one «قيد المراجعة» with its buyer, one «يحتاج استكمال
 * بيانات» back with Operations, one «مرفوض» by the Procurement manager with his reason and one «ملغي» withdrawn by
 * Sales' manager. The Sales container sale and the Marketing tickets the earlier seeds sent to Procurement appear in the
 * same inbox under their own numbers. No stage target, quote rule or ceiling is seeded: those are the owner's.
 */
async function reqOf(u: InstanceType<typeof User>): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  return {
    auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
    authz: { resource: 'procurement.requests', action: 'view', scope: 'all', departmentIds: [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}
/** A Riyadh calendar day, `offset` days from today. */
const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

/** Every Procurement slice's samples, each run once on its own (a database seeded with P1 gains P2 and so on). */
export async function seedProcurement(): Promise<Record<string, number>> {
  // R7 [DECISIONS §42 Q23]: the Sales samples below stand for requests raised before «طلب تعاون مع موردين» kept Sales to
  // «خدمات»; like every record made before a rule, they keep their types. The rule is lifted while they are written and
  // put back as it was (the stored row removed when there was none), so a new Sales request meets it.
  const key = 'procurement.departmentRequestTypes';
  const stored = await Setting.findOne({ key }).lean();
  await Setting.updateOne({ key }, { $set: { value: {} } }, { upsert: true });
  clearSettingsCache();
  try {
    const p1 = await seedProcurementP1();
    const p2 = await seedProcurementP2();
    const p3 = await seedProcurementP3();
    const p4 = await seedProcurementP4();
    // «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51].
    const nasser = await User.findOne({ email: 'nasser@eayni.local', status: 'active' });
    const prices = nasser ? await seedPriceList(await reqOf(nasser)) : { prices: 0 };
    return { ...p1, ...p2, ...p3, ...p4, ...prices, cases: await rebuildCases() };
  } finally {
    if (stored) await Setting.updateOne({ key }, { $set: { value: stored.value } });
    else await Setting.deleteOne({ key });
    clearSettingsCache();
  }
}

async function seedProcurementP1(): Promise<Record<string, number>> {
  if (await PrcRequest.exists({})) return { requests: 0 };
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [khalid, fahad, hind, sultan, nasser, talal] = await Promise.all(['khalid', 'fahad', 'hind', 'sultan', 'nasser', 'talal'].map(byEmail));
  if (!khalid || !fahad || !hind || !sultan || !nasser) return { requests: 0 };
  // talal is Procurement's employee in the sample; if he is not active, the Procurement manager does his steps.
  const buyer = talal ?? nasser;
  const [asKhalid, asFahad, asHind, asSultan, asNasser, asBuyer] = await Promise.all([khalid, fahad, hind, sultan, nasser, buyer].map(reqOf));

  type Input = Parameters<typeof createRequest>[1];
  const raise = async (as: AuthedRequest, input: Input) => (await createRequest(as, input))._id;
  const send = async (as: AuthedRequest, input: Input) => {
    const id = await raise(as, input);
    await requestAction(as, id, { action: 'send' });
    return id;
  };
  const line = (description: string, quantity: number, unit: string, specifications = '') => ({ description, quantity, unit, specifications });

  // ---- «مسودة»: prepared by Operations' delegate (fahad), waiting for khalid to send it; and one of Marketing's manager.
  await raise(asFahad, { typeCode: 'devices', items: [line('مكيف سبليت لغرفة الحراسة', 1, 'قطعة', '18 ألف وحدة، تبريد فقط')], neededBy: day(25), priority: 'medium', estimatedBudgetHalalas: 2_300_00, notes: 'جهزها الموظف المفوض — بانتظار إرسال مدير التشغيل' });
  await raise(asHind, { typeCode: 'other', items: [line('حامل لوحات للمعارض', 3, 'قطعة')], notes: 'مسودة لم تكتمل بعد' });

  // ---- «جديد»: an urgent request from Operations, and one already past its need date («متأخر»).
  await send(asKhalid, {
    typeCode: 'tools',
    items: [line('عدة مفاتيح ربط لصيانة الحاويات', 2, 'علبة', 'مقاسات 8–32 مم'), line('مثقاب كهربائي', 1, 'قطعة')],
    neededBy: day(7),
    priority: 'urgent',
    estimatedBudgetHalalas: 1_800_00,
  });
  const late = await send(asKhalid, { typeCode: 'supplies', items: [line('أكياس فرز كبيرة', 40, 'كرتون')], neededBy: day(3), priority: 'medium' });
  // Sample history only: the request was sent last week and its need date has since passed.
  await PrcRequest.updateOne({ _id: late }, { $set: { neededBy: day(-2), sentAt: new Date(Date.now() - 7 * 86_400_000) } });

  // ---- «قيد المراجعة»: Sales' printer supplies, taken by Procurement's employee (he becomes its buyer).
  const review = await send(asSultan, { typeCode: 'supplies', items: [line('حبر طابعة ليزر', 6, 'علبة'), line('ورق طباعة A4', 10, 'كرتون')], neededBy: day(14), priority: 'low', estimatedBudgetHalalas: 950_00 });
  await actOnCase(asBuyer, 'prc_request', review, { action: 'take', values: {} });

  // ---- «يحتاج استكمال بيانات»: a forklift repair Procurement cannot price without the fault report.
  const needsInfo = await send(asKhalid, { typeCode: 'maintenance', items: [line('صيانة رافعة شوكية', 1, 'خدمة')], neededBy: day(10), priority: 'urgent' });
  await actOnCase(asBuyer, 'prc_request', needsInfo, { action: 'take', values: {} });
  await actOnCase(asBuyer, 'prc_request', needsInfo, { action: 'ask_department', reason: 'أرفقوا تقرير العطل ورقم الرافعة وصورة للوحة البيانات', values: {} });

  // ---- «مرفوض»: refused by the Procurement manager with his reason.
  const rejected = await send(asHind, { typeCode: 'devices', items: [line('كاميرا تصوير احترافية', 1, 'قطعة')], neededBy: day(20), priority: 'medium', estimatedBudgetHalalas: 6_500_00 });
  await actOnCase(asNasser, 'prc_request', rejected, { action: 'procurement_reject', reason: 'يتوفر جهاز لدى قسم التقنية يمكن استعارته — نسّقوا معهم', values: {} });

  // ---- «ملغي»: withdrawn by Sales' manager before Procurement took it.
  const withdrawn = await send(asSultan, { typeCode: 'services', items: [line('تنظيف سجاد قاعة الاجتماعات', 1, 'خدمة')], neededBy: day(12), priority: 'low' });
  await requestAction(asSultan, withdrawn, { action: 'withdraw', reason: 'أُلغي اللقاء المقرر في القاعة' });

  return { requests: 8 };
}

/**
 * Procurement sample data, slice P2 [PRC §3, §4, §10.2, §10.3; DECISIONS §31 Q5, Q7, Q8, Q10, Q23]. Invented suppliers
 * (registration numbers 10100008xx — no real organization), quotes, requests for quotations and Finance's decisions.
 * Runs once: only while no purchase request has a quote, so a database seeded with P1 gains the P2 states untouched.
 *
 * What it leaves behind, each step taken by the user who may take it: two suppliers added by Finance with Procurement's
 * profile; one request «قيد المراجعة» with a request for quotations (sent by e-mail and WhatsApp, outside the system)
 * and two quotes, the cheaper one corrected once; one ready to send (recommended, not sent); one «بانتظار اعتماد
 * المالية»; one Finance returned to Procurement; one approved by the Finance manager on the recommended quote; one
 * rejected by Finance with its reason; one whose recommended supplier is not registered yet, with «طلب إضافة مورد»
 * pending at Finance. No quotes rule, ceiling or cost-centre choice is seeded beyond what the walk needs: the rules are
 * the owner's (Q5, Q6).
 */
export async function seedProcurementP2(): Promise<Record<string, number>> {
  // Marketing's sample tickets already write their quotes here (through Procurement's store): the marker is a quote on
  // a department's purchase request.
  if (await PrcQuote.exists({ sourceType: 'prc_request' })) return { quotes: 0 };
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [khalid, sultan, nasser, talal, abdulaziz, shahad] = await Promise.all(['khalid', 'sultan', 'nasser', 'talal', 'abdulaziz', 'shahad'].map(byEmail));
  if (!khalid || !sultan || !nasser || !abdulaziz || !shahad) return { quotes: 0 };
  const buyer = talal ?? nasser;
  const [asKhalid, asSultan, asNasser, asBuyer, asAziz, asShahad] = await Promise.all([khalid, sultan, nasser, buyer, abdulaziz, shahad].map(reqOf));
  let n = 0;
  const file = async (name: string) =>
    String((await Attachment.create({ key: `seed/procurement-${Date.now()}-${++n}.pdf`, originalName: name, mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: buyer._id, uploadedAt: new Date() }))._id);

  // ---- Suppliers: Finance adds the parties (FIN §8); Procurement keeps what it supplies and whom to call.
  const supplier = async (legalNameAr: string, i: number): Promise<string> => {
    const crNumber = `10100008${String(i).padStart(2, '0')}`;
    const have = await Party.findOne({ crNumber }).select('_id').lean();
    if (have) return String(have._id);
    return String(((await createParty(asShahad, { legalNameAr, roles: ['supplier'], crNumber, nationalAddress: 'عنوان تجريبي — الدمام', confirmSameName: true })) as { _id: string })._id);
  };
  const stationery = await supplier('مؤسسة القرطاسية التجريبية', 1);
  const tools = await supplier('شركة العدد والأدوات التجريبية', 2);
  const safety = await supplier('مصنع معدات السلامة التجريبي', 3);
  await updateProfile(asBuyer, stationery, { supplies: ['supplies', 'other'], contacts: [{ name: 'مسؤول المبيعات (تجريبي)', role: 'مبيعات' }], deliveryNotes: 'يورد خلال أسبوع داخل المدينة' });
  await updateProfile(asBuyer, tools, { supplies: ['tools', 'maintenance'], contacts: [{ name: 'منسق الطلبات (تجريبي)', role: 'طلبات' }], deliveryNotes: 'يشترط دفعة مقدمة للطلبات الكبيرة' });

  type Input = Parameters<typeof createRequest>[1];
  const line = (description: string, quantity: number, unit: string, specifications = '') => ({ description, quantity, unit, specifications });
  /** Sent by the department, taken by Procurement's employee: «قيد المراجعة» with talal (or nasser) as its buyer. */
  const taken = async (as: AuthedRequest, input: Input) => {
    const id = (await createRequest(as, input))._id;
    await requestAction(as, id, { action: 'send' });
    await actOnCase(asBuyer, 'prc_request', id, { action: 'take', values: {} });
    return id;
  };
  const quote = async (id: string, partyId: string | null, name: string, net: number, extra: Record<string, unknown> = {}) => {
    const tab = await addQuote(asBuyer, 'prc_request', id, {
      supplier: partyId ? { partyId } : { proposed: { name } },
      netHalalas: net,
      vatRateBp: 1500,
      vatHalalas: Math.round(net * 0.15),
      totalHalalas: net + Math.round(net * 0.15),
      deliveryDays: 7,
      validUntil: day(30),
      attachmentId: await file(`عرض-سعر-${name}.pdf`),
      ...extra,
    } as never);
    return tab.quotes[tab.quotes.length - 1]._id;
  };
  const recommendIt = (id: string, quoteId: string, reason: string) => recommend(asBuyer, 'prc_request', id, { quoteId, reason });
  const sendIt = (id: string, notes: string) => actOnCase(asNasser, 'prc_request', id, { action: 'send_to_finance', values: { notes } });
  const finance = (as: AuthedRequest, id: string, action: string, extra: { reason?: string; values?: Record<string, unknown> } = {}) => finActOnCase(as, 'prc_request', id, { action, values: {}, ...extra });

  // ---- «قيد المراجعة» with a request for quotations and two quotes; the cheaper one corrected once (append-only).
  const gathering = await taken(asKhalid, { typeCode: 'supplies', items: [line('خوذ سلامة', 20, 'قطعة'), line('قفازات عمل', 50, 'زوج')], neededBy: day(15), priority: 'medium', estimatedBudgetHalalas: 2_400_00 });
  const rfqTab = await createRfq(asBuyer, 'prc_request', gathering, { suppliers: [{ partyId: safety }, { partyId: tools }], specification: 'خوذ سلامة بمواصفة صناعية وقفازات عمل مقاس كبير', replyBy: day(4) });
  const rfqId = rfqTab.rfqs[0]._id;
  await recordRfqSend(asBuyer, 'prc_request', gathering, rfqId, { channel: 'email', suppliers: [0], to: 'قسم المبيعات لدى المورد' });
  await recordRfqSend(asBuyer, 'prc_request', gathering, rfqId, { channel: 'whatsapp', suppliers: [1] });
  const first = await quote(gathering, safety, 'معدات السلامة', 2_100_00, { rfqId });
  await quote(gathering, safety, 'معدات السلامة', 1_980_00, { rfqId, supersedesId: first, notes: 'تصحيح: خصم الكمية' });
  await quote(gathering, tools, 'العدد والأدوات', 2_250_00, { rfqId, deliveryDays: 3 });

  // ---- Ready to send: recommended by the buyer, waiting for the Procurement manager.
  const ready = await taken(asSultan, { typeCode: 'supplies', items: [line('دفاتر ملاحظات', 30, 'قطعة'), line('أقلام حبر', 5, 'علبة')], neededBy: day(12), priority: 'low' });
  const readyQ = await quote(ready, stationery, 'القرطاسية', 420_00);
  await recommendIt(ready, readyQ, 'العرض الوحيد المطابق للمواصفات');

  // ---- «بانتظار اعتماد المالية»: two quotes, the faster one recommended.
  const waiting = await taken(asKhalid, { typeCode: 'tools', items: [line('مضخة هواء لإطارات الشاحنات', 1, 'قطعة')], neededBy: day(9), priority: 'urgent', estimatedBudgetHalalas: 3_000_00 });
  await quote(waiting, tools, 'العدد والأدوات', 2_600_00, { deliveryDays: 10 });
  const fast = await quote(waiting, safety, 'معدات السلامة', 2_750_00, { deliveryDays: 2 });
  await recommendIt(waiting, fast, 'التوريد خلال يومين والحاجة عاجلة');
  await sendIt(waiting, 'الفرق في السعر مقبول لسرعة التوريد');

  // ---- Returned by Finance to Procurement («يحتاج استكمال بيانات»).
  const returned = await taken(asSultan, { typeCode: 'devices', items: [line('طابعة ملصقات للمستودع', 1, 'قطعة')], neededBy: day(18), priority: 'medium' });
  await recommendIt(returned, await quote(returned, stationery, 'القرطاسية', 1_150_00), 'العرض الوحيد');
  await sendIt(returned, 'عرض واحد');
  await finance(asShahad, returned, 'finance_return', { reason: 'أرفقوا عرضاً ثانياً للمقارنة أو اذكروا مبرر الاكتفاء بعرض واحد' });

  // ---- Approved by the Finance manager on the recommended quote.
  const approved = await taken(asKhalid, { typeCode: 'maintenance', items: [line('صيانة دورية لميزان الشاحنات', 1, 'خدمة')], neededBy: day(20), priority: 'medium' });
  await quote(approved, safety, 'معدات السلامة', 1_900_00);
  const approvedQ = await quote(approved, tools, 'العدد والأدوات', 1_650_00);
  await recommendIt(approved, approvedQ, 'الأقل سعراً بنفس المدة');
  await sendIt(approved, 'العرض الأقل');
  await finance(asAziz, approved, 'finance_approve', { values: { quoteId: approvedQ } });

  // ---- Rejected by Finance with its reason.
  const refused = await taken(asSultan, { typeCode: 'other', items: [line('لوحات إعلانية للمعرض', 4, 'قطعة')], neededBy: day(25), priority: 'low' });
  await recommendIt(refused, await quote(refused, stationery, 'القرطاسية', 3_800_00), 'العرض الوحيد');
  await sendIt(refused, 'للمعرض القادم');
  await finance(asAziz, refused, 'finance_reject', { reason: 'لا توجد ميزانية معتمدة لهذا البند هذا الربع' });

  // ---- A supplier not in the register: recommended, sent, and «طلب إضافة مورد» waiting for Finance (Q8).
  const proposed = await taken(asKhalid, { typeCode: 'supplies', items: [line('أكياس فرز شفافة', 60, 'كرتون')], neededBy: day(11), priority: 'medium' });
  await recommendIt(proposed, await quote(proposed, null, 'مصنع الأكياس المقترح', 1_320_00), 'السعر الأقل في السوق المحلي');
  await sendIt(proposed, 'المورد غير مسجل — طلب إضافته مرفوع للمالية');
  await createSupplierRequest(asBuyer, { name: 'مصنع الأكياس المقترح', crNumber: '1010000899', notes: 'مورد محلي للأكياس — للمقارنة في الطلبات القادمة' });

  return { quotes: await PrcQuote.countDocuments({}) };
}

/**
 * Procurement sample data, slice P3 [PRC §5, §10.4; DECISIONS §31 Q9–Q12, Q18, Q19]. Invented items and suppliers (the
 * P2 parties). Runs once: only while no purchase order exists.
 *
 * What it leaves behind, each step taken by the user who may take it: requests approved by the Finance manager and
 * ordered by the Procurement manager — one «بانتظار التوريد» (its order sent by e-mail, outside the system); one «قيد
 * التوريد»; one «قيد التوريد» past its expected day («متأخر»); one «استلام جزئي» with two cartons refused at the door and
 * the receipt confirmed by Operations' manager; one «تم الاستلام» confirmed; one received and then partly returned to
 * the supplier (back to «استلام جزئي»); one amended to a second version with its reason; one cancelled by the
 * Procurement manager before anything arrived; and one with a container line waiting for the Operations desk to
 * receive it into the registry. P2's approved request stays «معتمد» for the walk to issue its order. No alert day,
 * tolerance or other value is seeded (Q17); «procurement.buyerMayReceive» stays on (Q19).
 */
export async function seedProcurementP3(): Promise<Record<string, number>> {
  if (await PrcOrder.exists({})) return { orders: 0 };
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [khalid, sultan, nasser, talal, abdulaziz] = await Promise.all(['khalid', 'sultan', 'nasser', 'talal', 'abdulaziz'].map(byEmail));
  if (!khalid || !sultan || !nasser || !abdulaziz) return { orders: 0 };
  const buyer = talal ?? nasser;
  const [asKhalid, asSultan, asNasser, asBuyer, asAziz] = await Promise.all([khalid, sultan, nasser, buyer, abdulaziz].map(reqOf));
  const partyOf = async (i: number) => (await Party.findOne({ crNumber: `10100008${String(i).padStart(2, '0')}` }).select('_id').lean())?._id;
  const [stationery, tools, safety] = await Promise.all([1, 2, 3].map(partyOf));
  if (!stationery || !tools || !safety) return { orders: 0 };
  let n = 0;
  const file = async (name: string) =>
    String((await Attachment.create({ key: `seed/procurement-p3-${Date.now()}-${++n}.pdf`, originalName: name, mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: buyer._id, uploadedAt: new Date() }))._id);

  type Input = Parameters<typeof createRequest>[1];
  const line = (description: string, quantity: number, unit: string) => ({ description, quantity, unit, specifications: '' });
  /** Sent by the department, quoted and recommended by the buyer, sent by nasser and approved by the Finance manager. */
  const approvedReq = async (as: AuthedRequest, input: Input, partyId: unknown, net: number) => {
    const id = (await createRequest(as, input))._id;
    await requestAction(as, id, { action: 'send' });
    await actOnCase(asBuyer, 'prc_request', id, { action: 'take', values: {} });
    const tab = await addQuote(asBuyer, 'prc_request', id, { supplier: { partyId: String(partyId) }, netHalalas: net, vatRateBp: 1500, vatHalalas: Math.round(net * 0.15), totalHalalas: net + Math.round(net * 0.15), deliveryDays: 7, validUntil: day(30), attachmentId: await file('عرض-سعر.pdf') } as never);
    const quoteId = tab.quotes[tab.quotes.length - 1]._id;
    await recommend(asBuyer, 'prc_request', id, { quoteId, reason: 'العرض المطابق للمواصفات' });
    await actOnCase(asNasser, 'prc_request', id, { action: 'send_to_finance', values: {} });
    await finActOnCase(asAziz, 'prc_request', id, { action: 'finance_approve', values: { quoteId } });
    return id;
  };
  type OLine = { description: string; quantity: number; unit: string; unitPriceHalalas: number; registryType?: string | null };
  const order = async (id: string, lines: OLine[], expected: number, extra: Record<string, unknown> = {}) =>
    issueOrder(asNasser, 'prc_request', id, { lines, vatRatePercent: 15, expectedDeliveryDate: day(expected), deliveryPlace: 'مستودع الجمعية — الدمام (تجريبي)', paymentTerms: 'خلال 30 يوماً من الاستلام', ...extra } as never);
  const receive = async (orderId: string, lines: { lineId: string; received: number; rejected?: number }[], offset: number, notes = '') =>
    recordReceipt(asBuyer, orderId, { receivedAt: day(offset), lines: lines.map((l) => ({ rejected: 0, ...l })), documentAttachmentIds: [await file('محضر-استلام.pdf')], ...(notes ? { notes } : {}) });

  // ---- «بانتظار التوريد»: the order sent to the supplier by e-mail.
  const waiting = await approvedReq(asKhalid, { typeCode: 'supplies', items: [line('أكياس فرز كبيرة', 40, 'كرتون')], neededBy: day(12), priority: 'medium' }, stationery, 1_600_00);
  const o1 = await order(waiting, [{ description: 'أكياس فرز كبيرة', quantity: 40, unit: 'كرتون', unitPriceHalalas: 40_00 }], 6);
  await recordOrderSend(asBuyer, o1._id, { channel: 'email', to: 'قسم المبيعات لدى المورد' });

  // ---- «قيد التوريد», and one past its expected day («متأخر»).
  const supplying = await approvedReq(asSultan, { typeCode: 'tools', items: [line('عربة نقل يدوية', 2, 'قطعة')], neededBy: day(15), priority: 'low' }, tools, 900_00);
  const o2 = await order(supplying, [{ description: 'عربة نقل يدوية', quantity: 2, unit: 'قطعة', unitPriceHalalas: 450_00 }], 8);
  await startSupply(asBuyer, o2._id, { note: 'أكد المورد التوريد' });
  const lateReq = await approvedReq(asKhalid, { typeCode: 'supplies', items: [line('أحزمة ربط للحمولات', 25, 'قطعة')], neededBy: day(4), priority: 'urgent' }, safety, 750_00);
  const o3 = await order(lateReq, [{ description: 'أحزمة ربط للحمولات', quantity: 25, unit: 'قطعة', unitPriceHalalas: 30_00 }], 2);
  await startSupply(asBuyer, o3._id, {});
  // Sample history only: the expected day has since passed.
  await PrcOrder.updateOne({ _id: o3._id }, { $set: { expectedDeliveryDate: day(-2) } });

  // ---- «استلام جزئي»: 30 of 50 arrived, 2 refused at the door; Operations' manager confirmed the receipt.
  const partial = await approvedReq(asKhalid, { typeCode: 'supplies', items: [line('قفازات عمل', 50, 'زوج')], neededBy: day(8), priority: 'medium' }, safety, 500_00);
  const o4 = await order(partial, [{ description: 'قفازات عمل', quantity: 50, unit: 'زوج', unitPriceHalalas: 10_00 }], 3);
  const p4 = await receive(o4._id, [{ lineId: o4.lines[0]._id, received: 30, rejected: 2 }], -1, 'زوجان ممزقان أُعيدا مع المندوب');
  await confirmReceipt(asKhalid, o4._id, p4.receipts[0]._id, { note: 'وصلت إلى المستودع' });

  // ---- «تم الاستلام», confirmed by the department.
  const full = await approvedReq(asSultan, { typeCode: 'supplies', items: [line('ورق طباعة A4', 10, 'كرتون')], neededBy: day(6), priority: 'low' }, stationery, 220_00);
  const o5 = await order(full, [{ description: 'ورق طباعة A4', quantity: 10, unit: 'كرتون', unitPriceHalalas: 22_00 }], 2);
  const p5 = await receive(o5._id, [{ lineId: o5.lines[0]._id, received: 10 }], 0);
  await confirmReceipt(asSultan, o5._id, p5.receipts[0]._id, {});

  // ---- Received, then 3 returned as defective: back to «استلام جزئي» (Finance is told).
  const returned = await approvedReq(asKhalid, { typeCode: 'tools', items: [line('مفك كهربائي', 6, 'قطعة')], neededBy: day(9), priority: 'medium' }, tools, 1_080_00);
  const o6 = await order(returned, [{ description: 'مفك كهربائي', quantity: 6, unit: 'قطعة', unitPriceHalalas: 180_00 }], 1);
  await receive(o6._id, [{ lineId: o6.lines[0]._id, received: 6 }], -1);
  await recordReturn(asBuyer, o6._id, { returnedAt: day(0), reason: 'defective', lines: [{ lineId: o6.lines[0]._id, quantity: 3 }], documentAttachmentIds: [await file('مستند-إرجاع.pdf')], notes: 'لا تعمل البطارية' });

  // ---- Amended to a second version: fewer units, a later day, its reason.
  const amended = await approvedReq(asSultan, { typeCode: 'supplies', items: [line('حبر طابعة ليزر', 8, 'علبة')], neededBy: day(14), priority: 'medium' }, stationery, 1_200_00);
  const o7 = await order(amended, [{ description: 'حبر طابعة ليزر', quantity: 8, unit: 'علبة', unitPriceHalalas: 150_00 }], 5);
  await amendOrder(asNasser, o7._id, { lines: [{ lineId: o7.lines[0]._id, description: 'حبر طابعة ليزر', quantity: 6, unit: 'علبة', unitPriceHalalas: 150_00 }], vatRatePercent: 15, expectedDeliveryDate: day(9), deliveryPlace: 'مستودع الجمعية — الدمام (تجريبي)', paymentTerms: 'خلال 30 يوماً من الاستلام', reason: 'يتوفر لدى المورد ست علب فقط هذا الشهر' } as never);

  // ---- «ملغي»: the Procurement manager cancels before anything arrived.
  const cancelled = await approvedReq(asKhalid, { typeCode: 'devices', items: [line('جهاز قياس الرطوبة', 1, 'قطعة')], neededBy: day(20), priority: 'low' }, tools, 650_00);
  await order(cancelled, [{ description: 'جهاز قياس الرطوبة', quantity: 1, unit: 'قطعة', unitPriceHalalas: 650_00 }], 10);
  await actOnCase(asNasser, 'prc_request', cancelled, { action: 'cancel', reason: 'وُفّر الجهاز من فرع آخر', values: {} });

  // ---- Containers for the Operations registry: waiting for the desk to receive them on the order (Q18).
  const [containerType] = (await getSetting('ops.containerTypes')) as string[];
  const containers = await approvedReq(asKhalid, { typeCode: 'devices', items: [line(`حاويات — ${containerType}`, 5, 'حاوية'), line('أقفال للحاويات', 5, 'قطعة')], neededBy: day(18), priority: 'medium' }, tools, 4_250_00);
  const o9 = await order(containers, [{ description: `حاويات — ${containerType}`, quantity: 5, unit: 'حاوية', unitPriceHalalas: 800_00, registryType: containerType }, { description: 'أقفال للحاويات', quantity: 5, unit: 'قطعة', unitPriceHalalas: 50_00 }], 7);
  await receive(o9._id, [{ lineId: o9.lines[1]._id, received: 5 }], 0, 'الأقفال وصلت قبل الحاويات');

  return { orders: await PrcOrder.countDocuments({}) };
}

/**
 * Procurement sample data, slice P4 [PRC §3, §6, §10.5; DECISIONS §31 Q13–Q16, Q24]. Invented invoice numbers and
 * amounts on the P3 orders, and two new orders. Runs once: only while no supplier invoice carries a purchase order.
 *
 * Every PRC §6 state, each step taken by the user who may take it: «جديدة» (a draft the buyer prepared, for nasser to
 * send in the walk); «بانتظار المراجعة» (a department's own invoice linked to its order by nasser); «يحتاج استكمال»
 * (a partial receipt invoiced with Procurement's reason, Finance asking for the signed receipt); «معتمدة» (invoiced
 * before a return, unmatched, approved by the Finance manager, awaiting payment); «مرفوضة» (invoiced before supply);
 * «تم الصرف» twice — a matched invoice reviewed and paid, and «دفعة مقدمة للمورد» paid before anything arrived, not yet
 * covered. The locks received on the container order stay «استلام بلا فاتورة». Two ratings — one with «توصية بإيقاف
 * التعامل» to the Finance manager. No tolerance or order-required amount is seeded (Q13, Q24).
 */
export async function seedProcurementP4(): Promise<Record<string, number>> {
  if (await FinRequest.exists({ 'purchaseRef.orderId': { $ne: null } })) return { invoices: 0 };
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [khalid, sultan, nasser, talal, abdulaziz, shahad] = await Promise.all(['khalid', 'sultan', 'nasser', 'talal', 'abdulaziz', 'shahad'].map(byEmail));
  if (!khalid || !sultan || !nasser || !abdulaziz || !shahad) return { invoices: 0 };
  const buyer = talal ?? nasser;
  const [asKhalid, asSultan, asNasser, asBuyer, asAziz, asShahad] = await Promise.all([khalid, sultan, nasser, buyer, abdulaziz, shahad].map(reqOf));
  const orderOf = async (description: string) => (await PrcOrder.findOne({ 'lines.description': description }).lean())!;
  const [o1, o2, o4, o5, o6] = await Promise.all(['أكياس فرز كبيرة', 'عربة نقل يدوية', 'قفازات عمل', 'ورق طباعة A4', 'مفك كهربائي'].map(orderOf));
  if (!o1 || !o2 || !o4 || !o5 || !o6) return { invoices: 0 };
  let n = 0;
  const file = async (name: string, by: { _id: unknown } = buyer) =>
    String((await Attachment.create({ key: `seed/procurement-p4-${Date.now()}-${++n}.pdf`, originalName: name, mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: by._id, uploadedAt: new Date() }))._id);
  const receiptIds = async (orderId: unknown) => (await PrcReceipt.find({ orderId, kind: 'receipt' }).select('_id').lean()).map((r) => String(r._id));
  const money = (net: number) => ({ netHalalas: net, vatRateBp: 1500, vatHalalas: Math.round(net * 0.15), totalHalalas: net + Math.round(net * 0.15) });
  const raise = async (o: { _id: unknown }, number: string, net: number, offset: number, extra: Record<string, unknown> = {}) =>
    (await raiseInvoice(asBuyer, String(o._id), { supplierInvoiceNumber: number, invoiceDate: day(offset), dueDate: day(offset + 30), ...money(net), invoiceAttachmentId: await file('فاتورة-المورد.pdf'), receiptIds: await receiptIds(o._id), ...extra } as never)).raised.id;
  const reviewed = async (id: string, net: number) => {
    await finActOnCase(asShahad, 'fin_request', id, { action: 'start_review', values: {} });
    await saveFigures(asShahad, 'fin_request', id, { lines: [{ expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: net, vatHalalas: Math.round(net * 0.15) }] } as never);
    await finActOnCase(asShahad, 'fin_request', id, { action: 'submit_for_approval', values: {} });
    await finActOnCase(asAziz, 'fin_request', id, { action: 'approve', values: {} });
  };
  const pay = async (id: string, amount: number, extra: Record<string, unknown> = {}) =>
    recordPayment(asShahad, 'fin_request', id, { amountHalalas: amount, paidAt: day(0), method: 'bank_transfer', reference: `TRF-SEED-P4-${++n}`, proofAttachmentId: await file('إثبات-التحويل.pdf', shahad), ...extra } as never);

  // ---- Two new orders, received in full (same steps as P3: the department, the buyer, nasser, the Finance manager).
  const line = (description: string, quantity: number, unit: string) => ({ description, quantity, unit, specifications: '' });
  const partyOf = async (i: number) => (await Party.findOne({ crNumber: `10100008${String(i).padStart(2, '0')}` }).select('_id').lean())?._id;
  const [stationery, safety] = await Promise.all([1, 3].map(partyOf));
  const ordered = async (as: AuthedRequest, typeCode: string, item: string, qty: number, unit: string, price: number, partyId: unknown, expected: number) => {
    const id = (await createRequest(as, { typeCode, items: [line(item, qty, unit)], neededBy: day(expected + 2), priority: 'medium' } as never))._id;
    await requestAction(as, id, { action: 'send' });
    await actOnCase(asBuyer, 'prc_request', id, { action: 'take', values: {} });
    const tab = await addQuote(asBuyer, 'prc_request', id, { supplier: { partyId: String(partyId) }, ...money(qty * price), deliveryDays: 5, validUntil: day(30), attachmentId: await file('عرض-سعر.pdf') } as never);
    const quoteId = tab.quotes[tab.quotes.length - 1]._id;
    await recommend(asBuyer, 'prc_request', id, { quoteId, reason: 'العرض المطابق للمواصفات' });
    await actOnCase(asNasser, 'prc_request', id, { action: 'send_to_finance', values: {} });
    await finActOnCase(asAziz, 'prc_request', id, { action: 'finance_approve', values: { quoteId } });
    const o = await issueOrder(asNasser, 'prc_request', id, { lines: [{ description: item, quantity: qty, unit, unitPriceHalalas: price }], vatRatePercent: 15, expectedDeliveryDate: day(expected), deliveryPlace: 'مستودع الجمعية — الدمام (تجريبي)', paymentTerms: 'خلال 30 يوماً من الاستلام' } as never);
    await recordReceipt(asBuyer, o._id, { receivedAt: day(0), lines: [{ lineId: o.lines[0]._id, received: qty, rejected: 0 }], documentAttachmentIds: [await file('محضر-استلام.pdf')] } as never);
    return o;
  };
  const glasses = await ordered(asKhalid, 'supplies', 'نظارات سلامة', 12, 'قطعة', 45_00, safety, 3);
  const markers = await ordered(asSultan, 'supplies', 'أقلام تحديد', 30, 'علبة', 12_00, stationery, 2);

  // ---- «تم الصرف»: matched, reviewed by shahad, approved by the Finance manager, paid by shahad; then rated.
  const paid = await raise(glasses, 'SF-2026-0410', 540_00, -1);
  await sendInvoice(asNasser, paid, {});
  await reviewed(paid, 540_00);
  await pay(paid, money(540_00).totalHalalas);
  await evaluateOrder(asNasser, String(glasses._id), { ratings: [{ criterion: 'الالتزام بالموعد', score: 5 }, { criterion: 'الجودة والمطابقة', score: 4 }, { criterion: 'السعر', score: 4 }, { criterion: 'التجاوب', score: 5 }], note: 'وصلت كاملة قبل الموعد', recommendStop: false } as never);

  // ---- «جديدة»: prepared by the buyer — nasser sends it in the walk.
  await raise(markers, 'MK-77120', 360_00, 0, { notes: 'الأصل مع المندوب' });

  // ---- «بانتظار المراجعة»: sultan had raised the stationery invoice himself; nasser links it to its order.
  const own = await createFinRequest(asSultan, { typeCode: 'supplier_invoice', supplier: { partyId: String(o5.partyId) }, supplierInvoiceNumber: 'ST-5521', invoiceDate: day(-1), dueDate: day(29), description: 'ورق طباعة A4 — عشرة كراتين', ...money(220_00), attachments: [{ attachmentId: await file('فاتورة-ورق.pdf', sultan), kind: 'invoice' }], priority: 'normal' } as never);
  await actFinRequest(asSultan, own._id, { action: 'send' } as never);
  await linkInvoice(asNasser, String(o5._id), { requestNumber: own.number, receiptIds: await receiptIds(o5._id) });
  // The stationery supplier keeps late answers: rated low, with a recommendation the Finance manager decides.
  await evaluateOrder(asNasser, String(o5._id), { ratings: [{ criterion: 'الالتزام بالموعد', score: 2 }, { criterion: 'التجاوب', score: 2 }], note: 'تأخر الرد على أمر الشراء', recommendStop: true, stopReason: 'تأخر متكرر في الرد والتوريد (بيانات تجريبية)' } as never);

  // ---- «يحتاج استكمال»: 28 gloves accepted of 50, invoiced exactly as received — «مطابق للمستلم — أمر الشراء مفتوح»,
  // no reason asked (the owner's walk 2026-12-06, point 1); Finance asks for the signed receipt.
  const partial = await raise(o4, 'SG-3390', 280_00, -1, { notes: 'الباقي بفاتورة لاحقة عند توريده' });
  await sendInvoice(asNasser, partial, {});
  await finActOnCase(asShahad, 'fin_request', partial, { action: 'start_review', values: {} });
  await finActOnCase(asShahad, 'fin_request', partial, { action: 'request_completion', reason: 'أرفقوا محضر الاستلام موقعاً من المستودع', values: {} });

  // ---- «معتمدة»: six screwdrivers invoiced, three returned since — unmatched, approved, awaiting payment.
  const beforeReturn = await raise(o6, 'TL-8812', 1_080_00, -1, { unmatchedReason: 'فوتر المورد الكمية كاملة قبل الإرجاع؛ طُلب منه إشعار دائن' });
  await sendInvoice(asNasser, beforeReturn, {});
  await reviewed(beforeReturn, 1_080_00);

  // ---- «تم الصرف» as «دفعة مقدمة للمورد»: the hand trolleys, paid before supply on the supplier's terms.
  const advance = await raise(o2, 'TL-8790', 900_00, -2, { unmatchedReason: 'شرط المورد في العرض: الدفع قبل التوريد' });
  await sendInvoice(asNasser, advance, {});
  await reviewed(advance, 900_00);
  await pay(advance, money(900_00).totalHalalas, { advanceReason: 'شرط المورد في العرض: الدفع قبل التوريد' });

  // ---- «مرفوضة»: an invoice for bags not yet supplied, refused by the Finance manager.
  const early = await raise(o1, 'SB-1102', 1_600_00, 0, { unmatchedReason: 'المورد أرسل الفاتورة مع أمر الشراء' });
  await sendInvoice(asNasser, early, {});
  await finActOnCase(asShahad, 'fin_request', early, { action: 'start_review', values: {} });
  await saveFigures(asShahad, 'fin_request', early, { lines: [{ expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 1_600_00, vatHalalas: 240_00 }] } as never);
  await finActOnCase(asShahad, 'fin_request', early, { action: 'submit_for_approval', values: {} });
  await finActOnCase(asAziz, 'fin_request', early, { action: 'reject', reason: 'لا تُعتمد فاتورة قبل التوريد؛ تُرفع بعد الاستلام', values: {} });

  return { invoices: await FinRequest.countDocuments({ 'purchaseRef.orderId': { $ne: null }, deletedAt: null }), evaluations: await PrcSupplierEvaluation.countDocuments() };
}
