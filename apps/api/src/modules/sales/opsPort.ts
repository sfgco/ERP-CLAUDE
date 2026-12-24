import { Types } from 'mongoose';
import {
  CLEANING_MODE_AR,
  DELIVERY_ZONE_AR,
  OPS_MATERIAL_NONE,
  PRICE_UNIT_AR,
  SALES_REQUEST_STATE_AR,
  SALES_SERVICE_TYPE_AR,
  type OpsActionDescriptor,
  type OpsActionField,
  type OpsPhase,
  type OpsSalesFacts,
  type PriceUnit,
  type SalesServiceType,
  type ScrapTaskInput,
} from '@eayni/shared';
import { badRequest, forbidden } from '../../core/http/errors';
import { getWorkflow } from '../../core/workflow/engine';
import { csCustomerCards, customerContact } from '../crm/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { materialNames } from '../ops/weights/materials';
import { closingStepOf, type OpsSourceDetail, type OpsSourcePort, type OpsSourceRow } from '../ops/ports';
import { SalesContract } from './contracts.model';
import { SalesRequest, SalesRequestAction, type SalesRequestDoc } from './requests.model';
import { addAssessment, addScrapTask, getRequest, transitionRequest, updateScrapTask } from './requests.service';
import { scrapMoney, scrapTasksForOps } from './scrapOps';

/**
 * The Sales side of the Operations takeover [OPS §2.1, §2.2, §4; SAL §5, §6.1 «المرحلة الخامسة»; DECISIONS §28 Q1].
 * The Sales request keeps its state, number and stage log; this port lets the Operations module read it as one row and
 * apply the Operations transitions of its workflow (those that allow `ops_staff` / `ops_manager`) through
 * `transitionRequest`, which keeps every Sales rule (relations, payload, events, notifications).
 */
const OPS_RELATIONS = ['ops_staff', 'ops_manager'];
const SCRAP_WAITING = ['assessed'];
const SCRAP_WORKING = ['price_agreed', 'pickup_scheduled'];
const SCRAP_DONE = ['collected', 'transferred'];

/** Where the request stands for Operations (OPS_PHASES). */
export function salesPhase(r: Pick<SalesRequestDoc, 'state' | 'holder'> & { type?: string | null; operations?: { completedAt?: Date | null } | null; scrap?: { actualWeightKg?: number | null } | null }): OpsPhase {
  const s = r.state;
  // SAL-c: a material sale reaches Operations when its price is agreed — new to Operations there.
  if (s === 'ops_new' || (r.type === 'materialSale' && s === 'price_agreed')) return 'new';
  if (['ops_review', 'ops_scheduled', 'ops_in_progress', 'ops_postponed', ...SCRAP_WORKING].includes(s)) return 'in_progress';
  if (s === 'ops_completed' || SCRAP_DONE.includes(s)) return 'completed';
  if (s === 'ops_cancelled' || s === 'ops_rejected') return 'closed';
  if (SCRAP_WAITING.includes(s)) return 'waiting';
  // Back with Sales / Finance, or closed by Sales: completed when Operations had finished its part.
  if (r.operations?.completedAt || r.scrap?.actualWeightKg) return 'completed';
  if (['closed_success', 'closed_incomplete', 'suspended', 'cancelled'].includes(s)) return 'closed';
  return 'waiting';
}

const details = (r: SalesRequestDoc) => (r.details ?? {}) as Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const dateOrNull = (v: unknown) => (typeof v === 'string' || v instanceof Date ? new Date(v) : null);

const iso = (v: unknown) => {
  const d = dateOrNull(v);
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
};
const num = (v: unknown) => (typeof v === 'number' ? v : null);

/**
 * OR4 — «بيانات المبيعات» [OPS §2.1; SAL §5, §7.4; DECISIONS §44 Q12–Q15]: the three facts Operations reads in one
 * block — the visits asked, the contract (Q13: its type with its duration and dates, the service, one-off or periodic)
 * and the named materials (Q14). The periodic contract is the request's own (SAL §7.4), its items without a price.
 * Returns the legacy free-text material keys it used, so the flat facts do not show them twice.
 */
async function salesFactsOf(r: SalesRequestDoc & { _id: Types.ObjectId; typeAr: string }): Promise<{ facts: OpsSalesFacts; usedKeys: string[] }> {
  const d = details(r);
  const [contract, names] = await Promise.all([
    SalesContract.findOne({ requestId: r._id, deletedAt: null, state: { $ne: 'draft' } })
      .sort({ startDate: -1 })
      .select('number contractType startDate endDate durationMonths items')
      .lean(),
    Array.isArray(d.materialCodes) && d.materialCodes.length ? materialNames() : Promise.resolve(null),
  ]);
  let materials: string[] = [];
  const usedKeys: string[] = [];
  if (names) materials = (d.materialCodes as string[]).map((c) => (c === OPS_MATERIAL_NONE ? 'لا يوجد' : (names.get(c) ?? c)));
  else {
    // A request recorded before R4: the free-text field Sales had for its type, when there is one.
    for (const k of ['materialTypes', 'materialType'] as const) {
      const v = d[k];
      const list = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && !!x.trim());
      if (list.length) {
        materials = list;
        usedKeys.push(k);
        break;
      }
    }
  }
  const service = [r.typeAr, str(d.serviceType), d.mode ? CLEANING_MODE_AR[d.mode as keyof typeof CLEANING_MODE_AR] : ''].filter(Boolean).join(' — ');
  const items = (contract?.items ?? []) as { descriptionAr?: string | null; quantity?: number | null; unit?: string | null }[];
  return {
    usedKeys,
    facts: {
      visitCount: num(d.visitCount),
      contract: {
        typeAr: str(contract?.contractType) || str(d.contractType) || null,
        durationMonths: num(contract?.durationMonths) ?? num(d.contractDurationMonths),
        start: iso(contract?.startDate) ?? iso(d.contractStart),
        end: iso(contract?.endDate) ?? iso(d.contractEnd),
        number: contract?.number ?? null,
        items: items.map((i) => ({ descriptionAr: i.descriptionAr ?? '', quantity: num(i.quantity), unitAr: i.unit ? (PRICE_UNIT_AR[i.unit as PriceUnit] ?? i.unit) : '' })),
      },
      serviceAr: service,
      periodic: !!contract,
      materials,
    },
  };
}

async function toRows(docs: SalesRequestDoc[]): Promise<OpsSourceRow[]> {
  if (!docs.length) return [];
  const ids = docs.map((d) => (d as unknown as { _id: Types.ObjectId })._id);
  const [customers, firstOps, siteContacts] = await Promise.all([
    csCustomerCards(docs.map((d) => d.customerId)),
    SalesRequestAction.aggregate<{ _id: Types.ObjectId; at: Date }>([
      { $match: { requestId: { $in: ids }, holderTo: 'ops' } },
      { $group: { _id: '$requestId', at: { $min: '$at' } } },
    ]),
    // «جهة الاتصال في الموقع» (R4): read from the customer file, never copied onto the request.
    Promise.all(docs.map((d) => customerContact(d.customerId, details(d).siteContactId))),
  ]);
  const referred = new Map(firstOps.map((x) => [String(x._id), x.at]));
  return docs.map((r, i) => {
    const id = String((r as unknown as { _id: unknown })._id);
    const d = details(r);
    const c = customers.get(String(r.customerId));
    const site = siteContacts[i];
    return {
      sourceType: 'sales_request',
      sourceId: id,
      number: r.number,
      departmentCode: 'sales',
      referredAt: referred.get(id) ?? (r as unknown as { createdAt: Date }).createdAt,
      beneficiary: { name: c?.nameAr ?? '', customerId: String(r.customerId) },
      serviceType: r.type,
      serviceAr: SALES_SERVICE_TYPE_AR[r.type as SalesServiceType] ?? r.type,
      region: str(d.region) || c?.region || '',
      city: c?.city ?? '',
      address: str(d.address) || str(d.customerLocation) || str(d.serviceLocation),
      locationUrl: '',
      requestedAt: dateOrNull(d.requestedDeliveryDate) ?? dateOrNull(d.requestDate),
      scheduledAt: r.operations?.scheduledVisitAt ?? null,
      state: r.state,
      stateAr: SALES_REQUEST_STATE_AR[r.state] ?? r.state,
      phase: salesPhase(r),
      dueAt: r.holder === 'ops' ? (r.dueAt ?? null) : null,
      sourceAssigneeUserId: null,
      followerUserIds: [String(r.ownerUserId)],
      rentalDays: typeof d.rentalDurationDays === 'number' ? d.rentalDurationDays : undefined,
      contact: site
        ? { name: site.name, phone: site.phone }
        : str(d.contactPersonName) || str(d.contactPhone) || str(d.mobile)
          ? { name: str(d.contactPersonName), phone: str(d.contactPhone) || str(d.mobile) }
          : undefined,
      updatedAt: (r as unknown as { updatedAt: Date }).updatedAt,
    };
  });
}

const F = (key: string, kind: OpsActionField['kind'], labelAr: string, required = false): OpsActionField => ({ key, kind, labelAr, required });
/** The fields each Operations transition asks for (the Sales payload keys; Operations never sees a price field). */
function fieldsFor(code: string, required: string[], type?: string | null): OpsActionField[] {
  const req = (k: string) => required.includes(k);
  // SAL-c [DECISIONS §44 Q40 (a)]: a material sale's load and the weight that leaves, with its delivery note.
  if (type === 'materialSale') {
    if (code === 'schedule_pickup') return [F('scheduledVisitAt', 'datetime', 'موعد التحميل', true)];
    if (code === 'record_collection')
      return [F('actualWeightKg', 'kg', 'الوزن الخارج (كجم)', true), F('deliveryReportAttachmentIds', 'files', 'محضر التسليم', true)];
  }
  switch (code) {
    case 'ops_schedule':
    case 'schedule_pickup':
      return [F('scheduledVisitAt', 'datetime', code === 'schedule_pickup' ? 'موعد السحب' : 'موعد الزيارة', true)];
    case 'ops_postpone':
      return [F('postponedTo', 'datetime', 'مؤجل إلى')];
    // DECISIONS §52 و: an assessment's result is recorded with one photo at least (image files; the server refuses it without).
    case 'estimate_done':
      return [F('estimatedWeightKg', 'kg', 'الوزن التقديري (كجم)', true), F('estimatedQuantity', 'text', 'الكمية التقديرية'), F('photoIds', 'photos', 'صور المعاينة', true)];
    case 'record_assessment':
      return [F('estimatedWeightKg', 'kg', 'الوزن التقديري (كجم)', true), F('quantitiesKg', 'kg', 'الكميات (كجم)'), F('notes', 'textarea', 'نتيجة المعاينة'), F('photoIds', 'photos', 'صور المعاينة', true)];
    case 'record_collection':
      return [F('actualWeightKg', 'kg', 'الوزن الفعلي (كجم)', true), F('receiptReportAttachmentIds', 'files', 'محضر الاستلام والتسليم', true)];
    case 'ops_complete':
      return [
        F('quantitiesKg', 'kg', 'الكميات المستلمة (كجم)'),
        F('weightsKg', 'kg', 'الأوزان (كجم)'),
        F('receiptReportAttachmentIds', 'files', 'محضر الاستلام', req('receiptReportAttachmentIds')),
        F('deliveryReportAttachmentIds', 'files', 'محضر التسليم', req('deliveryReportAttachmentIds')),
        F('notes', 'textarea', 'ملاحظات'),
      ];
    default:
      return [];
  }
}

async function loadDef(r: { workflowType: string }) {
  return getWorkflow(r.workflowType);
}

export const salesOpsPort: OpsSourcePort = {
  sourceType: 'sales_request',
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { deletedAt: null, holdersInvolved: 'ops' };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = await SalesRequest.find(f).sort({ updatedAt: 1 }).limit(limit).lean();
    return toRows(docs as unknown as SalesRequestDoc[]);
  },
  async detail(req, id): Promise<OpsSourceDetail> {
    const r = (await getRequest(req, id)) as unknown as SalesRequestDoc & {
      _id: Types.ObjectId;
      typeAr: string;
      customerName?: string;
      ownerName: string;
      relations: string[];
      stageLog: { at?: Date; enteredAt?: Date; actorEmail?: string; fromState?: string; toState?: string; transition?: string; reason?: string }[];
      history: { at: Date; action: string; actorName?: string; note?: string; toState?: string }[];
      files: { _id: unknown }[];
      states: Record<string, { labelAr: string }>;
    };
    const def = await loadDef(r);
    const [row] = await toRows([r]);
    const d = details(r);
    const rel = r.relations;
    const actions: OpsActionDescriptor[] = def.transitions
      .filter((t) => t.from.includes(r.state) && t.allow.some((a) => OPS_RELATIONS.includes(a)) && t.allow.some((a) => rel.includes(a)))
      .filter((t, i, all) => all.findIndex((x) => x.code === t.code) === i)
      .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason, fields: fieldsFor(t.code, t.requiredFields ?? [], r.type) }));
    const sales = await salesFactsOf(r);
    const facts: { labelAr: string; value: string }[] = [
      { labelAr: 'نوع الخدمة', value: r.typeAr },
      { labelAr: 'العنوان', value: r.title },
      { labelAr: 'الموظف المسؤول في المبيعات', value: r.ownerName },
    ];
    const show = (labelAr: string, v: unknown) => {
      if (v !== undefined && v !== null && v !== '') facts.push({ labelAr, value: Array.isArray(v) ? v.join('، ') : String(v) });
    };
    show('المنطقة', d.region);
    show('العنوان التفصيلي', d.address ?? d.customerLocation ?? d.serviceLocation);
    show('نوع الحاوية', d.containerType);
    show('حجم الحاوية', d.containerSize ?? d.size);
    show('عدد الحاويات', d.containerCount ?? d.count);
    show('موقع التسليم', d.deliveryZone ? DELIVERY_ZONE_AR[d.deliveryZone as keyof typeof DELIVERY_ZONE_AR] : undefined);
    show('مدة التأجير (أيام)', d.rentalDurationDays);
    if (!sales.usedKeys.includes('materialType')) show('نوع المادة', d.materialType);
    if (!sales.usedKeys.includes('materialTypes')) show('أنواع المواد', d.materialTypes);
    show('نوع النفايات', d.wasteType);
    show('الكمية التقديرية (كجم)', d.estimatedQuantityKg ?? d.expectedQuantityKg);
    show('مواعيد الاستلام', d.pickupSchedule);
    show('الشخص المسؤول', d.contactPersonName);
    show('وصف المواد', d.materialDescription);
    show('ملاحظات', d.notes);
    // R4 [SAL §5.1; DECISIONS §42 Q29, Q52, Q53, §44 O1]: what Sales set, read-only for Operations. «عدد الزيارات» and
    // «المواد» moved to the block «بيانات المبيعات» (OR4), in `extra.salesFacts`.
    show('مادة الحاوية', d.containerMaterial);
    // SAL-c: the material sold, as the price list names it (the price itself stays with Sales and Finance).
    show('المادة المباعة', (r as unknown as { materialSale?: { priceItemNameAr?: string } }).materialSale?.priceItemNameAr);
    if (r.type === 'containerSale') {
      show('موعد التسليم للعميل', typeof d.requestedDeliveryDate === 'string' ? riyadhDate(new Date(d.requestedDeliveryDate)) : undefined);
      show('تاريخ استلام المشتريات للحاويات', r.procurement?.deliveryDate ? riyadhDate(new Date(r.procurement.deliveryDate)) : undefined);
    }
    const extra: Record<string, unknown> = {
      operations: r.operations ?? null,
      // «عدد الزيارات» as a number, so Operations keeps its visits within it (R5).
      visitCount: typeof d.visitCount === 'number' ? d.visitCount : null,
      // OR4: the block «بيانات المبيعات» — the visits asked, the contract and the named materials, read-only.
      salesFacts: sales.facts,
      // OR11 [DECISIONS §44 Q40 (a)]: a material sale's stage in Operations — the load, the weight that left and the
      // delivery note, as Operations recorded them on the Sales record; never the price.
      materialSale:
        r.type === 'materialSale'
          ? {
              materialAr: (r as unknown as { materialSale?: { priceItemNameAr?: string } }).materialSale?.priceItemNameAr ?? '',
              loadAt: r.operations?.scheduledVisitAt ?? null,
              weightOutKg: r.scrap?.actualWeightKg ?? null,
              deliveryReportAttachmentIds: (r.operations?.deliveryReportAttachmentIds ?? []).map(String),
            }
          : null,
      // «توثيق السعر المتفق عليه بالتنسيق مع المبيعات» [OPS §2.2 step 5; Q2]: Sales' price, read-only here.
      // Q38 (c) [SAL §5.6]: where the money stands (no amount) and the follow-up tasks (no price), Sales' own records.
      scrap:
        r.type === 'scrap'
          ? {
              agreedPriceHalalas: r.scrap?.agreedPriceHalalas ?? (d.agreedPriceHalalas as number | undefined) ?? null,
              actualWeightKg: r.scrap?.actualWeightKg ?? null,
              transferStatus: r.scrap?.transferStatus ?? null,
              money: scrapMoney(r),
              tasks: scrapTasksForOps((r as unknown as { scrapTasks?: unknown[] }).scrapTasks ?? []),
            }
          : null,
    };
    return {
      row,
      facts,
      attachmentIds: [...(r.attachmentIds ?? []), ...(r.photoIds ?? [])].map(String),
      log: r.history.map((h) => ({ at: h.at, byName: h.actorName ?? '', labelAr: (h.toState && r.states[h.toState]?.labelAr) || SALES_REQUEST_STATE_AR[h.toState ?? ''] || h.action, note: h.note ?? '' })),
      actions,
      sourceLink: `/sales/requests/${id}`,
      extra,
    };
  },
  async act(req, id, input) {
    const r = await SalesRequest.findOne({ _id: Types.ObjectId.isValid(id) ? id : undefined, deletedAt: null }).select('workflowType type').lean();
    if (!r) throw badRequest('الطلب غير موجود');
    const def = await loadDef(r);
    const defs = def.transitions.filter((t) => t.code === input.action);
    if (!defs.length) throw badRequest('إجراء غير معروف');
    // Only the Operations transitions go through this port; Sales' own steps stay on the Sales page.
    if (!defs.some((t) => t.allow.some((a) => OPS_RELATIONS.includes(a)))) throw forbidden('هذا الإجراء من صلاحيات القسم المحيل');
    const allowed = new Set([...fieldsFor(input.action, defs[0].requiredFields ?? [], r.type).map((f) => f.key), 'opsVisitNumber', 'receiptReportAttachmentIds', 'deliveryReportAttachmentIds']);
    const payload = Object.fromEntries(Object.entries(input.values).filter(([k]) => allowed.has(k)));
    await transitionRequest(req, id, { transition: input.action, payload, reason: input.reason, note: input.note, attachmentIds: [] } as never);
  },
  // «رفع مهمة» from Operations' request page [SAL §5.6 ثانياً; DECISIONS §44 Q38 (c)]: Sales' own service and checks —
  // the desk raises a task, the assignee or a manager marks it, only `sales.scrapTransferRoles` set the transfer, and
  // Operations never types a price (the task repeats Sales' agreed price).
  async addTask(req, id, input) {
    const { agreedPriceHalalas: _price, ...rest } = input as ScrapTaskInput;
    void _price;
    const t = await addScrapTask(req, id, { ...rest, attachmentIds: rest.attachmentIds ?? [] } as ScrapTaskInput);
    return { _id: String(t._id), taskNumber: t.task.number };
  },
  async updateTask(req, id, taskId, input) {
    await updateScrapTask(req, id, taskId, input as Parameters<typeof updateScrapTask>[3]);
  },
  // «تسجيل نتيجة التقييم» [SAL §5.6 ثالثاً, OPS §2.2 steps 3–4]: an Operations inspection visit is one assessment row
  // on the Sales record («الاحتفاظ بسجل لجميع الزيارات والتقييمات»); the photos stay on the visit, and they are the
  // result's photos (DECISIONS §52 و) — read from the visit by its number, never copied.
  async recordFindings(req, id, f) {
    const r = await SalesRequest.findById(id).select('type').lean();
    if (r?.type !== 'scrap') return;
    await addAssessment(req, id, { visitAt: f.visitAt.toISOString(), result: f.result, photoIds: [], estimatedWeightKg: f.estimatedWeightKg, categories: f.categories ?? [], nextAction: f.nextAction } as never, { opsVisitNumber: f.visitNumber });
  },
  // QA owner FLW-13 [SAL §6.2; DECISIONS §50]: the Sales step that closed the request — its name and reason — for the
  // visits Operations cancels with it.
  async closedBy(id) {
    const r = await SalesRequest.findOne({ _id: Types.ObjectId.isValid(id) ? id : undefined }).select('state workflowType').lean();
    return r ? closingStepOf('sales_request', id, r.state, r.workflowType) : null;
  },
  // «تم إيقاف المشروع» comes back with «استئناف», «إعادة إلى المبيعات للتعديل» with a new referral (SAL §6.2): the visits
  // wait for the desk's decision, never cancelled by them.
  reversibleSteps: ['suspend', 'return_to_sales'],
};
