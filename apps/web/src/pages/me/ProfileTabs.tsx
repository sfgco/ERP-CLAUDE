import { Fragment, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/lib/auth';
import { cx } from '@/shared/ui';
import { ForbiddenPage } from '@/shared/layout/StatusPages';
import { RequestsListPage } from '../requests/RequestsListPage';
import { TicketsListPage } from '../tickets/TicketsListPage';
import { PageHeader } from '@/shared/ui';
import { MyOffboardingPage } from './OffboardingPage';
import { MyAppraisalsCard } from './PerformancePage';
import { MyTrainingPage } from './TrainingPage';
import { NoEmployeeFile, useHasEmployeeFile } from './employeeFile';

interface SubList {
  key: string;
  /** A key of the `ar` locale. */
  label: string;
  show: boolean;
  element: ReactNode;
}

/**
 * Today's pages side by side inside one profile tab, chosen by `?list=` so each has its own URL; the first one the
 * user may open is the default. EP1 only gathers them (DECISIONS §40); EP3 reshapes the tabs' content.
 */
function SubLists({ label, lists }: { label: string; lists: SubList[] }) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const shown = lists.filter((l) => l.show);
  if (!shown.length) return <ForbiddenPage />;
  const current = shown.find((l) => l.key === params.get('list')) ?? shown[0];
  return (
    <>
      {shown.length > 1 && (
        <nav aria-label={t(label)} className="mb-4 flex flex-wrap gap-2">
          {shown.map((l) => (
            <Link
              key={l.key}
              to={{ search: l === shown[0] ? '' : `?list=${l.key}` }}
              aria-current={l === current ? 'page' : undefined}
              className={cx(
                'inline-flex min-h-10 items-center rounded-full border px-3.5 text-sm font-medium transition max-md:min-h-11',
                l === current
                  ? 'border-brand-700 bg-brand-700 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
              )}
            >
              {t(l.label)}
            </Link>
          ))}
        </nav>
      )}
      <Fragment key={current.key}>{current.element}</Fragment>
    </>
  );
}

/**
 * «طلباتي» [EP §9, §11; HR §3.5, §3.10] (DECISIONS §40 Q10–Q12): my HR requests with «رفع طلب» — my resignation / end of
 * service listed among them, still the `EOS-…` record (§22 note 1) whose own page `/me/offboarding` stays — then the
 * tickets I opened. The end-of-service list stands alone only for a user who cannot raise an HR request. An HR request and
 * a resignation belong to an employee file: without one only the tickets are listed (QA HR-5).
 */
export function MyRequestsTab() {
  const { can } = useAuth();
  const hasFile = useHasEmployeeFile();
  return (
    <SubLists
      label="nav.portal.tabs.requests"
      lists={[
        {
          key: 'requests',
          label: 'nav.portal.lists.hrRequests',
          show: can('hr.requests', 'create') && hasFile,
          element: <RequestsListPage view="mine" />,
        },
        {
          key: 'tickets',
          label: 'nav.myTickets',
          show: can('tickets', 'view'),
          element: <TicketsListPage view="mine" />,
        },
        {
          key: 'offboarding',
          label: 'nav.myOffboarding',
          show: can('hr.offboarding', 'create') && !can('hr.requests', 'create') && hasFile,
          element: <MyOffboardingPage />,
        },
      ]}
    />
  );
}

/**
 * «الأداء والتدريب» [HR §3.7, §3.8] (DECISIONS §40 Q15): my approved appraisals, read-only but for the acknowledgement,
 * then my courses with their certificates. Goals and improvement plans are not cards of their own: the direct manager
 * records goal progress, and a plan shows inside the appraisal that opened it.
 */
export function MyPerformanceTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const hasFile = useHasEmployeeFile();
  const appraisals = can('hr.goals', 'view');
  const training = can('hr.training', 'view');
  if (!appraisals && !training) return <ForbiddenPage />;
  // QA HR-5: appraisals and courses are an employee file's; without one neither card asks for them.
  if (!hasFile) return <NoEmployeeFile title={t('nav.portal.tabs.performance')} />;
  return (
    <>
      <PageHeader title={t('nav.portal.tabs.performance')} subtitle={t('performance.myTabHint')} />
      {appraisals && <MyAppraisalsCard />}
      {training && <MyTrainingPage embedded />}
    </>
  );
}
