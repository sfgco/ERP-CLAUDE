import {
  MKT_EXPENSE_STATE_AR,
  MKT_TICKET_STATE_AR,
  type MktExpenseState,
  type MktTicketState,
} from '@eayni/shared';
import { registerStaleSource, staleDocs } from '../../core/insights/stale';
import { MktExpense, MktTicket } from './model';
import { staleVisibility } from './requests.service';

/**
 * Marketing's expense requests and procurement tickets in «الطلبات الواقفة» [MKT §8, §10; DECISIONS §45 Q7, Q8, Q27;
 * INSIGHTS_PLAN §3.5]: dated by `stateEnteredAt`, inside each list's own visibility; held by the record's `holder`
 * (Marketing, Finance or Procurement), owned by Marketing. Marketing's requester is named while Marketing holds it.
 */
export function registerMarketingStaleSources(): void {
  const kinds = [
    {
      key: 'marketing_expense',
      kind: 'expense' as const,
      model: MktExpense,
      finals: ['rejected', 'paid', 'cancelled'],
      typeAr: 'طلب مصروف تسويقي',
      label: (s: string) => MKT_EXPENSE_STATE_AR[s as MktExpenseState] ?? s,
      link: (id: string) => `/marketing/expenses/${id}`,
    },
    {
      key: 'marketing_ticket',
      kind: 'ticket' as const,
      model: MktTicket,
      finals: ['delivered', 'rejected', 'cancelled'],
      typeAr: 'تذكرة مشتريات تسويقية',
      label: (s: string) => MKT_TICKET_STATE_AR[s as MktTicketState] ?? s,
      link: (id: string) => `/marketing/procurement/${id}`,
    },
  ];
  for (const k of kinds)
    registerStaleSource({
      key: k.key,
      async find(req, q) {
        const visibility = q.all ? {} : await staleVisibility(req, k.kind);
        if (!visibility) return null;
        const docs = await staleDocs(k.model, { cutoff: q.cutoff, finalStates: k.finals, visibility });
        return docs.map((d) => ({
          id: String(d._id),
          number: d.number,
          typeAr: k.typeAr,
          stateAr: k.label(d.state),
          enteredAt: new Date(d.stateEnteredAt),
          responsibleUserId:
            (d.holder ?? 'marketing') === 'marketing' && d.requesterUserId ? String(d.requesterUserId) : null,
          holder: d.holder ?? 'marketing',
          owner: 'marketing',
          link: k.link(String(d._id)),
        }));
      },
    });
}
