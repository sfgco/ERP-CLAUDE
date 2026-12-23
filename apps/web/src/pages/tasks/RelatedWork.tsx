import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card } from '@/shared/ui';

interface WorkItem {
  id: string;
  source: string;
  number: string;
  titleAr: string;
  kindAr: string;
  dueAt: string | null;
  stateAr: string;
  link: string;
  late: boolean;
}

/**
 * «مهامي» [EP §10]: work other modules keep as their own records and assign to me (Operations visits — OPS §2.4), read
 * from them without a task row (DECISIONS §28 plan §11 item 5). Hidden when there is none.
 */
export function RelatedWork() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({
    queryKey: ['tasks', 'related'],
    queryFn: () => get<{ items: WorkItem[] }>('/tasks/related'),
    staleTime: 60_000,
  });
  if (!q.data?.items.length) return null;
  return (
    <Card title={t('tasks.related')} className="mb-4">
      <ul className="divide-y divide-slate-100">
        {q.data.items.map((w) => (
          <li
            key={`${w.source}-${w.id}`}
            className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
          >
            <Link to={w.link} className="min-w-0 text-brand-700 hover:underline max-md:py-3">
              <span className="font-mono" dir="ltr">
                {w.number}
              </span>{' '}
              — {w.kindAr} — {w.titleAr}
            </Link>
            <span className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {w.dueAt && formatDateTime(w.dueAt)}
              <Badge tone={w.late ? 'red' : 'slate'}>{w.stateAr}</Badge>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
