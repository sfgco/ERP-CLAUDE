import {
  APPROVED_ATTACHMENT_ALL_AR,
  APPROVED_ATTACHMENT_CATEGORIES,
  APPROVED_ATTACHMENT_CATEGORY_AR,
  APPROVED_ATTACHMENT_CODING,
  BD_DEPARTMENT_CODE,
  GOV_DEPARTMENT_CODE,
  APPROVED_ATTACHMENT_EVENT_AR,
  normalizeArabic,
  type ApprovedAttachmentAudienceInput,
  type ApprovedAttachmentCategory,
  type ApprovedAttachmentEvent,
  type ApprovedAttachmentInput,
  type ApprovedAttachmentListQuery,
  type ApprovedAttachmentLogQuery,
  type ApprovedAttachmentVersionInput,
} from '@eayni/shared';
import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { withTransaction } from '../../db';
import { cancelCode, issueAmendedCode, issueCode, objectIdsOf } from '../../core/coding';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { DocumentRecord } from '../../core/documents/model';
import { createDocument } from '../../core/documents/service';
import { Department } from '../../core/org/model';
import { User } from '../../core/auth/model';
import { OID } from './access';
import { refuse } from './errors';
import {
  GovApprovedAttachment,
  GovApprovedAttachmentEvent,
  type ApprovedAttachmentDoc,
} from './attachments.model';

/**
 * «المرفقات الإدارية المعتمدة» [BD-r د, the reviewer's note of 2026-12-20; DECISIONS §35 «BD-r part 2»]: one place shared
 * by Governance and Business Development, owned here (DECISIONS §35 Q1: the pieces BD shares with Governance stay in
 * Governance's module and take the desk as a parameter). Who does what — enforced here, never by the screens:
 * - Governance's and Business Development's members (staff and managers) upload, add versions and change who reads, each
 *   from their own desk; only the two departments' managers archive (a soft delete);
 * - the members of both departments and the executive read every attachment;
 * - every other employee reads only what names their department, or «جميع الأقسام» — on the list, the record and the file.
 * Files go through the platform's file service (presigned upload, then `createDocument` claims the upload as a version of
 * the record); the generic file and documents doors stay closed for these files (index.ts) so every download goes through
 * `approvedAttachmentUrl`, which logs it in the place's history and the audit log.
 * Codes [POL-ADM-001; DECISIONS §47 NUM2 G6–G8]: an attachment of a coded category takes its code when it is uploaded (the
 * upload is its approval here), a substantive version takes a new one linked to it, and the archive cancels it — each in
 * the step's transaction, the code always named with its attachment.
 */
export const ATTACHMENT_DOCUMENT_TYPE = 'gov.approvedAttachment';
export const APPROVED_ATTACHMENT_OWNER = 'gov_approved_attachment';
type DeskCode = 'governance' | 'business_development';
const str = (v: unknown) => (v == null ? '' : String(v));
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const searchKey = (s: string) => normalizeArabic(s).toLowerCase();

/** Who the caller is for the place. */
export interface PlaceReach {
  userId: string;
  nameAr: string;
  departmentId: string | null;
  gov: boolean;
  govManager: boolean;
  bd: boolean;
  bdManager: boolean;
  executive: boolean;
  /** Reads every attachment: the members of Governance and Business Development, and the executive. */
  readsAll: boolean;
}
export function placeReach(req: AuthedRequest): PlaceReach {
  const codes = req.auth.roleCodes ?? [];
  const govManager = codes.includes('gov_manager');
  const bdManager = codes.includes('bd_manager');
  const gov = govManager || codes.includes('gov_staff');
  const bd = bdManager || codes.includes('bd_staff');
  const executive = codes.includes('executive');
  const user = req.auth.user;
  return {
    userId: str(user._id),
    nameAr: user.displayNameAr ?? '',
    departmentId: user.departmentId ? str(user.departmentId) : null,
    gov,
    govManager,
    bd,
    bdManager,
    executive,
    readsAll: gov || bd || executive,
  };
}

/**
 * The page a write comes through: Governance's or Business Development's. The desk says who may write there, the audit
 * resource and the links; the store, the versions and the history stay one.
 */
export interface AttachmentsDesk {
  code: DeskCode;
  deskAr: string;
  base: string;
  auditResource: string;
  member: (r: PlaceReach) => boolean;
  manager: (r: PlaceReach) => boolean;
}
export const GOV_ATTACHMENTS_DESK: AttachmentsDesk = {
  code: 'governance',
  deskAr: 'الحوكمة والرقابة',
  base: '/governance',
  auditResource: 'governance.attachments',
  member: (r) => r.gov,
  manager: (r) => r.govManager,
};
const DESK_AR: Record<DeskCode, string> = {
  governance: 'الحوكمة والرقابة',
  business_development: 'تطوير الأعمال',
};

/** An upload, a new version or an audience change: the desk's members only — 403 before the body is read. */
export function requireDeskMember(req: AuthedRequest, desk: AttachmentsDesk, step: string): PlaceReach {
  const r = placeReach(req);
  if (desk.member(r)) return r;
  if (r.gov || r.bd)
    throw forbidden(`${step} من صفحة ${r.gov ? DESK_AR.governance : DESK_AR.business_development}`);
  if (r.executive) throw forbidden('الإدارة التنفيذية تطّلع على المرفقات الإدارية المعتمدة ولا تعدّلها');
  throw forbidden(`${step} لقسم الحوكمة والرقابة وقسم تطوير الأعمال فقط`);
}
/** The archive: the managers of Governance and Business Development only, each from their own desk. */
export function requireDeskManager(req: AuthedRequest, desk: AttachmentsDesk, step: string): PlaceReach {
  const r = placeReach(req);
  if (desk.manager(r)) return r;
  if (r.govManager || r.bdManager)
    throw forbidden(`${step} من صفحة ${r.govManager ? DESK_AR.governance : DESK_AR.business_development}`);
  throw forbidden(`${step} لمدير الحوكمة والرقابة ومدير تطوير الأعمال فقط`);
}
/** The place's history across every attachment: the members of both departments and the executive. */
export function requirePlaceKeeper(req: AuthedRequest): PlaceReach {
  const r = placeReach(req);
  if (!r.readsAll)
    throw forbidden(
      'سجل المرفقات الإدارية المعتمدة لقسم الحوكمة والرقابة وقسم تطوير الأعمال والإدارة التنفيذية',
    );
  return r;
}

/** What the caller may read: everything, or what names their department or every department. */
function visibleFilter(r: PlaceReach): QueryFilter<unknown> | null {
  if (r.readsAll) return {};
  if (!r.departmentId) return null;
  // An ObjectId, not the string: the per-category counts run as an aggregation, which does not cast.
  return { $or: [{ audience: 'all' }, { departmentIds: new Types.ObjectId(r.departmentId) }] };
}

async function loadVisible(r: PlaceReach, id: string, opts: { live?: boolean } = {}) {
  if (!OID.test(id)) throw notFound('المرفق غير موجود');
  const base = visibleFilter(r);
  if (!base) throw notFound('المرفق غير موجود');
  // An archived attachment is gone for its readers; the members of both departments and the executive still open it.
  const filter: QueryFilter<unknown> = {
    _id: id,
    ...base,
    ...(r.readsAll && !opts.live ? {} : { deletedAt: null }),
  };
  const d = (await GovApprovedAttachment.findOne(filter).lean()) as unknown as ApprovedAttachmentDoc | null;
  if (!d) throw notFound('المرفق غير موجود');
  return d;
}

/**
 * «سجل الترميز» [DECISIONS §52 ز]: the page on which the caller opens each of these approved attachments — the page's own
 * check (`loadVisible`), one query for all the rows. BD's desk page is for BD and the executive (the recorded page); every
 * other reader opens it through Governance's door, every employee's. One he may not read is left out.
 */
export async function approvedAttachmentPagesFor(
  req: AuthedRequest,
  ids: readonly string[],
): Promise<Map<string, true | string>> {
  const r = placeReach(req);
  const valid = objectIdsOf(ids);
  const base = valid.length ? visibleFilter(r) : null;
  if (!base) return new Map();
  const rows = await GovApprovedAttachment.find({
    _id: { $in: valid },
    ...base,
    ...(r.readsAll ? {} : { deletedAt: null }),
  })
    .select('_id')
    .lean();
  const page = (id: string): true | string => (r.bd || r.executive ? true : `/governance/attachments/${id}`);
  return new Map(rows.map((d) => [String(d._id), page(String(d._id))]));
}

async function checkDepartments(ids: string[]): Promise<string[]> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return [];
  const n = await Department.countDocuments({ _id: { $in: uniq }, deletedAt: null, active: { $ne: false } });
  if (n !== uniq.length)
    throw refuse([{ path: 'departmentIds', message: 'أحد الأقسام غير موجود أو غير نشط' }]);
  return uniq;
}
/** The file must be the caller's own finished upload, not yet on another record (the platform's claim rule). */
async function checkUpload(req: AuthedRequest, fileId: string) {
  const ok = await Attachment.exists({
    _id: fileId,
    uploadedBy: req.auth.user._id,
    status: 'uploaded',
    deletedAt: null,
    $or: [{ ownerType: null }, { ownerType: { $exists: false } }],
  });
  if (!ok) throw refuse([{ path: 'fileId', message: 'الملف غير صالح: ارفعه من جديد' }]);
}

async function logEvent(
  d: Pick<ApprovedAttachmentDoc, '_id' | 'category'>,
  desk: AttachmentsDesk,
  r: PlaceReach,
  type: ApprovedAttachmentEvent,
  extra: { version?: number | null; note?: string; data?: unknown } = {},
  session?: ClientSession | null,
) {
  await GovApprovedAttachmentEvent.create(
    [
      {
        attachmentId: d._id,
        category: d.category,
        type,
        version: extra.version ?? null,
        note: extra.note ?? '',
        data: extra.data ?? null,
        desk: desk.code,
        byUserId: r.userId,
        byName: r.nameAr,
      },
    ],
    session ? { session } : {},
  );
}

/**
 * The department responsible for an attachment in «سجل الترميز», and the page its link opens: those of the desk it was
 * uploaded from (`createdDesk`) — whichever desk adds a version later — else the uploader's department.
 */
const DESK_DEPARTMENT: Record<DeskCode, string> = {
  governance: GOV_DEPARTMENT_CODE,
  business_development: BD_DEPARTMENT_CODE,
};
const DESK_BASE: Record<DeskCode, string> = { governance: '/governance', business_development: '/bd' };
async function responsibleDepartment(deskCode: DeskCode, r: PlaceReach): Promise<string> {
  const d = await Department.findOne({ code: DESK_DEPARTMENT[deskCode], deletedAt: null }).select('_id').lean();
  const id = d ? str(d._id) : r.departmentId;
  if (!id) throw refuse([{ path: 'category', message: 'لا توجد إدارة مسؤولة يصدر لها رقم المستند' }]);
  return id;
}
const codeDoc = (
  d: Pick<ApprovedAttachmentDoc, '_id' | 'title'>,
  classification: string,
  departmentId: string,
  deskCode: DeskCode,
) => ({
  classification,
  documentType: ATTACHMENT_DOCUMENT_TYPE,
  documentId: str(d._id),
  title: d.title,
  departmentId,
  link: `${DESK_BASE[deskCode]}/attachments/${str(d._id)}`,
});

/** An audience change says from what to what; the note typed with a step follows it. */
function noteOf(e: { type: string; note?: string | null; data?: unknown }): string {
  const d = e.data as { beforeAr?: string; afterAr?: string; code?: string; amendsCode?: string } | null;
  const change =
    e.type === 'audience_changed' && d
      ? `من «${d.beforeAr ?? ''}» إلى «${d.afterAr ?? ''}»`
      : e.type === 'amended' && d?.code
        ? `الرقم ${d.code} بدل ${d.amendsCode ?? ''}`
        : '';
  return [change, e.note ?? ''].filter(Boolean).join(' — ');
}

async function departmentNames(ids: unknown[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.map(str).filter(Boolean))];
  if (!uniq.length) return new Map();
  const rows = await Department.find({ _id: { $in: uniq } })
    .select('nameAr')
    .lean();
  return new Map(rows.map((d) => [str(d._id), d.nameAr]));
}
async function userNames(ids: unknown[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.map(str).filter(Boolean))];
  if (!uniq.length) return new Map();
  const rows = await User.find({ _id: { $in: uniq } })
    .select('displayNameAr')
    .lean();
  return new Map(rows.map((u) => [str(u._id), u.displayNameAr ?? '']));
}

/** Every version of the attachments, newest first, with the file, the uploader, the time and the note it came with. */
async function versionsOf(ids: Types.ObjectId[]) {
  const rows = await DocumentRecord.find({
    ownerType: APPROVED_ATTACHMENT_OWNER,
    ownerId: { $in: ids.map(str) },
    deletedAt: null,
  })
    .sort({ version: -1 })
    .lean();
  const [files, names, notes] = await Promise.all([
    Attachment.find({ _id: { $in: rows.map((v) => v.attachmentId) } })
      .select('originalName size mimeType')
      .lean(),
    userNames(rows.map((v) => v.uploadedBy)),
    GovApprovedAttachmentEvent.find({
      attachmentId: { $in: ids },
      type: { $in: ['created', 'version_added', 'amended'] },
    })
      .select('attachmentId version note')
      .lean(),
  ]);
  const fileOf = new Map(files.map((f) => [str(f._id), f]));
  const versionNote = new Map(notes.map((e) => [`${str(e.attachmentId)}:${e.version}`, e.note ?? '']));
  const out = new Map<
    string,
    {
      version: number;
      fileName: string;
      size: number;
      mimeType: string;
      uploadedByName: string;
      at: Date | undefined;
      note: string;
    }[]
  >();
  for (const v of rows) {
    const f = fileOf.get(str(v.attachmentId));
    const list = out.get(v.ownerId) ?? out.set(v.ownerId, []).get(v.ownerId)!;
    list.push({
      version: v.version ?? 1,
      fileName: f?.originalName ?? '',
      size: f?.size ?? 0,
      mimeType: f?.mimeType ?? '',
      uploadedByName: names.get(str(v.uploadedBy)) ?? '',
      at: (v as { createdAt?: Date }).createdAt,
      note: versionNote.get(`${v.ownerId}:${v.version}`) ?? '',
    });
  }
  return out;
}

async function rowsOf(docs: ApprovedAttachmentDoc[]) {
  const ids = docs.map((d) => d._id);
  const [versions, depts] = await Promise.all([
    versionsOf(ids),
    departmentNames(docs.flatMap((d) => d.departmentIds ?? [])),
  ]);
  return docs.map((d) => {
    const vs = versions.get(str(d._id)) ?? [];
    const current = vs[0];
    const departments =
      d.audience === 'all'
        ? []
        : (d.departmentIds ?? []).map((id) => ({ id: str(id), nameAr: depts.get(str(id)) ?? '' }));
    return {
      _id: str(d._id),
      title: d.title,
      category: d.category as ApprovedAttachmentCategory,
      categoryAr: APPROVED_ATTACHMENT_CATEGORY_AR[d.category as ApprovedAttachmentCategory],
      audience: d.audience,
      audienceAr:
        d.audience === 'all' ? APPROVED_ATTACHMENT_ALL_AR : departments.map((x) => x.nameAr).join('، '),
      departments,
      version: d.version,
      code: d.code ?? null,
      fileName: current?.fileName ?? '',
      size: current?.size ?? 0,
      mimeType: current?.mimeType ?? '',
      uploadedByName: current?.uploadedByName ?? d.createdByName,
      at: current?.at ?? d.updatedAt ?? null,
      createdAt: d.createdAt ?? null,
      archived: !!d.deletedAt,
      versions: vs,
    };
  });
}

/** «المرفقات الإدارية المعتمدة» — the list, by category (the page opens straight on one: `?category=policies`). */
export async function listApprovedAttachments(
  req: AuthedRequest,
  q: ApprovedAttachmentListQuery,
  desk: AttachmentsDesk = GOV_ATTACHMENTS_DESK,
) {
  const r = placeReach(req);
  const base = visibleFilter(r);
  const empty = Object.fromEntries(APPROVED_ATTACHMENT_CATEGORIES.map((c) => [c, 0])) as Record<
    ApprovedAttachmentCategory,
    number
  >;
  const perms = { canManage: desk.member(r), canArchive: desk.manager(r), keeper: r.readsAll };
  if (!base) return { items: [], total: 0, page: q.page, limit: q.limit, counts: empty, ...perms };
  const and: QueryFilter<unknown>[] = [base, { deletedAt: q.archived && r.readsAll ? { $ne: null } : null }];
  if (q.category) and.push({ category: q.category });
  if (q.departmentId) and.push({ $or: [{ audience: 'all' }, { departmentIds: q.departmentId }] });
  if (q.q) and.push({ searchText: { $regex: escape(searchKey(q.q)) } });
  const filter = { $and: and };
  const [docs, total, byCategory] = await Promise.all([
    GovApprovedAttachment.find(filter)
      .sort({ updatedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    GovApprovedAttachment.countDocuments(filter),
    GovApprovedAttachment.aggregate<{ _id: ApprovedAttachmentCategory; n: number }>([
      { $match: { ...base, deletedAt: null } },
      { $group: { _id: '$category', n: { $sum: 1 } } },
    ]),
  ]);
  for (const c of byCategory) if (c._id in empty) empty[c._id] = c.n;
  const items = (await rowsOf(docs as unknown as ApprovedAttachmentDoc[])).map(
    ({ versions: _v, ...row }) => row,
  );
  return { items, total, page: q.page, limit: q.limit, counts: empty, ...perms };
}

/** One attachment: its versions (each with uploader and time), and — for the place's keepers — its history. */
export async function getApprovedAttachment(
  req: AuthedRequest,
  id: string,
  desk: AttachmentsDesk = GOV_ATTACHMENTS_DESK,
) {
  const r = placeReach(req);
  const d = await loadVisible(r, id);
  const [row] = await rowsOf([d]);
  const history = r.readsAll
    ? await GovApprovedAttachmentEvent.find({ attachmentId: d._id }).sort({ at: -1 }).limit(500).lean()
    : [];
  const live = !d.deletedAt;
  return {
    ...row,
    archivedAt: d.deletedAt ?? null,
    archivedByName: r.readsAll ? d.deletedByName : '',
    archiveReason: r.readsAll ? d.deleteReason : '',
    createdByName: d.createdByName,
    createdDeskAr: DESK_AR[d.createdDesk as DeskCode],
    history: history.map((e) => ({
      type: e.type,
      typeAr: APPROVED_ATTACHMENT_EVENT_AR[e.type as ApprovedAttachmentEvent],
      version: e.version ?? null,
      note: noteOf(e),
      byName: e.byName ?? '',
      deskAr: DESK_AR[e.desk as DeskCode],
      at: e.at,
    })),
    canManage: live && desk.member(r),
    canArchive: live && desk.manager(r),
    keeper: r.readsAll,
  };
}

export async function createApprovedAttachment(
  req: AuthedRequest,
  input: ApprovedAttachmentInput,
  desk: AttachmentsDesk = GOV_ATTACHMENTS_DESK,
) {
  const r = requireDeskMember(req, desk, 'رفع المرفقات المعتمدة');
  const departmentIds = input.audience === 'all' ? [] : await checkDepartments(input.departmentIds);
  await checkUpload(req, input.fileId);
  const classification = APPROVED_ATTACHMENT_CODING[input.category];
  const responsible = classification ? await responsibleDepartment(desk.code, r) : null;
  // One transaction: the card, its code, its first version (the file claimed) and their log — a code is never issued
  // for an attachment that has no file, and a second submit of the same file leaves nothing behind (DECISIONS §47 NUM2).
  const d = await withTransaction(async (session) => {
    const [card] = await GovApprovedAttachment.create(
      [
        {
          title: input.title,
          category: input.category,
          audience: input.audience,
          departmentIds,
          version: 1,
          searchText: searchKey(input.title),
          createdBy: r.userId,
          createdByName: r.nameAr,
          createdDesk: desk.code,
        },
      ],
      session ? { session } : {},
    );
    const v = await createDocument(
      req,
      {
        ownerType: APPROVED_ATTACHMENT_OWNER,
        ownerId: str(card._id),
        type: APPROVED_ATTACHMENT_OWNER,
        titleAr: input.title,
        attachmentId: input.fileId,
        sensitive: false,
      },
      session,
    );
    if (classification) {
      const issued = await issueCode(
        codeDoc(card, classification, responsible!, desk.code),
        actorFrom(req),
        session ?? null,
      );
      card.code = issued.code as never;
      card.searchText = `${card.searchText} ${issued.code.toLowerCase()}`;
      await card.save(session ? { session } : {});
    }
    await logEvent(
      card,
      desk,
      r,
      'created',
      { version: v.version, note: input.note ?? '', data: card.code ? { code: card.code } : null },
      session,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'create',
        resource: desk.auditResource,
        resourceId: str(card._id),
        after: card,
        meta: { version: v.version, attachmentId: input.fileId, desk: desk.code, code: card.code ?? null },
      },
      session ?? undefined,
    );
    return card;
  });
  return getApprovedAttachment(req, str(d._id), desk);
}

/** A new version: added, never replacing the old one; the card points at it. */
export async function addApprovedAttachmentVersion(
  req: AuthedRequest,
  id: string,
  input: ApprovedAttachmentVersionInput,
  desk: AttachmentsDesk = GOV_ATTACHMENTS_DESK,
) {
  const r = requireDeskMember(req, desk, 'رفع إصدار جديد');
  const d = await loadVisible(r, id, { live: true });
  await checkUpload(req, input.fileId);
  const classification = APPROVED_ATTACHMENT_CODING[d.category as ApprovedAttachmentCategory];
  if (input.substantive && !classification)
    throw refuse([{ path: 'substantive', message: 'هذا التصنيف خارج سياسة الترميز: لا يصدر له رقم' }]);
  // The code [DECISIONS §47 NUM2 G7]: a substantive version takes a new number linked to the old one (its department and
  // link carry over from the original); an older upload of a coded category takes its first code now, under the desk it
  // was uploaded from; any other version keeps the number it has. The file, the code and the card change together: a
  // refused code (a stopped classification, an amendment at the same moment) leaves the version unadded.
  const createdDesk = (d.createdDesk as DeskCode) ?? desk.code;
  const responsible = classification && !d.code ? await responsibleDepartment(createdDesk, r) : null;
  await withTransaction(async (session) => {
    const v = await createDocument(
      req,
      {
        ownerType: APPROVED_ATTACHMENT_OWNER,
        ownerId: id,
        type: APPROVED_ATTACHMENT_OWNER,
        titleAr: d.title,
        attachmentId: input.fileId,
        sensitive: false,
      },
      session,
    );
    let next: string | null = d.code ?? null;
    if (classification && d.code && input.substantive)
      next = (
        await issueAmendedCode(
          { code: d.code, documentType: ATTACHMENT_DOCUMENT_TYPE, documentId: id },
          { reason: (input.note ?? '').trim() },
          actorFrom(req),
          session ?? null,
        )
      ).code;
    else if (classification && !d.code)
      next = (await issueCode(codeDoc(d, classification, responsible!, createdDesk), actorFrom(req), session ?? null))
        .code;
    const res = await GovApprovedAttachment.updateOne(
      { _id: id, deletedAt: null },
      {
        $set: {
          version: v.version,
          code: next,
          searchText: [searchKey(d.title), next?.toLowerCase()].filter(Boolean).join(' '),
        },
      },
      session ? { session } : {},
    );
    if (res.matchedCount !== 1) throw notFound('المرفق غير موجود');
    const amended = !!(d.code && next && next !== d.code);
    await logEvent(
      d,
      desk,
      r,
      amended ? 'amended' : 'version_added',
      {
        version: v.version,
        note: input.note ?? '',
        data: next ? { code: next, ...(amended ? { amendsCode: d.code } : {}) } : null,
      },
      session,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'update',
        resource: desk.auditResource,
        resourceId: id,
        before: { version: d.version, code: d.code ?? null },
        after: { version: v.version, code: next },
        meta: { attachmentId: input.fileId, desk: desk.code, substantive: input.substantive },
      },
      session ?? undefined,
    );
  });
  return getApprovedAttachment(req, id, desk);
}

/** Who reads it: one or more departments, or «جميع الأقسام»; the change is logged with the before and after. */
export async function changeApprovedAttachmentAudience(
  req: AuthedRequest,
  id: string,
  input: ApprovedAttachmentAudienceInput,
  desk: AttachmentsDesk = GOV_ATTACHMENTS_DESK,
) {
  const r = requireDeskMember(req, desk, 'تعديل الأقسام');
  const d = await loadVisible(r, id, { live: true });
  const departmentIds = input.audience === 'all' ? [] : await checkDepartments(input.departmentIds);
  const before = { audience: d.audience, departmentIds: (d.departmentIds ?? []).map(str).sort() };
  const after = { audience: input.audience, departmentIds: [...departmentIds].sort() };
  if (JSON.stringify(before) === JSON.stringify(after))
    throw refuse([{ path: 'departmentIds', message: 'لم تتغير الأقسام' }]);
  await GovApprovedAttachment.updateOne({ _id: id }, { $set: { audience: input.audience, departmentIds } });
  const names = await departmentNames([...before.departmentIds, ...after.departmentIds]);
  const said = (a: typeof before) =>
    a.audience === 'all'
      ? APPROVED_ATTACHMENT_ALL_AR
      : a.departmentIds.map((x) => names.get(x) ?? '').join('، ');
  await logEvent(d, desk, r, 'audience_changed', {
    note: input.note ?? '',
    data: { before, after, beforeAr: said(before), afterAr: said(after) },
  });
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: desk.auditResource,
    resourceId: id,
    before,
    after,
    meta: { desk: desk.code },
  });
  return getApprovedAttachment(req, id, desk);
}

/** The archive: a soft delete by a manager of Governance or Business Development, with its reason. */
export async function archiveApprovedAttachment(
  req: AuthedRequest,
  id: string,
  reason: string,
  desk: AttachmentsDesk = GOV_ATTACHMENTS_DESK,
) {
  const r = requireDeskManager(req, desk, 'أرشفة المرفقات المعتمدة');
  const d = await loadVisible(r, id, { live: true });
  // An archived approved document is cancelled (DECISIONS §47 NUM2 G8): its code stays, «ملغي», with the archive's reason.
  await withTransaction(async (session) => {
    const res = await GovApprovedAttachment.updateOne(
      { _id: id, deletedAt: null },
      { $set: { deletedAt: new Date(), deletedBy: r.userId, deletedByName: r.nameAr, deleteReason: reason } },
      session ? { session } : {},
    );
    if (res.modifiedCount !== 1) throw notFound('المرفق غير موجود');
    if (d.code)
      await cancelCode(
        { code: d.code, documentType: ATTACHMENT_DOCUMENT_TYPE, documentId: id },
        reason,
        actorFrom(req),
        session ?? null,
      );
    await logEvent(d, desk, r, 'archived', { note: reason, data: d.code ? { code: d.code } : null }, session);
    await recordAudit(
      actorFrom(req),
      {
        action: 'delete',
        resource: desk.auditResource,
        resourceId: id,
        before: d,
        meta: { reason, desk: desk.code, code: d.code ?? null },
      },
      session ?? undefined,
    );
  });
  return getApprovedAttachment(req, id, desk);
}

/** The file of one version: a signed link, for whoever reads the attachment; the download is logged and audited. */
export async function approvedAttachmentUrl(
  req: AuthedRequest,
  id: string,
  version: string,
  desk: AttachmentsDesk = GOV_ATTACHMENTS_DESK,
) {
  const r = placeReach(req);
  const d = await loadVisible(r, id);
  const n = Number(version);
  if (!Number.isInteger(n) || n < 1) throw refuse([{ path: 'version', message: 'رقم الإصدار غير صالح' }]);
  const v = await DocumentRecord.findOne({
    ownerType: APPROVED_ATTACHMENT_OWNER,
    ownerId: id,
    version: n,
    deletedAt: null,
  }).lean();
  if (!v) throw notFound('الإصدار غير موجود');
  const att = await Attachment.findOne({ _id: v.attachmentId, deletedAt: null, status: 'uploaded' }).lean();
  if (!att) throw notFound('الملف غير موجود');
  const out = await storage().createDownloadUrl(att.key, att.originalName, att.mimeType);
  await logEvent(d, desk, r, 'downloaded', { version: n });
  await recordAudit(actorFrom(req), {
    action: 'download',
    resource: desk.auditResource,
    resourceId: id,
    meta: { version: n, attachmentId: str(att._id), category: d.category, desk: desk.code },
  });
  return { ...out, fileName: att.originalName };
}

/** «سجل المرفقات» — the place's history across every attachment, newest first (Governance, BD and the executive). */
export async function approvedAttachmentsLog(req: AuthedRequest, q: ApprovedAttachmentLogQuery) {
  requirePlaceKeeper(req);
  const filter: QueryFilter<unknown> = q.category ? { category: q.category } : {};
  const [rows, total] = await Promise.all([
    GovApprovedAttachmentEvent.find(filter)
      .sort({ at: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    GovApprovedAttachmentEvent.countDocuments(filter),
  ]);
  const cards = await GovApprovedAttachment.find({ _id: { $in: rows.map((e) => e.attachmentId) } })
    .select('title')
    .lean();
  const title = new Map(cards.map((c) => [str(c._id), c.title]));
  return {
    items: rows.map((e) => ({
      attachmentId: str(e.attachmentId),
      title: title.get(str(e.attachmentId)) ?? '',
      category: e.category,
      categoryAr: APPROVED_ATTACHMENT_CATEGORY_AR[e.category as ApprovedAttachmentCategory],
      type: e.type,
      typeAr: APPROVED_ATTACHMENT_EVENT_AR[e.type as ApprovedAttachmentEvent],
      version: e.version ?? null,
      note: noteOf(e),
      byName: e.byName ?? '',
      deskAr: DESK_AR[e.desk as DeskCode],
      at: e.at,
    })),
    total,
    page: q.page,
    limit: q.limit,
  };
}

/**
 * Whether the «المرفقات الإدارية المعتمدة» entry belongs in the caller's Governance menu: Governance's members and the
 * executive always; every other employee once something names their department or every department. Business
 * Development's members find it in their own menu.
 */
export async function approvedAttachmentsEntry(req: AuthedRequest): Promise<boolean> {
  const r = placeReach(req);
  if (r.gov || r.executive) return true;
  if (r.bd) return false;
  const base = visibleFilter(r);
  return !!base && !!(await GovApprovedAttachment.exists({ ...base, deletedAt: null }));
}

/**
 * The categories of the «الحوكمة» menu [GOV-r ج, the reviewer's note of 2026-12-20; DECISIONS §34]: one entry per category
 * of «المرفقات الإدارية المعتمدة». The place's keepers (Governance, Business Development, the executive) find all five, since
 * they upload into them; every other employee finds the categories that hold at least one file shared with their
 * department or with every department (a section with no data is hidden — DECISIONS §40 Q29). An account with no
 * department finds none.
 */
export async function approvedAttachmentsLibrary(req: AuthedRequest): Promise<ApprovedAttachmentCategory[]> {
  const r = placeReach(req);
  if (r.readsAll) return [...APPROVED_ATTACHMENT_CATEGORIES];
  const base = visibleFilter(r);
  if (!base) return [];
  const held = new Set(
    (
      await GovApprovedAttachment.aggregate<{ _id: ApprovedAttachmentCategory }>([
        { $match: { ...base, deletedAt: null } },
        { $group: { _id: '$category' } },
      ])
    ).map((c) => c._id),
  );
  return APPROVED_ATTACHMENT_CATEGORIES.filter((c) => held.has(c));
}
