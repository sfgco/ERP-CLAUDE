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
import { createStatement, sendStatement } from './modules/finance/statements.service';

/**
 * Finance sample data, slice F1 [FIN §3–§5, §8; DECISIONS §29]. Every supplier, registration number, VAT number, IBAN,
 * invoice number and amount here is invented — the repository is public and carries no real account data.
 *
 * What it leaves behind: one cost centre per department; three suppliers (one with approved bank data, one with a
 * change waiting for the Finance manager); a delegate in Operations; requests in every F1 state («مسودة», «مرسل
 * للمالية», «ملغي»), one of them a «عهدة» for an employee and one on a supplier nobody registered; a sent weekly
 * statement and a draft monthly one.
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
  if (await FinRequest.exists({})) return { centres, requests: 0 };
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

  return { centres, parties: 3, bankChanges, delegates: 1, requests: await FinRequest.countDocuments({}), statements: 2 };
}
