import type { FinCaseKind, FinRequestState } from '@eayni/shared';
import { riyadhDate } from '../../core/dates/businessDays';
import { nextNumber } from '../../core/numbering/service';
import { FinCase } from './cases.model';
import { FinPayment } from './payments.model';
import type { FinSourceRow } from './ports';

/**
 * What the payments ledger says about a file [FIN §5, §6 ب; DECISIONS §29 Q8]. Small and free of the services, so
 * the index (`cases.service.ts`) and the payments (`payments.service.ts`) both read the same rules.
 */
type Money = { approvedHalalas?: number | null; paidHalalas?: number | null; custody?: { settledHalalas?: number | null } | null };

/** Paid so far: the ledger's payments less reversals, plus what was settled from a custody (Q13). */
export const paidOf = (c: Money): number => (c.paidHalalas ?? 0) + (c.custody?.settledHalalas ?? 0);
export const remainingOf = (c: Money): number => Math.max(0, (c.approvedHalalas ?? 0) - paidOf(c));

const SETTLING: FinRequestState[] = ['approved', 'awaiting_payment', 'paid'];
/**
 * The FIN §5 state of a payable file once it is approved: «بانتظار السداد» while an amount is left, «مدفوع» when the
 * ledger covers the approved amount — whatever words the source uses for its own payment steps. Before approval, and
 * after closing, rejection or cancellation, the source's own state stands.
 */
export function ledgerFinState(source: FinRequestState, kind: FinCaseKind | string, approvedHalalas: number | null | undefined, paidHalalas: number): FinRequestState {
  if (kind !== 'payable' || typeof approvedHalalas !== 'number' || approvedHalalas <= 0 || !SETTLING.includes(source)) return source;
  return paidHalalas >= approvedHalalas ? 'paid' : 'awaiting_payment';
}

/**
 * A payment the source recorded on its own page before the ledger existed becomes a ledger row once, as it was: its
 * amount, date, reference and proof; no payment method, because none was asked for then. Returns the file's paid total
 * after it, or null when the file already has ledger rows.
 */
export async function adoptSourcePayment(row: FinSourceRow): Promise<number | null> {
  const p = row.sourcePayment;
  if (!p || p.amountHalalas <= 0) return null;
  const c = await FinCase.findOne({ sourceType: row.sourceType, sourceId: row.sourceId }).select('_id paidHalalas').lean();
  if (!c || (await FinPayment.exists({ caseId: c._id }))) return null;
  const at = p.paidAt ?? row.updatedAt;
  try {
    await FinPayment.create({
      number: await nextNumber('finPayment', undefined, at),
      caseId: c._id,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      sourceNumber: row.number,
      departmentCode: row.departmentCode,
      payeeName: row.payee.name,
      supplierInvoiceNumber: row.supplierInvoiceNumber ?? '',
      kind: 'payment',
      amountHalalas: p.amountHalalas,
      paidAt: riyadhDate(at),
      method: '',
      reference: p.reference,
      proofAttachmentId: p.proofAttachmentId ?? undefined,
      note: 'سُجّل من صفحة المصدر قبل سجل المدفوعات',
      adopted: true,
      byUserId: p.byUserId ?? undefined,
      at,
    });
  } catch (err) {
    // Two readers adopting at once: the unique index keeps one row.
    if ((err as { code?: number }).code === 11000) return null;
    throw err;
  }
  // The file had no ledger row: what it shows as paid is now exactly this row.
  await FinCase.updateOne({ _id: c._id }, { $set: { paidHalalas: p.amountHalalas, lastPaidAt: riyadhDate(at) } });
  return p.amountHalalas;
}
