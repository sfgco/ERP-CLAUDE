/**
 * The web's badge label for a notification type. `notifications.types` in the web locale is one nested tree, so a
 * dotted type such as `marketing.plan.decided` is a path through it, not a flat key (ERP-003).
 */
export function webBadgeLabel(types: unknown, type: string): unknown {
  return type
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      types,
    );
}
