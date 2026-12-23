import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { isVideoMime, presignUploadSchema, type RoleAssignment } from '@eayni/shared';
import type { z } from 'zod';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { actorFrom, type AuthedRequest } from '../http/context';
import { AppError, badRequest, conflict, forbidden, notFound } from '../http/errors';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { recordAudit } from '../audit/service';
import { effectivePermission } from '../rbac/service';
import { getSetting } from '../settings/service';
import { canAccessRecord, canViewSensitive, isRecordLocked, isSensitiveOwnerType } from '../access/registry';
import { Attachment, type AttachmentDoc } from './model';
import { localStorageAdapter, signLocal, storage } from './storage';
import { HTML_SECURITY_HEADERS } from '../templates/render';

export const filesRouter = Router();

const tooLarge = () => new AppError(413, 'payload_too_large', 'حجم الملف أكبر من المصرّح به');

/**
 * Who may read an attachment (security review A3): its uploader; anyone who may access the owner
 * record; otherwise only 'all' scope on files. Files with no owner stay private to the uploader.
 */
async function canReadAttachment(
  req: AuthedRequest,
  att: Pick<AttachmentDoc, 'uploadedBy' | 'ownerType' | 'ownerId' | 'sensitive'> & { _id?: unknown },
) {
  if (String(att.uploadedBy) === String(req.auth.user._id)) return true;
  if (att.ownerType && att.ownerId) {
    if (!(await canAccessRecord(req, att.ownerType, att.ownerId, { attachmentId: String(att._id ?? '') })))
      return false;
    // Sensitive files (ID scans, contracts, bank proofs…) need the owner module's sensitive-viewer rule (review E2).
    return att.sensitive ? canViewSensitive(req, att.ownerType, att.ownerId) : true;
  }
  return req.authz?.scope === 'all';
}

/** Step 1: ask for an upload target. Step 2: browser PUTs the bytes there. Step 3: confirm. */
filesRouter.post(
  '/presign',
  requireAuth(),
  authorize('files', 'create'),
  validate(presignUploadSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = req.body as z.infer<typeof presignUploadSchema>;
    // Uploading straight onto a record requires access to that record; sensitivity is decided here, never by the client.
    if (body.ownerType && body.ownerId && !(await canAccessRecord(req, body.ownerType, body.ownerId)))
      throw forbidden();
    // Video is accepted for Marketing material only, up to the limit in settings [MKT §15.6; DECISIONS §25].
    if (isVideoMime(body.mimeType)) {
      const roles = req.auth.user.roles as RoleAssignment[];
      const dept = req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined;
      const me = String(req.auth.user._id);
      const allowed =
        (await effectivePermission(roles, dept, 'marketing.content', 'create', me)) ||
        (await effectivePermission(roles, dept, 'marketing.assets', 'create', me));
      if (!allowed) throw forbidden('ملفات الفيديو تُرفع لمواد التسويق فقط');
      const maxMb = await getSetting('marketing.maxVideoMb');
      if (body.size > maxMb * 1024 * 1024)
        throw badRequest(`حجم الفيديو أكبر من الحد المسموح (${maxMb} ميغابايت)`, [{ path: 'size', message: 'حجم أكبر من الحد' }]);
    }
    const ext = extname(body.fileName).toLowerCase().slice(0, 10);
    const now = new Date();
    const key = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}${ext}`;
    const att = await Attachment.create({
      key,
      originalName: body.fileName,
      mimeType: body.mimeType,
      size: body.size,
      uploadedBy: req.auth.user._id,
      ownerType: body.ownerType,
      ownerId: body.ownerId,
      sensitive: isSensitiveOwnerType(body.ownerType),
    });
    const upload = await storage().createUploadUrl(key, body.mimeType, body.size);
    res.status(201).json({ attachmentId: String(att._id), key, upload });
  }),
);

filesRouter.post(
  '/:id/complete',
  requireAuth(),
  authorize('files', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const att = await Attachment.findOne({ _id: req.params.id, deletedAt: null });
    if (!att) throw notFound();
    if (String(att.uploadedBy) !== String(req.auth.user._id) && req.authz?.scope !== 'all') throw forbidden();
    if (att.status !== 'uploaded') {
      att.status = 'uploaded';
      att.uploadedAt = new Date();
      await att.save();
      await recordAudit(actorFrom(req), {
        action: 'create',
        resource: 'files',
        resourceId: String(att._id),
        after: att,
      });
    }
    res.json(att);
  }),
);

filesRouter.get(
  '/:id',
  requireAuth(),
  authorize('files', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const att = await Attachment.findOne({ _id: req.params.id, deletedAt: null }).lean();
    if (!att) throw notFound();
    if (!(await canReadAttachment(req, att))) throw forbidden();
    res.json(att);
  }),
);

/** Download URL. Downloads of sensitive files are audited (golden rule 4). */
filesRouter.get(
  '/:id/url',
  requireAuth(),
  authorize('files', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const att = await Attachment.findOne({ _id: req.params.id, deletedAt: null, status: 'uploaded' }).lean();
    if (!att) throw notFound();
    if (!(await canReadAttachment(req, att))) throw forbidden();
    const out = await storage().createDownloadUrl(att.key, att.originalName, att.mimeType);
    if (att.sensitive) {
      await recordAudit(actorFrom(req), {
        action: 'download',
        resource: 'files',
        resourceId: String(att._id),
        sensitive: true,
        meta: { ownerType: att.ownerType, ownerId: att.ownerId },
      });
    }
    res.json(out);
  }),
);

filesRouter.delete(
  '/:id',
  requireAuth(),
  authorize('files', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const att = await Attachment.findOne({ _id: req.params.id, deletedAt: null });
    if (!att) throw notFound();
    if (String(att.uploadedBy) !== String(req.auth.user._id) && req.authz?.scope !== 'all') throw forbidden();
    // A file of an archived record stays [FIN §13]: the owning module says when its record is locked.
    if (await isRecordLocked(att.ownerType, att.ownerId)) throw conflict('الملف جزء من سجل مؤرشف ولا يُحذف');
    att.deletedAt = new Date();
    await att.save();
    await recordAudit(actorFrom(req), {
      action: 'delete',
      resource: 'files',
      resourceId: String(att._id),
      before: att,
    });
    res.status(204).end();
  }),
);

/** Local-disk upload/download endpoints (development only; S3 presigned URLs replace them in deployed stages). */
filesRouter.put(
  '/local/:key',
  asyncHandler(async (req, res) => {
    const local = localStorageAdapter();
    if (!local) throw notFound();
    const key = decodeURIComponent(req.params.key);
    const exp = Number(req.query.exp);
    const size = Number(req.query.size);
    const mime = String(req.query.mime ?? '');
    if (!exp || exp < Date.now()) throw badRequest('انتهت صلاحية رابط الرفع');
    if (req.query.sig !== signLocal('put', key, exp, `${mime}|${size}`)) throw forbidden('توقيع غير صالح');
    // The type and the size signed at /presign are the only ones accepted, as S3 does with its signed headers
    // (DECISIONS §48 «رفع الملفات»): another Content-Type, or more bytes than signed, is refused and nothing is kept.
    const sent = String(req.headers['content-type'] ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (sent !== mime.toLowerCase())
      throw new AppError(415, 'unsupported_media_type', 'نوع الملف لا يطابق النوع المصرّح به');
    if (Number(req.headers['content-length'] ?? 0) > size) throw tooLarge();
    const written = await local.write(key, req, size);
    if (written < 0) throw tooLarge();
    await Attachment.updateOne(
      { key, status: 'pending' },
      { $set: { status: 'uploaded', uploadedAt: new Date(), size: written } },
    );
    res.status(200).json({ ok: true, size: written });
  }),
);

filesRouter.get(
  '/local/:key',
  asyncHandler(async (req, res) => {
    const local = localStorageAdapter();
    if (!local) throw notFound();
    const key = decodeURIComponent(req.params.key);
    const exp = Number(req.query.exp);
    if (!exp || exp < Date.now()) throw badRequest('انتهت صلاحية رابط التنزيل');
    if (req.query.sig !== signLocal('get', key, exp)) throw forbidden('توقيع غير صالح');
    if (!local.exists(key)) throw notFound();
    const att = await Attachment.findOne({ key }).lean();
    const name = String(req.query.name ?? att?.originalName ?? 'file');
    res.setHeader('Content-Type', att?.mimeType ?? 'application/octet-stream');
    for (const [k, v] of Object.entries(HTML_SECURITY_HEADERS)) res.setHeader(k, v); // certificates are HTML (review E10)
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    local.read(key).pipe(res);
  }),
);
