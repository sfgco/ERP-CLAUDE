/**
 * What Business Development lets other modules read [BD; DECISIONS §35] — the platform's rule since Governance's walk: a
 * module reads another only through the read functions it exports here, never its models. Governance's late-work alert
 * reads BD's late development projects (port P4).
 */
export { lateProjects as lateBdProjects } from './projects.service';

/**
 * One of BD's KPIs [BD §6] for one month — what the one target store shows as the actual of a target on a `bd.*` measure
 * (port P1). Loaded on demand: BD's KPIs read the store themselves, so the module is not pulled in while the store loads.
 */
export async function bdKpiMonthActual(code: string, month: string): Promise<number | null> {
  const { bdKpiActual } = await import('./kpi');
  return bdKpiActual(code, month);
}
