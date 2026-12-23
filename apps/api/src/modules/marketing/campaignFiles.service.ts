import { Types } from 'mongoose';
import {
  MKT_CAMPAIGN_FILE_EVENT_AR,
  MKT_CAMPAIGN_FILE_MARKETING_ROLES,
  MKT_CAMPAIGN_FILE_MIME,
  MKT_CAMPAIGN_FILE_SALES_ROLES,
  type AddMktCampaignFileVersionInput,
  type CreateMktCampaignFileInput,
  type ListMktCampaignFilesQuery,
  type MktCampaignFileEvent as MktCampaignFileEventType,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { DocumentRecord } from '../../core/documents/model';
import { createDocument } from '../../core/documents/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { canOnProject, marketingDepartmentId, perm, reachableProjectIds } from './access';
import {
  MktCampaign,
  MktCampaignFile,
  MktCampaignFileEvent,
  MktProject,
  type MktCampaignFileDoc,
} from './model';

/**
 * «ملفات الحملات للمبيعات» [MKT §4, §5, §14 «المبيعات: الاطلاع على … العملاء المحتملين المحولين إليه»; DECISIONS §25
 * MKT-r (a)]. On «العملاء المحتملون المحولون إلى المبيعات» Marketing uploads one Excel file of leads per campaign; the file
 * is named after the campaign, a new upload is a new version and the old ones stay. Who does what — enforced here:
 * - upload and new version: a member of Marketing (`marketing_staff` / `marketing_manager`) who may refer leads on the
 *   campaign's project (`marketing.leads:create` — staff on their own projects, the manager on every one);
 * - read and download: Marketing's members within their reach of the campaign (`marketing.campaigns:view`), and every
 *   member of Sales (`sales_rep` / `sales_manager`). Nobody else — not the executive, not the system admin — reads it;
 *   a file outside the reader's reach answers 404, a caller who is neither 403;
 * - the file's history (who uploaded and who downloaded): the managers of Marketing and Sales.
 * The file carries personal data, so its versions are sensitive documents, the platform's generic file and documents
 * doors refuse them (index.ts) and every download goes through `campaignFileUrl`, which logs it in the file's history and
 * the audit log. No row of the file is imported into the system.
 */
export const CAMPAIGN_FILE_OWNER = 'marketing_campaign_file';
const OID = /^[0-9a-f]{24}$/i;
const str = (v: unknown) => (v == null ? '' : String(v));
const XLSX = /\.xlsx$/i;

interface Reach {
  userId: string;
  nameAr: string;
  marketing: boolean;
  marketingManager: boolean;
  sales: boolean;
  salesManager: boolean;
}
function reachOf(req: AuthedRequest): Reach {
  const codes = req.auth.roleCodes ?? [];
  const marketingManager = codes.includes('marketing_manager');
  const salesManager = codes.includes('sales_manager');
  // The same two lists the leads pages read before they ask (QA-c SAL-5).
  return {
    userId: str(req.auth.user._id),
    nameAr: req.auth.user.displayNameAr ?? '',
    marketing: MKT_CAMPAIGN_FILE_MARKETING_ROLES.some((r) => codes.includes(r)),
    marketingManager,
    sales: MKT_CAMPAIGN_FILE_SALES_ROLES.some((r) => codes.includes(r)),
    salesManager,
  };
}
const NOT_A_READER = 'ملفات الحملات للمبيعات لقسمي التسويق والمبيعات فقط';

/** The projects whose campaign files the caller reads: `null` = every one (Sales, or Marketing's department scope). */
async function readableProjects(req: AuthedRequest, r: Reach): Promise<string[] | null> {
  if (r.sales) return null;
  return reachableProjectIds(req, 'marketing.campaigns');
}
function requireReader(r: Reach): void {
  if (!r.marketing && !r.sales) throw forbidden(NOT_A_READER);
}

async function loadReadable(req: AuthedRequest, r: Reach, id: string) {
  requireReader(r);
  if (!OID.test(id)) throw notFound('الملف غير موجود');
  const f = (await MktCampaignFile.findOne({ _id: id, deletedAt: null }).lean()) as MktCampaignFileDoc | null;
  if (!f) throw notFound('الملف غير موجود');
  const projects = await readableProjects(req, r);
  if (projects !== null && !projects.includes(str(f.projectId))) throw notFound('الملف غير موجود');
  return f;
}

const NOT_AN_UPLOADER = 'يرفع ملفات الحملات موظفو التسويق';
/** Who uploads at all, checked by the routes before the body is read (403 before 400 — QA API-2). */
export function requireCampaignFileUploader(req: AuthedRequest): void {
  if (!reachOf(req).marketing) throw forbidden(NOT_AN_UPLOADER);
}

/** The campaign the caller uploads to: a Marketing member who may refer leads on its project. */
async function uploadableCampaign(req: AuthedRequest, r: Reach, campaignId: string) {
  if (!r.marketing) throw forbidden(NOT_AN_UPLOADER);
  const c = OID.test(campaignId) ? await MktCampaign.findOne({ _id: campaignId, deletedAt: null }) : null;
  const p = c ? await MktProject.findOne({ _id: c.projectId, deletedAt: null }) : null;
  if (!c || !p || !(await canOnProject(req, 'marketing.campaigns', 'view', p)))
    throw badRequest('الحملة غير موجودة أو ليست من حملاتك', [
      { path: 'campaignId', message: 'اختر حملة من حملاتك' },
    ]);
  if (!(await canOnProject(req, 'marketing.leads', 'create', p)))
    throw forbidden('رفع ملف الحملة لمن يحيل العملاء المحتملين في مشروعها');
  return { c, p };
}

/** The upload must be the caller's own finished Excel file (.xlsx), not yet on another record. */
async function checkExcel(req: AuthedRequest, fileId: string) {
  const att = await Attachment.findOne({
    _id: fileId,
    uploadedBy: req.auth.user._id,
    status: 'uploaded',
    deletedAt: null,
    $or: [{ ownerType: null }, { ownerType: { $exists: false } }],
  }).lean();
  if (!att)
    throw badRequest('الملف غير صالح: ارفعه من جديد', [{ path: 'fileId', message: 'ارفع الملف من جديد' }]);
  if (att.mimeType !== MKT_CAMPAIGN_FILE_MIME || !XLSX.test(att.originalName ?? ''))
    throw badRequest('ملف الحملة ملف Excel بصيغة ‎.xlsx‎ فقط', [
      { path: 'fileId', message: 'اختر ملف Excel (‎.xlsx‎)' },
    ]);
}

async function logEvent(
  f: Pick<MktCampaignFileDoc, '_id' | 'campaignId'>,
  r: Reach,
  type: MktCampaignFileEventType,
  extra: { version?: number; note?: string } = {},
) {
  await MktCampaignFileEvent.create({
    fileId: f._id,
    campaignId: f.campaignId,
    type,
    version: extra.version ?? null,
    note: extra.note ?? '',
    side: r.marketing ? 'marketing' : 'sales',
    byUserId: r.userId,
    byName: r.nameAr,
  });
}

/** Every active member of the Sales department, its managers included — told of each upload and each new version. */
async function salesRecipients(except: string): Promise<string[]> {
  const dept = await Department.findOne({ code: 'sales', deletedAt: null }).select('_id').lean();
  if (!dept) return [];
  const [members, managers] = await Promise.all([
    User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).select('_id').lean(),
    departmentManagerUserIds(str(dept._id)),
  ]);
  return [...new Set([...members.map((u) => str(u._id)), ...managers])].filter((u) => u !== except);
}
async function tellSales(
  r: Reach,
  f: { _id: unknown },
  campaign: { number: string; nameAr: string },
  version: number,
) {
  const userIds = await salesRecipients(r.userId);
  if (!userIds.length) return;
  await notify({
    userIds,
    type: 'marketing.campaign_file.shared',
    titleAr: version > 1 ? 'نسخة جديدة من ملف حملة تسويقية' : 'ملف عملاء محتملين جديد من حملة تسويقية',
    bodyAr: `${campaign.number} — ${campaign.nameAr} (الإصدار ${version}) — ${r.nameAr}`,
    link: `/sales/leads?campaignFile=${str(f._id)}`,
  });
}

/** A file name the browser accepts, from the campaign's name. */
const fileNameOf = (nameAr: string, version: number, current: boolean) =>
  `${nameAr.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'ملف الحملة'}${current ? '' : ` - الإصدار ${version}`}.xlsx`;

async function rowsOf(docs: MktCampaignFileDoc[]) {
  const ids = docs.map((d) => str(d._id));
  const [campaigns, projects, versions] = await Promise.all([
    MktCampaign.find({ _id: { $in: docs.map((d) => d.campaignId) } })
      .select('number nameAr projectId')
      .lean(),
    MktProject.find({ _id: { $in: docs.map((d) => d.projectId) } })
      .select('number nameAr')
      .lean(),
    DocumentRecord.find({ ownerType: CAMPAIGN_FILE_OWNER, ownerId: { $in: ids }, deletedAt: null })
      .sort({ version: -1 })
      .lean(),
  ]);
  const [files, names] = await Promise.all([
    Attachment.find({ _id: { $in: versions.map((v) => v.attachmentId) } })
      .select('originalName size')
      .lean(),
    User.find({ _id: { $in: versions.map((v) => v.uploadedBy) } })
      .select('displayNameAr')
      .lean(),
  ]);
  const campaignOf = new Map(campaigns.map((c) => [str(c._id), c]));
  const projectOf = new Map(projects.map((p) => [str(p._id), p]));
  const fileOf = new Map(files.map((f) => [str(f._id), f]));
  const nameOf = new Map(names.map((u) => [str(u._id), u.displayNameAr ?? '']));
  return docs.map((d) => {
    const c = campaignOf.get(str(d.campaignId));
    const p = projectOf.get(str(d.projectId));
    const vs = versions
      .filter((v) => v.ownerId === str(d._id))
      .map((v) => ({
        version: v.version ?? 1,
        originalName: fileOf.get(str(v.attachmentId))?.originalName ?? '',
        size: fileOf.get(str(v.attachmentId))?.size ?? 0,
        uploadedByName: nameOf.get(str(v.uploadedBy)) ?? '',
        at: (v as { createdAt?: Date }).createdAt ?? null,
      }));
    const nameAr = c?.nameAr ?? '';
    return {
      _id: str(d._id),
      campaignId: str(d.campaignId),
      campaignNumber: c?.number ?? '',
      // «ويكون اسمه اسم الحملة»: the file is the campaign's name, read from the campaign.
      name: nameAr,
      fileName: fileNameOf(nameAr, d.version, true),
      projectId: str(d.projectId),
      projectNameAr: p?.nameAr ?? '',
      version: d.version,
      uploadedByName: vs[0]?.uploadedByName ?? d.createdByName,
      at: vs[0]?.at ?? d.updatedAt ?? null,
      versions: vs,
    };
  });
}

/** «ملفات الحملات للمبيعات» — the list, newest first. */
export async function listCampaignFiles(req: AuthedRequest, q: ListMktCampaignFilesQuery) {
  const r = reachOf(req);
  requireReader(r);
  const projects = await readableProjects(req, r);
  const filter: Record<string, unknown> = { deletedAt: null };
  if (projects !== null) filter.projectId = { $in: projects.map((p) => new Types.ObjectId(p)) };
  if (q.campaignId) filter.campaignId = new Types.ObjectId(q.campaignId);
  if (q.q) {
    // By the campaign's name or number — the file's name is the campaign's.
    const needle = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const hits = await MktCampaign.find({
      deletedAt: null,
      ...(q.campaignId ? { _id: q.campaignId } : {}),
      $or: [{ nameAr: needle }, { number: needle }],
    })
      .select('_id')
      .lean();
    filter.campaignId = { $in: hits.map((h) => h._id) };
  }
  const docs = (await MktCampaignFile.find(filter)
    .sort({ updatedAt: -1 })
    .limit(500)
    .lean()) as MktCampaignFileDoc[];
  const items = (await rowsOf(docs)).map(({ versions: _v, ...row }) => row);
  return {
    items,
    total: items.length,
    can: {
      upload: r.marketing && !!(await perm(req, 'marketing.leads', 'create')),
      history: r.marketingManager || r.salesManager,
    },
  };
}

/** One file: its versions (each with uploader and time) and — for the two managers — its history. */
export async function getCampaignFile(req: AuthedRequest, id: string) {
  const r = reachOf(req);
  const f = await loadReadable(req, r, id);
  const [row] = await rowsOf([f]);
  const keeper = r.marketingManager || r.salesManager;
  const history = keeper
    ? await MktCampaignFileEvent.find({ fileId: f._id }).sort({ at: -1, _id: -1 }).limit(500).lean()
    : [];
  const p = await MktProject.findOne({ _id: f.projectId, deletedAt: null });
  return {
    ...row,
    history: history.map((e) => ({
      type: e.type,
      typeAr: MKT_CAMPAIGN_FILE_EVENT_AR[e.type as MktCampaignFileEventType],
      version: e.version ?? null,
      note: e.note ?? '',
      sideAr: e.side === 'sales' ? 'المبيعات' : 'التسويق',
      byName: e.byName ?? '',
      at: e.at,
    })),
    can: {
      addVersion: r.marketing && !!p && (await canOnProject(req, 'marketing.leads', 'create', p)),
      history: keeper,
    },
  };
}

/** The first upload of a campaign's file; a campaign that already has one takes a new version instead. */
export async function createCampaignFile(req: AuthedRequest, input: CreateMktCampaignFileInput) {
  const r = reachOf(req);
  const { c, p } = await uploadableCampaign(req, r, input.campaignId);
  if (await MktCampaignFile.exists({ campaignId: c._id }))
    throw conflict('للحملة ملف من قبل: ارفع نسخة جديدة منه', { path: 'campaignId' });
  await checkExcel(req, input.fileId);
  let f;
  try {
    f = await MktCampaignFile.create({
      campaignId: c._id,
      projectId: p._id,
      departmentId: await marketingDepartmentId(),
      version: 1,
      createdByUserId: r.userId,
      createdByName: r.nameAr,
    });
  } catch (e) {
    if ((e as { code?: number }).code === 11000)
      throw conflict('للحملة ملف من قبل: ارفع نسخة جديدة منه', { path: 'campaignId' });
    throw e;
  }
  const v = await createDocument(req, {
    ownerType: CAMPAIGN_FILE_OWNER,
    ownerId: str(f._id),
    type: CAMPAIGN_FILE_OWNER,
    titleAr: c.nameAr,
    attachmentId: input.fileId,
    // Leads' names, phones and emails: a sensitive file (golden rule 4).
    sensitive: true,
  });
  await logEvent(f, r, 'uploaded', { version: v.version, note: input.note });
  await recordAudit(actorFrom(req), {
    action: 'create',
    resource: 'marketing.campaign_files',
    resourceId: str(f._id),
    after: f,
    sensitive: true,
    meta: { campaignId: str(c._id), version: v.version, attachmentId: input.fileId },
  });
  await tellSales(r, f, c, v.version ?? 1);
  return getCampaignFile(req, str(f._id));
}

/** A new version: added, never replacing the old one; the file points at it. Sales is told. */
export async function addCampaignFileVersion(
  req: AuthedRequest,
  id: string,
  input: AddMktCampaignFileVersionInput,
) {
  const r = reachOf(req);
  if (!r.marketing) throw forbidden(NOT_AN_UPLOADER);
  const f = await loadReadable(req, r, id);
  const { c } = await uploadableCampaign(req, r, str(f.campaignId));
  await checkExcel(req, input.fileId);
  const v = await createDocument(req, {
    ownerType: CAMPAIGN_FILE_OWNER,
    ownerId: id,
    type: CAMPAIGN_FILE_OWNER,
    titleAr: c.nameAr,
    attachmentId: input.fileId,
    sensitive: true,
  });
  await MktCampaignFile.updateOne({ _id: id }, { $set: { version: v.version } });
  await logEvent(f, r, 'version_added', { version: v.version, note: input.note });
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'marketing.campaign_files',
    resourceId: id,
    before: { version: f.version },
    after: { version: v.version },
    sensitive: true,
    meta: { campaignId: str(c._id), attachmentId: input.fileId },
  });
  await tellSales(r, f, c, v.version ?? 1);
  return getCampaignFile(req, id);
}

/** The file of one version: a signed link named after the campaign; every download is logged and audited. */
export async function campaignFileUrl(req: AuthedRequest, id: string, version: string) {
  const r = reachOf(req);
  const f = await loadReadable(req, r, id);
  const n = Number(version);
  if (!Number.isInteger(n) || n < 1)
    throw badRequest('رقم الإصدار غير صالح', [{ path: 'version', message: 'رقم الإصدار غير صالح' }]);
  const v = await DocumentRecord.findOne({
    ownerType: CAMPAIGN_FILE_OWNER,
    ownerId: id,
    version: n,
    deletedAt: null,
  }).lean();
  if (!v) throw notFound('الإصدار غير موجود');
  const att = await Attachment.findOne({ _id: v.attachmentId, deletedAt: null, status: 'uploaded' }).lean();
  if (!att) throw notFound('الملف غير موجود');
  const c = await MktCampaign.findById(f.campaignId).select('nameAr').lean();
  const fileName = fileNameOf(c?.nameAr ?? '', n, n === f.version);
  const out = await storage().createDownloadUrl(att.key, fileName, att.mimeType);
  await logEvent(f, r, 'downloaded', { version: n });
  await recordAudit(actorFrom(req), {
    action: 'download',
    resource: 'marketing.campaign_files',
    resourceId: id,
    sensitive: true,
    meta: {
      version: n,
      attachmentId: str(att._id),
      campaignId: str(f.campaignId),
      side: r.marketing ? 'marketing' : 'sales',
    },
  });
  return { ...out, fileName };
}
