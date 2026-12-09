export { BD_ROLES, BD_EXECUTIVE_GRANTS } from './roles';
export { bdRouter } from './routes';

let registered = false;
/**
 * Wire Business Development into the platform [BD; docs/BD_PLAN.md; DECISIONS §35]. Idempotent. Each slice adds its own
 * registrations here (task sources, record access, jobs, export resources, KPI definitions).
 */
export function registerBdModule(): void {
  if (registered) return;
  registered = true;
}
