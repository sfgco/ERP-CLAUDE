import { describe, expect, it } from 'vitest';
import ar from '../locales/ar/common.json';
import { GROUPS, type NavContext } from '../shared/layout/portalNav';

/**
 * I9 part 3b — «الملخص الأسبوعي» in the groups of Marketing, Sustainability, Governance and Business Development, for
 * their manager and the executive [DECISIONS §45 Q14 (a), «I9 built — part 3b»]. The API decides which summaries each
 * reads; the menu only hides the entry from those it refuses.
 */
const ctx = (roles: string[], department: string): NavContext => ({
  can: () => true,
  scope: () => undefined,
  hasRole: (...r: string[]) => r.some((x) => roles.includes(x)),
  department,
  employee: true,
  team: false,
  teamInbox: 0,
  meta: {},
});
const entries = (c: NavContext, code: string) =>
  GROUPS.find((g) => g.code === code)!
    .items.filter((i) => i.show(c))
    .map((i) => i.to);

describe('I9 part 3b — the menu entry', () => {
  const groups: [string, string, string, string][] = [
    ['marketing', 'marketing', 'marketing_manager', 'marketing_staff'],
    ['sustainability', 'sustainability', 'sustainability_manager', 'sustainability_staff'],
    ['governance', 'governance', 'gov_manager', 'gov_staff'],
    ['bd', 'business_development', 'bd_manager', 'bd_staff'],
  ];
  it.each(groups)(
    '«%s»: the manager and the executive; not the staff, not the system admin',
    (group, department, manager, staff) => {
      expect(entries(ctx([manager], department), group)).toContain('/insights/weekly');
      expect(entries(ctx(['executive'], department), group)).toContain('/insights/weekly');
      expect(entries(ctx([staff], department), group)).not.toContain('/insights/weekly');
      expect(entries(ctx(['system_admin'], department), group)).not.toContain('/insights/weekly');
      // Another department's manager does not get it in this group.
      expect(entries(ctx(['ops_manager'], department), group)).not.toContain('/insights/weekly');
    },
  );
  it('the label is in the locale', () => {
    expect(ar.nav.weeklySummary).toBe('الملخص الأسبوعي');
  });
});
