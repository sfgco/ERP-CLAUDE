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

/**
 * IT sample data [IT §7.1; DECISIONS §32]. Every name, customer and reason here is invented — the repository is public
 * and carries no real account, system or access detail.
 *
 * What it adds to what the other seeds already left in IT's inbox (the employees' IT tickets of `seedTickets` in every
 * state, and the approved end of service of `seedH3b` waiting for its accounts to be closed): two Customer Service
 * transfers to «التقنية» — one «جديد», one taken and started by IT staff — and the closing checklist begun on the end
 * of service. No target time is seeded: those are the owner's (Q3).
 */
async function reqOf(u: InstanceType<typeof User>, resource = 'cs.conversations'): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, resource, 'view', String(u._id));
  return {
    auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
    authz: { resource, action: 'view', scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}
const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });

export async function seedIt(): Promise<Record<string, number>> {
  const it1 = await seedItIt1();
  return { ...it1 };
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
