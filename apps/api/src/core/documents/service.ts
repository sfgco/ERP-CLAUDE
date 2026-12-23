import { getSetting } from '../settings/service';
import { notify } from '../notifications/service';
import { DocumentRecord } from './model';
import type { z } from 'zod';
import type { ClientSession } from 'mongoose';
import type { createDocumentSchema } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../http/context';
import { notFound } from '../http/errors';
import { recordAudit } from '../audit/service';
import { Attachment } from '../files/model';
import { claimAttachments } from '../files/service';

/**
 * Add a document (or a new version of one) to a record. The caller — the documents route, or the module that owns
 * the record and applies its own permission — has already checked that the actor may do so. New versions are new
 * rows; the uploader and the time are kept on each [HR §3.9, MKT §7.1 «تسجيل تاريخ رفع وتعديل كل مستند واسم الموظف»].
 * `session`: inside the owning module's transaction, so the record, its file and its version commit together (the
 * approved attachments and their codes — DECISIONS §47 NUM2).
 */
export async function createDocument(
  req: AuthedRequest,
  body: z.infer<typeof createDocumentSchema>,
  session?: ClientSession | null,
) {
  // Sensitivity by type (review E2, follow-up 3): identity, contract and bank proof are always sensitive; 'other' is
  // sensitive unless HR explicitly unticks it; everything else is what the caller said (default not sensitive).
  const sensitive =
    (body.ownerType === 'employee' && ['identity', 'contract', 'bank_proof'].includes(body.type)) ||
    // A party's IBAN letter carries its bank account [FIN §8, §13 «الحسابات البنكية»]: always sensitive.
    (body.ownerType === 'party' && body.type === 'iban_letter')
      ? true
      : body.type === 'other'
        ? body.sensitive !== false
        : body.sensitive === true;
  body.sensitive = sensitive;
  // The file must be the caller's own upload and unowned or already owned by this record (follow-up 4).
  await claimAttachments([body.attachmentId], body.ownerType, body.ownerId, req.auth.user._id, session ?? undefined);
  const prev = await DocumentRecord.findOne({
    ownerType: body.ownerType,
    ownerId: body.ownerId,
    type: body.type,
    deletedAt: null,
  })
    .sort({ version: -1 })
    .session(session ?? null);
  const [doc] = await DocumentRecord.create(
    [
      {
        ...body,
        uploadedBy: req.auth.user._id,
        version: (prev?.version ?? 0) + 1,
        previousId: prev?._id,
      },
    ],
    session ? { session } : {},
  );
  // The file inherits the document's sensitivity (review E2).
  if (sensitive)
    await Attachment.updateOne({ _id: body.attachmentId }, { $set: { sensitive: true } }, session ? { session } : {});
  await recordAudit(
    actorFrom(req),
    {
      action: 'create',
      resource: 'documents',
      resourceId: String(doc!._id),
      after: doc,
      sensitive: body.sensitive,
    },
    session ?? undefined,
  );
  return doc!;
}

/** Soft delete; `owner` narrows the delete to one record's documents when a module calls it for its own record. */
export async function softDeleteDocument(req: AuthedRequest, id: string, owner?: { ownerType: string; ownerId: string }) {
  const doc = await DocumentRecord.findOne({ _id: id, deletedAt: null, ...(owner ?? {}) });
  if (!doc) throw notFound();
  doc.deletedAt = new Date();
  await doc.save();
  await recordAudit(actorFrom(req), {
    action: 'delete',
    resource: 'documents',
    resourceId: String(doc._id),
    before: doc,
  });
}

/** Who gets expiry alerts for documents of an owner type. Registered by the owning module (HR for employees…). */
export type ExpiryRecipientResolver = (ownerId: string) => Promise<string[]>;
const resolvers = new Map<string, ExpiryRecipientResolver>();
export function registerExpiryRecipients(ownerType: string, fn: ExpiryRecipientResolver): void {
  resolvers.set(ownerType, fn);
}

/** Daily job: alert at each configured offset before expiry, once per offset. */
export async function runDocumentExpiryAlerts(now = new Date()): Promise<number> {
  const defaults = await getSetting('documents.expiryAlertOffsetsDays');
  const maxOffset = Math.max(...defaults, 0);
  const docs = await DocumentRecord.find({
    deletedAt: null,
    expiryDate: { $ne: null, $lte: new Date(now.getTime() + (maxOffset + 1) * 86_400_000) },
  });
  let sent = 0;
  // Only the latest version per owner + type is alerted (review G5); a superseded version is ignored even
  // when the newer one is outside the alert window.
  const current: typeof docs = [];
  for (const d of docs) {
    const newer = await DocumentRecord.exists({
      ownerType: d.ownerType,
      ownerId: d.ownerId,
      type: d.type,
      version: { $gt: d.version ?? 1 },
      deletedAt: null,
    });
    if (!newer) current.push(d);
  }
  for (const d of current) {
    const offsets = d.alertOffsetsDays?.length ? d.alertOffsetsDays : defaults;
    const daysLeft = Math.ceil((d.expiryDate!.getTime() - now.getTime()) / 86_400_000);
    // A document added inside the window gets only the nearest alert (review G5); farther offsets are marked passed.
    const due = offsets.filter((o) => daysLeft <= o && !d.alertsSent.includes(o));
    const nearest = due.length ? Math.min(...due) : undefined;
    for (const o of offsets) {
      if (due.includes(o) && o !== nearest) {
        d.alertsSent.push(o);
        continue;
      }
      if (daysLeft <= o && !d.alertsSent.includes(o)) {
        const resolve = resolvers.get(d.ownerType);
        const userIds = resolve ? await resolve(d.ownerId) : [];
        if (userIds.length) {
          await notify({
            userIds,
            type: 'document.expiring',
            bodyAr: `${d.titleAr} — متبقٍ ${Math.max(daysLeft, 0)} يومًا`,
            data: { documentId: String(d._id), ownerType: d.ownerType, ownerId: d.ownerId },
          });
          sent++;
        }
        d.alertsSent.push(o);
      }
    }
    if (d.isModified()) await d.save();
  }
  return sent;
}
