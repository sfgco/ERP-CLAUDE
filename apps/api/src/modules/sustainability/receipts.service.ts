import type { ClientSession } from 'mongoose';
import type { SusReceiptInput } from '@eayni/shared';
import { badRequest } from '../../core/http/errors';
import type { AuthedRequest } from '../../core/http/context';
import { nextNumber } from '../../core/numbering/service';
import { riyadhDay } from './access';
import { SusReceipt, type SusReceiptDoc } from './model';
import { assertMaterials, materialNames } from './service';

/**
 * Weights [SUS §6.2.4, §10] — one append-only store. Rows are written by Operations only: on the record of an
 * initiative or a destruction request when it is completed, and (SU2) through the form «أوزان الجمعيات والمبادرات».
 */
export interface ReceiptSource {
  type: 'initiative' | 'destruction' | 'entity';
  id?: unknown;
  number?: string;
  label?: string;
  entityId: unknown;
  region: string;
}

export async function assertReceiptInput(input: SusReceiptInput): Promise<void> {
  if (input.receivedAt > riyadhDay(new Date())) throw badRequest('تاريخ الاستلام في المستقبل', [{ path: 'receipt.receivedAt', message: 'اختر تاريخاً لا يتجاوز اليوم' }]);
  await assertMaterials(input.lines.map((l) => l.materialCode), 'receipt.lines');
}

/** Insert one receipt row inside the caller's transaction. */
export async function insertReceipt(
  req: AuthedRequest,
  source: ReceiptSource,
  input: SusReceiptInput,
  origin: 'form' | 'ops_stage',
  session?: ClientSession,
  correction?: { supersedesId: unknown; reason: string },
) {
  const [doc] = await SusReceipt.create(
    [
      {
        number: await nextNumber('susReceipt', session),
        receivedOn: input.receivedAt,
        period: input.receivedAt.slice(0, 7),
        sourceType: source.type,
        sourceId: source.id,
        sourceNumber: source.number,
        sourceLabel: source.label,
        entityId: source.entityId,
        region: source.region,
        lines: input.lines,
        totalKg: input.lines.reduce((s, l) => s + l.weightKg, 0),
        photoAttachmentIds: input.photoAttachmentIds,
        notes: input.notes,
        origin,
        byUserId: req.auth.user._id,
        byName: req.auth.user.displayNameAr,
        at: new Date(),
        ...(correction ? { supersedesId: correction.supersedesId, correctionReason: correction.reason } : {}),
      },
    ],
    { session },
  );
  return doc;
}

export async function receiptCards(rows: (SusReceiptDoc & { _id: unknown })[]) {
  const names = await materialNames();
  return rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    receivedOn: r.receivedOn,
    sourceType: r.sourceType,
    sourceId: r.sourceId ? String(r.sourceId) : null,
    sourceNumber: r.sourceNumber ?? null,
    sourceLabel: r.sourceLabel ?? null,
    entityId: String(r.entityId),
    region: r.region,
    lines: r.lines.map((l) => ({ materialCode: l.materialCode, materialName: names.get(l.materialCode) ?? l.materialCode, weightKg: l.weightKg })),
    totalKg: r.totalKg,
    photoAttachmentIds: (r.photoAttachmentIds ?? []).map(String),
    notes: r.notes ?? '',
    origin: r.origin,
    byName: r.byName ?? '',
    at: r.at,
    corrected: !!r.supersededById,
    correctionOf: r.supersedesId ? String(r.supersedesId) : null,
    correctionReason: r.correctionReason ?? null,
  }));
}
/** Receipt rows of one record, newest first, superseded rows included (the history stays readable). */
export async function receiptsOf(sourceType: 'initiative' | 'destruction', sourceId: unknown) {
  return receiptCards(await SusReceipt.find({ sourceType, sourceId }).sort({ at: -1 }).lean());
}
