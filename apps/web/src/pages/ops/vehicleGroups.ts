/**
 * «السيارات» grouped by region (OR8) [OPS §2.3 ثالثاً; DECISIONS §44 Q42 (b)]: a heading for each vehicle's home region,
 * in the order of Operations' regions list, then any other region named on a vehicle, then the vehicles with no home
 * region («غير محددة», key ''). A vehicle that also serves other regions sits under its home region only.
 */
export interface RegionGroup<T> {
  region: string;
  items: T[];
}
export function groupByHomeRegion<T extends { homeRegion: string }>(
  items: readonly T[],
  regions: readonly string[] = [],
): RegionGroup<T>[] {
  const by = new Map<string, T[]>();
  for (const v of items) {
    const k = v.homeRegion.trim();
    by.set(k, [...(by.get(k) ?? []), v]);
  }
  const rank = (r: string) =>
    r === '' ? Number.MAX_SAFE_INTEGER : regions.includes(r) ? regions.indexOf(r) : regions.length;
  return [...by.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'ar'))
    .map(([region, list]) => ({ region, items: list }));
}
