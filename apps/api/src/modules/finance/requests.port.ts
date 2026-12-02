import { Types } from 'mongoose';
import { FIN_REQUEST_STATE_AR, type FinActionDescriptor, type FinRequestState } from '@eayni/shared';
import { availableTransitions, getWorkflow } from '../../core/workflow/engine';
import { departmentNames } from './access';
import type { FinSourceDetail, FinSourcePort, FinSourceRow } from './ports';
import { FinRequest } from './requests.model';
import { getRequest, load, relationsFor, type Doc } from './requests.service';
import { FINANCE_STEPS, STEP_OF, financeStep, type FinanceStepCode } from './review.service';
import { FIN_REQUEST_WORKFLOW } from './workflows';

/**
 * The department financial request read through the same port as every other source [FIN §3, §5; DECISIONS §29 Q2]:
 * the inbox treats Finance's own request type and the thin stages of other modules alike.
 */
const sar = (h?: number | null) => (typeof h === 'number' ? `${(h / 100).toFixed(2)} ريال` : '');

async function toRows(docs: Doc[]): Promise<FinSourceRow[]> {
  if (!docs.length) return [];
  const depts = await departmentNames(docs.map((d) => d.departmentId));
  return docs.map((d) => {
    const employee = d.payee?.kind === 'employee';
    return {
      sourceType: 'fin_request',
      sourceId: String(d._id),
      number: d.number,
      departmentCode: depts.get(String(d.departmentId))?.code ?? '',
      departmentId: String(d.departmentId),
      title: (d.description ?? '').slice(0, 120),
      state: d.state,
      stateAr: FIN_REQUEST_STATE_AR[d.state as FinRequestState],
      finState: d.state as FinRequestState,
      kind: 'payable',
      priority: d.priority,
      receivedAt: d.sentAt ?? d.createdAt,
      amountHalalas: d.claimed?.totalHalalas ?? null,
      payee: employee
        ? { kind: 'employee', employeeId: d.payee?.employeeId ? String(d.payee.employeeId) : null, name: d.payee?.nameSnapshot ?? '' }
        : { kind: 'supplier', partyId: d.supplier?.partyId ? String(d.supplier.partyId) : null, name: d.supplier?.nameSnapshot || d.supplier?.proposed?.name || '' },
      supplierInvoiceNumber: d.supplierInvoiceNumber ?? '',
      dueDate: d.dueDate ?? null,
      creatorUserIds: [d.requesterUserId, d.sentByUserId].filter(Boolean).map(String),
      figuresFrom: 'entered',
      flags: [...(d.flags ?? []), ...(d.custodyId ? ['from_custody'] : [])],
      projectLabel: d.projectRef?.label ?? '',
      projectRef: d.projectRef?.id ? { type: d.projectRef.type ?? '', id: String(d.projectRef.id) } : null,
      requestTypeCode: d.typeCode ?? '',
      custodyId: d.custodyId ? String(d.custodyId) : null,
      updatedAt: d.updatedAt,
    };
  });
}

export const finRequestPort: FinSourcePort = {
  sourceType: 'fin_request',
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { deletedAt: null, state: { $ne: 'draft' } };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = await FinRequest.find(f).sort({ updatedAt: 1 }).limit(limit).lean();
    return toRows(docs as unknown as Doc[]);
  },
  async detail(req, id): Promise<FinSourceDetail> {
    const [view, { r, d }, def] = await Promise.all([getRequest(req, id), load(req, id), getWorkflow(FIN_REQUEST_WORKFLOW)]);
    const [row] = await toRows([d]);
    const actions: FinActionDescriptor[] = availableTransitions(def, d.state, relationsFor(req, r, d))
      .filter((t) => (FINANCE_STEPS as readonly string[]).includes(t.code))
      .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason, kind: t.code === 'approve' || t.code === 'reject' ? ('decision' as const) : ('review' as const), step: STEP_OF[t.code as FinanceStepCode], fields: [] }));
    const facts: { labelAr: string; value: string }[] = [];
    const show = (labelAr: string, v: unknown) => {
      if (v !== undefined && v !== null && v !== '') facts.push({ labelAr, value: String(v) });
    };
    show('القسم', view.departmentAr);
    show('مقدم الطلب', view.requesterName);
    show('أرسله', view.sentByName);
    show('نوع الطلب', view.typeAr);
    show(view.payee.kind === 'employee' ? 'الموظف المستفيد' : 'اسم المورد', view.payee.kind === 'employee' ? view.payee.name : view.supplier.name);
    if (view.supplier.proposed && !view.supplier.partyId) show('مورد غير مسجل', [view.supplier.proposed.name, view.supplier.proposed.vatNumber, view.supplier.proposed.crNumber].filter(Boolean).join(' — '));
    show('رقم الفاتورة', view.supplierInvoiceNumber);
    show('تاريخ الفاتورة', view.invoiceDate);
    show('تاريخ الاستحقاق', view.dueDate);
    show('وصف المصروف', view.description);
    show('المبلغ قبل الضريبة (حسب الفاتورة)', sar(view.claimed.netHalalas));
    show('نسبة الضريبة', typeof view.claimed.vatRateBp === 'number' ? `${view.claimed.vatRateBp / 100}%` : '');
    show('قيمة الضريبة (حسب الفاتورة)', sar(view.claimed.vatHalalas));
    show('الإجمالي (حسب الفاتورة)', sar(view.claimed.totalHalalas));
    show('المشروع أو العقد', view.projectRef ? `${view.projectRef.typeAr} — ${view.projectRef.label}` : '');
    show('مركز التكلفة', view.costCentreAr);
    show('تُسدَّد من العهدة', view.custody ? `${view.custody.number} — ${view.custody.holderName}` : '');
    show('الأولوية', view.priorityAr);
    show('ملاحظات', view.notes);
    show('كشف الفواتير', view.statementNumber);
    show('توضيح المرسل للتشابه', view.duplicate?.confirmedReason);
    show('سبب التأخر عن موعد الإغلاق', view.lateReason);
    return {
      row,
      facts,
      attachments: view.attachments.map((a) => ({ attachmentId: a.attachmentId, labelAr: `${a.kindAr}${a.fileName ? ` — ${a.fileName}` : ''}` })),
      log: view.log.map((l) => ({ at: new Date(l.at), byName: l.byName, labelAr: l.toStateAr ? `${l.labelAr} ← ${l.toStateAr}` : l.labelAr, note: l.note })),
      actions,
      sourceLink: `/financial-requests/${id}`,
      extra: { claimed: view.claimed, duplicateMatches: view.duplicateMatches, proposedSupplier: view.supplier.partyId ? null : view.supplier.proposed },
    };
  },
  async act(req, id, input) {
    await financeStep(req, id, { action: input.action, reason: input.reason, note: input.note });
  },
};
