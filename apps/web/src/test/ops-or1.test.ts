import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';
import { OPS_REFERRALS, referralLink } from '../lib/notificationLinks';

/**
 * OR1, web side [OPS §2.1; DECISIONS §44 Q1 (b), Q3]: «الوارد إلى التشغيل» in the notification centre, each line naming
 * its referring department and opening the request on Operations' page for the desk; the intake's kind, service and
 * period controls; the transfer's assignee picker lists the desk only.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const ID = '0123456789abcdef01234567';
const loc = ar as unknown as { notifications: { groups: Record<string, string>; referredBy: string }; departments: Record<string, string>; ops: { jobs: Record<string, unknown> } };

describe('OR1 — «الوارد إلى التشغيل»', () => {
  it('holds the four referral notices, each naming a department that has an Arabic name', () => {
    expect(Object.keys(OPS_REFERRALS).sort()).toEqual(['cs.transfer.created', 'sales.request.to_operations', 'sustainability.destruction.to_operations', 'sustainability.initiative.to_operations']);
    for (const r of Object.values(OPS_REFERRALS)) expect(loc.departments[r!.department], r!.department).toBeTruthy();
    expect(loc.notifications.groups.opsIncoming).toBe('الوارد إلى التشغيل');
    expect(loc.notifications.referredBy).toContain('{{department}}');
    expect(read('../pages/NotificationsPage.tsx')).toContain('opsIncoming: Object.keys(OPS_REFERRALS)');
  });

  it('opens the request on Operations’ page for the desk, and the sender’s link for anyone else', () => {
    const sales = { type: 'sales.request.to_operations' as const, link: `/sales/requests/${ID}`, data: { requestId: ID } };
    expect(referralLink(sales, true)).toBe(`/ops/requests/sales_request/${ID}`);
    expect(referralLink(sales, false)).toBe(`/sales/requests/${ID}`);
    expect(referralLink({ type: 'sustainability.initiative.to_operations', link: '/x', data: { id: ID, kind: 'initiative' } }, true)).toBe(`/ops/requests/sus_initiative/${ID}`);
    expect(referralLink({ type: 'sustainability.destruction.to_operations', link: '/x', data: { id: ID } }, true)).toBe(`/ops/requests/sus_destruction/${ID}`);
    expect(referralLink({ type: 'cs.transfer.created', link: `/cs/transfers/${ID}`, data: { id: ID } }, true)).toBe(`/ops/requests/cs_transfer/${ID}`);
    // Another notice, or one without its record's id, keeps its link.
    expect(referralLink({ type: 'task.assigned', link: '/tasks/1', data: { id: ID } }, true)).toBe('/tasks/1');
    expect(referralLink({ type: 'cs.transfer.created', link: '/cs/transfers/1', data: {} }, true)).toBe('/cs/transfers/1');
  });
});

describe('OR1 — the intake page', () => {
  const page = read('../pages/ops/IntakePages.tsx');
  it('has the kind, service and period controls, and the kind column', () => {
    for (const k of ["'service'", "'kind'", "'from'", "'to'"]) expect(page).toContain(k);
    expect(page).toContain("t('ops.jobs.kind')");
    const jobs = loc.ops.jobs as { kinds: Record<string, string> } & Record<string, unknown>;
    expect(jobs.kinds).toEqual({ individual: 'فرد', organization: 'منشأة' });
    for (const k of ['kind', 'allKinds', 'allServices', 'from', 'to']) expect(jobs[k], k).toBeTruthy();
  });
  it('lists only the desk in a transfer’s assignee picker', () => {
    const job = read('../pages/ops/JobPage.tsx');
    expect(job.match(/job\.sourceType !== 'cs_transfer' \|\| p\.desk/g)?.length).toBe(2);
  });
});
