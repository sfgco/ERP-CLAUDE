import { useTranslation } from 'react-i18next';
import { useAuth } from '@/lib/auth';
import { hasEmployeeFile } from '@/lib/employeeFile';
import { Alert, PageHeader } from '@/shared/ui';

/**
 * The signed-in account has an employee file, as `/auth/me` says it — HR's own lookup, the one the «ملفي» endpoints answer
 * 404 «لا يوجد ملف موظف» by (QA HR-5, owner 2026-12-24; DECISIONS §40 Q29). Without one, «ملفي»'s pages and cards ask
 * the file's endpoints nothing; the API still refuses a direct call (golden rule 1).
 */
export function useHasEmployeeFile(): boolean {
  return hasEmployeeFile(useAuth().user);
}

/** A «ملفي» page opened by an account with no employee file (the system admin): one line, and no request behind it. */
export function NoEmployeeFile({ title }: { title?: string }) {
  const { t } = useTranslation();
  return (
    <>
      {title && <PageHeader title={title} />}
      <Alert kind="info">{t('profile.noFile')}</Alert>
    </>
  );
}
