import type { AuthedRequest } from '../../core/http/context';
import { OpsContainer, OpsJob } from './model';

/**
 * Read-only facts Operations shares with other modules [OPS §4; DECISIONS §28]. Imports the Operations model only, so a
 * source module can call it without an import cycle.
 */
/** The registered container with this number (SAL §5.5 inspections name containers — O3). */
export async function containerByNumber(number: string): Promise<{ id: string; number: string; statusAr?: string } | null> {
  const c = await OpsContainer.findOne({ number: number.trim().toUpperCase(), deletedAt: null }).select('number').lean();
  return c ? { id: String(c._id), number: c.number } : null;
}

/** Finance reads the files of a source record Operations reported to it as executed (OPS §4; DECISIONS §28 Q9). */
export async function financeMayReadSource(req: AuthedRequest, sourceId: string): Promise<boolean> {
  if (!req.auth.roleCodes.includes('finance_staff') && !req.auth.roleCodes.includes('finance_manager')) return false;
  if (!/^[0-9a-f]{24}$/i.test(sourceId)) return false;
  return !!(await OpsJob.exists({ sourceId, financeNotifiedAt: { $ne: null } }));
}
