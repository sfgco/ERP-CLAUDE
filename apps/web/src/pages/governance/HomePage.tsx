import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { Card, PageHeader, Spinner } from '@/shared/ui';
import type { GovTaskRow, Paged } from './_data';
import { ReaderOnly } from './_ui';

const STATUSES = ['new', 'in_progress', 'late', 'completed'] as const;

/** «الحوكمة والرقابة» home: the tasks by state, each card opening the list behind it [GOV §2 «متابعة المهام»]. */
export function GovHomePage() {
  const { t } = useTranslation();
  return (
    <ReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('gov.home.title')} subtitle={t('gov.home.subtitle')} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STATUSES.map((s) => (
            <Count key={s} status={s} />
          ))}
        </div>
      </div>
    </ReaderOnly>
  );
}
function Count({ status }: { status: (typeof STATUSES)[number] }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['governance', 'tasks', `count-${status}`], queryFn: () => get<Paged<GovTaskRow>>(`/governance/tasks?status=${status}&limit=1`) });
  return (
    <Link to={`/governance/tasks?status=${status}`}>
      <Card>
        <p className="text-sm text-slate-500">{t(`gov.home.status.${status}`)}</p>
        <p className="mt-1 text-2xl font-semibold">{q.isLoading ? <Spinner /> : (q.data?.total ?? 0)}</p>
      </Card>
    </Link>
  );
}
