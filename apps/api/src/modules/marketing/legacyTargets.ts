import { MktMetric, MktProject, MktTarget } from './model';

/**
 * This module's old target rows, read once by the takeover into the one target store (core/targets/takeover.ts) [GOV §1.4;
 * answer a; DECISIONS §34 Q16] — the store reads them here, never through the model (CLAUDE.md «Architecture»). Nothing
 * writes the old collection any more.
 */
export async function legacyMarketingTargetRows() {
  const rows = await MktTarget.find({}).lean();
  const metricDefs = new Map<string, { unit?: string | null; direction?: string | null }>((await MktMetric.find({}).select('code unit direction').lean()).map((m) => [String(m.code), m as { unit?: string | null; direction?: string | null }]));
  const projectIds = rows.map((r) => r.projectId ?? (r.scope === 'project' ? r.scopeId : null)).filter(Boolean);
  const projectNames = new Map((await MktProject.find({ _id: { $in: projectIds } }).select('nameAr').lean()).map((p) => [String(p._id), String(p.nameAr ?? '')]));
  return { rows, metricDefs, projectNames };
}
