import { ItTarget } from './security.model';

/**
 * This module's old target rows, read once by the takeover into the one target store (core/targets/takeover.ts) [GOV §1.4;
 * answer a; DECISIONS §34 Q16] — the store reads them here, never through the model (CLAUDE.md «Architecture»). Nothing
 * writes the old collection any more.
 */
export async function legacyKpiTargetRows() {
  return ItTarget.find({}).lean();
}
