import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { get } from '@/lib/api';
import { useDepartments } from '@/lib/lookups';
import { hasEmployeeFile } from '@/lib/employeeFile';
import type { NavContext, NavMetas } from './portalNav';

const META = { staleTime: 60_000 } as const;
const LONG = { staleTime: 5 * 60_000 } as const;

/**
 * What the menu needs to know about the signed-in user (portalNav.ts): grants, roles, own department, team, and the
 * modules' `/meta` answers. The API decides every one of them; the menu only hides what the API forbids. `pending` is
 * true while the team and the waiting requests are still being asked (a section's landing tab depends on them).
 */
export function useNavContext(): NavContext & { pending: boolean } {
  const { user, can } = useAuth();
  const departments = useDepartments();
  const inbox = useQuery({
    queryKey: ['hr-requests', 'inbox', 'count'],
    queryFn: () => get<{ total: number }>('/hr/requests?view=inbox&limit=1', { background: true }),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => get<{ items: unknown[] }>('/hr/team'),
    ...LONG,
  });
  const crm = useQuery({
    queryKey: ['crm', 'meta'],
    queryFn: () => get<NavMetas['crm']>('/crm/meta'),
    ...LONG,
  });
  const salesRequests = useQuery({
    queryKey: ['sales', 'requests', 'meta'],
    queryFn: () => get<NavMetas['salesRequests']>('/sales/requests/meta'),
    ...LONG,
  });
  const finance = useQuery({
    queryKey: ['finance', 'meta'],
    queryFn: () => get<NavMetas['finance']>('/finance/meta'),
    ...META,
  });
  const procurement = useQuery({
    queryKey: ['procurement', 'meta'],
    queryFn: () => get<NavMetas['procurement']>('/procurement/meta'),
    ...META,
  });
  const it = useQuery({ queryKey: ['it', 'meta'], queryFn: () => get<NavMetas['it']>('/it/meta'), ...META });
  const legal = useQuery({
    queryKey: ['legal', 'meta'],
    queryFn: () => get<NavMetas['legal']>('/legal/meta'),
    ...META,
  });
  const governance = useQuery({
    queryKey: ['governance', 'meta'],
    queryFn: () => get<NavMetas['governance']>('/governance/meta'),
    ...META,
  });
  const bd = useQuery({ queryKey: ['bd', 'meta'], queryFn: () => get<NavMetas['bd']>('/bd/meta'), ...META });
  // «الترميز» (DECISIONS §47): the same answer the register page reads.
  const coding = useQuery({
    queryKey: ['coding', 'meta'],
    queryFn: () => get<NavMetas['coding']>('/coding/meta'),
    ...META,
  });
  const sharedCalendar = useQuery({
    queryKey: ['calendar', 'shared', 'meta'],
    queryFn: () => get<NavMetas['sharedCalendar']>('/calendar/shared/meta'),
    enabled: can('calendar', 'view'),
    ...LONG,
  });
  const marketingRequests = useQuery({
    queryKey: ['mkt', 'requests', 'meta'],
    queryFn: () => get<NavMetas['marketingRequests']>('/marketing/requests/meta'),
    ...LONG,
  });
  const csTransfers = useQuery({
    queryKey: ['cs', 'transfers', 'meta'],
    queryFn: () => get<NavMetas['csTransfers']>('/cs/transfers/meta'),
    ...LONG,
  });
  const cs = useQuery({ queryKey: ['cs', 'meta'], queryFn: () => get<NavMetas['cs']>('/cs/meta'), ...LONG });
  const ops = useQuery({
    queryKey: ['ops', 'meta'],
    queryFn: () => get<NavMetas['ops']>('/ops/meta'),
    ...LONG,
  });
  const sustainability = useQuery({
    queryKey: ['sus', 'meta'],
    queryFn: () => get<NavMetas['sustainability']>('/sustainability/meta'),
    ...LONG,
  });

  const departmentCode = useMemo(
    () => departments.data?.items.find((d) => d._id === user?.departmentId)?.code ?? null,
    [departments.data, user?.departmentId],
  );

  return {
    can,
    scope: (resource) => user?.permissions.find((p) => p.resource === resource)?.scope,
    hasRole: (...roles) => !!user?.roles.some((r) => roles.includes(r.role)),
    department: departmentCode,
    // HR's own lookup, the one its «ملفي» endpoints answer by (QA HR-5); the stored link only before the API sends it.
    employee: hasEmployeeFile(user),
    team: !!team.data?.items.length,
    teamInbox: inbox.data?.total ?? 0,
    pending: team.isPending || inbox.isPending,
    meta: {
      crm: crm.data,
      salesRequests: salesRequests.data,
      finance: finance.data,
      procurement: procurement.data,
      it: it.data,
      legal: legal.data,
      governance: governance.data,
      bd: bd.data,
      coding: coding.data,
      sharedCalendar: sharedCalendar.data,
      marketingRequests: marketingRequests.data,
      csTransfers: csTransfers.data,
      cs: cs.data,
      ops: ops.data,
      sustainability: sustainability.data,
    },
  };
}
