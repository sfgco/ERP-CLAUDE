import { registerRecordAccess } from '../../core/access/registry';
import { registerCsStaleSources } from './stale';
import { registerJob } from '../../core/jobs/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { registerTaskSourceResolver } from '../../core/tasks/service';
import { canReadConversation, conversationLabel, runOverdueJob, setConversationLinks } from './conversations.service';
import { leadOfConversation } from './leads.service';
import { transfersOfConversation } from './transfers.service';
import { canReadTransfer, runTransferOverdueJob, transferLabel } from './transfers.service';

import { CS_KPIS } from '@eayni/shared';
import { registerKpiDefinitions } from '../../core/kpi/registry';
import { isProd } from '../../config';
import { registerChannelAdapter } from './channels';
import { SANDBOX_ADAPTER } from './channels.sandbox';
import { canReadReactivation, reactivationByNumber, runInactivityJob } from './inactivity.service';
import { registerCsReports } from './reports';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { conversationHeatmap, weeklyFigures } from './kpi.service';

export { CS_EXECUTIVE_GRANTS, CS_ROLES } from './roles';
export { CS_WORKFLOWS } from './workflows';

let registered = false;
/** Wire the Customer Service module into the platform (record access for files, task links, jobs). Idempotent. */
export function registerCsModule(): void {
  if (registered) return;
  registered = true;
  // Attachments of a conversation open for whoever may open the conversation (the Customer Service department).
  registerRecordAccess('cs_conversation', (req, id) => canReadConversation(req, id));
  // «إنشاء طلب متابعة من المكالمة» [CS §6.9]: a task links to its conversation.
  registerRecordResolver('cs_conversation', conversationLabel);
  // The search by number [DECISIONS §45 Q15–Q19]: behind the CS §6.6 share policy (`canReadConversation`).
  registerNumberLookup('cs_conversation', 'cs', singleHit(conversationLabel));
  registerTaskSourceResolver('cs_conversation', conversationLabel);
  // «الطلبات التي تجاوزت المدة المستهدفة» [CS §6.10]: marked and told once, only when the owner has set the target.
  registerJob('cs.conversations.overdue', (now) => runOverdueJob(now), 'frequent');
  // C2 [CS §6.7]: files of a transfer open for Customer Service and for the receiving department; tasks link to it;
  // a transfer past its target date is told once.
  setConversationLinks(async (c) => ({ transfers: await transfersOfConversation(c._id), lead: await leadOfConversation(c.leadId) }));
  registerRecordAccess('cs_transfer', (req, id) => canReadTransfer(req, id));
  // «الطلبات الواقفة» [DECISIONS §45 Q7, Q8; INSIGHTS_PLAN §3.5].
  registerCsStaleSources();
  // I9 [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» reads the dashboard's period cards and, from the
  // dashboard's heatmap (every channel), the three busiest hours of the week.
  registerSummarySource({
    department: 'cs',
    figures: (week) => weeklyFigures(week),
    busiest: async (week, now) => ({ cells: (await conversationHeatmap(week, undefined, '', now)).busiest, link: '/cs/dashboard' }),
  });
  registerRecordResolver('cs_transfer', transferLabel);
  registerNumberLookup('cs_transfer', 'cs', singleHit(transferLabel));
  // I2: a reactivation request («إعادة تنشيط») for Customer Service and Marketing.
  registerRecordAccess('cs_reactivation', (req, id) => canReadReactivation(req, id));
  registerNumberLookup('cs_reactivation', 'cs', singleHit(reactivationByNumber));
  registerTaskSourceResolver('cs_transfer', transferLabel);
  registerJob('cs.transfers.overdue', (now) => runTransferOverdueJob(now), 'frequent');
  // C4 [CS §6.2, §6.10–§6.12]: the daily inactivity scan, the ten KPIs in the core registry, the nine reports.
  registerJob('cs.customers.inactivity', (now) => runInactivityJob(now), 'daily');
  registerKpiDefinitions(CS_KPIS.map((k) => ({ code: k.code, nameAr: k.nameAr, unit: k.unit, direction: k.direction, module: 'cs' })));
  registerCsReports();
  // The sandbox channel never exists in production.
  if (!isProd()) registerChannelAdapter(SANDBOX_ADAPTER);
}
