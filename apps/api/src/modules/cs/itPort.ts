import { Types } from 'mongoose';
import { CS_LOG_AR, itStatusOfTransfer, type ItActionDescriptor, type ItActionField, type ItPriority } from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import type { ItSourceDetail, ItSourcePort, ItSourceRow } from '../it/ports';
import { CsTransfer } from './model';
import { csDepartmentId } from './access';
import { assignTransfer, cards, getTransfer, transferAction } from './transfers.service';

/**
 * Customer Service transfers to «التقنية» in the IT inbox [CS §6.7 «التقنية: مشاكل التطبيق، الحسابات، تسجيل الدخول»;
 * DECISIONS §27, §32 Q1, Q4]. The transfer stays Customer Service's record (its number, states and «only CS closes»);
 * IT acts as the receiving department through `transferAction` / `assignTransfer` — the same doors as «الوارد من خدمة
 * العملاء», so the receiving rules (who receives, who assigns) are CS's.
 */
const RECEIVING = ['start', 'ask_cs', 'complete', 'return_misrouted'];
const F = (key: string, kind: ItActionField['kind'], labelAr: string, required = false): ItActionField => ({ key, kind, labelAr, required });
const fieldsFor = (code: string): ItActionField[] =>
  code === 'complete' ? [F('result', 'textarea', 'نتيجة المعالجة', true), F('attachmentIds', 'files', 'المرفقات')] : code === 'assign' ? [F('assigneeUserId', 'user', 'الموظف المكلّف', true)] : [];
const PRIORITY: Record<string, ItPriority> = { high: 'high', medium: 'medium', low: 'low' };
const endOfDay = (day: string) => new Date(new Date(`${day}T00:00:00+03:00`).getTime() + 24 * 3600_000);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function toRows(docs: any[]): Promise<ItSourceRow[]> {
  if (!docs.length) return [];
  const [items, csDept] = await Promise.all([cards(docs, 'receiving'), csDepartmentId()]);
  return items.map((c, i) => {
    const d = docs[i];
    return {
      sourceType: 'cs_transfer',
      sourceId: c._id,
      number: c.number,
      title: `${c.topic} — ${c.customerName}`,
      typeCode: c.topic,
      typeAr: c.topic,
      requesterUserId: c.followUpUserId,
      requesterName: c.followUpName,
      departmentId: csDept,
      priority: PRIORITY[c.priority] ?? null,
      state: c.state,
      stateAr: c.stateAr,
      status: itStatusOfTransfer(c.state),
      assigneeUserId: c.assigneeUserId,
      createdAt: c.transferredAt,
      processingStartedAt: null,
      resolvedAt: c.resultAt,
      closedAt: c.closedAt,
      rating: null,
      autoClosed: false,
      sourceDueAt: c.targetDate ? endOfDay(c.targetDate) : null,
      sourceDueLabelAr: c.targetDate ? 'الموعد المستهدف لدى خدمة العملاء' : '',
      excludedUserIds: [c.followUpUserId],
      updatedAt: d.updatedAt,
    } satisfies ItSourceRow;
  });
}

export const csTransferItPort: ItSourcePort = {
  sourceType: 'cs_transfer',
  async rows({ ids, limit = 5000 }) {
    const f: Record<string, unknown> = { deletedAt: null, toDepartmentCode: 'it' };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    return toRows(await CsTransfer.find(f).sort({ transferredAt: -1 }).limit(limit).lean());
  },
  async detail(req, id): Promise<ItSourceDetail> {
    const doc = Types.ObjectId.isValid(id) ? await CsTransfer.findOne({ _id: id, deletedAt: null, toDepartmentCode: 'it' }).lean() : null;
    if (!doc) throw notFound('الإحالة غير موجودة في وارد التقنية');
    const t = await getTransfer(req, id);
    const [row] = await toRows([doc]);
    const actions: ItActionDescriptor[] = t.actions
      .filter((a) => RECEIVING.includes(a.code))
      .map((a) => ({ code: a.code, labelAr: a.labelAr, requireReason: !!a.requireReason, fields: fieldsFor(a.code) }));
    if (t.can.take) actions.unshift({ code: 'take', labelAr: 'استلام الطلب', requireReason: false, fields: [] });
    if (t.can.assign) actions.push({ code: 'assign', labelAr: 'إسناد', requireReason: false, fields: fieldsFor('assign') });
    return {
      row,
      facts: [
        { labelAr: 'العميل', value: `${t.customerName}${t.customerNumber ? ` — ${t.customerNumber}` : ''}` },
        { labelAr: 'موضوع الإحالة', value: t.topic },
        { labelAr: 'مستوى الأهمية', value: t.importanceAr },
        { labelAr: 'الوصف', value: t.description },
        { labelAr: 'الموظف المسؤول عن المتابعة', value: t.followUpName },
        { labelAr: 'الموعد المستهدف للمعالجة', value: t.targetDate ?? '' },
        { labelAr: 'استفسار القسم', value: t.question },
        { labelAr: 'رد خدمة العملاء', value: t.answer },
        { labelAr: 'نتيجة المعالجة', value: t.result },
      ].filter((f) => f.value),
      attachmentIds: [...t.attachmentIds, ...t.resultAttachmentIds],
      log: t.log.map((e) => ({ at: e.at, byName: e.byName, labelAr: e.to ?? CS_LOG_AR[e.type] ?? 'غير معروف', note: e.note ?? '' })),
      actions,
      sourceLink: `/cs/transfers/${id}`,
    };
  },
  async act(req, id, input) {
    const v = input.values ?? {};
    if (input.action === 'take') return void (await assignTransfer(req, id, String(req.auth.user._id)));
    if (input.action === 'assign') {
      const a = typeof v.assigneeUserId === 'string' ? v.assigneeUserId : '';
      // CS decides who may assign (the receiving manager) before the field is read.
      const t = await getTransfer(req, id);
      if (!t.can.assign) throw forbidden('يُسند الإحالةَ مديرُ القسم المستلم ما دامت مفتوحة');
      if (!Types.ObjectId.isValid(a)) throw badRequest('اختر الموظف المكلّف', [{ path: 'values.assigneeUserId', message: 'اختر الموظف المكلّف' }]);
      return void (await assignTransfer(req, id, a));
    }
    if (!RECEIVING.includes(input.action)) throw badRequest('إغلاق الإحالة وسحبها والرد عليها من صلاحيات خدمة العملاء');
    await transferAction(req, id, {
      action: input.action,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.action === 'complete' ? { result: typeof v.result === 'string' ? v.result : undefined, attachmentIds: Array.isArray(v.attachmentIds) ? (v.attachmentIds as string[]) : undefined } : {}),
    });
  },
};
