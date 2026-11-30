import { describe, expect, it } from 'vitest';
import { canSetSharedEventStatus } from './_data';

const grant = (scope: string, actions = ['view', 'create', 'edit']) => [{ resource: 'calendar', actions, scope }];
const ev = { ownerId: 'u-owner', responsibleDepartmentId: 'd-marketing' };

describe('cancel button of a shared event [MKT §9; DECISIONS §25]', () => {
  it('shows for the organizer, a manager of the responsible department and an all-scope user only', () => {
    expect(canSetSharedEventStatus(ev, { id: 'u-owner', departmentId: 'd-sales', permissions: grant('own') })).toBe(true);
    expect(canSetSharedEventStatus(ev, { id: 'u-manager', departmentId: 'd-marketing', permissions: grant('department') })).toBe(true);
    expect(canSetSharedEventStatus(ev, { id: 'u-exec', departmentId: null, permissions: grant('all') })).toBe(true);
  });
  it('stays hidden for other viewers: a member of the responsible department, a manager of a participating department, a read-only user', () => {
    expect(canSetSharedEventStatus(ev, { id: 'u-staff', departmentId: 'd-marketing', permissions: grant('own') })).toBe(false);
    expect(canSetSharedEventStatus(ev, { id: 'u-sales-manager', departmentId: 'd-sales', permissions: grant('department') })).toBe(false);
    expect(canSetSharedEventStatus(ev, { id: 'u-manager', departmentId: 'd-marketing', permissions: grant('department', ['view']) })).toBe(false);
    expect(canSetSharedEventStatus(ev, null)).toBe(false);
  });
});
