import type { RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { Attachment } from './core/files/model';
import type { AuthedRequest } from './core/http/context';
import { roleCodesOf } from './core/rbac/service';
import { createParty, decideBankChange, proposeBankChange } from './core/parties/finance.service';
import { Party, PartyBankChange } from './core/parties/model';
import { financeDepartmentEmployees } from './modules/hr/financePort';
import { FinDelegate, FinRequest } from './modules/finance/requests.model';
import { ensureDepartmentCostCentres, nameDelegate } from './modules/finance/lists.service';
import { actRequest, createRequest } from './modules/finance/requests.service';
import { FinCase } from './modules/finance/cases.model';
import { actOnCase, rebuildCases, saveFigures, syncCases, syncOne } from './modules/finance/cases.service';
import { createStatement, sendStatement } from './modules/finance/statements.service';
import { FinCustody, FinPayment } from './modules/finance/payments.model';
import { recordPayment, reversePayment } from './modules/finance/payments.service';
import { seedFinanceRevenue } from './seedFinanceRevenue';

/**
 * Finance sample data, slice F1 [FIN §3–§5, §8; DECISIONS §29]. Every supplier, registration number, VAT number, IBAN,
 * invoice number and amount here is invented — the repository is public and carries no real account data.
 *
 * What it leaves behind: one cost centre per department; three suppliers (one with approved bank data, one with a
 * change waiting for the Finance manager); a delegate in Operations; requests in every F1 state («مسودة», «مرسل
 * للمالية», «ملغي»), one of them a «عهدة» for an employee and one on a supplier nobody registered; a sent weekly
 * statement and a draft monthly one.
 *
 * Slice F2 [FIN §5, §12, §15] moves some of them on, each step by the user who may take it: one waits for the Finance
 * manager's approval, one is back with Operations as «يحتاج استكمال», one is approved, one rejected with its reason, one
 * is under review with Finance's figures; the rest stay «مرسل للمالية». The thin stages of the other departments appear
 * in the inbox from their own sample data.
 *
 * Slice F3 [FIN §6, §13; DECISIONS §29 Q8, Q13] pays some of them through the ledger — the Finance employee pays what
 * the Finance manager approved: a subscription paid in part after one payment recorded by mistake was reversed; a
 * «عهدة» handed over and an Operations invoice settled from it; an approved invoice past its due date; and one paid in
 * full and closed. No paying account, ceiling, deadline or alert day is seeded: those are the owner's.
 */
async function reqOf(u: InstanceType<typeof User>): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  return {
    auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
    authz: { resource: 'finance.requests', action: 'view', scope: 'all', departmentIds: [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}
/** A Riyadh calendar day, `offset` days from today. */
const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

export async function seedFinance(): Promise<Record<string, number>> {
  const centres = await ensureDepartmentCostCentres();
  if (await FinRequest.exists({})) return { centres, requests: 0, reviewed: await seedFinanceReview(), paid: await seedFinancePayments(), relinked: await relinkProjects(), invoices: await seedFinanceRevenue() };
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [khalid, fahad, hind, abdulaziz, shahad] = await Promise.all(['khalid', 'fahad', 'hind', 'abdulaziz', 'shahad'].map(byEmail));
  const [ops, marketing] = await Promise.all([Department.findOne({ code: 'ops' }), Department.findOne({ code: 'marketing' })]);
  if (!khalid || !fahad || !hind || !abdulaziz || !shahad || !ops || !marketing) return { centres, requests: 0 };
  const [asKhalid, asFahad, asHind, asAziz, asShahad] = await Promise.all([khalid, fahad, hind, abdulaziz, shahad].map(reqOf));
  let n = 0;
  const file = async (u: InstanceType<typeof User>, name: string) =>
    String((await Attachment.create({ key: `seed/finance-${Date.now()}-${++n}.pdf`, originalName: name, mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: u._id, uploadedAt: new Date() }))._id);

  // ---- The party master [FIN §8]: Finance adds the suppliers; bank data is proposed by one and approved by another.
  const supplier = async (legalNameAr: string, i: number, vat: boolean): Promise<{ _id: string }> => {
    const crNumber = `10100009${String(i).padStart(2, '0')}`;
    // A seed interrupted half-way is run again: the supplier it already added is reused, never added twice.
    const have = await Party.findOne({ crNumber }).select('_id').lean();
    if (have) return { _id: String(have._id) };
    return (await createParty(asShahad, { legalNameAr, roles: ['supplier'], crNumber, ...(vat ? { vatNumber: `30000000${String(i).padStart(2, '0')}00003` } : {}), nationalAddress: 'عنوان تجريبي — الدمام', confirmSameName: true })) as { _id: string };
  };
  const fuel = await supplier('شركة الوقود التجريبية', 1, true);
  const maintenance = await supplier('مؤسسة الصيانة التجريبية', 2, true);
  const printing = await supplier('مطبعة النموذج التجريبية', 3, false);
  let bankChanges = 0;
  if (!(await PartyBankChange.exists({}))) {
    const approved = (await proposeBankChange(asShahad, fuel._id, { bankName: 'بنك تجريبي', accountName: 'شركة الوقود التجريبية', iban: 'SA0000000000000000000101', proofAttachmentId: await file(shahad, 'شهادة-آيبان-تجريبية.pdf'), note: 'بيانات تجريبية' })) as { items: { _id: string }[] };
    await decideBankChange(asAziz, fuel._id, approved.items[0]._id, 'approve');
    await proposeBankChange(asShahad, maintenance._id, { bankName: 'بنك تجريبي', accountName: 'مؤسسة الصيانة التجريبية', iban: 'SA0000000000000000000202', proofAttachmentId: await file(shahad, 'شهادة-آيبان-تجريبية-2.pdf'), note: 'بانتظار اعتماد مدير المالية' });
    bankChanges = 2;
  }

  // ---- «الموظف المفوض» (Q5): the Operations manager names the site supervisor.
  if (!(await FinDelegate.exists({ departmentId: ops._id, userId: fahad._id, revokedAt: null }))) await nameDelegate(asKhalid, { userId: String(fahad._id), departmentId: String(ops._id) });

  // ---- «طلب مالي جديد» [FIN §3] in every F1 state.
  const invoice = async (who: AuthedRequest, u: InstanceType<typeof User>, extra: Record<string, unknown>) =>
    (await createRequest(who, {
      typeCode: 'supplier_invoice',
      invoiceDate: day(-2),
      dueDate: day(21),
      priority: 'normal',
      attachments: [{ attachmentId: await file(u, 'فاتورة-تجريبية.pdf'), kind: 'invoice' }],
      ...extra,
    } as never)) as { _id: string; number: string };
  const send = (who: AuthedRequest, id: string, extra: Record<string, unknown> = {}) => actRequest(who, id, { action: 'send', ...extra } as never);

  // مرسل للمالية — fuel for the vehicles, on the registered supplier.
  const fuelInvoice = await invoice(asKhalid, khalid, { supplier: { partyId: fuel._id }, supplierInvoiceNumber: 'TST-1001', description: 'وقود سيارات التشغيل — فاتورة تجريبية', netHalalas: 400_000, vatRateBp: 1500, vatHalalas: 60_000, totalHalalas: 460_000 });
  await send(asKhalid, fuelInvoice._id);
  // مرسل للمالية — urgent maintenance.
  const repair = await invoice(asKhalid, khalid, { typeCode: 'operating_expense', supplier: { partyId: maintenance._id }, supplierInvoiceNumber: 'TST-2040', description: 'صيانة رافعة الحاويات — فاتورة تجريبية', netHalalas: 1_200_000, vatRateBp: 1500, vatHalalas: 180_000, totalHalalas: 1_380_000, priority: 'urgent', invoiceDate: day(-1) });
  await send(asKhalid, repair._id);
  // مسودة — prepared by the delegate, waiting for the manager to send it.
  await invoice(asFahad, fahad, { supplier: { partyId: fuel._id }, supplierInvoiceNumber: 'TST-1002', description: 'وقود الأسبوع الحالي — جهزها الموظف المفوض', netHalalas: 250_000, vatRateBp: 1500, vatHalalas: 37_500, totalHalalas: 287_500, invoiceDate: day(-1) });
  // مسودة — not complete yet.
  await createRequest(asKhalid, { typeCode: 'other', description: 'مسودة لم تكتمل — بيانات تجريبية' } as never);
  // ملغي — raised by mistake and withdrawn; its invoice number is free again.
  const mistaken = await invoice(asKhalid, khalid, { supplier: { partyId: maintenance._id }, supplierInvoiceNumber: 'TST-2041', description: 'فاتورة رُفعت بالخطأ — بيانات تجريبية', netHalalas: 90_000, vatRateBp: 1500, vatHalalas: 13_500, totalHalalas: 103_500 });
  await send(asKhalid, mistaken._id);
  await actRequest(asKhalid, mistaken._id, { action: 'withdraw', reason: 'رُفعت على القسم الخطأ — بيانات تجريبية' } as never);
  // مرسل للمالية — «عهدة» for an employee of the department (Q13): no supplier, no invoice.
  const payee = (await financeDepartmentEmployees(String(ops._id))).find((e) => e.userId !== String(khalid._id));
  if (payee) {
    const custody = (await createRequest(asKhalid, { typeCode: 'custody', payeeEmployeeId: payee.employeeId, dueDate: day(3), description: 'عهدة نقدية لمشتريات الموقع — بيانات تجريبية', netHalalas: 300_000, vatRateBp: 0, vatHalalas: 0, totalHalalas: 300_000 } as never)) as { _id: string };
    await send(asKhalid, custody._id);
  }
  // مرسل للمالية — Marketing, on a supplier nobody registered yet: flagged for the reviewer (Q9).
  const proposed = await invoice(asHind, hind, { supplier: { proposed: { name: 'استوديو التصوير التجريبي' } }, supplierInvoiceNumber: 'TST-3300', description: 'تصوير منتجات الحملة — فاتورة تجريبية', netHalalas: 500_000, vatRateBp: 1500, vatHalalas: 75_000, totalHalalas: 575_000 });
  await send(asHind, proposed._id);
  // مرسل للمالية — the same supplier and the same amount as last month: the warning was answered with a reason [FIN §13].
  const print1 = await invoice(asHind, hind, { typeCode: 'subscription', supplier: { partyId: printing._id }, supplierInvoiceNumber: 'TST-4101', description: 'اشتراك الطباعة الشهري — فاتورة تجريبية', netHalalas: 150_000, vatRateBp: 0, vatHalalas: 0, totalHalalas: 150_000, invoiceDate: day(-33), dueDate: day(-3) });
  await send(asHind, print1._id);
  const print2 = await invoice(asHind, hind, { typeCode: 'subscription', supplier: { partyId: printing._id }, supplierInvoiceNumber: 'TST-4102', description: 'اشتراك الطباعة الشهري — فاتورة تجريبية', netHalalas: 150_000, vatRateBp: 0, vatHalalas: 0, totalHalalas: 150_000 });
  await send(asHind, print2._id, { duplicateConfirmReason: 'اشتراك شهري بالمبلغ نفسه — فاتورة الشهر التالي' });

  // ---- «كشف فواتير مجمع» [FIN §4 ب]: Marketing's month, sent; Operations' week, still a draft with the delegate's invoice in it.
  const monthly = (await createStatement(asHind, { periodType: 'monthly', date: day(-2), fileAttachmentId: await file(hind, 'كشف-فواتير-تجريبي.pdf'), notes: 'كشف تجريبي' })) as { _id: string };
  await sendStatement(asHind, monthly._id, {});
  await createStatement(asFahad, { departmentId: String(ops._id), periodType: 'weekly', date: day(-1) });

  return { centres, parties: 3, bankChanges, delegates: 1, requests: await FinRequest.countDocuments({}), statements: 2, reviewed: await seedFinanceReview(), paid: await seedFinancePayments(), relinked: await relinkProjects(), invoices: await seedFinanceRevenue() };
}

/**
 * F4 [FIN §9 «تقرير المشاريع»; DECISIONS §29 Q19]: Finance's file mirrors the project a source record is linked to.
 * A local database written before F4 has files without that link: they are re-read from their sources once (Finance's
 * own fields are kept). A fresh database has nothing to re-read.
 */
async function relinkProjects(): Promise<number> {
  if (!(await FinCase.exists({ projectRef: { $exists: false } }))) return 0;
  return rebuildCases();
}

/**
 * F2: the review and approval steps over the sample requests, through the same service the inbox uses — so the
 * segregation of duties holds in the sample data too (shahad reviews, abdulaziz decides). Runs once: a database seeded
 * by F1 gets these steps on its existing requests.
 */
async function seedFinanceReview(): Promise<number> {
  if (await FinCase.exists({ reviewerUserId: { $ne: null } })) return 0;
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [hind, abdulaziz, shahad] = await Promise.all(['hind', 'abdulaziz', 'shahad'].map(byEmail));
  if (!hind || !abdulaziz || !shahad) return 0;
  const [asHind, asAziz, asShahad] = await Promise.all([hind, abdulaziz, shahad].map(reqOf));
  await syncCases();
  const idOf = async (invoiceNumber: string) => {
    const r = await FinRequest.findOne({ supplierInvoiceNumber: invoiceNumber, deletedAt: null, state: 'sent' }).select('_id claimed').lean();
    return r ? { id: String(r._id), net: r.claimed?.netHalalas ?? 0, vat: r.claimed?.vatHalalas ?? 0 } : null;
  };
  const step = (who: AuthedRequest, id: string, action: string, reason?: string) => actOnCase(who, 'fin_request', id, { action, reason, values: {} } as never);
  const figures = (id: string, expenseTypeCode: string, taxCategory: string, net: number, vat: number) => saveFigures(asShahad, 'fin_request', id, { lines: [{ expenseTypeCode, taxCategory, vatRecoverable: true, netHalalas: net, vatHalalas: vat }] } as never);
  let n = 0;
  // بانتظار الاعتماد — the fuel invoice, reviewed and classified, waits for the Finance manager.
  const fuel = await idOf('TST-1001');
  if (fuel) {
    await step(asShahad, fuel.id, 'start_review');
    await figures(fuel.id, 'operational', 'standard', fuel.net, fuel.vat);
    await step(asShahad, fuel.id, 'submit_for_approval');
    n++;
  }
  // يحتاج استكمال — the maintenance invoice is back with Operations for the receipt report.
  const repair = await idOf('TST-2040');
  if (repair) {
    await step(asShahad, repair.id, 'start_review');
    await step(asShahad, repair.id, 'request_completion', 'أرفقوا محضر استلام أعمال الصيانة — بيانات تجريبية');
    n++;
  }
  // معتمد — last month's printing subscription, approved by the Finance manager.
  const print1 = await idOf('TST-4101');
  if (print1) {
    await step(asShahad, print1.id, 'start_review');
    await figures(print1.id, 'administrative', 'out_of_scope', print1.net, print1.vat);
    await step(asShahad, print1.id, 'submit_for_approval');
    await step(asAziz, print1.id, 'approve');
    n++;
  }
  // تحت المراجعة — this month's subscription, with Finance's figures entered.
  const print2 = await idOf('TST-4102');
  if (print2) {
    await step(asShahad, print2.id, 'start_review');
    await figures(print2.id, 'administrative', 'out_of_scope', print2.net, print2.vat);
    n++;
  }
  // مرفوض — an invoice that is not the cooperative's, rejected with its reason.
  if (!(await FinRequest.exists({ supplierInvoiceNumber: 'TST-4200' }))) {
    const printing = await Party.findOne({ crNumber: '1010000903' }).select('_id').lean();
    if (printing) {
      const file = await Attachment.create({ key: `seed/finance-${Date.now()}-f2.pdf`, originalName: 'فاتورة-تجريبية.pdf', mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: hind._id, uploadedAt: new Date() });
      const made = (await createRequest(asHind, { typeCode: 'supplier_invoice', supplier: { partyId: String(printing._id) }, supplierInvoiceNumber: 'TST-4200', invoiceDate: day(-4), dueDate: day(14), description: 'مطبوعات لا تخص الجمعية — فاتورة تجريبية', netHalalas: 80_000, vatRateBp: 0, vatHalalas: 0, totalHalalas: 80_000, priority: 'normal', attachments: [{ attachmentId: String(file._id), kind: 'invoice' }] } as never)) as { _id: string };
      await actRequest(asHind, made._id, { action: 'send' } as never);
      await step(asShahad, made._id, 'start_review');
      await figures(made._id, 'marketing', 'out_of_scope', 80_000, 0);
      await step(asShahad, made._id, 'submit_for_approval');
      await step(asAziz, made._id, 'reject', 'الفاتورة لا تخص الجمعية — بيانات تجريبية');
      n++;
    }
  }
  return n;
}

/**
 * F3: payments, custody and dues over the sample requests, through the services the pages use — so the ledger, the
 * segregation of duties (abdulaziz approves, shahad pays) and the custody balance are real in the sample data. Runs
 * once: a database seeded by F1 or F2 gets these steps on its existing requests.
 */
async function seedFinancePayments(): Promise<number> {
  // A database seeded before the ledger existed: a file that shows a paid amount with no payment date has no ledger
  // row yet — read it again from its source, which adopts the source's own payment once.
  for (const c of await FinCase.find({ paidHalalas: { $gt: 0 }, lastPaidAt: null }).select('sourceType sourceId').lean()) await syncOne(c.sourceType as never, c.sourceId);
  if ((await FinPayment.exists({ sourceType: 'fin_request' })) || (await FinCustody.exists({}))) return 0;
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [khalid, hind, abdulaziz, shahad] = await Promise.all(['khalid', 'hind', 'abdulaziz', 'shahad'].map(byEmail));
  if (!khalid || !hind || !abdulaziz || !shahad) return 0;
  const [asKhalid, asHind, asAziz, asShahad] = await Promise.all([khalid, hind, abdulaziz, shahad].map(reqOf));
  await syncCases();
  let files = 0;
  const file = async (u: InstanceType<typeof User>, name: string) =>
    String((await Attachment.create({ key: `seed/finance-f3-${Date.now()}-${++files}.pdf`, originalName: name, mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: u._id, uploadedAt: new Date() }))._id);
  const step = (who: AuthedRequest, id: string, action: string, reason?: string) => actOnCase(who, 'fin_request', id, { action, reason, values: {} } as never);
  const figures = (id: string, expenseTypeCode: string, taxCategory: string, net: number, vat: number) => saveFigures(asShahad, 'fin_request', id, { lines: [{ expenseTypeCode, taxCategory, vatRecoverable: true, netHalalas: net, vatHalalas: vat }] } as never);
  /** Reviewed by the Finance employee and approved by the Finance manager. */
  const approve = async (id: string, expenseTypeCode: string, taxCategory: string, net: number, vat: number) => {
    await step(asShahad, id, 'start_review');
    await figures(id, expenseTypeCode, taxCategory, net, vat);
    await step(asShahad, id, 'submit_for_approval');
    await step(asAziz, id, 'approve');
  };
  const pay = async (id: string, amountHalalas: number, method: string, reference: string, note?: string) =>
    (await recordPayment(asShahad, 'fin_request', id, { amountHalalas, paidAt: day(0), method, reference, proofAttachmentId: await file(shahad, 'إثبات-دفع-تجريبي.pdf'), ...(note ? { note } : {}) } as never)).payment as { _id: unknown };
  const sent = async (who: AuthedRequest, u: InstanceType<typeof User>, extra: Record<string, unknown>) => {
    const made = (await createRequest(who, { typeCode: 'supplier_invoice', priority: 'normal', attachments: [{ attachmentId: await file(u, 'فاتورة-تجريبية.pdf'), kind: 'invoice' }], ...extra } as never)) as { _id: string };
    await actRequest(who, made._id, { action: 'send' } as never);
    return made._id;
  };
  const party = async (crNumber: string) => {
    const p = await Party.findOne({ crNumber }).select('_id').lean();
    return p ? String(p._id) : null;
  };
  const [fuel, maintenance, printing] = await Promise.all([party('1010000901'), party('1010000902'), party('1010000903')]);
  let n = 0;

  // مدفوع جزئياً — last month's printing subscription: a payment recorded by mistake is reversed, then half is paid.
  const print1 = await FinRequest.findOne({ supplierInvoiceNumber: 'TST-4101', deletedAt: null, state: { $in: ['approved', 'awaiting_payment'] } }).select('_id').lean();
  const print1Case = print1 ? await FinCase.findOne({ sourceType: 'fin_request', sourceId: String(print1._id) }).select('approvedHalalas').lean() : null;
  if (print1 && print1Case?.approvedHalalas) {
    const half = Math.floor(print1Case.approvedHalalas / 2);
    const wrong = await pay(String(print1._id), print1Case.approvedHalalas, 'bank_transfer', 'TRF-TEST-0001');
    await reversePayment(asShahad, String(wrong._id), 'سُجّل المبلغ كاملاً والتحويل كان لنصفه — بيانات تجريبية');
    await pay(String(print1._id), half, 'bank_transfer', 'TRF-TEST-0002', 'الدفعة الأولى — بيانات تجريبية');
    n++;
  }

  // «عهدة» (Q13): approved, handed over in cash — the custody opens; an Operations invoice is then settled from it.
  const custodyRequest = await FinRequest.findOne({ typeCode: 'custody', deletedAt: null, state: 'sent' }).select('_id claimed').lean();
  if (custodyRequest?.claimed?.totalHalalas) {
    const id = String(custodyRequest._id);
    await approve(id, 'operational', 'out_of_scope', custodyRequest.claimed.totalHalalas, 0);
    await pay(id, custodyRequest.claimed.totalHalalas, 'cash', '', 'سُلّمت نقداً للموظف — بيانات تجريبية');
    const custody = await FinCustody.findOne({ requestId: custodyRequest._id }).select('_id').lean();
    if (custody && maintenance) {
      const settled = await sent(asKhalid, khalid, { supplier: { partyId: maintenance }, supplierInvoiceNumber: 'TST-2050', invoiceDate: day(-1), dueDate: day(10), custodyId: String(custody._id), description: 'قطع غيار دُفعت من العهدة — فاتورة تجريبية', netHalalas: 80_000, vatRateBp: 1500, vatHalalas: 12_000, totalHalalas: 92_000 });
      await approve(settled, 'maintenance', 'standard', 80_000, 12_000);
    }
    n++;
  }

  // متأخر — approved and not paid, past its due date: it leads «المستحقات».
  if (fuel && !(await FinRequest.exists({ supplierInvoiceNumber: 'TST-1000' }))) {
    const late = await sent(asKhalid, khalid, { supplier: { partyId: fuel }, supplierInvoiceNumber: 'TST-1000', invoiceDate: day(-40), dueDate: day(-6), description: 'وقود الشهر الماضي — فاتورة تجريبية متأخرة', netHalalas: 200_000, vatRateBp: 1500, vatHalalas: 30_000, totalHalalas: 230_000 });
    await approve(late, 'operational', 'standard', 200_000, 30_000);
    n++;
  }

  // مغلق — paid in full by card and closed: nothing on it changes any more.
  if (printing && !(await FinRequest.exists({ supplierInvoiceNumber: 'TST-4090' }))) {
    const done = await sent(asHind, hind, { supplier: { partyId: printing }, supplierInvoiceNumber: 'TST-4090', invoiceDate: day(-30), dueDate: day(-9), description: 'مطبوعات فعالية سابقة — فاتورة تجريبية', netHalalas: 120_000, vatRateBp: 0, vatHalalas: 0, totalHalalas: 120_000 });
    await approve(done, 'marketing', 'out_of_scope', 120_000, 0);
    await pay(done, 120_000, 'card', 'CARD-TEST-0003');
    await step(asShahad, done, 'close');
    n++;
  }
  return n;
}
