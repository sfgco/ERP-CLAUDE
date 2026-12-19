/**
 * R8 [SAL §11, §15; DECISIONS §42 Q43 (a)]: a representative — a user whose scope on the targets is own — follows his
 * own target inside «مؤشرات الأداء» (R10), and «المستهدفات» leaves his menu. The address `/sales/targets`, which the
 * notices of a changed target stored before R10 still open, sends him there for the same month, or the same months;
 * the manager and the executive keep the page. The API keeps answering him with his own targets only.
 */
export function kpiAddressForOwnTargets(
  targetsScope: string | undefined,
  canReadKpi: boolean,
  search: string,
): string | null {
  if (targetsScope !== 'own' || !canReadKpi) return null;
  const asked = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of ['period', 'from', 'to']) {
    const value = asked.get(key);
    if (value) kept.set(key, value);
  }
  const query = kept.toString();
  return query ? `/sales/kpi?${query}` : '/sales/kpi';
}
