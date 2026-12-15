import { recordAudit } from '../../core/audit/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Employee } from './model';
import { Offboarding } from './offboarding.model';

/**
 * ERP-005 (DECISIONS §41.2): Finance no longer reads the employee file's bank, so a settlement carries its own copy of
 * the account to pay, taken when HR sends it to Finance. Settlements sent before 2026-12-15 have none: each one at
 * Finance or paid gets the bank name and last four digits from the file, in place, with one audit entry. Run by the
 * baseline after a deploy; idempotent: a second run finds nothing.
 */
export async function snapshotSettlementBanks(): Promise<number> {
  const rows = await Offboarding.find({
    deletedAt: null,
    'settlement.state': { $in: ['at_finance', 'paid'] },
    'settlement.bankLast4': { $exists: false },
  })
    .select('_id number employeeId')
    .lean();
  if (!rows.length) return 0;
  const banks = new Map(
    (
      await Employee.find({ _id: { $in: rows.map((r) => r.employeeId) } })
        .select('bank.bankName bank.ibanLast4')
        .lean()
    ).map((e) => [String(e._id), e.bank]),
  );
  let repaired = 0;
  for (const r of rows) {
    const bank = banks.get(String(r.employeeId));
    if (!bank?.ibanLast4) continue;
    const res = await Offboarding.updateOne(
      { _id: r._id, 'settlement.bankLast4': { $exists: false } },
      { $set: { 'settlement.bankName': bank.bankName, 'settlement.bankLast4': bank.ibanLast4 } },
    );
    if (!res.modifiedCount) continue;
    repaired++;
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'hr.offboarding',
      resourceId: String(r._id),
      after: { settlement: { bankName: bank.bankName, bankLast4: bank.ibanLast4 } },
      meta: { repair: 'ERP-005', number: r.number },
      sensitive: true,
    });
  }
  return repaired;
}
