import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { StaleAnswer, StaleRow } from '@eayni/shared';
import { get } from '@/lib/api';
import { Button, Card, EmptyState, Table, Td } from '@/shared/ui';

/**
 * «الطلبات الواقفة» [DECISIONS §45 Q6–Q9, Q26–Q28; INSIGHTS_PLAN §3.5]: records in a state that has not changed for X
 * business days. While the owner has not given X the API answers `enabled: false` and the card is not drawn at all.
 * Each caller reads within his own lists; the card counts what the department holds now, and says how many of its own
 * records wait elsewhere («عند <القسم>»).
 */
const nf = new Intl.NumberFormat('ar-SA-u-nu-latn');

export const stalePath = (department?: string, page = 1) => {
  const p = new URLSearchParams();
  if (department) p.set('department', department);
  if (page > 1) p.set('page', String(page));
  const s = p.toString();
  return `/insights/stale${s ? `?${s}` : ''}`;
};

export function useStale(department?: string, page = 1) {
  return useQuery({
    queryKey: ['insights', 'stale', department ?? '', page],
    queryFn: () => get<StaleAnswer>(stalePath(department, page), { cache: 'no-store' }),
  });
}

/** The dashboard card: hidden while X is empty or the list cannot be read. */
export function StaleCard({ department }: { department: string }) {
  const { t } = useTranslation();
  const q = useStale(department);
  if (!q.data?.enabled) return null;
  const d = q.data;
  return (
    <Link
      to={stalePath(department)}
      className="mb-4 block rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 sm:max-w-xs"
    >
      <Card className={d.count ? 'border-amber-300 bg-amber-50' : ''}>
        <p className="text-sm text-slate-600">{t('stale.card')}</p>
        <p className="mt-1 text-2xl font-semibold">
          <bdi>{nf.format(d.count)}</bdi>
        </p>
        <p className="mt-1 text-xs text-slate-500">
          {t('stale.rule', { n: nf.format(d.businessDays ?? 0) })}
        </p>
        {d.elsewhere > 0 && (
          <p className="mt-1 text-xs text-slate-600">{t('stale.elsewhere', { n: nf.format(d.elsewhere) })}</p>
        )}
      </Card>
    </Link>
  );
}

/** The list: a table on a desktop, one card per record on a phone (number, state, days, the person). */
export function StaleList({
  answer,
  department,
  onPage,
  showHolder,
}: {
  answer: StaleAnswer;
  department?: string;
  onPage: (page: number) => void;
  showHolder?: boolean;
}) {
  const { t } = useTranslation();
  if (!answer.items.length) return <EmptyState title={t('stale.empty')} />;
  const days = (r: StaleRow) => t('stale.days', { n: nf.format(r.businessDays) });
  const where = (r: StaleRow) =>
    department && r.holder !== department ? t('stale.at', { dept: r.holderAr }) : null;
  const total = answer.count + answer.elsewhere;
  const pages = Math.max(1, Math.ceil(total / answer.limit));
  return (
    <div className="space-y-3">
      <div className="hidden md:block">
        <Table
          head={[
            t('stale.cols.number'),
            t('stale.cols.type'),
            t('stale.cols.state'),
            t('stale.cols.days'),
            t('stale.cols.responsible'),
            ...(showHolder ? [t('stale.cols.department')] : []),
          ]}
        >
          {answer.items.map((r) => (
            <tr key={`${r.source}-${r.id}`}>
              <Td>
                <Link to={r.link} className="font-medium text-brand-700 hover:underline">
                  <bdi>{r.number}</bdi>
                </Link>
              </Td>
              <Td>{r.typeAr}</Td>
              <Td>
                {r.stateAr}
                {where(r) && <span className="ms-2 text-xs text-amber-700">{where(r)}</span>}
              </Td>
              <Td>{days(r)}</Td>
              <Td>{r.responsibleAr}</Td>
              {showHolder && <Td>{r.holderAr}</Td>}
            </tr>
          ))}
        </Table>
      </div>
      <ul className="space-y-2 md:hidden">
        {answer.items.map((r) => (
          <li key={`${r.source}-${r.id}`} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <Link to={r.link} className="font-medium text-brand-700 hover:underline">
                <bdi>{r.number}</bdi>
              </Link>
              <span className="text-xs text-slate-600">{days(r)}</span>
            </div>
            <p className="mt-1 text-slate-700">
              {r.stateAr}
              {where(r) && <span className="ms-2 text-xs text-amber-700">{where(r)}</span>}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {r.responsibleAr}
              {showHolder ? ` · ${r.holderAr}` : ''}
            </p>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" disabled={answer.page <= 1} onClick={() => onPage(answer.page - 1)}>
            {t('stale.prev')}
          </Button>
          <span className="text-sm text-slate-600">
            {t('stale.pageOf', { page: nf.format(answer.page), pages: nf.format(pages) })}
          </span>
          <Button variant="secondary" disabled={answer.page >= pages} onClick={() => onPage(answer.page + 1)}>
            {t('stale.next')}
          </Button>
        </div>
      )}
    </div>
  );
}
