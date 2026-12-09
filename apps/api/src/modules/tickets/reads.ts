import { OPEN_TICKET_STATES } from '@eayni/shared';
import { Ticket } from './model';

/**
 * The employee tickets' read functions for other modules [EP §9; CLAUDE.md «Architecture»: never the Ticket model].
 * Read by Governance's compliance board (GOV §1.3).
 */
type ByDept = Map<string, number>;
const toMap = (rows: { _id: unknown; n: number }[]): ByDept => new Map(rows.map((r) => [r._id == null ? '' : String(r._id), r.n]));

/** Tickets open and late (past their due time), per target department. */
export async function ticketCountsByDepartment(now = new Date()): Promise<{ open: ByDept; late: ByDept }> {
  const open = { deletedAt: null, state: { $in: [...OPEN_TICKET_STATES] } };
  const [o, l] = await Promise.all([
    Ticket.aggregate([{ $match: open }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    Ticket.aggregate([{ $match: { ...open, dueAt: { $ne: null, $lt: now } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
  ]);
  return { open: toMap(o), late: toMap(l) };
}
