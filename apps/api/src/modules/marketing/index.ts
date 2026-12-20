import { MKT_BUILTIN_METRICS, MKT_KPI_CODE } from '@eayni/shared';
import { registerMarketingStaleSources } from './stale';
import { registerRecordAccess, registerRecordLock } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerKpiDefinitions } from '../../core/kpi/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { registerTaskSourceResolver } from '../../core/tasks/service';
import { registerExpiryRecipients } from '../../core/documents/service';
import { canOnProject, marketingManagerUserIds, perm } from './access';
import { MktCampaign, MktPlan, MktProject } from './model';
import { canReadProjectPlan } from './plans.service';
import { registerMarketingReports } from './reports';
import { runCampaignReportJob } from './service';
import { canReadRequest, requestLabel } from './requests.service';
import { canReadAsset } from './growth.service';
import { CAMPAIGN_FILE_OWNER } from './campaignFiles.service';
import { TEAM_FILE_OWNER } from './teamFiles.service';
import { runMetricsSync, runPublishJob } from './social.service';
import { SANDBOX_ADAPTER, registerSocialAdapter } from './adapters';
import { isProd } from '../../config';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { weeklyFigures } from './weekly';

export { MARKETING_EXECUTIVE_GRANTS, MARKETING_ROLES } from './roles';
export { MARKETING_WORKFLOWS } from './workflows';
export { ensureMarketingMetrics } from './analysis.service';

const byIdOrNumber = (idOrNumber: string) => ({
  deletedAt: null,
  $or: [
    ...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []),
    { number: idOrNumber.toUpperCase() },
  ],
});

let registered = false;
/** Wire the Marketing module into the platform (record access, task links, KPI registry, jobs, reports). Idempotent. */
export function registerMarketingModule(): void {
  // «الطلبات الواقفة» [DECISIONS §45 Q7, Q8; INSIGHTS_PLAN §3.5].
  registerMarketingStaleSources();
  if (registered) return;
  registered = true;
  // Files and documents of a project follow the project FILE (owner, members, manager, all-scope readers) — Q13.
  registerRecordAccess('marketing_project', async (req, id) => {
    const p = /^[0-9a-f]{24}$/i.test(id)
      ? await MktProject.findOne({ _id: id, deletedAt: null }).lean()
      : null;
    return !!p && canOnProject(req, 'marketing.projects.file', 'view', p);
  });
  registerRecordAccess('marketing_campaign', async (req, id) => {
    const c = /^[0-9a-f]{24}$/i.test(id)
      ? await MktCampaign.findOne({ _id: id, deletedAt: null }).select('projectId').lean()
      : null;
    const p = c ? await MktProject.findOne({ _id: c.projectId, deletedAt: null }).lean() : null;
    return !!p && canOnProject(req, 'marketing.campaigns', 'view', p);
  });
  // A plan's file follows the plan: department plans for every Marketing member, a project's plan for its file (Q13).
  registerRecordAccess('marketing_plan', async (req, id) => {
    if (!(await perm(req, 'marketing.plans', 'view')) || !/^[0-9a-f]{24}$/i.test(id)) return false;
    const plan = await MktPlan.findOne({ _id: id, deletedAt: null }).select('projectId').lean();
    return !!plan && canReadProjectPlan(req, plan.projectId);
  });
  registerNumberLookup('marketing_plan', 'marketing', async (n) => {
    const plan = await MktPlan.findOne({ number: n, deletedAt: null }).select('number title').lean();
    return plan ? [{ id: String(plan._id), label: `${plan.number} — ${plan.title}` }] : [];
  });
  // Files of an expense or a ticket open for whoever may open the request (Marketing reach, Finance, Procurement).
  // Library files: approved material for every reader of the library; a pending upload for its uploader and the manager.
  registerRecordAccess('marketing_asset', (req, id) => canReadAsset(req, id));
  // MKT-r (a) [DECISIONS §25 MKT-r]: a campaign's leads file opens only through its own download, which checks the reader
  // (Marketing within its reach, Sales) and logs every download; the generic file and documents doors refuse it (the
  // uploader of a file aside — the files core's own rule), and no version is ever deleted.
  registerRecordAccess(CAMPAIGN_FILE_OWNER, async () => false);
  registerRecordLock(CAMPAIGN_FILE_OWNER, async () => true);
  // MKT-r2 [DECISIONS §25 MKT-r2 (d)]: «المؤثرون», «حسابات السوشيال ميديا» and «ملفات عامة» open only through their own
  // download, which checks the reader (Marketing, the executive) and logs it; the generic doors refuse them, and no version
  // is deleted.
  registerRecordAccess(TEAM_FILE_OWNER, async () => false);
  registerRecordLock(TEAM_FILE_OWNER, async () => true);
  registerRecordAccess('marketing_expense', (req, id) => canReadRequest(req, 'expense', id));
  registerRecordAccess('marketing_ticket', (req, id) => canReadRequest(req, 'ticket', id));
  registerRecordResolver('marketing_expense', (id) => requestLabel('expense', id));
  registerRecordResolver('marketing_ticket', (id) => requestLabel('ticket', id));
  // The search by number [DECISIONS §45 Q15–Q19]: an expense draws `FRQ` and a ticket `PRQ` (shared with Finance and
  // Procurement); each is found by its own module.
  registerNumberLookup(
    'marketing_expense',
    'marketing',
    singleHit((n) => requestLabel('expense', n)),
  );
  registerNumberLookup(
    'marketing_ticket',
    'marketing',
    singleHit((n) => requestLabel('ticket', n)),
  );
  // «إمكانية ربط المهمة بمشروع أو حملة» [MKT §11]: tasks and calendar events link to a project or a campaign.
  const resolveProject = async (idOrNumber: string) => {
    const p = await MktProject.findOne(byIdOrNumber(idOrNumber)).select('number nameAr').lean();
    return p ? { id: String(p._id), label: `${p.number} — ${p.nameAr}` } : null;
  };
  const resolveCampaign = async (idOrNumber: string) => {
    const c = await MktCampaign.findOne(byIdOrNumber(idOrNumber)).select('number nameAr').lean();
    return c ? { id: String(c._id), label: `${c.number} — ${c.nameAr}` } : null;
  };
  registerRecordResolver('marketing_project', resolveProject);
  registerNumberLookup('marketing_project', 'marketing', singleHit(resolveProject));
  registerTaskSourceResolver('marketing_project', resolveProject);
  registerRecordResolver('marketing_campaign', resolveCampaign);
  registerNumberLookup('marketing_campaign', 'marketing', singleHit(resolveCampaign));
  registerTaskSourceResolver('marketing_campaign', resolveCampaign);
  // Contract expiry alerts (core documents job) go to the project owner and the Marketing managers.
  registerExpiryRecipients('marketing_project', async (ownerId) => {
    const p = /^[0-9a-f]{24}$/i.test(ownerId)
      ? await MktProject.findOne({ _id: ownerId, deletedAt: null }).select('ownerUserId').lean()
      : null;
    return p ? [...new Set([String(p.ownerUserId), ...(await marketingManagerUserIds())])] : [];
  });
  // The KPIs of MKT §4 in the core registry, so an HR goal may point at one [HR §3.7].
  registerKpiDefinitions(
    MKT_BUILTIN_METRICS.filter((m) => m.kpi).map((m) => ({
      code: MKT_KPI_CODE(m.code),
      nameAr: m.nameAr,
      unit:
        m.unit === 'bp' ? ('bp' as const) : m.unit === 'halalas' ? ('halalas' as const) : ('count' as const),
      direction: m.direction,
      module: 'marketing',
    })),
  );
  registerMarketingReports();
  // I9 part 3b [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» reads the figures that have a week of their own
  // (campaigns, the content published through the system, leads to Sales, what Finance paid); the monthly cells stay out.
  registerSummarySource({ department: 'marketing', figures: (week) => weeklyFigures(week) });
  registerJob('marketing.campaigns.reports', (now) => runCampaignReportJob(now), 'daily');
  // M4 [MKT-06]: scheduled material is published (or its author reminded) every five minutes; figures of connected
  // accounts are read once a day.
  registerJob('marketing.content.publish', (now) => runPublishJob(now), 'frequent');
  registerJob('marketing.metrics.sync', (now) => runMetricsSync(now), 'daily');
  // The sandbox adapter never exists in production: there, only real, configured platform adapters are registered.
  if (!isProd()) registerSocialAdapter(SANDBOX_ADAPTER);
}
