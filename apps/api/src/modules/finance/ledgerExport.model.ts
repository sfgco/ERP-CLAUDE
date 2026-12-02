import { Schema, model } from 'mongoose';

const oid = Schema.Types.ObjectId;

/**
 * The period export file for the accounting program [DECISIONS §29 Q1]: the general ledger stays in the cooperative's
 * accounting program, fed by this file. A batch takes every approved expense and every ledger payment of its period
 * that no earlier batch took — a line is exported once, whatever periods are asked for later. Append-only.
 */
const finLedgerExportSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    from: { type: String, required: true },
    to: { type: String, required: true },
    expenseCount: { type: Number, default: 0 },
    paymentCount: { type: Number, default: 0 },
    approvedHalalas: { type: Number, default: 0 },
    paidHalalas: { type: Number, default: 0 },
    reversedHalalas: { type: Number, default: 0 },
    note: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { timestamps: false },
);
export const FinLedgerExport = model('FinLedgerExport', finLedgerExportSchema);

/** One exported thing: an approved file (`expense`) or a ledger row (`payment`). The unique index is the "once". */
const finLedgerExportLineSchema = new Schema(
  {
    exportId: { type: oid, ref: 'FinLedgerExport', required: true, index: true },
    kind: { type: String, enum: ['expense', 'payment'], required: true },
    refId: { type: oid, required: true },
  },
  { timestamps: false },
);
finLedgerExportLineSchema.index({ kind: 1, refId: 1 }, { unique: true });
export const FinLedgerExportLine = model('FinLedgerExportLine', finLedgerExportLineSchema);
