import type { RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import { Attachment } from './core/files/model';
import type { AuthedRequest } from './core/http/context';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import { Customer } from './modules/crm/model';
import { PriceItem } from './modules/sales/pricing.model';
import { createQuote, respondQuote, sendQuote, submitQuote } from './modules/sales/quotes.service';
import { requestBilling } from './modules/sales/billing';
import { Invoice } from './modules/finance/invoices.model';
import { createDraft, decideOther, discardDraft, issueDraft, sendInvoice } from './modules/finance/invoiceDrafts.service';

/**
 * Finance phase 2 sample data, slice F5 [FIN §7 ب; DECISIONS §30 Q1–Q3, Q10, Q11]. Every customer, number and amount is
 * invented — the repository is public. What it leaves for the walk:
 * - an order the rep marked «طلب فوترة», with a draft Finance prepared on it (the row stays in «جاهز للفوترة»);
 * - an order invoiced through a draft issued with the program's number and PDF, then sent (a «مسوّدة لم تُرسل» e-mail);
 * - a draft discarded with its reason (numberless, kept);
 * - three «أخرى» drafts: awaiting the Finance manager, approved (ready to issue), rejected with the manager's reason;
 * - an order nobody touched, so «جاهز للفوترة» has an untouched row; the Sales and Sustainability samples add the
 *   partly invoiced order, the contract and the approved initiative revenue.
 * No seller profile and no payment terms are seeded: both are the owner's («مؤقت حتى اعتماد المالك»).
 */
async function reqOf(u: InstanceType<typeof User>, resource: string, action: 'view' | 'create' | 'edit' | 'approve'): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, resource, action, String(u._id));
  const roleCodes = await roleCodesOf(u.roles as RoleAssignment[], deptId);
  return {
    auth: { user: u, roleCodes, ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
    authz: { resource, action, scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}
const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

export async function seedFinanceRevenue(): Promise<number> {
  if (await Invoice.exists({ $or: [{ status: { $in: ['draft', 'discarded'] } }, { externalNumber: /^PRG-SEED-/ }] })) return 0;
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [reem, shahad, abdulaziz] = await Promise.all(['reem', 'shahad', 'abdulaziz'].map(byEmail));
  const [gulf, school] = await Promise.all([Customer.findOne({ email: 'info@gulfpack.example' }).lean(), Customer.findOne({ nameAr: /الرواد/ }).lean()]);
  const [cardboard, container] = await Promise.all([PriceItem.findOne({ nameAr: 'كرتون' }).lean(), PriceItem.findOne({ nameAr: 'حاوية 1100 لتر' }).lean()]);
  if (!reem || !shahad || !abdulaziz || !gulf || !cardboard || !container) return 0;
  const [asReem, asShahad, asAziz] = await Promise.all([reqOf(reem, 'sales.quotes', 'create'), reqOf(shahad, 'finance.invoices', 'create'), reqOf(abdulaziz, 'finance.invoices', 'create')]);
  const pdf = async (name: string) =>
    String((await Attachment.create({ key: `seed/finance-f5-${Date.now()}-${name}`, originalName: name, mimeType: 'application/pdf', size: 4096, status: 'uploaded', uploadedBy: shahad._id, uploadedAt: new Date() }))._id);

  /** An approved sales order: quote → approved (no discount) → sent → accepted. */
  const order = async (customerId: string, itemId: string, quantity: number) => {
    const q = await createQuote(asReem, { customerId, lines: [{ itemId, quantity }], attachmentIds: [] } as never);
    await submitQuote(asReem, String(q._id));
    await sendQuote(asReem, String(q._id), { to: ['buyer@customer.example'], cc: [], attachmentIds: [] } as never);
    const accepted = (await respondQuote(asReem, String(q._id), { response: 'accepted' } as never)) as { salesOrder?: { _id: unknown } };
    return String(accepted.salesOrder?._id);
  };
  let n = 0;

  // 1. «طلب فوترة» from the rep, and the draft Finance prepared on it.
  const requested = await order(String(gulf._id), String(cardboard._id), 3);
  await requestBilling(await reqOf(reem, 'sales.quotes', 'edit'), 'order', requested, 'تم التسليم للعميل — نموذج تجريبي');
  await createDraft(asShahad, { source: 'order', salesOrderId: requested, kind: 'tax', supplyDate: day(-1) });
  n++;

  // 2. Issued in the program, recorded here with its number and PDF, then sent to the customer (draft e-mail).
  const issuedOrder = await order(String(gulf._id), String(container._id), 10);
  const d2 = (await createDraft(asShahad, { source: 'order', salesOrderId: issuedOrder, kind: 'tax', supplyDate: day(-3) })) as { _id: unknown };
  await issueDraft(asShahad, String(d2._id), { externalNumber: 'PRG-SEED-0001', issueDateTime: new Date(Date.now() - 2 * 86_400_000).toISOString(), dueDate: day(28), pdfAttachmentId: await pdf('فاتورة-البرنامج-تجريبية.pdf') });
  await sendInvoice(asShahad, String(d2._id), { to: ['ap@gulfpack.example'], note: 'مرفق ملف الفاتورة — نموذج تجريبي' });
  n++;

  // 3. A discarded draft: prepared on the wrong order, kept with its reason and no number.
  const wrong = await order(String((school ?? gulf)._id), String(container._id), 2);
  const d3 = (await createDraft(asShahad, { source: 'order', salesOrderId: wrong, kind: 'tax' })) as { _id: unknown };
  await discardDraft(asShahad, String(d3._id), 'أُعدّت قبل تعديل الكمية مع العميل — نموذج تجريبي');
  n++;

  // 4. «أخرى» in its three states — the Finance employee prepares, the Finance manager decides.
  const other = (reason: string, desc: string, halalas: number) =>
    createDraft(asShahad, { source: 'other', customerId: String(gulf._id), otherReason: reason, kind: 'tax', lines: [{ descriptionAr: desc, unit: 'piece', quantity: 1, unitPriceHalalas: halalas }] }) as Promise<{ _id: unknown }>;
  await other('خدمة استشارية لمرة واحدة دون عرض سعر — نموذج تجريبي', 'جلسة توعية بيئية للموظفين', 1_500_00);
  const approved = await other('بيع مخزون حاويات مستعملة بعد الجرد — نموذج تجريبي', 'حاويات مستعملة', 4_000_00);
  await decideOther(asAziz, String(approved._id), { decision: 'approve', note: 'معتمد — نموذج تجريبي' });
  const rejected = await other('رسوم نقل إضافية — نموذج تجريبي', 'رسوم نقل', 900_00);
  await decideOther(asAziz, String(rejected._id), { decision: 'reject', note: 'تُضاف على أمر البيع لا بفاتورة مستقلة — نموذج تجريبي' });
  n += 3;

  // 5. An approved order nobody has touched yet: a plain row in «جاهز للفوترة».
  await order(String(gulf._id), String(cardboard._id), 1);
  return n;
}
