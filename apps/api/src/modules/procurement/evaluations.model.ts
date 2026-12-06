import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * «تقييم المورد» [PRC §3; docs/PRC_PLAN.md §3.8, §7.6; DECISIONS §31 Q16]: one optional rating by the Procurement manager
 * per finished order, on the criteria of `procurement.evaluationCriteria`. Append-only — a row is never edited or
 * deleted, and there is no overall score, ranking or automatic block. «توصية بإيقاف التعامل» is a notice to Finance.
 */
const oid = Schema.Types.ObjectId;
const prcSupplierEvaluationSchema = new Schema(
  {
    partyId: { type: oid, ref: 'Party', required: true, index: true },
    orderId: { type: oid, ref: 'PrcOrder', required: true, unique: true },
    orderNumber: { type: String, required: true },
    ratings: { type: [new Schema({ criterion: { type: String, required: true }, score: { type: Number, required: true } }, { _id: false })], default: [] },
    note: { type: String, default: '' },
    recommendStop: { type: Boolean, default: false },
    stopReason: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { timestamps: false },
);
export type PrcSupplierEvaluationDoc = InferSchemaType<typeof prcSupplierEvaluationSchema>;
export const PrcSupplierEvaluation = model('PrcSupplierEvaluation', prcSupplierEvaluationSchema);
