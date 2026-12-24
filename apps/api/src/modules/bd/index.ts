export { BD_ROLES, BD_EXECUTIVE_GRANTS } from './roles';
export { bdRouter } from './routes';
import { registerRecordAccess, registerRecordLock } from '../../core/access/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { riyadhDate } from '../../core/dates/businessDays';
import { registerJob } from '../../core/jobs/registry';
import { registerKpiDefinitions } from '../../core/kpi/registry';
import { BD_KPIS } from '@eayni/shared';
import { registerBdWorkCards } from './dashboard';
import { BdProject } from './model';
import { canReadProject, resolveProject } from './projects.service';
import { canReadRecord, resolverOf } from './registers';
import { B4_KINDS } from './kinds';
import { DOCUMENT, GROWTH } from './growth';
import { BdAlert, BdGrowth, BdImprovement, BdRecommendation, BdRisk } from './model';
import { runBdSmartAlerts } from './alerts';
import { registerBdExports } from './log';
import { registerOrganizationWideAssigners } from '../../core/tasks/service';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { weeklyFigures } from './weekly';
import { registerNoticeDesk } from '../governance/notices.service';
import { BD_NOTICE_DESK } from './notices';

let registered = false;
/**
 * Wire Business Development into the platform [BD; docs/BD_PLAN.md; DECISIONS §35]. Idempotent. Each slice adds its own
 * registrations here (task sources, record access, jobs, export resources, KPI definitions).
 */
export function registerBdModule(): void {
  if (registered) return;
  registered = true;
  // BD-r (a) [DECISIONS §35]: «لوحة مهام القسم» of Business Development lists and assigns every active employee of the
  // organisation, through the platform's task rules.
  registerOrganizationWideAssigners(['bd_staff', 'bd_manager']);
  // «سجل الترميز» [DECISIONS §52 ز]: a circular BD sends opens on BD's desk for the desk's readers (its own rule).
  registerNoticeDesk(BD_NOTICE_DESK);
  // b3 [BD §4; Q14, Q17; ports P6, P7]: a development project is a task source and a Finance «المشروع أو العقد»; its files
  // open for BD, the executive, its responsible, the concerned department's manager and Finance; none is deleted.
  registerRecordResolver('bd_project', resolveProject);
  // The search by number [DECISIONS §45 Q15–Q19]: the project and each register's records.
  registerNumberLookup('bd_project', 'business_development', singleHit(resolveProject));
  registerRecordAccess('bd_project', (req, id) => canReadProject(req, id));
  registerRecordLock('bd_project', async () => true);
  // b3: BD's projects on «لوحة الأداء».
  registerBdWorkCards(async () => {
    const day = riyadhDate(new Date());
    const live = { deletedAt: null };
    const [running, stalled, late, completed] = await Promise.all([
      BdProject.countDocuments({ ...live, state: { $in: ['new', 'running'] } }),
      BdProject.countDocuments({ ...live, state: 'stalled' }),
      BdProject.countDocuments({ ...live, state: { $ne: 'completed' }, endDate: { $lt: day } }),
      BdProject.countDocuments({ ...live, state: 'completed' }),
    ]);
    return [
      { key: 'projectsOpen', value: running, unit: 'count', link: '/bd/projects' },
      { key: 'projectsStalled', value: stalled, unit: 'count', link: '/bd/projects?state=stalled', ...(stalled ? { tone: 'amber' as const } : {}) },
      { key: 'projectsLate', value: late, unit: 'count', link: '/bd/projects?late=true', ...(late ? { tone: 'red' as const } : {}) },
      { key: 'projectsCompleted', value: completed, unit: 'count', link: '/bd/projects?state=completed' },
    ];
  });
  // b4 [BD §1.4, §1.7; Q20–Q25]: plans, development opportunities, risks and recommendations — task sources, links, files.
  for (const kind of [...Object.values(B4_KINDS), GROWTH, DOCUMENT]) {
    const resolveKind = resolverOf(kind, (d) => String(d.title ?? d.text ?? '').slice(0, 120));
    registerRecordResolver(kind.sourceType, resolveKind);
    registerNumberLookup(kind.sourceType, 'business_development', singleHit(resolveKind));
    registerRecordAccess(kind.sourceType, (req, id) => canReadRecord(kind, req, id));
    registerRecordLock(kind.sourceType, async () => true);
  }
  registerBdWorkCards(async () => {
    const [recOpen, recDone, risksOpen, improvementsDone] = await Promise.all([
      BdRecommendation.countDocuments({ deletedAt: null, state: { $in: ['proposed', 'executing'] } }),
      BdRecommendation.countDocuments({ deletedAt: null, state: 'implemented' }),
      BdRisk.countDocuments({ deletedAt: null, state: { $in: ['recorded', 'treating'] } }),
      BdImprovement.countDocuments({ deletedAt: null, state: 'implemented' }),
    ]);
    return [
      { key: 'recommendationsOpen', value: recOpen, unit: 'count', link: '/bd/recommendations' },
      { key: 'recommendationsImplemented', value: recDone, unit: 'count', link: '/bd/recommendations?state=implemented' },
      { key: 'risksOpen', value: risksOpen, unit: 'count', link: '/bd/risks', ...(risksOpen ? { tone: 'amber' as const } : {}) },
      { key: 'improvementsImplemented', value: improvementsDone, unit: 'count', link: '/bd/improvements?state=implemented' },
    ];
  });
  // b5 [Q22]: growth opportunities under study and those handed to their owners.
  registerBdWorkCards(async () => {
    const [open, handed] = await Promise.all([
      BdGrowth.countDocuments({ deletedAt: null, state: { $in: ['identified', 'studying', 'approved'] } }),
      BdGrowth.countDocuments({ deletedAt: null, state: 'handed_over' }),
    ]);
    return [
      { key: 'growthOpen', value: open, unit: 'count', link: '/bd/growth' },
      { key: 'growthHandedOver', value: handed, unit: 'count', link: '/bd/growth?state=handed_over' },
    ];
  });
  // b6 [BD §5; plan §13; Q27–Q33]: the smart alerts, daily over the closed month; an empty threshold never alerts.
  registerJob('bd.smartAlerts', (now) => runBdSmartAlerts(now), 'daily');
  // b6 [BD §6; plan §14; Q35]: the nine KPIs are measures of the one target store (targets empty until the owner's values).
  registerKpiDefinitions(BD_KPIS.map((k) => ({ code: k.code, nameAr: k.nameAr, unit: k.unit, direction: k.direction, module: 'business_development' })));
  // b6 [BD §1.6; plan §16]: the log, the registers, the alerts and the KPIs in the export builder (BD and the executive).
  registerBdExports();
  // I9 part 3b [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» states BD's own work of the week — its KPIs over the
  // week and the records it opened or moved — never another department's figures or Legal's.
  registerSummarySource({ department: 'business_development', figures: (week) => weeklyFigures(week) });
  registerBdWorkCards(async () => {
    const [alerts, pendingSavings] = await Promise.all([BdAlert.countDocuments({ at: { $gte: new Date(Date.now() - 30 * 86_400_000) } }), BdImprovement.countDocuments({ deletedAt: null, 'savingConfirmation.state': 'pending' })]);
    return [
      { key: 'alertsRecent', value: alerts, unit: 'count', link: '/bd/alerts', ...(alerts ? { tone: 'amber' as const } : {}) },
      { key: 'savingsPending', value: pendingSavings, unit: 'count', link: '/bd/savings' },
    ];
  });
}
