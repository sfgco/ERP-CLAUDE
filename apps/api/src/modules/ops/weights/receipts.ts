import type { ClientSession, PipelineStage, Types } from 'mongoose';
import type { OpsReceiptSource, SusReceiptInput } from '@eayni/shared';
import { badRequest } from '../../../core/http/errors';
import type { AuthedRequest } from '../../../core/http/context';
import { nextNumber } from '../../../core/numbering/service';
import { assertMaterials, materialNames } from './materials';
import { WeightReceipt, type ReceiptDoc } from './model';
import type { Id } from '../../../db';

/**
 * The one weights store [SUS §6.2.4, §10; OPS §2.4, §5; DECISIONS §28 Q8] — append-only rows, written by Operations
 * only (the form, a visit, the completion of an initiative or a destruction request). Moved from Sustainability in O2;
 * other modules read it through the functions below, never through the model.
 */
export interface ReceiptSource {
  type: OpsReceiptSource;
  id?: Id | null;
  number?: string;
  label?: string;
  entityId?: Id | null;
  customerId?: Id | null;
  region?: string;
}
const riyadhDay = (d: Date): string => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);

export async function assertReceiptInput(input: SusReceiptInput, path = 'receipt'): Promise<void> {
  if (input.receivedAt > riyadhDay(new Date())) throw badRequest('تاريخ الاستلام في المستقبل', [{ path: `${path}.receivedAt`, message: 'اختر تاريخاً لا يتجاوز اليوم' }]);
  await assertMaterials(input.lines.map((l) => l.materialCode), `${path}.lines`);
}

/** Insert one receipt row inside the caller's transaction. */
export async function insertReceipt(
  req: AuthedRequest,
  source: ReceiptSource,
  input: SusReceiptInput,
  origin: 'form' | 'ops_stage' | 'ops_module',
  session?: ClientSession,
  correction?: { supersedesId: Id; reason: string },
  visitId?: Id,
) {
  const [doc] = await WeightReceipt.create(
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
        customerId: source.customerId,
        region: source.region,
        lines: input.lines,
        totalKg: input.lines.reduce((s, l) => s + l.weightKg, 0),
        photoAttachmentIds: input.photoAttachmentIds,
        notes: input.notes,
        origin,
        visitId,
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

export async function receiptCards(rows: (ReceiptDoc & { _id: Types.ObjectId })[]) {
  const names = await materialNames();
  return rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    receivedOn: r.receivedOn,
    sourceType: r.sourceType,
    sourceId: r.sourceId ? String(r.sourceId) : null,
    sourceNumber: r.sourceNumber ?? null,
    sourceLabel: r.sourceLabel ?? null,
    entityId: r.entityId ? String(r.entityId) : '',
    customerId: r.customerId ? String(r.customerId) : null,
    region: r.region ?? '',
    lines: r.lines.map((l) => ({ materialCode: l.materialCode, materialName: names.get(l.materialCode) ?? l.materialCode, weightKg: l.weightKg })),
    totalKg: r.totalKg,
    photoAttachmentIds: (r.photoAttachmentIds ?? []).map(String),
    notes: r.notes ?? '',
    origin: r.origin,
    visitId: r.visitId ? String(r.visitId) : null,
    byName: r.byName ?? '',
    at: r.at,
    corrected: !!r.supersededById,
    correctionOf: r.supersedesId ? String(r.supersedesId) : null,
    correctionReason: r.correctionReason ?? null,
  }));
}
/** Receipt rows of one record, newest first, superseded rows included (the history stays readable). */
export async function receiptsOf(sourceType: OpsReceiptSource, sourceId: Id) {
  return receiptCards(await WeightReceipt.find({ sourceType, sourceId }).sort({ at: -1 }).lean());
}

// ---- Read access for the modules that report on weights (Sustainability, Customer Service) --------------
type Row = ReceiptDoc & { _id: Types.ObjectId };
export function findReceipts(filter: Record<string, unknown>, opts: { sort?: Record<string, 1 | -1>; limit?: number; select?: string } = {}): Promise<Row[]> {
  let q = WeightReceipt.find(filter);
  if (opts.select) q = q.select(opts.select);
  if (opts.sort) q = q.sort(opts.sort);
  if (opts.limit) q = q.limit(opts.limit);
  return q.lean() as Promise<Row[]>;
}
export const findReceipt = (id: unknown): Promise<Row | null> => WeightReceipt.findById(id).lean() as Promise<Row | null>;
export const aggregateReceipts = <T>(pipeline: PipelineStage[]): Promise<T[]> => WeightReceipt.aggregate<T>(pipeline);
export const receiptExists = async (filter: Record<string, unknown>): Promise<boolean> => !!(await WeightReceipt.exists(filter));
