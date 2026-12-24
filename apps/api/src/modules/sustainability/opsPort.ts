import { Types } from 'mongoose';
import { SUS_LOG_AR, susRequestActionSchema, type OpsActionDescriptor, type OpsActionField, type OpsPhase, type SusRequestKind, zodIssues } from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import { getWorkflow } from '../../core/workflow/engine';
import { Attachment } from '../../core/files/model';
import { User } from '../../core/auth/model';
import { closingStepOf, type OpsSourceDetail, type OpsSourcePort, type OpsSourceRow } from '../ops/ports';
import { SusDestruction, SusEntity, SusInitiative } from './model';
import { cards, getRequest, requestAction } from './requests.service';
import { SUS_WORKFLOW } from './workflows';

/**
 * The Sustainability side of the Operations takeover [OPS §2.1, §4; SUS §6.2, §9; DECISIONS §28 Q1]. Initiatives and
 * free destruction requests keep their state, number and log; Operations reads them as rows and acts through
 * `requestAction`, which keeps every Sustainability rule (weights and photos to complete, reasons, notifications).
 */
const OPS_ACTIONS = ['ops_review', 'ops_schedule', 'ops_start', 'ops_complete', 'ops_postpone', 'ops_reject'];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = (kind: SusRequestKind): any => (kind === 'initiative' ? SusInitiative : SusDestruction);

/**
 * The files Sustainability added once the request had reached Operations (SR7 [DECISIONS §43 Q22]): marked «جديد» on
 * Operations' request page with who added them and when. The request is sent on registering, so a file uploaded after
 * the request's creation is one added after sending.
 */
async function filesAddedAfterSending(doc: { createdAt?: Date; attachmentIds?: unknown[] } | null) {
  if (!doc?.createdAt || !doc.attachmentIds?.length) return [];
  const files = await Attachment.find({ _id: { $in: doc.attachmentIds }, deletedAt: null, uploadedAt: { $gt: doc.createdAt } })
    .select('originalName uploadedBy uploadedAt')
    .sort({ uploadedAt: 1 })
    .lean();
  const names = new Map(
    (await User.find({ _id: { $in: files.map((f) => f.uploadedBy) } }).select('displayNameAr').lean()).map((u) => [String(u._id), u.displayNameAr as string]),
  );
  return files.map((f) => ({ attachmentId: String(f._id), name: f.originalName, byName: names.get(String(f.uploadedBy)) ?? '', at: f.uploadedAt }));
}

export function susPhase(state: string): OpsPhase {
  if (state === 'ops_new') return 'new';
  if (['ops_review', 'ops_scheduled', 'ops_in_progress', 'ops_postponed'].includes(state)) return 'in_progress';
  if (state === 'ops_rejected') return 'waiting';
  if (state === 'done') return 'completed';
  return 'closed';
}

const F = (key: string, kind: OpsActionField['kind'], labelAr: string, required = false): OpsActionField => ({ key, kind, labelAr, required });
function fieldsFor(kind: SusRequestKind, code: string): OpsActionField[] {
  if (code === 'ops_review' && kind === 'destruction') return [F('assessmentNote', 'textarea', 'دراسة الكميات'), F('pickupMethod', 'text', 'آلية الاستلام')];
  if (code === 'ops_schedule') return [F('scheduledAt', 'datetime', kind === 'initiative' ? 'موعد الزيارة' : 'موعد الاستلام', true), F('assigneeUserId', 'user', 'الموظف المكلّف')];
  if (code === 'ops_complete') return [F('receipt', 'receipt', 'الأوزان المستلمة والصور', true)];
  return [];
}

function port(kind: SusRequestKind): OpsSourcePort {
  const sourceType = kind === 'initiative' ? 'sus_initiative' : 'sus_destruction';
  async function toRows(docs: Record<string, unknown>[]): Promise<OpsSourceRow[]> {
    if (!docs.length) return [];
    const [items, entities] = await Promise.all([cards(kind, docs), SusEntity.find({ _id: { $in: docs.map((d) => d.entityId) } }).select('city').lean()]);
    const city = new Map(entities.map((e) => [String(e._id), (e.city ?? '') as string]));
    return items.map((c, i) => {
      const doc = docs[i] as { ops?: { assigneeUserId?: unknown }; updatedAt: Date; requesterUserId: unknown; contact?: { name?: string; mobile?: string } };
      return {
        sourceType,
        sourceId: c._id,
        number: c.number,
        departmentCode: 'sustainability',
        referredAt: c.createdAt,
        beneficiary: { name: c.entityName, entityId: c.entityId },
        serviceType: kind,
        serviceAr: kind === 'initiative' ? `مبادرة: ${c.nameAr ?? ''}` : 'إتلاف مواد مجاناً',
        region: c.region,
        city: city.get(c.entityId) ?? '',
        address: c.location,
        locationUrl: c.locationUrl,
        requestedAt: c.requestedDate ? new Date(`${c.requestedDate}T00:00:00+03:00`) : null,
        scheduledAt: c.scheduledAt,
        state: c.state,
        stateAr: c.stateAr,
        phase: susPhase(c.state),
        dueAt: c.holder === 'ops' ? c.dueAt : null,
        sourceAssigneeUserId: doc.ops?.assigneeUserId ? String(doc.ops.assigneeUserId) : null,
        followerUserIds: [String(doc.requesterUserId)],
        contact: doc.contact?.name ? { name: doc.contact.name, phone: doc.contact.mobile ?? '' } : undefined,
        updatedAt: doc.updatedAt,
      } satisfies OpsSourceRow;
    });
  }
  return {
    sourceType,
    async rows({ since, ids, limit = 500 }) {
      const f: Record<string, unknown> = { deletedAt: null };
      if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
      if (since) f.updatedAt = { $gte: since };
      return toRows(await M(kind).find(f).sort({ updatedAt: 1 }).limit(limit).lean());
    },
    async detail(req, id): Promise<OpsSourceDetail> {
      const r = await getRequest(req, kind, id);
      const doc = await M(kind).findById(id).lean();
      const [row] = await toRows([doc]);
      const def = await getWorkflow(SUS_WORKFLOW[kind]);
      const actions: OpsActionDescriptor[] = r.actions
        .filter((a: { code: string }) => OPS_ACTIONS.includes(a.code))
        .map((a: { code: string; labelAr: string; requireReason: boolean }) => ({ ...a, requireReason: !!def.transitions.find((t) => t.code === a.code)?.requireReason, fields: fieldsFor(kind, a.code) }));
      const facts: { labelAr: string; value: string }[] = [
        ...(kind === 'initiative' ? [{ labelAr: 'اسم المبادرة', value: r.nameAr ?? '' }] : []),
        { labelAr: 'الجهة', value: r.entityName },
        { labelAr: 'الشخص المسؤول', value: `${r.contact.name} — ${r.contact.mobile}` },
        { labelAr: 'المنطقة', value: r.region },
        { labelAr: 'الموقع', value: r.location },
        { labelAr: 'نوع المواد', value: r.materialNames.join('، ') },
        { labelAr: kind === 'initiative' ? 'تاريخ الزيارة المطلوب' : 'موعد الاستلام المطلوب', value: r.requestedDate },
        ...(kind === 'initiative' ? [{ labelAr: 'طلب توفير سيارة', value: r.vehicleRequested ? 'نعم' : 'لا' }, { labelAr: 'وقت عمل الجهة', value: r.entityWorkingHours ?? '' }] : [{ labelAr: 'الكمية التقديرية (كجم)', value: String(r.estimatedQuantityKg ?? '') }]),
        { labelAr: 'ملاحظات', value: r.notes },
      ].filter((f) => f.value);
      return {
        row,
        facts,
        attachmentIds: r.attachmentIds,
        log: r.log.map((e: { at: Date; byName: string; type: string; to: string | null; note: string; scheduledAt: Date | null }) => ({ at: e.at, byName: e.byName, labelAr: e.to ?? SUS_LOG_AR[e.type] ?? 'غير معروف', note: e.note, scheduledAt: e.scheduledAt })),
        actions,
        sourceLink: `/sustainability/${kind === 'initiative' ? 'initiatives' : 'destruction'}/${id}`,
        extra: { ops: r.ops, receipts: r.receipts, receivedKg: r.receivedKg, materials: r.materialCodes, newFiles: await filesAddedAfterSending(doc) },
      };
    },
    async act(req, id, input) {
      if (!OPS_ACTIONS.includes(input.action)) throw badRequest('هذا الإجراء من صلاحيات قسم التنمية المستدامة');
      // `receiptIds`: completing on the receipts Operations' visits already recorded (DECISIONS §28 Q8).
      const allowed = new Set([...fieldsFor(kind, input.action).map((f) => f.key), ...(input.action === 'ops_complete' ? ['receiptIds'] : [])]);
      const values = Object.fromEntries(Object.entries(input.values).filter(([k]) => allowed.has(k)));
      const parsed = susRequestActionSchema.safeParse({ action: input.action, ...(input.reason ? { reason: input.reason } : {}), ...values });
      if (!parsed.success) throw badRequest('بيانات الإجراء غير صحيحة', zodIssues(parsed.error.issues).map((i) => ({ path: i.path.join('.'), message: i.message })));
      await requestAction(req, kind, id, parsed.data);
    },
    // Operations' «رفض الطلب» comes back with Sustainability's «إعادة الإرسال»: it cancels no visit (QA owner FLW-13).
    reversibleSteps: ['ops_reject'],
    // QA owner FLW-13 [SUS §6.2, §9; DECISIONS §50]: Sustainability's step that closed the request («إلغاء»), with its reason.
    async closedBy(id) {
      const r = Types.ObjectId.isValid(id) ? await M(kind).findById(id).select('state').lean() : null;
      return r ? closingStepOf(kind === 'initiative' ? 'sustainability_initiative' : 'sustainability_destruction', id, r.state, SUS_WORKFLOW[kind]) : null;
    },
  };
}

export const susInitiativeOpsPort = port('initiative');
export const susDestructionOpsPort = port('destruction');
