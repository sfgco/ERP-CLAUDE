import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_REVENUE_KINDS } from '@eayni/shared';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Spinner, Table, Td, DateInput, cx, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { qs } from './_data';
import { Money, Row, TAP } from './_ui';

/**
 * «الإيرادات» [FIN §7 أ; DECISIONS §30 Q4, Q7, Q9 — F7, F8]: one register read over the issued invoices and notes (a
 * credit note counts negative) and the receipts that are revenue without an invoice — grants, donations, initiative
 * revenue. The totals are before VAT (Q4); «side» is the dashboard card's line. Nothing is typed here. Finance and the
 * executive read it.
 */
interface RevenueRow {
  key: string;
  kind: (typeof FIN_REVENUE_KINDS)[number];
  kindAr: string;
  link: string;
  number: string;
  externalNumber: string;
  date: string;
  customerNumber: string;
  customerName: string;
  reference: string;
  serviceAr: string;
  subtotalHalalas: number;
  vatHalalas: number;
  totalHalalas: number;
  dueDate: string | null;
  collectedHalalas: number;
  remainingHalalas: number;
  stateAr: string;
  reversed: boolean;
}
interface RevenueList {
  items: RevenueRow[];
  total: number;
  totals: { count: number; invoicedHalalas: number; creditedHalalas: number; otherHalalas: number; netHalalas: number; vatHalalas: number; collectedHalalas: number; remainingHalalas: number };
}

export function FinRevenuePage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [sp, setSp] = useSearchParams();
  const val = (k: string) => sp.get(k) ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (!v) next.delete(k);
    else next.set(k, v);
    setSp(next, { replace: true });
  };
  const side = val('side') === 'invoiced' || val('side') === 'other' ? val('side') : '';
  const params = { kind: val('kind') || undefined, side: side || undefined, from: val('from') || undefined, to: val('to') || undefined, q: val('q') || undefined, limit: 500 };
  const list = useQuery({ queryKey: ['finance', 'revenue', params], queryFn: () => get<RevenueList>(`/finance/revenue${qs(params)}`) });
  return (
    <>
      <PageHeader
        title={t('fin.rev.title')}
        subtitle={t('fin.rev.subtitle')}
        actions={
          <Link to="/finance/receipts/other/new">
            <Button variant="secondary">{t('fin.rct.other.new')}</Button>
          </Link>
        }
      />
      {side && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="blue">{t(`fin.rev.side.${side}`)}</Badge>
          <Button variant="secondary" onClick={() => set('side', '')}>
            {t('fin.rev.side.clear')}
          </Button>
        </div>
      )}
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant={!val('kind') ? 'primary' : 'secondary'} aria-pressed={!val('kind')} onClick={() => set('kind', '')}>
          {t('fin.inv.allKinds')}
        </Button>
        {FIN_REVENUE_KINDS.map((k) => (
          <Button key={k} variant={val('kind') === k ? 'primary' : 'secondary'} aria-pressed={val('kind') === k} onClick={() => set('kind', k)}>
            {t(`fin.rev.kinds.${k}`)}
          </Button>
        ))}
      </div>
      <FilterBar
        className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
        active={activeFilterCount({ q: val('q'), from: val('from'), to: val('to') })}
        onClear={() => {
          const next = new URLSearchParams(sp);
          for (const k of ['q', 'from', 'to']) next.delete(k);
          setSp(next, { replace: true });
        }}
      >
        <Input value={val('q')} onChange={(e) => set('q', e.target.value)} placeholder={t('fin.rev.search')} aria-label={t('actions.search')} />
        <Field label={t('fin.rct.from')}>
          <DateInput value={val('from')} onChange={(e) => set('from', e.target.value)} />
        </Field>
        <Field label={t('fin.rct.to')}>
          <DateInput value={val('to')} onChange={(e) => set('to', e.target.value)} />
        </Field>
      </FilterBar>
      {list.data && (
        <div className="mb-3 grid grid-cols-2 gap-2 text-sm lg:grid-cols-4">
          <Card>
            <Row label={t('fin.rev.totals.invoiced')}>
              <Money halalas={list.data.totals.invoicedHalalas} />
            </Row>
            <Row label={t('fin.rev.totals.credited')}>
              <Money halalas={list.data.totals.creditedHalalas} />
            </Row>
          </Card>
          <Card>
            <Row label={t('fin.rev.totals.other')}>
              <Money halalas={list.data.totals.otherHalalas} />
            </Row>
            <Row label={t('fin.rev.totals.net')}>
              <Money halalas={list.data.totals.netHalalas} strong />
            </Row>
          </Card>
          <Card>
            <Row label={t('fin.rev.totals.vat')}>
              <Money halalas={list.data.totals.vatHalalas} />
            </Row>
          </Card>
          <Card>
            <Row label={t('fin.rev.totals.collected')}>
              <Money halalas={list.data.totals.collectedHalalas} />
            </Row>
            <Row label={t('fin.rev.totals.remaining')}>
              <Money halalas={list.data.totals.remainingHalalas} />
            </Row>
          </Card>
        </div>
      )}
      <Alert kind="info">{t('fin.rev.taxHint')}</Alert>
      <Card>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('fin.rev.empty')} />
        ) : (
          <Table
            primary={[0, 1, 3, 8, 11, 12]}
            head={[
              t('fin.rev.cols.kind'),
              t('fin.rev.cols.number'),
              t('fin.rev.cols.date'),
              t('fin.rev.cols.customer'),
              t('fin.rev.cols.reference'),
              t('fin.rev.cols.service'),
              t('fin.rev.cols.subtotal'),
              t('fin.rev.cols.vat'),
              t('fin.rev.cols.total'),
              t('fin.rev.cols.due'),
              t('fin.rev.cols.collected'),
              t('fin.rev.cols.remaining'),
              t('fin.rev.cols.state'),
            ]}
          >
            {list.data.items.map((r) => (
              <tr key={r.key} className="hover:bg-slate-50">
                <Td className="text-xs">{r.kindAr}</Td>
                <Td className="tabular text-xs">
                  <Link className={cx('text-brand-700 hover:underline', TAP)} to={r.link}>
                    {r.externalNumber || r.number}
                  </Link>
                  {r.externalNumber && <span className="block text-slate-500">{r.number}</span>}
                </Td>
                <Td className="tabular">{formatDate(r.date)}</Td>
                <Td>
                  {r.customerName}
                  {r.customerNumber && <span className="block text-xs text-slate-500">{r.customerNumber}</span>}
                </Td>
                <Td className="text-xs">{r.reference}</Td>
                <Td className="text-xs">{r.serviceAr}</Td>
                <Td>
                  <Money halalas={r.subtotalHalalas} />
                </Td>
                <Td>
                  <Money halalas={r.vatHalalas} />
                </Td>
                <Td>
                  <Money halalas={r.totalHalalas} strong />
                </Td>
                <Td className="tabular">{r.dueDate ? formatDate(r.dueDate) : '—'}</Td>
                <Td>
                  <Money halalas={r.collectedHalalas} />
                </Td>
                <Td>
                  <Money halalas={r.remainingHalalas} />
                </Td>
                <Td>{r.reversed ? <Badge tone="slate">{r.stateAr}</Badge> : r.stateAr}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
