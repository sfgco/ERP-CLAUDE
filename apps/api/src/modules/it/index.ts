export { IT_EXECUTIVE_GRANTS, IT_ROLES, IT_STAFF_GRANTS } from './roles';
export { itRouter } from './routes';
import { IT_CODING_DOCUMENT_TYPES, IT_KPIS } from '@eayni/shared';
import { openOn, registerCodedDocumentAccess } from '../../core/coding';
import { registerJob } from '../../core/jobs/registry';
import { registerKpiDefinitions } from '../../core/kpi/registry';
import { subscribe } from '../../core/outbox/service';
import { registerRecordAccess } from '../../core/access/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { ensureSubscriptionNumbers, notifyReceivedDevices, runItAssetAlerts } from './assets.service';
import { openableContractIds, resolveContract, runItContractAlerts } from './infra.service';
import { resolveProject } from './projects.service';
import { ItSubscription } from './assets.model';
import { itReach } from './access';
import { ItOutage } from './infra.model';
import { ItSecurityItem } from './security.model';
import { secReach } from './security.service';
import { registerItReports } from './reports';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { weeklyFigures } from './dashboard.service';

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
  // it3 [DECISIONS §32 Q18]: contract renewal alerts — silent while the owner's days are empty.
  registerJob('it.contracts.alerts', (now) => runItContractAlerts(now), 'daily');
  // The files of a device open for IT and the executive (the readers of the register). A contract and a subscription
  // also open for Finance, which links its requests to them and reads IT's vendor contracts (FIN §11 «التقنية»).
  const financeOrIt = async (req: Parameters<typeof itReach>[0]) => itReach(req).reader || (req.auth.roleCodes ?? []).some((c) => c === 'finance_manager' || c === 'finance_staff');
  registerRecordAccess('it_asset', async (req) => itReach(req).reader);
  registerRecordAccess('it_contract', financeOrIt);
  registerRecordAccess('it_subscription', financeOrIt);
  // it4: a project opens for IT, the executive and Finance (which links its requests to it); its tasks link to it too.
  registerRecordAccess('it_project', financeOrIt);
  // «المشروع أو العقد» of a Finance request [FIN §11 «التقنية»; plan §3.12]: IT contracts and subscriptions by number.
  registerRecordResolver('it_contract', resolveContract);
  // The search by number [DECISIONS §45 Q15–Q19].
  registerNumberLookup('it_contract', 'it', singleHit(resolveContract));
  // «سجل الترميز» [DECISIONS §52 ز]: a vendor contract's number opens for the readers of the contracts' page (IT and the
  // executive) — the page's own check, over the contracts that exist; Finance reads the contract's files, not this page.
  registerCodedDocumentAccess(IT_CODING_DOCUMENT_TYPES.contract, async (req, ids) =>
    openOn(await openableContractIds(req, ids)),
  );
  // One registry serves Finance's «المشروع أو العقد» and the tasks store's source (registerTaskSourceResolver is the same).
  registerRecordResolver('it_project', resolveProject);
  registerNumberLookup('it_project', 'it', singleHit(resolveProject));
  // I2: an outage for IT's readers, a security item for IT, the executive and the system admin — the checks of their pages.
  registerRecordAccess('it_outage', async (req, id) => itReach(req).reader && /^[0-9a-f]{24}$/i.test(id) && !!(await ItOutage.exists({ _id: id })));
  registerNumberLookup('it_outage', 'it', async (n) => {
    const o = await ItOutage.findOne({ number: n }).select('number title').lean();
    return o ? [{ id: String(o._id), label: `${o.number} — ${o.title}` }] : [];
  });
  registerRecordAccess('it_security_item', async (req, id) => {
    const r = secReach(req);
    return (r.reader || r.admin) && /^[0-9a-f]{24}$/i.test(id) && !!(await ItSecurityItem.exists({ _id: id }));
  });
  registerNumberLookup('it_security_item', 'it', async (n) => {
    const x = await ItSecurityItem.findOne({ number: n }).select('number title').lean();
    return x ? [{ id: String(x._id), label: `${x.number} — ${x.title}` }] : [];
  });
  registerRecordResolver('it_subscription', async (idOrNumber) => {
    await ensureSubscriptionNumbers();
    const key = idOrNumber.trim();
    const s = await ItSubscription.findOne({ deletedAt: null, $or: [...(/^[0-9a-f]{24}$/i.test(key) ? [{ _id: key }] : []), { number: key.toUpperCase() }] }).select('number nameAr').lean();
    return s ? { id: String(s._id), label: `${s.number} — ${s.nameAr}` } : null;
  });
  // it5 [IT §7.1, §7.2, §7.4; plan §7.2; DECISIONS §32 Q29–Q30]: the sixteen KPIs in the core registry (targets stay
  // empty until the IT manager sets them) and the ten reports on the core export builder.
  registerKpiDefinitions(IT_KPIS.map((k) => ({ code: k.code, nameAr: k.nameAr, unit: k.unit, direction: k.direction, module: 'it' })));
  registerItReports();
  // I9 part 2 [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» reads the dashboard's seven period cards (I4).
  registerSummarySource({ department: 'it', figures: (week, now) => weeklyFigures(week, now) });
}

/** it2 [DECISIONS §32 Q13]: a device line received through Procurement tells the IT manager it waits for registration. */
export function registerItSubscribers(): void {
  subscribe('procurement.receipt.recorded', async (e) => notifyReceivedDevices(String((e.payload as { orderId?: string }).orderId ?? '')), 'it.devices.received');
}
