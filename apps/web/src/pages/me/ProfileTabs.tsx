import { Fragment, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/lib/auth';
import { cx } from '@/shared/ui';
import { ForbiddenPage } from '@/shared/layout/StatusPages';
import { RequestsListPage } from '../requests/RequestsListPage';
import { TicketsListPage } from '../tickets/TicketsListPage';
import { MyOffboardingPage } from './OffboardingPage';
import { MyPerformancePage } from './PerformancePage';
import { MyTrainingPage } from './TrainingPage';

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
                'inline-flex min-h-10 items-center rounded-full border px-3.5 text-sm font-medium transition',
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
 * «طلباتي» [EP §9, §11; HR §3.5, §3.10] (DECISIONS §40 Q10–Q12): my HR requests with «رفع طلب», the tickets I opened
 * and my resignation / end of service — still the `EOS-…` record (§22 note 1), whose own page `/me/offboarding` stays.
 */
export function MyRequestsTab() {
  const { can } = useAuth();
  return (
    <SubLists
      label="nav.portal.tabs.requests"
      lists={[
        {
          key: 'requests',
          label: 'nav.portal.lists.hrRequests',
          show: can('hr.requests', 'create'),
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
          show: can('hr.offboarding', 'create'),
          element: <MyOffboardingPage />,
        },
      ]}
    />
  );
}

/** «الأداء والتدريب» [HR §3.7, §3.8] (DECISIONS §40 Q15): my performance page and my courses with their certificates. */
export function MyPerformanceTab() {
  const { can } = useAuth();
  return (
    <SubLists
      label="nav.portal.tabs.performance"
      lists={[
        {
          key: 'performance',
          label: 'nav.portal.lists.performance',
          show: can('hr.goals', 'view'),
          element: <MyPerformancePage />,
        },
        {
          key: 'training',
          label: 'nav.myTraining',
          show: can('hr.training', 'view'),
          element: <MyTrainingPage />,
        },
      ]}
    />
  );
}
