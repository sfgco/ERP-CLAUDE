import { Types } from 'mongoose';
import {
  MKT_CAMPAIGN_FILE_MIME,
  MKT_PROJECT_FOLDER_AR,
  MKT_TEAM_FILE_EVENT_AR,
  MKT_TEAM_FILE_EXCEL_KINDS,
  MKT_TEAM_FILE_KIND_AR,
  normalizeArabic,
  type AddMktTeamFileVersionInput,
  type CreateMktTeamFileInput,
  type ListMktTeamFilesQuery,
  type MktProjectFolder,
  type MktTeamFileEvent as MktTeamFileEventType,
  type MktTeamFileKind,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { DocumentRecord } from '../../core/documents/model';
import { createDocument } from '../../core/documents/service';
import { User } from '../../core/auth/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { canOnProject, marketingDepartmentId, reachableProjectIds } from './access';
import { MktContract, MktProject, MktTeamFile, MktTeamFileEvent, type MktTeamFileDoc } from './model';

/**
 * MKT-r2 — Marketing's own files [MKT §6.3, §7.1, §14, §15.11; DECISIONS §25 MKT-r2 (a), (b), (c) «ملفات عامة», (d)].
 * Three shelves on the machinery of the campaign files (MKT-r (a)): «المؤثرون» and «حسابات السوشيال ميديا» hold Excel
 * files, «ملفات عامة» any accepted file that belongs to no project, in one of the five project folders. A file has a name;
 * a new upload of it is a new version and the old ones stay. Who does what — enforced here:
 * - upload and new version: every member of Marketing (`marketing_staff` / `marketing_manager`, implied by the org chart);
 * - read and download: Marketing's members and the executive, who reads; nobody else (403) — not the system admin;
 * - the file's history (who uploaded and who downloaded): the Marketing manager and the executive.
 * The files may carry personal data (the influencers' phones, the accounts' owners), so their versions are sensitive
 * documents, the platform's generic file and documents doors refuse them (index.ts) and every download goes through
 * `teamFileUrl`, which logs it in the file's history and the audit log. No row of a file is imported into the system.
 */
export const TEAM_FILE_OWNER = 'marketing_team_file';
const OID = /^[0-9a-f]{24}$/i;
const str = (v: unknown) => (v == null ? '' : String(v));
const XLSX = /\.xlsx$/i;

interface Reach {
  userId: string;
  nameAr: string;
  marketing: boolean;
  marketingManager: boolean;
  executive: boolean;
}
function reachOf(req: AuthedRequest): Reach {
  const codes = req.auth.roleCodes ?? [];
  const marketingManager = codes.includes('marketing_manager');
  return {
    userId: str(req.auth.user._id),
    nameAr: req.auth.user.displayNameAr ?? '',
    marketing: marketingManager || codes.includes('marketing_staff'),
    marketingManager,
    executive: codes.includes('executive'),
  };
}
const NOT_A_READER = 'ملفات التسويق لقسم التسويق والإدارة التنفيذية فقط';
function requireReader(r: Reach): void {
  if (!r.marketing && !r.executive) throw forbidden(NOT_A_READER);
}
function requireUploader(r: Reach): void {
  requireReader(r);
  if (!r.marketing) throw forbidden('يرفع ملفات التسويق موظفو قسم التسويق');
}
/** The same check, run by the routes before the body is read (403 before 400 — QA API-2). */
export function requireTeamFileUploader(req: AuthedRequest): void {
  requireUploader(reachOf(req));
}
const isExcelKind = (kind: string) => (MKT_TEAM_FILE_EXCEL_KINDS as readonly string[]).includes(kind);

/** The name as compared for duplicates: «عملاء قسم التسويق» and «عملاء  قسم التسويق» are one file. */
export const nameKeyOf = (name: string) => normalizeArabic(name).replace(/\s+/g, ' ').trim().toLowerCase();

async function loadReadable(r: Reach, id: string) {
  requireReader(r);
  if (!OID.test(id)) throw notFound('الملف غير موجود');
  const f = (await MktTeamFile.findOne({ _id: id, deletedAt: null }).lean()) as MktTeamFileDoc | null;
  if (!f) throw notFound('الملف غير موجود');
  return f;
}

/** The upload must be the caller's own finished file, not yet on another record; an Excel shelf takes `.xlsx` only. */
async function checkUpload(req: AuthedRequest, kind: string, fileId: string) {
  const att = await Attachment.findOne({
    _id: fileId,
    uploadedBy: req.auth.user._id,
    status: 'uploaded',
    deletedAt: null,
    $or: [{ ownerType: null }, { ownerType: { $exists: false } }],
  }).lean();
  if (!att)
    throw badRequest('الملف غير صالح: ارفعه من جديد', [{ path: 'fileId', message: 'ارفع الملف من جديد' }]);
  if (isExcelKind(kind) && (att.mimeType !== MKT_CAMPAIGN_FILE_MIME || !XLSX.test(att.originalName ?? '')))
    throw badRequest('ملفات هذه الصفحة ملفات Excel بصيغة ‎.xlsx‎ فقط', [
      { path: 'fileId', message: 'اختر ملف Excel (‎.xlsx‎)' },
    ]);
}

async function logEvent(
  f: Pick<MktTeamFileDoc, '_id' | 'kind'>,
  r: Reach,
  type: MktTeamFileEventType,
  extra: { version?: number; note?: string } = {},
) {
  await MktTeamFileEvent.create({
    fileId: f._id,
    kind: f.kind,
    type,
    version: extra.version ?? null,
    note: extra.note ?? '',
    byUserId: r.userId,
    byName: r.nameAr,
  });
}

/** A file name the browser accepts: the file's name, the version for an older one, the extension of that upload. */
const extOf = (originalName: string) => /\.[a-z0-9]{1,8}$/i.exec(originalName)?.[0].toLowerCase() ?? '';
const fileNameOf = (name: string, version: number, current: boolean, originalName: string) =>
  `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'ملف'}${current ? '' : ` - الإصدار ${version}`}${extOf(originalName)}`;

async function rowsOf(docs: MktTeamFileDoc[]) {
  const ids = docs.map((d) => str(d._id));
  const versions = await DocumentRecord.find({
    ownerType: TEAM_FILE_OWNER,
    ownerId: { $in: ids },
    deletedAt: null,
  })
    .sort({ version: -1 })
    .lean();
  const [files, names] = await Promise.all([
    Attachment.find({ _id: { $in: versions.map((v) => v.attachmentId) } })
      .select('originalName size mimeType')
      .lean(),
    User.find({ _id: { $in: versions.map((v) => v.uploadedBy) } })
      .select('displayNameAr')
      .lean(),
  ]);
  const fileOf = new Map(files.map((f) => [str(f._id), f]));
  const nameOf = new Map(names.map((u) => [str(u._id), u.displayNameAr ?? '']));
  return docs.map((d) => {
    const vs = versions
      .filter((v) => v.ownerId === str(d._id))
      .map((v) => ({
        version: v.version ?? 1,
        originalName: fileOf.get(str(v.attachmentId))?.originalName ?? '',
        size: fileOf.get(str(v.attachmentId))?.size ?? 0,
        uploadedByName: nameOf.get(str(v.uploadedBy)) ?? '',
        at: (v as { createdAt?: Date }).createdAt ?? null,
      }));
    const current = vs.find((v) => v.version === d.version) ?? vs[0];
    return {
      _id: str(d._id),
      kind: d.kind as MktTeamFileKind,
      kindAr: MKT_TEAM_FILE_KIND_AR[d.kind as MktTeamFileKind],
      name: d.name,
      folder: (d.folder ?? null) as MktProjectFolder | null,
      folderAr: d.folder ? MKT_PROJECT_FOLDER_AR[d.folder as MktProjectFolder] : null,
      fileName: fileNameOf(d.name, d.version, true, current?.originalName ?? ''),
      version: d.version,
      uploadedByName: current?.uploadedByName ?? d.createdByName,
      at: current?.at ?? d.updatedAt ?? null,
      versions: vs,
    };
  });
}

/** One shelf (and folder), newest first; searched by the file's name. */
export async function listTeamFiles(req: AuthedRequest, q: ListMktTeamFilesQuery) {
  const r = reachOf(req);
  requireReader(r);
  const filter: Record<string, unknown> = { kind: q.kind, deletedAt: null };
  if (q.kind === 'general' && q.folder) filter.folder = q.folder;
  if (q.q) {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ name: new RegExp(esc(q.q), 'i') }, { nameKey: new RegExp(esc(nameKeyOf(q.q)), 'i') }];
  }
  const docs = (await MktTeamFile.find(filter).sort({ updatedAt: -1 }).limit(500).lean()) as MktTeamFileDoc[];
  const items = (await rowsOf(docs)).map(({ versions: _v, ...row }) => row);
  return {
    items,
    total: items.length,
    can: { upload: r.marketing, history: r.marketingManager || r.executive },
  };
}

/** One file: its versions (each with uploader and time) and — for the Marketing manager and the executive — its history. */
export async function getTeamFile(req: AuthedRequest, id: string) {
  const r = reachOf(req);
  const f = await loadReadable(r, id);
  const [row] = await rowsOf([f]);
  const keeper = r.marketingManager || r.executive;
  const history = keeper
    ? await MktTeamFileEvent.find({ fileId: f._id }).sort({ at: -1, _id: -1 }).limit(500).lean()
    : [];
  return {
    ...row,
    history: history.map((e) => ({
      type: e.type,
      typeAr: MKT_TEAM_FILE_EVENT_AR[e.type as MktTeamFileEventType],
      version: e.version ?? null,
      note: e.note ?? '',
      byName: e.byName ?? '',
      at: e.at,
    })),
    can: { addVersion: r.marketing, history: keeper },
  };
}

const DUPLICATE = 'يوجد ملف بهذا الاسم: ارفع نسخة جديدة منه';

/** The first upload of a named file; a name the shelf (folder) already has takes a new version instead. */
export async function createTeamFile(req: AuthedRequest, input: CreateMktTeamFileInput) {
  const r = reachOf(req);
  requireUploader(r);
  const folder = input.kind === 'general' ? (input.folder ?? null) : null;
  const nameKey = nameKeyOf(input.name);
  if (await MktTeamFile.exists({ kind: input.kind, folder, nameKey }))
    throw conflict(DUPLICATE, { path: 'name' });
  await checkUpload(req, input.kind, input.fileId);
  let f;
  try {
    f = await MktTeamFile.create({
      kind: input.kind,
      name: input.name.replace(/\s+/g, ' ').trim(),
      nameKey,
      folder,
      departmentId: await marketingDepartmentId(),
      version: 1,
      createdByUserId: r.userId,
      createdByName: r.nameAr,
    });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw conflict(DUPLICATE, { path: 'name' });
    throw e;
  }
  const v = await createDocument(req, {
    ownerType: TEAM_FILE_OWNER,
    ownerId: str(f._id),
    type: TEAM_FILE_OWNER,
    titleAr: f.name,
    attachmentId: input.fileId,
    // Influencers' phones, accounts' owners: a sensitive file (golden rule 4).
    sensitive: true,
  });
  await logEvent(f, r, 'uploaded', { version: v.version, note: input.note });
  await recordAudit(actorFrom(req), {
    action: 'create',
    resource: 'marketing.team_files',
    resourceId: str(f._id),
    after: f,
    sensitive: true,
    meta: { kind: f.kind, folder, version: v.version, attachmentId: input.fileId },
  });
  return getTeamFile(req, str(f._id));
}

/** A new version: added, never replacing the old one; the file points at it. */
export async function addTeamFileVersion(req: AuthedRequest, id: string, input: AddMktTeamFileVersionInput) {
  const r = reachOf(req);
  requireUploader(r);
  const f = await loadReadable(r, id);
  await checkUpload(req, f.kind, input.fileId);
  const v = await createDocument(req, {
    ownerType: TEAM_FILE_OWNER,
    ownerId: id,
    type: TEAM_FILE_OWNER,
    titleAr: f.name,
    attachmentId: input.fileId,
    sensitive: true,
  });
  await MktTeamFile.updateOne({ _id: id }, { $set: { version: v.version } });
  await logEvent(f, r, 'version_added', { version: v.version, note: input.note });
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'marketing.team_files',
    resourceId: id,
    before: { version: f.version },
    after: { version: v.version },
    sensitive: true,
    meta: { kind: f.kind, attachmentId: input.fileId },
  });
  return getTeamFile(req, id);
}

/** The file of one version: a signed link named after the file; every download is logged and audited. */
export async function teamFileUrl(req: AuthedRequest, id: string, version: string) {
  const r = reachOf(req);
  const f = await loadReadable(r, id);
  const n = Number(version);
  if (!Number.isInteger(n) || n < 1)
    throw badRequest('رقم الإصدار غير صالح', [{ path: 'version', message: 'رقم الإصدار غير صالح' }]);
  const v = await DocumentRecord.findOne({
    ownerType: TEAM_FILE_OWNER,
    ownerId: id,
    version: n,
    deletedAt: null,
  }).lean();
  if (!v) throw notFound('الإصدار غير موجود');
  const att = await Attachment.findOne({ _id: v.attachmentId, deletedAt: null, status: 'uploaded' }).lean();
  if (!att) throw notFound('الملف غير موجود');
  const fileName = fileNameOf(f.name, n, n === f.version, att.originalName ?? '');
  const out = await storage().createDownloadUrl(att.key, fileName, att.mimeType);
  await logEvent(f, r, 'downloaded', { version: n });
  await recordAudit(actorFrom(req), {
    action: 'download',
    resource: 'marketing.team_files',
    resourceId: id,
    sensitive: true,
    meta: { kind: f.kind, version: n, attachmentId: str(att._id) },
  });
  return { ...out, fileName };
}

/**
 * «المؤثرون» reads the collaboration contracts that already exist [MKT §6.3, §7.1 «عقود المؤثرين والمشاهير والجهات
 * المتعاونة»] instead of a second register: the contracts of every project the caller may open them on (staff on their
 * own projects, the manager and the executive on every one — Q13), each opening its project's «العقود» folder.
 */
export async function influencerContracts(req: AuthedRequest) {
  const r = reachOf(req);
  requireReader(r);
  const ids = await reachableProjectIds(req, 'marketing.contracts', 'view');
  const filter: Record<string, unknown> = { deletedAt: null };
  if (ids !== null) filter.projectId = { $in: ids.map((i) => new Types.ObjectId(i)) };
  const rows = await MktContract.find(filter).sort({ startDate: -1 }).limit(500).lean();
  const projects = await MktProject.find({
    _id: { $in: rows.map((c) => c.projectId) },
    deletedAt: null,
  }).lean();
  const projectOf = new Map(projects.map((p) => [str(p._id), p]));
  const allowed = new Set<string>();
  for (const p of projects)
    if (await canOnProject(req, 'marketing.contracts', 'view', p)) allowed.add(str(p._id));
  const today = riyadhDate(new Date());
  const items = rows
    .filter((c) => allowed.has(str(c.projectId)))
    .map((c) => ({
      _id: str(c._id),
      kind: c.kind,
      counterpartyName: c.counterpartyName,
      startDate: c.startDate,
      endDate: c.endDate ?? null,
      expired: !!c.endDate && c.endDate < today,
      projectId: str(c.projectId),
      projectNumber: projectOf.get(str(c.projectId))?.number ?? '',
      projectNameAr: projectOf.get(str(c.projectId))?.nameAr ?? '',
    }));
  // Contracts are sensitive records: the view is audited as on the project's own list (golden rule 4).
  await recordAudit(actorFrom(req), {
    action: 'view',
    resource: 'marketing.contracts',
    resourceId: 'influencers',
    sensitive: true,
  });
  return { items, total: items.length };
}
