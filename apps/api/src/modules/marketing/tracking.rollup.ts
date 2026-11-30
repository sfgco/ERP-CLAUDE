import { MktTracking, MktTrackingResult } from './model';

/**
 * Figures of the tracking links and promo codes, rolled up to their campaign [MKT §2.4]. For each link, metric and
 * month the imported figure wins over the typed one (they are never added together — MKT §12.2 ملاحظة); the campaign's
 * figure is the sum of its links. Kept apart from the services so the analysis can read it without an import cycle.
 */
export interface TrackingCell {
  trackingId: string;
  campaignId: string;
  projectId: string;
  period: string;
  metricCode: string;
  value: number;
  source: 'manual' | 'imported';
  sourceDetail: string | null;
  asOf: Date | null;
  at: Date | null;
  byName: string | null;
  /** Every source that holds a figure for this cell, the one used first. */
  all: { source: 'manual' | 'imported'; value: number; sourceDetail: string | null; at: Date | null; byName: string | null }[];
}

export async function trackingCells(periods: string[], filter: { projectIds?: string[] | null; campaignId?: string; platform?: string; trackingIds?: string[] }): Promise<TrackingCell[]> {
  if (!periods.length || filter.projectIds?.length === 0) return [];
  const narrow: Record<string, unknown> = { period: { $in: periods } };
  if (filter.projectIds) narrow.projectId = { $in: filter.projectIds };
  if (filter.campaignId) narrow.campaignId = filter.campaignId;
  if (filter.trackingIds) narrow.trackingId = { $in: filter.trackingIds };
  if (filter.platform) {
    const links = await MktTracking.find({ deletedAt: null, platform: filter.platform, ...(filter.campaignId ? { campaignId: filter.campaignId } : {}) }).select('_id').lean();
    narrow.trackingId = { $in: links.map((l) => l._id) };
  }
  const rows = await MktTrackingResult.find(narrow).sort({ at: -1 }).lean();
  const byCell = new Map<string, TrackingCell>();
  const seen = new Set<string>();
  for (const r of rows) {
    const key = `${r.trackingId}|${r.period}|${r.metricCode}`;
    // The latest entry of each source is the current one (append-only store).
    if (seen.has(`${key}|${r.source}`)) continue;
    seen.add(`${key}|${r.source}`);
    const entry = { source: r.source as 'manual' | 'imported', value: r.value, sourceDetail: r.sourceDetail ?? null, at: r.at ?? null, byName: r.byName ?? null };
    const cur = byCell.get(key);
    if (!cur) {
      byCell.set(key, { trackingId: String(r.trackingId), campaignId: String(r.campaignId), projectId: String(r.projectId), period: r.period, metricCode: r.metricCode, value: r.value, source: entry.source, sourceDetail: entry.sourceDetail, asOf: r.asOf ?? null, at: entry.at, byName: entry.byName, all: [entry] });
      continue;
    }
    cur.all.push(entry);
    cur.all.sort((a, b) => (a.source === b.source ? 0 : a.source === 'imported' ? -1 : 1));
    const used = cur.all[0];
    Object.assign(cur, { value: used.value, source: used.source, sourceDetail: used.sourceDetail, at: used.at, byName: used.byName });
  }
  return [...byCell.values()];
}

/** Sum per campaign, metric and month. */
export async function trackingRollup(periods: string[], filter: { projectIds?: string[] | null; campaignId?: string; platform?: string }) {
  const sums = new Map<string, { period: string; projectId: string; campaignId: string; metricCode: string; value: number }>();
  for (const c of await trackingCells(periods, filter)) {
    const key = `${c.period}|${c.campaignId}|${c.metricCode}`;
    const cur = sums.get(key) ?? { period: c.period, projectId: c.projectId, campaignId: c.campaignId, metricCode: c.metricCode, value: 0 };
    cur.value += c.value;
    sums.set(key, cur);
  }
  return [...sums.values()];
}
