import type { OpsSourceType } from '@eayni/shared';
import { subscribe } from '../../core/outbox/service';
import { syncOne } from './jobs.service';
import { deliverSourceClosedNotice } from './sourceClosed';

/**
 * Operations' domain-event subscribers (CLAUDE.md "Domain events").
 *
 * Consumed — QA owner FLW-13 [OPS §2.1, §2.4; SAL §6.2; SUS §6.2, §9; CS §6.7; DECISIONS §50]: the source closed its request
 * for Operations — Sales cancelled, closed or suspended it (`sales.request.closed`, `sales.request.closed_success`),
 * Sustainability cancelled an initiative or a destruction request (`sustainability.*.cancelled`), Customer Service withdrew
 * or closed its transfer, or the department returned it (`cs.transfer.closed`, `cs.transfer.returned`). The request is read
 * into the index at once, which applies FLW-13 to its open visits (`cancelVisitsOfClosedSource`), so the field employee's
 * day does not wait for the next read of the intake. A request that never reached Operations has no row and nothing
 * happens; a redelivery finds no open visit.
 *
 * Consumed — Operations' own FLW-13 events, written with the move: `ops.visits.cancelled_by_source` (the visits cancelled
 * with their request), `ops.request.suspended` (a closing the source may bring back: nothing cancelled, the desk decides)
 * and `ops.visit.finish_required` (a visit with weights, left for the desk to finish) — each delivers its notices.
 */
const SOURCE_OF: Record<string, OpsSourceType> = {
  sales_request: 'sales_request',
  sustainability_initiative: 'sus_initiative',
  sustainability_destruction: 'sus_destruction',
  cs_transfer: 'cs_transfer',
};
export const OPS_SOURCE_CLOSED_EVENTS = [
  'sales.request.closed',
  'sales.request.closed_success',
  'sustainability.initiative.cancelled',
  'sustainability.destruction.cancelled',
  'cs.transfer.closed',
  'cs.transfer.returned',
] as const;

/** Called once per process by `registerSubscribers()` (tests call it again after clearing the subscribers). */
export function registerOpsSubscribers(): void {
  for (const type of OPS_SOURCE_CLOSED_EVENTS)
    subscribe(
      type,
      async (e) => {
        const sourceType = SOURCE_OF[e.aggregateType ?? ''];
        if (!sourceType || !e.aggregateId) return;
        // A transfer to another department never reaches Operations.
        if (
          sourceType === 'cs_transfer' &&
          (e.payload as { toDepartment?: string } | undefined)?.toDepartment !== 'ops'
        )
          return;
        await syncOne(sourceType, String(e.aggregateId), { event: e.type, eventId: String(e._id) });
      },
      `ops.flw13.${type}`,
    );
  const NOTICES = {
    'ops.visits.cancelled_by_source': 'cancelled',
    'ops.request.suspended': 'suspended',
    'ops.visit.finish_required': 'finish',
  } as const;
  for (const [type, kind] of Object.entries(NOTICES))
    subscribe(
      type,
      async (e) =>
        deliverSourceClosedNotice(kind, e.payload as Parameters<typeof deliverSourceClosedNotice>[1]),
      `ops.flw13.notice.${kind}`,
    );
}
