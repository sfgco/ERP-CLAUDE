import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GROUPS, visibleGroups, type NavContext } from '../shared/layout/portalNav';

/**
 * OR7 — the menu [OPS §2.1, §3, §8; DECISIONS §44 Q2 (a), Q10 (c), Q37 (c), Q42 (b)]: the two older pages leave the
 * Operations desk's menu and their addresses open «الطلبات الواردة» on that source; «الزيارات الميدانية» leaves the
 * menu while its route stays; no name changes and the vehicles entries stay two.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const ctx = (department: string | null, meta: NavContext['meta']): NavContext => ({
  can: () => true,
  scope: () => 'all',
  hasRole: () => false,
  department,
  employee: true,
  team: false,
  teamInbox: 0,
  meta,
});
const addresses = (c: NavContext) => visibleGroups(c).flatMap((g) => g.items.map((i) => i.to));
const desk = { member: true, desk: true, manager: true, reader: true, finance: false };

describe('OR7 — the Operations menu', () => {
  it('the Operations desk no longer finds the two older pages; another receiving department keeps them', () => {
    const meta = {
      salesRequests: { incomingHolders: ['ops'] },
      csTransfers: { receiving: 'ops' },
      ops: desk,
    };
    const ops = addresses(ctx('ops', meta));
    expect(ops).toContain('/ops/requests');
    expect(ops).not.toContain('/incoming');
    expect(ops).not.toContain('/incoming/cs');
    const finance = addresses(
      ctx('finance', {
        salesRequests: { incomingHolders: ['finance'] },
        csTransfers: { receiving: 'finance' },
      }),
    );
    expect(finance).toContain('/incoming');
    expect(finance).toContain('/incoming/cs');
  });

  it('«الزيارات الميدانية» left the menu; the calendar is the current entry on the visits list; the names and the two vehicles entries stay', () => {
    const ops = GROUPS.find((g) => g.code === 'ops')!;
    expect(ops.items.map((i) => i.to)).not.toContain('/ops/visits');
    const calendar = ops.items.find((i) => i.to === '/ops/calendar')!;
    expect(calendar.also).toEqual(['/ops/visits']);
    expect(ops.items.find((i) => i.to === '/ops/field')?.label).toBe('nav.opsField');
    expect(ops.items.filter((i) => ['/ops/vehicles', '/ops/availability'].includes(i.to))).toHaveLength(2);
  });

  it('the older addresses send the desk to the intake on their source; the visits route stays', () => {
    const router = read('../router.tsx');
    expect(router).toMatch(/<OpsDeskToIntake source="sales_request">\s*<RequestsPage incoming \/>/);
    expect(router).toMatch(/<OpsDeskToIntake source="cs_transfer">\s*<IncomingTransfersPage \/>/);
    expect(router).toContain("{ path: '/ops/visits', element: <VisitsPage /> }");
    const page = read('../pages/ops/OpsDeskToIntake.tsx');
    expect(page).toContain('meta.data?.desk');
    expect(page).toContain('/ops/requests?source=${source}');
  });
});
