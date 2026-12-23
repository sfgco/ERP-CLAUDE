import { SUS_RECEIPT_SOURCE_AR } from '@eayni/shared';

/**
 * The weights form and the daily report [SUS §10, §11] moved to Operations in O2 (DECISIONS §28 Q8, Q19). The
 * Sustainability routes keep answering with Sustainability's own sources (initiatives, destruction requests,
 * entities), so its figures are unchanged.
 */
export {
  canReadReceiptFiles,
  canReadWeights,
  correctReceipt,
  createReceipt,
  getReceipt,
  listReceipts,
  monthlyMaterialKg,
  receiptFilter,
  receiptSources,
  requireReceiptWriter,
  summarize,
  weightsSummary,
} from '../ops/weights/service';
export { RECEIVABLE_STATES } from './weightsPort';
export const sourceLabelAr = (t: keyof typeof SUS_RECEIPT_SOURCE_AR) => SUS_RECEIPT_SOURCE_AR[t];
