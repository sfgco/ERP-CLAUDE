import {
  BD_DOCUMENT_KIND_AR,
  BD_GROWTH_KIND_AR,
  BD_GROWTH_STATE_AR,
  BD_HANDOVER_TARGET_AR,
  BD_RECORD_TYPES,
  LEAD_STATE_AR,
  bdHandoverSchema,
  normalizeArabic,
  type CreateLeadInput,
  type LeadState,
  zodIssues,
} from '@eayni/shared';
import type { Model } from 'mongoose';
import type { AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { notify } from '../../core/notifications/service';
import { Attachment } from '../../core/files/model';
import { DocumentRecord } from '../../core/documents/model';
import { createDocument } from '../../core/documents/service';
import { Department } from '../../core/org/model';
import { createLead, originLeads } from '../crm/service';
import { createPartnership, originPartnerships, sustainabilityMembers } from '../sustainability/partnerships.service';
import { listEntities } from '../sustainability/service';
import { OID, bdReach } from './access';
import { BdDocument, BdGrowth } from './model';
import { escapeRegex, logBdEvent, userNames } from './records';
import { refuse } from './errors';
import { getRecord, type RegisterKind } from './registers';

/**
 * b5 [BD §1.7; DECISIONS §35 Q22, Q26]: «الفرص والشراكات — فرص نمو الجمعية» and «الأرشيف — الدراسات والمستندات».
 * A growth opportunity is BD's study until the BD manager approves pursuing it; then BD hands it to its owner through
 * the owner's service (port P8): a CRM lead for Sales, a partnership prospect for Sustainability, each linked back. BD
 * never edits the owner's record and keeps no second copy; it shows the owner's state read live.
 */
const str = (v: unknown) => (v == null ? '' : String(v));
const M = <T>(m: T) => m as unknown as Model<Record<string, unknown>>;
const RECORD = 'bd_growth';
async function deptExists(id: unknown, path = 'departmentId') {
  if (id && !(await Department.exists({ _id: id, deletedAt: null }))) throw refuse([{ path, message: 'الإدارة غير موجودة' }]);
}
const issues = (e: { issues: { code?: string; path: PropertyKey[]; message: string }[] }) => zodIssues(e.issues).map((i) => ({ path: i.path.join('.'), message: i.message }));

/** The owner's record of a handed-over opportunity, read live from the owning module. */
async function ownerState(d: Record<string, unknown>) {
  const h = d.handover as { to: string } | null;
  if (!h) return null;
  if (h.to === 'sales') {
    const lead = (await originLeads(RECORD, [d._id]))[0];
    return lead ? { to: 'sales', toAr: BD_HANDOVER_TARGET_AR.sales, number: lead.number, state: lead.state, stateAr: LEAD_STATE_AR[lead.state as LeadState] ?? lead.state, assigneeName: lead.assigneeName, outcome: lead.outcome, converted: lead.converted } : null;
  }
  const p = (await originPartnerships(RECORD, [d._id]))[0];
  return p ? { to: 'sustainability', toAr: BD_HANDOVER_TARGET_AR.sustainability, number: p.number, state: p.state, stateAr: p.stateAr, assigneeName: p.ownerName, outcome: '', converted: p.state === 'active', entityNameAr: p.entityNameAr } : null;
}

/** The states in which an opportunity is still the entity's: open or handed over (a dropped one is not). */
const LIVE_STATES = ['identified', 'studying', 'approved', 'handed_over'];
export const partyKeyOf = (name: unknown) => normalizeArabic(str(name)).toLowerCase().replace(/[\s\u200c-\u200f]+/g, ' ').trim();

/**
 * Owner's walk 2026-12-09, point 4: another opportunity for the same entity, open or handed over — a warning, never a
 * refusal. Records written before `partyKey` existed are matched on their name.
 */
export async function samePartyGrowth(name: unknown, exceptId?: unknown) {
  const key = partyKeyOf(name);
  if (key.length < 2) return [];
  const rows = await BdGrowth.find({
    deletedAt: null,
    state: { $in: LIVE_STATES },
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    $or: [{ partyKey: key }, { partyKey: '' }, { partyKey: { $exists: false } }],
  })
    .sort({ createdAt: 1 })
    .select('number title partyName state handover createdAt')
    .lean();
  return rows
    .filter((g) => partyKeyOf(g.partyName) === key)
    .map((g) => ({ _id: str(g._id), number: g.number, title: g.title, partyName: g.partyName, state: g.state, stateAr: BD_GROWTH_STATE_AR[g.state as keyof typeof BD_GROWTH_STATE_AR] ?? str(g.state), handedTo: (g.handover as { to?: string } | null)?.to ?? null }));
}

/** The form's check while the entity's name is typed — BD members only (they are the ones who register). */
export async function samePartyCheck(req: AuthedRequest, partyName: string) {
  const r = bdReach(req);
  if (!r.member) throw forbidden('التحقق من فرص الجهة لقسم تطوير الأعمال فقط');
  return { items: await samePartyGrowth(partyName) };
}

export const GROWTH: RegisterKind = {
  recordType: 'growth',
  sourceType: RECORD,
  model: M(BdGrowth),
  numberKey: 'bdGrowth',
  resource: 'bd.growth',
  nameAr: 'فرصة النمو',
  path: '/bd/growth',
  initial: 'identified',
  stateAr: BD_GROWTH_STATE_AR,
  build: async (_req, _r, i) => {
    await deptExists(i.departmentId);
    return { kind: i.kind, title: i.title, description: i.description, partyName: i.partyName, partyKey: partyKeyOf(i.partyName), departmentId: i.departmentId ?? null, expectedValueHalalas: i.expectedValueHalalas ?? null, feasibility: i.feasibility ?? '' };
  },
  search: (d) => [str(d.title), str(d.description), str(d.partyName)],
  listFilter: (q) => (q.kind ? { kind: q.kind } : {}),
  row: (d) => ({ title: d.title, kind: d.kind, kindAr: BD_GROWTH_KIND_AR[d.kind as keyof typeof BD_GROWTH_KIND_AR] ?? str(d.kind), partyName: d.partyName, expectedValueHalalas: d.expectedValueHalalas ?? null, handedTo: (d.handover as { to?: string } | null)?.to ?? null }),
  detail: async (d, _req, r) => ({
    description: d.description,
    feasibility: d.feasibility ?? '',
    decidedByName: d.decidedByName ?? '',
    handover: d.handover ?? null,
    owner: await ownerState(d),
    // BD and the executive see the entity's other live opportunities; a concerned manager reads this record only.
    sameParty: r.member || r.executive ? await samePartyGrowth(d.partyName, d._id) : [],
  }),
  actions: {
    study: { labelAr: 'بدء دراسة الجدوى', from: ['identified'], to: 'studying', who: 'member' },
    approve: { labelAr: 'اعتماد متابعة الفرصة', from: ['identified', 'studying'], to: 'approved', who: 'manager', run: async (_d, ctx) => ({ decidedByName: ctx.r.nameAr }) },
    drop: { labelAr: 'استبعاد الفرصة', from: ['identified', 'studying', 'approved'], to: 'dropped', who: 'member', noteRequired: 'اذكر سبب الاستبعاد' },
    // Port P8: the owner's record is created once (a retry finds it by the back-link), by the owner's rules.
    handover: {
      labelAr: 'إحالة إلى الجهة المالكة',
      from: ['approved'],
      to: 'handed_over',
      who: 'member',
      run: async (d, ctx) => {
        const parsed = bdHandoverSchema.safeParse(ctx.body);
        if (!parsed.success) throw refuse(issues(parsed.error));
        const h = parsed.data;
        const label = `${d.number} — ${d.title}`;
        let ref: { refType: string; refId: string; refNumber: string };
        if (h.to === 'sales') {
          const found = (await originLeads(RECORD, [d._id]))[0];
          const lead = found ?? (await createLead(ctx.req, { customerName: str(d.partyName).slice(0, 200), interest: str(d.title).slice(0, 500), notes: str(d.description).slice(0, 2000), channel: 'تطوير الأعمال', targetDepartment: 'sales', attachmentIds: [] } as CreateLeadInput, { label, record: { type: RECORD, id: str(d._id) } }));
          ref = { refType: 'lead', refId: str(lead._id), refNumber: str(lead.number) };
        } else {
          const found = (await originPartnerships(RECORD, [d._id]))[0];
          const p = found ?? (await createPartnership(ctx.req, { entityId: h.entityId as string, titleAr: str(d.title).slice(0, 200), ownerUserId: h.ownerUserId as string, notes: `${label}\n${str(d.description)}`.slice(0, 2000), attachmentIds: [] }, { type: RECORD, id: str(d._id), label }));
          ref = { refType: 'sustainability_partnership', refId: str(p._id), refNumber: str(p.number) };
        }
        return { handover: { to: h.to, ...ref, at: new Date(), byName: ctx.r.nameAr } };
      },
      after: async (d, ctx) => {
        const h = d.handover as { to: 'sales' | 'sustainability'; refNumber: string };
        if (str(d.createdBy) !== ctx.r.userId) await notify({ userIds: [str(d.createdBy)], type: 'bd.growth.handed_over', bodyAr: `${d.number} — ${d.title} → ${BD_HANDOVER_TARGET_AR[h.to]} (${h.refNumber})`, link: `/bd/growth/${d._id}`, data: { growthId: str(d._id) } });
      },
    },
  },
};

/** The choices of a hand-over to Sustainability: its registered entities (name only) and its employees. */
export async function handoverOptions(req: AuthedRequest) {
  const r = bdReach(req);
  if (!r.member) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على الفرص ولا تحيلها' : 'إحالة الفرص لقسم تطوير الأعمال فقط');
  const [entities, owners] = await Promise.all([listEntities(req, {}), sustainabilityMembers()]);
  return { entities: entities.items.map((e) => ({ id: e._id, nameAr: e.nameAr })), owners: owners.map((o) => ({ userId: o.userId, nameAr: o.fullNameAr })) };
}

// ---- «الأرشيف — الدراسات والمستندات» (Q26) --------------------------------------------------------------------------------
const DOC_TYPE = 'bd_document';
async function versionsOf(id: unknown) {
  const rows = await DocumentRecord.find({ ownerType: DOC_TYPE, ownerId: str(id), deletedAt: null }).sort({ version: -1 }).lean();
  const files = await Attachment.find({ _id: { $in: rows.map((v) => v.attachmentId) } }).select('originalName size mimeType').lean();
  const fileOf = new Map(files.map((f) => [String(f._id), f]));
  const names = await userNames(rows.map((v) => v.uploadedBy));
  return rows.map((v) => ({ version: v.version, attachmentId: str(v.attachmentId), fileName: fileOf.get(str(v.attachmentId))?.originalName ?? '', size: fileOf.get(str(v.attachmentId))?.size ?? 0, mimeType: fileOf.get(str(v.attachmentId))?.mimeType ?? '', uploadedByName: names.get(str(v.uploadedBy)) ?? '', at: v.createdAt }));
}
export const DOCUMENT: RegisterKind = {
  recordType: 'document',
  sourceType: DOC_TYPE,
  model: M(BdDocument),
  numberKey: 'bdDocument',
  resource: 'bd.documents',
  nameAr: 'المستند',
  path: '/bd/archive',
  initial: 'current',
  stateAr: { current: 'محفوظ' },
  // The archive is BD's: the executive reads it; nobody else (a department's manager reads its records' own files there).
  circle: () => ({ _id: null }),
  build: async (_req, _r, i) => {
    await deptExists(i.departmentId);
    if (!!i.linkedType !== !!i.linkedId) throw refuse([{ path: 'linkedId', message: 'اختر نوع السجل المرتبط ورقمه معًا' }]);
    return { title: i.title, kind: i.kind, departmentId: i.departmentId ?? null, year: i.year, summary: i.summary ?? '', linkedType: i.linkedType ?? null, linkedId: i.linkedId ?? null };
  },
  search: (d) => [str(d.title), str(d.summary)],
  listFilter: (q) => ({ ...(q.kind ? { kind: q.kind } : {}), ...(q.year ? { year: q.year } : {}) }),
  row: (d) => ({ title: d.title, kind: d.kind, kindAr: BD_DOCUMENT_KIND_AR[d.kind as keyof typeof BD_DOCUMENT_KIND_AR] ?? str(d.kind), year: d.year, linkedType: d.linkedType ?? null, linkedId: d.linkedId ?? null }),
  detail: async (d, _req, r) => ({ summary: d.summary ?? '', versions: await versionsOf(d._id), canAddVersion: r.member }),
  onCreated: async (d, req, _r, input) => {
    await createDocument(req, { ownerType: DOC_TYPE, ownerId: str(d._id), type: DOC_TYPE, titleAr: str(d.title), attachmentId: str(input.fileId), sensitive: false });
  },
  actions: {},
};

/** A new version of an archived document: added, never replaced (the uploader and the time kept on each). */
export async function addVersion(req: AuthedRequest, id: string, input: { fileId: string; note?: string | null }) {
  const r = bdReach(req);
  if (!r.member) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على الأرشيف ولا تعدّله' : 'الأرشيف لقسم تطوير الأعمال فقط');
  const d = OID.test(id) ? ((await BdDocument.findOne({ _id: id, deletedAt: null }).lean()) as Record<string, unknown> | null) : null;
  if (!d) throw notFound('المستند غير موجود');
  const v = await createDocument(req, { ownerType: DOC_TYPE, ownerId: id, type: DOC_TYPE, titleAr: str(d.title), attachmentId: input.fileId, sensitive: false });
  await logBdEvent({ recordType: 'document', recordId: d._id, type: 'version_added', note: input.note ?? '', data: { version: v.version }, byUserId: r.userId, byName: r.nameAr });
  return getRecord(DOCUMENT, req, id);
}

/** Read-only: the attachments of every BD record, searchable by file name, with the record they belong to (Q26). */
export async function archiveFiles(req: AuthedRequest, q: { q?: string; type?: string | null; page: number; limit: number }) {
  const r = bdReach(req);
  if (!r.member && !r.executive) throw forbidden('الأرشيف لقسم تطوير الأعمال وللإدارة التنفيذية');
  const filter: Record<string, unknown> = { deletedAt: null, ownerType: q.type ? q.type : { $in: [...BD_RECORD_TYPES] }, ownerId: { $ne: null } };
  if (q.q) filter.originalName = { $regex: escapeRegex(q.q.trim()), $options: 'i' };
  const [rows, total] = await Promise.all([
    Attachment.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).select('originalName size mimeType ownerType ownerId uploadedBy createdAt').lean(),
    Attachment.countDocuments(filter),
  ]);
  const names = await userNames(rows.map((a) => a.uploadedBy));
  return {
    items: rows.map((a) => ({ attachmentId: str(a._id), fileName: a.originalName, size: a.size, mimeType: a.mimeType, recordType: a.ownerType, recordId: a.ownerId, uploadedByName: names.get(str(a.uploadedBy)) ?? '', at: a.createdAt })),
    total,
    page: q.page,
    limit: q.limit,
  };
}
