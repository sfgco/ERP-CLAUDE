import { OpsContainer } from './model';

/**
 * Read-only facts Operations shares with other modules [OPS §4; DECISIONS §28]. Imports the Operations model only, so a
 * source module can call it without an import cycle.
 */
/** The registered container with this number (SAL §5.5 inspections name containers — O3). */
export async function containerByNumber(number: string): Promise<{ id: string; number: string; statusAr?: string } | null> {
  const c = await OpsContainer.findOne({ number: number.trim().toUpperCase(), deletedAt: null }).select('number').lean();
  return c ? { id: String(c._id), number: c.number } : null;
}
