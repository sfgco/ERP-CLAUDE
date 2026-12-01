import { registerRecordAccess } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerTaskSourceResolver } from '../../core/tasks/service';
import { canReadConversation, conversationLabel, runOverdueJob } from './conversations.service';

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
  registerTaskSourceResolver('cs_conversation', conversationLabel);
  // «الطلبات التي تجاوزت المدة المستهدفة» [CS §6.10]: marked and told once, only when the owner has set the target.
  registerJob('cs.conversations.overdue', (now) => runOverdueJob(now), 'frequent');
}
