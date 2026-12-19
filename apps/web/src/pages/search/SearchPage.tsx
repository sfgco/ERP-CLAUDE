import { Link, useLocation, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronLeft } from 'lucide-react';
import { numberResultLink, type NumberSearchResponse } from '@/lib/links';
import { searchNumber } from '@/shared/layout/HeaderSearch';
import { Alert, Badge, Card, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';

/**
 * The chooser of the search by number [DECISIONS §45 Q18; INSIGHTS_PLAN §3.1, §4.2]: one number carried by several
 * records (a Sales request, its Operations file, its Finance file) lists each one the caller may open, the caller's own
 * department first (the server's order). One column, so it reads the same on a phone.
 */
export function SearchPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const raw = (params.get('n') ?? '').trim();
  const location = useLocation();
  const passed = (location.state as { search?: NumberSearchResponse; raw?: string } | null) ?? null;
  const given = passed?.raw === raw ? passed.search : undefined;
  const q = useQuery({
    queryKey: ['records', 'by-number', raw],
    queryFn: () => searchNumber(raw),
    enabled: !!raw && !given,
    initialData: given,
    staleTime: Infinity,
    gcTime: 0,
  });

  const data = q.data;
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title={t('search.title')}
        subtitle={data?.number ? t('search.resultsFor', { number: data.number }) : undefined}
      />
      {!raw ? (
        <Alert>{t('search.needsPrefix')}</Alert>
      ) : q.isError ? (
        <QueryError error={q.error} onRetry={() => void q.refetch()} />
      ) : !data ? (
        <Spinner label={t('search.searching')} />
      ) : data.number === null ? (
        <Alert>{t('search.needsPrefix')}</Alert>
      ) : data.results.length === 0 ? (
        <EmptyState title={t('search.notFound')} />
      ) : (
        <Card>
          {data.results.length > 1 && <p className="mb-3 text-sm text-slate-600">{t('search.choose')}</p>}
          <ul className="divide-y divide-slate-100">
            {data.results.map((r) => {
              const to = numberResultLink(r);
              const body = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium text-slate-900">{r.label}</span>
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      <Badge tone="brand">{t(`search.types.${r.type}`, { defaultValue: '' })}</Badge>
                      {t(`search.departments.${r.departmentCode}`, { defaultValue: '' }) && (
                        <Badge>{t(`search.departments.${r.departmentCode}`)}</Badge>
                      )}
                    </span>
                  </span>
                  {to ? (
                    <ChevronLeft className="size-4 shrink-0 text-slate-400" aria-hidden />
                  ) : (
                    <span className="shrink-0 text-xs text-slate-500">{t('search.noPage')}</span>
                  )}
                </>
              );
              return (
                <li key={`${r.type}:${r.id}`}>
                  {to ? (
                    <Link to={to} className="flex items-center gap-3 rounded-lg px-2 py-3 hover:bg-slate-50">
                      {body}
                    </Link>
                  ) : (
                    <div className="flex items-center gap-3 px-2 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
