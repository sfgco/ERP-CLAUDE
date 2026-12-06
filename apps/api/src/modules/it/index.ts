export { IT_EXECUTIVE_GRANTS, IT_ROLES, IT_STAFF_GRANTS } from './roles';
export { itRouter } from './routes';

let registered = false;
/**
 * Wire the IT module into the platform. Idempotent. it1 has nothing to register beyond its routes and roles (the three
 * sources keep their own record access, resolvers and notifications); later slices add the asset register's record
 * access, the alert jobs and the KPI definitions [IT §7.1–§7.6; docs/IT_PLAN.md §10].
 */
export function registerItModule(): void {
  if (registered) return;
  registered = true;
}
