import type { NotificationType } from '@eayni/shared';

/**
 * «الوارد إلى التشغيل» [OPS §2.1; DECISIONS §44 Q1 (b), OR1]: the four notices of a request referred to Operations, each
 * naming its referring department. For a reader of Operations' desk the notice opens the request on Operations' page
 * (`/ops/requests/:source/:id`); anyone else keeps the link the sending module wrote.
 */
export const OPS_REFERRALS: Partial<Record<NotificationType, { department: string; source: string; id: (d: Record<string, unknown>) => unknown }>> = {
  'sales.request.to_operations': { department: 'sales', source: 'sales_request', id: (d) => d.requestId },
  'sustainability.initiative.to_operations': { department: 'sustainability', source: 'sus_initiative', id: (d) => d.id },
  'sustainability.destruction.to_operations': { department: 'sustainability', source: 'sus_destruction', id: (d) => d.id },
  'cs.transfer.created': { department: 'cs', source: 'cs_transfer', id: (d) => d.id },
};

export function referralLink(n: { type: NotificationType; link?: string; data?: Record<string, unknown> }, opsReader: boolean): string | undefined {
  const r = OPS_REFERRALS[n.type];
  const id = r && n.data ? r.id(n.data) : undefined;
  return opsReader && r && typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id) ? `/ops/requests/${r.source}/${id}` : n.link;
}
