import { SalesTargetVersion } from './management.model';
import { PriceItem } from './pricing.model';

/**
 * This module's old target rows, read once by the takeover into the one target store (core/targets/takeover.ts) [GOV §1.4;
 * answer a; DECISIONS §34 Q16] — the store reads them here, never through the model (CLAUDE.md «Architecture»). Nothing
 * writes the old collection any more.
 */
export async function legacySalesTargetRows() {
  const rows = await SalesTargetVersion.find({}).lean();
  const materialIds = [...new Set(rows.filter((r) => r.dimension === 'material' && r.dimensionKey).map((r) => String(r.dimensionKey)))].filter((id) => /^[0-9a-f]{24}$/i.test(id));
  const materialNames = new Map((await PriceItem.find({ _id: { $in: materialIds } }).select('nameAr').lean()).map((p) => [String(p._id), String(p.nameAr ?? '')]));
  return { rows, materialNames };
}
