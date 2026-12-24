import type { CurrentUser } from '@eayni/shared';

/**
 * Whether the signed-in account has an employee file, as `/auth/me` says it (`hasEmployeeFile`, HR's own lookup — QA
 * HR-5). An API older than this web does not send the field: the account's stored link stands in, so «ملفي» is never
 * hidden from everyone during a deploy.
 */
export function hasEmployeeFile(
  user: Pick<CurrentUser, 'hasEmployeeFile' | 'employeeId'> | null | undefined,
): boolean {
  if (!user) return false;
  return user.hasEmployeeFile ?? !!user.employeeId;
}
