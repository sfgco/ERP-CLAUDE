import {
  SUS_REQUEST_CLOSED,
  SUS_REQUEST_STATE_AR,
  type SusRequestKind,
  type SusRequestState,
} from '@eayni/shared';
import { registerStaleSource, staleDocs } from '../../core/insights/stale';
import { SusDestruction, SusInitiative } from './model';
import { staleVisibility } from './requests.service';

/**
 * Sustainability's initiatives and free destruction requests in «الطلبات الواقفة» [SUS §6, §9; DECISIONS §45 Q7, Q8,
 * Q27; INSIGHTS_PLAN §3.5]: dated by `stateEnteredAt`, inside each list's own visibility; held by Operations while it
 * works on them (its assignee by name when Operations named one), otherwise by Sustainability (the requester).
 */
export function registerSustainabilityStaleSources(): void {
  const kinds: {
    key: string;
    kind: SusRequestKind;
    model: typeof SusInitiative | typeof SusDestruction;
    typeAr: string;
    link: (id: string) => string;
  }[] = [
    {
      key: 'sustainability_initiative',
      kind: 'initiative',
      model: SusInitiative,
      typeAr: 'مبادرة',
      link: (id: string) => `/sustainability/initiatives/${id}`,
    },
    {
      key: 'sustainability_destruction',
      kind: 'destruction',
      model: SusDestruction,
      typeAr: 'طلب إتلاف مجاني',
      link: (id: string) => `/sustainability/destruction/${id}`,
    },
  ];
  for (const k of kinds)
    registerStaleSource({
      key: k.key,
      async find(req, q) {
        const visibility = q.all ? {} : await staleVisibility(req, k.kind);
        if (!visibility) return null;
        const docs = await staleDocs(k.model, {
          cutoff: q.cutoff,
          finalStates: SUS_REQUEST_CLOSED,
          visibility,
        });
        return docs.map((d) => {
          const holder = d.holder ?? 'sustainability';
          const responsible = holder === 'ops' ? d.ops?.assigneeUserId : d.requesterUserId;
          return {
            id: String(d._id),
            number: d.number,
            typeAr: k.typeAr,
            stateAr: SUS_REQUEST_STATE_AR[k.kind][d.state as SusRequestState] ?? d.state,
            enteredAt: new Date(d.stateEnteredAt),
            responsibleUserId: responsible ? String(responsible) : null,
            holder,
            owner: 'sustainability',
            link: k.link(String(d._id)),
          };
        });
      },
    });
}
