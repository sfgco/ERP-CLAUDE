import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';

/** Whom HR's own reads reach for a manager: a grant wider than his own record. */
export const wide = (scope: string | undefined) => !!scope && scope !== 'own';

export interface LeaveBalancesPage {
  items: {
    employee: { _id: string; employeeNumber: string };
    balances: { leaveType: string; balance: number }[];
  }[];
}

/**
 * The team's annual leave balance, read-only, through HR's own list in the manager's own scope [DECISIONS §43 Q19 (a):
 * «أرصدة الإجازات» leaves his menu for a column in «الفريق» and a line beside a leave request in «طلبات الفريق»]. A
 * person the list does not reach (a direct report in another department) has no balance here and shows «—».
 */
export function useTeamLeaveBalances(enabled: boolean) {
  return useQuery({
    queryKey: ['team', 'leave-balances'],
    queryFn: () => get<LeaveBalancesPage>('/hr/leave/balances?leaveType=annual&limit=500'),
    enabled,
    staleTime: 60_000,
  });
}

/** The annual balance by employee number (unique; the requests list carries it, not the file's id). */
export function annualBalances(data: LeaveBalancesPage | undefined): Map<string, number> {
  return new Map(
    (data?.items ?? []).flatMap((r) => {
      const annual = r.balances.find((b) => b.leaveType === 'annual');
      return annual ? [[r.employee.employeeNumber, annual.balance] as const] : [];
    }),
  );
}
