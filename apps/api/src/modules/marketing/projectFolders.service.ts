import {
  MKT_DOCUMENT_TYPE_AR,
  MKT_PROJECT_FOLDERS,
  MKT_PROJECT_FOLDER_AR,
  MKT_PROJECT_FOLDER_TYPES,
  mktFolderOfDocumentType,
  type MktDocumentType,
  type MktProjectFolder,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { DocumentRecord } from '../../core/documents/model';
import { User } from '../../core/auth/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { canOnProject, loadProjectFor } from './access';
import { MktContract } from './model';

/**
 * «مرفقات المشروع» as folders [MKT §7.1; DECISIONS §25 MKT-r2 (c)]: the files the team keeps today in a Teams channel per
 * project — «التقارير»، «الخطة»، «الشعار»، «العقود»، «المستندات» — shown on the project page as five folders. Each folder is a
 * view of a field the project file already has (MKT_PROJECT_FOLDER_TYPES): the logo is the project's own logo, the
 * contracts are the collaboration contracts, the other three are the project's typed documents. Nothing is stored twice:
 * uploads go through the existing doors (documents, contracts, the project's logo); the one thing added is the download
 * door below, which checks the reader and logs every download (golden rule 4). Who reads is the project file's rule (Q13);
 * the contracts folder follows the contracts' own rule.
 */
const str = (v: unknown) => (v == null ? '' : String(v));
const OID = /^[0-9a-f]{24}$/i;

interface FolderItem {
  kind: 'document' | 'contract' | 'logo';
  key: string;
  titleAr: string;
  typeAr: string;
  attachmentId: string;
  originalName: string;
  documentId: string | null;
  contractId: string | null;
  version: number;
  versions: { version: number; attachmentId: string; uploadedByName: string; at: Date | null }[];
  uploadedByName: string;
  at: Date | null;
  expiryDate: Date | null;
  expired: boolean;
}

export async function projectFolders(req: AuthedRequest, id: string) {
  const p = await loadProjectFor(req, id, 'marketing.projects.file', 'view');
  const [canEdit, canContracts, canAddContract, canDeleteDoc, canDeleteContract] = await Promise.all([
    canOnProject(req, 'marketing.projects.file', 'edit', p),
    canOnProject(req, 'marketing.contracts', 'view', p),
    canOnProject(req, 'marketing.contracts', 'create', p),
    canOnProject(req, 'marketing.projects', 'edit', p),
    canOnProject(req, 'marketing.contracts', 'delete', p),
  ]);
  const rows = await DocumentRecord.find({
    ownerType: 'marketing_project',
    ownerId: str(p._id),
    deletedAt: null,
  })
    .sort({ createdAt: -1, version: -1 })
    .lean();
  const contracts = canContracts ? await MktContract.find({ projectId: p._id, deletedAt: null }).lean() : [];
  const contractOf = new Map(contracts.map((c) => [str(c._id), c]));
  const attIds = [...rows.map((r) => r.attachmentId), ...(p.logoAttachmentId ? [p.logoAttachmentId] : [])];
  const [atts, users] = await Promise.all([
    Attachment.find({ _id: { $in: attIds }, deletedAt: null })
      .select('originalName uploadedBy createdAt')
      .lean(),
    User.find({ _id: { $in: rows.map((r) => r.uploadedBy) } })
      .select('displayNameAr')
      .lean(),
  ]);
  const attOf = new Map(atts.map((a) => [str(a._id), a]));
  const nameOf = new Map(users.map((u) => [str(u._id), u.displayNameAr ?? '']));
  const today = riyadhDate(new Date());

  const folders = new Map<MktProjectFolder, FolderItem[]>(MKT_PROJECT_FOLDERS.map((f) => [f, []]));
  // A project keeps several documents of one type: the chain of versions is per type + title (as «الإصدارات»).
  const chains = new Map<string, typeof rows>();
  for (const d of rows) {
    const k = `${d.type}|${d.titleAr}`;
    chains.set(k, [...(chains.get(k) ?? []), d]);
  }
  for (const [k, chain] of chains) {
    const latest = chain[0];
    const folder = mktFolderOfDocumentType(latest.type);
    const contract = folder === 'contracts' ? contractOf.get(latest.type.split(':')[1] ?? '') : undefined;
    // The contracts folder is the contracts' own: closed to who may not view them, and a removed contract is not listed.
    if (folder === 'contracts' && (!canContracts || !contract)) continue;
    const base = latest.type.split(':')[0] as MktDocumentType;
    folders.get(folder)!.push({
      kind: folder === 'contracts' ? 'contract' : 'document',
      key: k,
      titleAr: latest.titleAr,
      typeAr: contract ? contract.kind : (MKT_DOCUMENT_TYPE_AR[base] ?? base),
      attachmentId: str(latest.attachmentId),
      originalName: attOf.get(str(latest.attachmentId))?.originalName ?? '',
      documentId: str(latest._id),
      contractId: contract ? str(contract._id) : null,
      version: chain.length,
      versions: chain.map((d, i) => ({
        version: chain.length - i,
        attachmentId: str(d.attachmentId),
        uploadedByName: nameOf.get(str(d.uploadedBy)) ?? '',
        at: (d as { createdAt?: Date }).createdAt ?? null,
      })),
      uploadedByName: nameOf.get(str(latest.uploadedBy)) ?? '',
      at: (latest as { createdAt?: Date }).createdAt ?? null,
      expiryDate: latest.expiryDate ?? null,
      expired: contract ? !!contract.endDate && contract.endDate < today : false,
    });
  }
  if (p.logoAttachmentId) {
    const a = attOf.get(str(p.logoAttachmentId));
    if (a) {
      const by = await User.findById(a.uploadedBy).select('displayNameAr').lean();
      folders.get('logo')!.push({
        kind: 'logo',
        key: 'logo',
        titleAr: p.nameAr,
        typeAr: MKT_PROJECT_FOLDER_AR.logo,
        attachmentId: str(a._id),
        originalName: a.originalName ?? '',
        documentId: null,
        contractId: null,
        version: 1,
        versions: [],
        uploadedByName: by?.displayNameAr ?? '',
        at: (a as { createdAt?: Date }).createdAt ?? null,
        expiryDate: null,
        expired: false,
      });
    }
  }
  return {
    projectId: str(p._id),
    folders: MKT_PROJECT_FOLDERS.map((code) => ({
      code,
      nameAr: MKT_PROJECT_FOLDER_AR[code],
      // The document types an upload into this folder may take (the campaign report is added from its campaign).
      uploadTypes: MKT_PROJECT_FOLDER_TYPES[code]
        .filter((t) => t !== 'contract' && t !== 'campaign_report')
        .map((t) => ({ code: t, labelAr: MKT_DOCUMENT_TYPE_AR[t] })),
      restricted: code === 'contracts' && !canContracts,
      items: folders.get(code)!,
      count: folders.get(code)!.length,
    })),
    can: {
      upload: canEdit,
      logo: canEdit,
      addContract: canAddContract,
      deleteDocument: canDeleteDoc,
      deleteContract: canDeleteContract,
    },
  };
}

/**
 * The download door of the folders: the file must be the project's own (its logo or a document of its file, any version)
 * and the caller a reader of that folder; every download is audited (`marketing.project_files`, sensitive).
 */
export async function projectFileUrl(req: AuthedRequest, id: string, attachmentId: string) {
  const p = await loadProjectFor(req, id, 'marketing.projects.file', 'view');
  if (!OID.test(attachmentId)) throw notFound('الملف غير موجود');
  let folder: MktProjectFolder;
  let documentId: string | null = null;
  if (p.logoAttachmentId && str(p.logoAttachmentId) === attachmentId) folder = 'logo';
  else {
    const doc = await DocumentRecord.findOne({
      ownerType: 'marketing_project',
      ownerId: str(p._id),
      attachmentId,
      deletedAt: null,
    }).lean();
    if (!doc) throw notFound('الملف غير موجود');
    folder = mktFolderOfDocumentType(doc.type);
    documentId = str(doc._id);
    if (folder === 'contracts' && !(await canOnProject(req, 'marketing.contracts', 'view', p)))
      throw notFound('الملف غير موجود');
  }
  const att = await Attachment.findOne({ _id: attachmentId, deletedAt: null, status: 'uploaded' }).lean();
  if (!att) throw notFound('الملف غير موجود');
  const out = await storage().createDownloadUrl(att.key, att.originalName, att.mimeType);
  await recordAudit(actorFrom(req), {
    action: 'download',
    resource: 'marketing.project_files',
    resourceId: str(p._id),
    sensitive: true,
    meta: { folder, attachmentId, documentId },
  });
  return { ...out, fileName: att.originalName };
}
