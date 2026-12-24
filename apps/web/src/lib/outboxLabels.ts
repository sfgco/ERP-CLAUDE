import type { LabelMap } from './auditLabels';

/**
 * The Arabic name of a domain event type on «صندوق الأحداث» (QA ADM-2, owner 2026-12-24). The outbox keeps the type it
 * stores; the screen names it from the locale: the event's own name (`admin.outbox.events`), else the name of its family
 * — the record it is about, `cs.transfer` for `cs.transfer.<anything>` (`admin.outbox.families`) — for a type built at run
 * time from a workflow's codes, else its department (`admin.audit.modules`), else the type itself, so nothing is hidden.
 * The API test `qa-admin-labels.test.ts` reads every type the API publishes and fails when one has no name.
 */
export function outboxEventLabel(
  type: string,
  events: LabelMap,
  families: LabelMap,
  modules: LabelMap,
): string {
  const own = events[type];
  if (own) return own;
  const parts = type.split('.');
  const family = parts.length > 2 ? families[parts.slice(0, 2).join('.')] : undefined;
  return family ?? families[parts[0]] ?? modules[parts[0]] ?? type;
}
