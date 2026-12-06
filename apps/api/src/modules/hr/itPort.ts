import { Types } from 'mongoose';
import { itStatusOfOffboarding, type ItActionDescriptor } from '@eayni/shared';
import { forbidden, notFound } from '../../core/http/errors';
import { actorFrom } from '../../core/http/context';
import { can } from '../../core/rbac/authorize';
import { riyadhDayEndOf } from '../../core/dates/businessDays';
import type { ItSourceDetail, ItSourcePort, ItSourceRow } from '../it/ports';
import { Custody, Employee } from './model';
import { Offboarding } from './offboarding.model';
import { confirmItClosure } from './offboarding.service';

/**
 * The IT step of an end of service in the IT inbox [HR §3.10.6 «إغلاق الحسابات والصلاحيات»; DECISIONS §22 H3b note 3,
 * §32 Q1, Q31]. The end of service stays HR's record (`EOS-…`) with its step and task; IT confirms through HR's own
 * `confirmItClosure` — the same door as «إغلاق حسابات المنتهية خدمتهم», under the same `it.offboarding:edit` right.
 * The employee who is leaving never confirms his own closure (plan §5.3).
 */
const OID = /^[0-9a-f]{24}$/i;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function toRows(docs: any[]): Promise<ItSourceRow[]> {
  if (!docs.length) return [];
  const emps = new Map((await Employee.find({ _id: { $in: docs.map((d) => d.employeeId) } }).select('fullNameAr employeeNumber userId departmentId').lean()).map((e) => [String(e._id), e]));
  return docs.map((o) => {
    const e = emps.get(String(o.employeeId));
    const confirmed = !!o.steps?.it_closure?.done;
    return {
      sourceType: 'offboarding',
      sourceId: String(o._id),
      number: o.number,
      title: `إغلاق حسابات وصلاحيات: ${e?.fullNameAr ?? ''}`,
      typeCode: 'offboarding',
      typeAr: 'إنهاء خدمة',
      requesterUserId: null,
      requesterName: e?.fullNameAr ?? '',
      departmentId: o.departmentId ? String(o.departmentId) : e?.departmentId ? String(e.departmentId) : null,
      priority: null,
      state: confirmed ? 'it_confirmed' : 'it_requested',
      stateAr: confirmed ? 'أُكِّد إغلاق الحسابات' : 'بانتظار إغلاق الحسابات',
      status: itStatusOfOffboarding(confirmed),
      assigneeUserId: null,
      createdAt: o.it?.requestedAt ?? o.updatedAt,
      processingStartedAt: null,
      resolvedAt: o.it?.confirmedAt ?? (confirmed ? (o.steps?.it_closure?.at ?? null) : null),
      closedAt: o.it?.confirmedAt ?? null,
      rating: null,
      autoClosed: false,
      sourceDueAt: o.lastWorkingDay ? riyadhDayEndOf(o.lastWorkingDay) : null,
      sourceDueLabelAr: 'آخر يوم عمل',
      excludedUserIds: e?.userId ? [String(e.userId)] : [],
      updatedAt: o.updatedAt,
    } satisfies ItSourceRow;
  });
}

async function load(id: string) {
  const o = OID.test(id) ? await Offboarding.findOne({ _id: id, deletedAt: null, 'it.requestedAt': { $ne: null } }) : null;
  if (!o) throw notFound('إنهاء الخدمة غير موجود في وارد التقنية');
  return o;
}

export const offboardingItPort: ItSourcePort = {
  sourceType: 'offboarding',
  async rows({ ids, limit = 5000 }) {
    const f: Record<string, unknown> = { deletedAt: null, 'it.requestedAt': { $ne: null } };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    return toRows(await Offboarding.find(f).sort({ 'it.requestedAt': -1 }).limit(limit).lean());
  },
  async detail(req, id): Promise<ItSourceDetail> {
    const o = await load(id);
    const [row] = await toRows([o.toObject()]);
    const e = await Employee.findById(o.employeeId).select('fullNameAr employeeNumber').lean();
    // The custody still open (HR's register). IT's devices are the rows with `assetId` (it2, DECISIONS §32 Q14):
    // «أُرجعت الأجهزة» is computed from them, never ticked (Q31).
    const open = await Custody.find({ employeeId: o.employeeId, returnedAt: null }).select('itemName assetTag serialNumber assetId').lean();
    const devices = open.filter((c) => c.assetId);
    const mayEdit = await can(req.auth.user, 'it.offboarding', 'edit');
    const self = row.excludedUserIds.includes(String(req.auth.user._id));
    const actions: ItActionDescriptor[] =
      mayEdit && !self && o.state === 'approved' && !o.steps?.it_closure?.done
        ? [
            {
              code: 'confirm',
              labelAr: 'تأكيد إغلاق الحسابات والصلاحيات',
              requireReason: false,
              fields: [{ key: 'note', kind: 'textarea', labelAr: 'ملاحظة', required: false }],
            },
          ]
        : [];
    return {
      row,
      facts: [
        { labelAr: 'الموظف', value: `${e?.fullNameAr ?? ''}${e?.employeeNumber ? ` — ${e.employeeNumber}` : ''}` },
        { labelAr: 'آخر يوم عمل', value: o.lastWorkingDay },
        { labelAr: 'الأجهزة التقنية لدى الموظف', value: devices.map((c) => [c.itemName, c.assetTag, c.serialNumber].filter(Boolean).join(' — ')).join('، ') || 'لا شيء' },
        { labelAr: 'عهد أخرى مفتوحة في سجل العهد', value: open.filter((c) => !c.assetId).map((c) => [c.itemName, c.assetTag, c.serialNumber].filter(Boolean).join(' — ')).join('، ') },
        { labelAr: 'ملاحظة التقنية', value: o.it?.note ?? '' },
        {
          labelAr: 'أُرجعت الأجهزة',
          value: o.steps?.it_closure?.done ? (o.it?.assetsReturned ? 'نعم' : 'لا') : devices.length ? `لا — ${devices.length} لدى الموظف` : 'نعم',
        },
      ].filter((f) => f.value),
      attachmentIds: [],
      log: [
        ...(o.it?.requestedAt ? [{ at: o.it.requestedAt, byName: 'الموارد البشرية', labelAr: 'طُلب إغلاق الحسابات والصلاحيات', note: '' }] : []),
        ...(o.it?.confirmedAt ? [{ at: o.it.confirmedAt, byName: '', labelAr: 'أُكِّد إغلاق الحسابات والصلاحيات', note: o.it.note ?? '' }] : []),
      ],
      actions,
      sourceLink: `/it/offboarding`,
    };
  },
  async act(req, id, input) {
    const o = await load(id);
    // HR's rule: `it.offboarding:edit` (IT members and the system admin) is the gate; the leaving employee never confirms.
    if (!(await can(req.auth.user, 'it.offboarding', 'edit'))) throw forbidden('تأكيد إغلاق الحسابات لموظفي التقنية');
    const e = await Employee.findById(o.employeeId).select('userId').lean();
    if (e?.userId && String(e.userId) === String(req.auth.user._id)) throw forbidden('لا يؤكد الموظف إغلاق حساباته بنفسه');
    if (input.action !== 'confirm') throw forbidden('الإجراء المتاح للتقنية على إنهاء الخدمة هو تأكيد إغلاق الحسابات');
    // Q31: computed from the devices still held — never typed.
    const held = await Custody.countDocuments({ employeeId: o.employeeId, returnedAt: null, assetId: { $ne: null } });
    await confirmItClosure(o, { note: input.note, assetsReturned: held === 0 }, req.auth.user, actorFrom(req));
  },
};
