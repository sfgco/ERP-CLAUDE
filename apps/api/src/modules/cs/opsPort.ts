import { Types } from 'mongoose';
import type { OpsActionDescriptor, OpsActionField, OpsPhase } from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import { csCustomerCards } from '../crm/service';
import type { OpsSourceDetail, OpsSourcePort, OpsSourceRow } from '../ops/ports';
import { CsTransfer } from './model';
import { assignTransfer, cards, getTransfer, transferAction } from './transfers.service';

/**
 * Customer Service transfers to «التشغيل» in the Operations intake [OPS §2.1 «خدمة العملاء: طلبات الجمع والاستفسارات
 * التشغيلية المحالة للتنفيذ», §4; CS §6.7; DECISIONS §28 Q14]. The transfer stays Customer Service's record (its states,
 * «only CS closes»); Operations acts as the receiving department through `transferAction` / `assignTransfer`.
 */
const RECEIVING = ['start', 'ask_cs', 'complete', 'return_misrouted'];

export function csPhase(state: string, t: { misrouted?: { at?: Date | null } | null; withdrawn?: boolean | null }): OpsPhase {
  if (state === 'new') return 'new';
  if (state === 'in_progress') return 'in_progress';
  if (state === 'awaiting_reply') return 'waiting';
  if (state === 'returned' || t.withdrawn || t.misrouted?.at) return 'closed';
  return 'completed';
}

const F = (key: string, kind: OpsActionField['kind'], labelAr: string, required = false): OpsActionField => ({ key, kind, labelAr, required });
const fieldsFor = (code: string): OpsActionField[] => (code === 'complete' ? [F('result', 'textarea', 'نتيجة المعالجة', true), F('attachmentIds', 'files', 'المرفقات')] : []);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function toRows(docs: any[]): Promise<OpsSourceRow[]> {
  if (!docs.length) return [];
  const [items, customers] = await Promise.all([cards(docs, 'receiving'), csCustomerCards(docs.map((d) => d.customerId))]);
  return items.map((c, i) => {
    const d = docs[i];
    const cust = d.customerId ? customers.get(String(d.customerId)) : undefined;
    return {
      sourceType: 'cs_transfer',
      sourceId: c._id,
      number: c.number,
      departmentCode: 'cs',
      referredAt: c.transferredAt,
      beneficiary: { name: c.customerName, ...(d.customerId ? { customerId: String(d.customerId) } : {}) },
      serviceType: c.topic,
      serviceAr: c.topic,
      region: cust?.region ?? '',
      city: cust?.city ?? '',
      address: '',
      locationUrl: '',
      requestedAt: c.targetDate ? new Date(`${c.targetDate}T00:00:00+03:00`) : null,
      scheduledAt: null,
      state: c.state,
      stateAr: c.stateAr,
      phase: csPhase(c.state, d),
      dueAt: c.targetDate && c.pending ? new Date(new Date(`${c.targetDate}T00:00:00+03:00`).getTime() + 24 * 3600_000) : null,
      sourceAssigneeUserId: c.assigneeUserId,
      followerUserIds: [c.followUpUserId],
      updatedAt: d.updatedAt,
    } satisfies OpsSourceRow;
  });
}

export const csTransferOpsPort: OpsSourcePort = {
  sourceType: 'cs_transfer',
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { deletedAt: null, toDepartmentCode: 'ops' };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    return toRows(await CsTransfer.find(f).sort({ updatedAt: 1 }).limit(limit).lean());
  },
  async detail(req, id): Promise<OpsSourceDetail> {
    const t = await getTransfer(req, id);
    const [row] = await toRows([await CsTransfer.findById(id).lean()]);
    const actions: OpsActionDescriptor[] = t.actions
      .filter((a) => RECEIVING.includes(a.code))
      .map((a) => ({ code: a.code, labelAr: a.labelAr, requireReason: a.requireReason, fields: fieldsFor(a.code) }));
    if (t.can.take) actions.unshift({ code: 'take', labelAr: 'استلام الطلب', requireReason: false, fields: [] });
    return {
      row,
      facts: [
        { labelAr: 'العميل', value: `${t.customerName}${t.customerNumber ? ` — ${t.customerNumber}` : ''}` },
        { labelAr: 'نوع الطلب', value: t.topic },
        { labelAr: 'مستوى الأهمية', value: t.importanceAr },
        { labelAr: 'الوصف', value: t.description },
        { labelAr: 'الموظف المسؤول عن المتابعة', value: t.followUpName },
        { labelAr: 'الموعد المستهدف للمعالجة', value: t.targetDate ?? '' },
        { labelAr: 'استفسار القسم', value: t.question },
        { labelAr: 'رد خدمة العملاء', value: t.answer },
        { labelAr: 'نتيجة المعالجة', value: t.result },
      ].filter((f) => f.value),
      attachmentIds: [...t.attachmentIds, ...t.resultAttachmentIds],
      log: t.log.map((e) => ({ at: e.at, byName: e.byName, labelAr: e.to ?? e.type, note: e.note })),
      actions,
      sourceLink: `/cs/transfers/${id}`,
      extra: { canAssign: t.can.assign },
    };
  },
  async act(req, id, input) {
    if (input.action === 'take') return void (await assignTransfer(req, id, String(req.auth.user._id)));
    if (!RECEIVING.includes(input.action)) throw badRequest('إغلاق الطلب وسحبه وإعادته من صلاحيات خدمة العملاء');
    const v = input.values;
    await transferAction(req, id, {
      action: input.action,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.action === 'complete' ? { result: typeof v.result === 'string' ? v.result : undefined, attachmentIds: Array.isArray(v.attachmentIds) ? (v.attachmentIds as string[]) : undefined } : {}),
    });
  },
  async assign(req, id, userId) {
    await assignTransfer(req, id, userId);
  },
};
