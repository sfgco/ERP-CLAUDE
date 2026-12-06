import type { RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import type { AuthedRequest } from './core/http/context';
import { roleCodesOf } from './core/rbac/service';
import { PrcRequest } from './modules/procurement/model';
import { createRequest, requestAction } from './modules/procurement/requests.service';
import { actOnCase, rebuildCases } from './modules/procurement/cases.service';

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

export async function seedProcurement(): Promise<Record<string, number>> {
  if (await PrcRequest.exists({})) return { requests: 0, cases: await rebuildCases() };
  const byEmail = (n: string) => User.findOne({ email: `${n}@eayni.local`, status: 'active' });
  const [khalid, fahad, hind, sultan, nasser, talal] = await Promise.all(['khalid', 'fahad', 'hind', 'sultan', 'nasser', 'talal'].map(byEmail));
  if (!khalid || !fahad || !hind || !sultan || !nasser) return { requests: 0, cases: await rebuildCases() };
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

  return { requests: 8, cases: await rebuildCases() };
}
