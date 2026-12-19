import {
  CS_CONVERSATION_STATE_AR,
  CS_CONVERSATION_TYPE_AR,
  CS_TRANSFER_STATE_AR,
  type CsConversationState,
  type CsConversationType,
  type CsTransferState,
} from '@eayni/shared';
import { registerStaleSource, staleDocs } from '../../core/insights/stale';
import { CsConversation, CsTransfer } from './model';
import { reach } from './conversations.service';
import { transferVisibility } from './transfers.service';

/**
 * Customer Service's records in «الطلبات الواقفة» [DECISIONS §45 Q7, Q8, Q27; INSIGHTS_PLAN §3.5], dated by the
 * workflow's `stateEnteredAt`, each inside its list's own visibility. A conversation is Customer Service's own; a
 * transfer is held by the receiving department while it works on it, and comes back to Customer Service once completed
 * or returned — Customer Service informs the customer and closes (§27).
 */
export function registerCsStaleSources(): void {
  registerStaleSource({
    key: 'cs_conversation',
    async find(req, q) {
      if (!q.all && !(await reach(req)).view) return null;
      const docs = await staleDocs(CsConversation, {
        cutoff: q.cutoff,
        finalStates: ['completed', 'closed'],
        visibility: {},
      });
      return docs.map((c) => ({
        id: String(c._id),
        number: c.number,
        typeAr: `محادثة — ${CS_CONVERSATION_TYPE_AR[c.type as CsConversationType] ?? ''}`,
        stateAr: CS_CONVERSATION_STATE_AR[c.state as CsConversationState] ?? c.state,
        enteredAt: new Date(c.stateEnteredAt),
        responsibleUserId: c.assigneeUserId ? String(c.assigneeUserId) : null,
        holder: 'cs',
        owner: 'cs',
        link: `/cs/conversations/${String(c._id)}`,
      }));
    },
  });
  registerStaleSource({
    key: 'cs_transfer',
    async find(req, q) {
      const visibility = q.all ? {} : await transferVisibility(req);
      if (!visibility) return null;
      const docs = await staleDocs(CsTransfer, { cutoff: q.cutoff, finalStates: ['closed'], visibility });
      return docs.map((t) => {
        const back = t.state === 'completed' || t.state === 'returned';
        const holder = back ? 'cs' : t.toDepartmentCode;
        const responsible = back ? t.followUpUserId : t.assigneeUserId;
        return {
          id: String(t._id),
          number: t.number,
          typeAr: `طلب محال — ${t.topic}`,
          stateAr: CS_TRANSFER_STATE_AR[t.state as CsTransferState] ?? t.state,
          enteredAt: new Date(t.stateEnteredAt),
          responsibleUserId: responsible ? String(responsible) : null,
          holder,
          owner: 'cs',
          link: `/cs/transfers/${String(t._id)}`,
        };
      });
    },
  });
}
