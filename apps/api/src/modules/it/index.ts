export { IT_EXECUTIVE_GRANTS, IT_ROLES, IT_STAFF_GRANTS } from './roles';
export { itRouter } from './routes';
import { registerJob } from '../../core/jobs/registry';
import { subscribe } from '../../core/outbox/service';
import { notifyReceivedDevices, runItAssetAlerts } from './assets.service';

let registered = false;
/**
 * Wire the IT module into the platform. Idempotent. it1 had nothing to register beyond its routes and roles (the three
 * sources keep their own record access, resolvers and notifications); it2 adds the asset alert job; later slices add
 * the KPI definitions [IT §7.1–§7.6; docs/IT_PLAN.md §10].
 */
export function registerItModule(): void {
  if (registered) return;
  registered = true;
  // it2 [DECISIONS §32 Q14, Q16, Q21]: HR's own custody returns, then warranty / preventive / renewal alerts — silent on empty days.
  registerJob('it.assets.alerts', (now) => runItAssetAlerts(now), 'daily');
}

/** it2 [DECISIONS §32 Q13]: a device line received through Procurement tells the IT manager it waits for registration. */
export function registerItSubscribers(): void {
  subscribe('procurement.receipt.recorded', async (e) => notifyReceivedDevices(String((e.payload as { orderId?: string }).orderId ?? '')), 'it.devices.received');
}
