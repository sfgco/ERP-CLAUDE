/**
 * «القسم» of «التقويم المشترك» [MKT §9; DECISIONS §35 BD-r (b)]. The filter itself is the API's (`departmentId` with
 * `shared=true`); these helpers only name the departments an item belongs to and build the list's address.
 */

/** The departments an item of the shared calendar belongs to: MKT §9's, the rules', or the ones its module names. */
export function sharedItemDepartmentIds(item: {
  departmentIds?: string[];
  ruleDepartmentIds?: string[];
}): string[] {
  return [...new Set([...(item.departmentIds ?? []), ...(item.ruleDepartmentIds ?? [])].map(String))];
}

/** Their Arabic names, in the order of the org structure's list; an unknown id is left out. */
export function departmentNames(
  ids: string[],
  departments: { _id: string; nameAr: string }[] | undefined,
): string[] {
  const wanted = new Set(ids);
  return (departments ?? []).filter((d) => wanted.has(d._id)).map((d) => d.nameAr);
}

/** The address of the shared calendar's events for a range, narrowed to one department when one is chosen. */
export function sharedEventsPath(from: Date, to: Date, departmentId?: string | null): string {
  const qs = new URLSearchParams({ shared: 'true', from: from.toISOString(), to: to.toISOString() });
  if (departmentId) qs.set('departmentId', departmentId);
  return `/calendar/events?${qs.toString()}`;
}
