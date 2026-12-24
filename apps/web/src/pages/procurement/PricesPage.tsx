import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_PLACEMENTS, normalizeArabic, type PrcPriceKind } from '@eayni/shared';
import { get, type Paged } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  PageHeader,
  QueryError,
  Spinner,
  Table,
  Td,
} from '@/shared/ui';
import { Tabs } from '@/shared/ui/Tabs';
import { useToast } from '@/shared/ui/Toast';
import { query, sar } from './_data';
import {
  PRICES_KEY,
  downloadPrices,
  type PrcPriceList,
  type PrcPriceLogRow,
  type PrcPriceReviewRow,
  type PrcPriceRow,
} from './_prices';
import { TAP, TAP_ROW } from './_ui';
import { HistoryDialog, ItemDialog, PriceDialog, ReviewDialog } from './PricesDialogs';
import { PricesImport } from './PricesImport';

/**
 * «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51]: the containers (outdoor and indoor), the delivery rates and the crane
 * rates, each with its notes and its log. Procurement edits; Finance and the executive read; Operations opens the same
 * page on the two service lists and sends «ملاحظة مراجعة». Every figure but the typed price comes from the server.
 */
export function PrcPricesPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState('');
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pricing, setPricing] = useState<PrcPriceRow | null>(null);
  const [editing, setEditing] = useState<PrcPriceRow | null>(null);
  const [history, setHistory] = useState<PrcPriceRow | null>(null);
  // `null` item: a note on the whole list.
  const [reviewing, setReviewing] = useState<{ item: PrcPriceRow | null } | null>(null);
  const list = useQuery({
    queryKey: [...PRICES_KEY, 'list'],
    queryFn: () => get<PrcPriceList>('/procurement/prices'),
  });
  const exporting = useMutation({
    mutationFn: downloadPrices,
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (list.isLoading) return <Spinner />;
  if (list.isError) return <QueryError error={list.error} onRetry={() => list.refetch()} />;
  const d = list.data!;
  const { can, rules } = d;

  const tabs: PrcPriceKind[] = [
    ...(can.containers ? (['container'] as const) : []),
    ...(can.services ? (['delivery', 'crane'] as const) : []),
  ];
  const tab = tabs.find((x) => x === sp.get('tab')) ?? tabs[0]!;
  const canEdit = tab === 'container' ? can.editContainers : can.editServices;
  const all = tab === 'container' ? d.containers : tab === 'delivery' ? d.delivery : d.cranes;
  const words = normalizeArabic(q.trim()).toLowerCase();
  const rows = words
    ? all.filter((x) =>
        normalizeArabic(`${x.label} ${x.internalNumber} ${x.availabilityNote ?? ''}`)
          .toLowerCase()
          .includes(words),
      )
    : all;
  const act: RowActions = {
    canEdit,
    canReview: can.review && tab !== 'container',
    canOpen: can.log && (tab !== 'container' || can.cost),
    price: setPricing,
    edit: setEditing,
    open: setHistory,
    review: (item) => setReviewing({ item }),
  };
  return (
    <>
      <PageHeader
        title={t('prc.prices.title')}
        subtitle={
          canEdit
            ? t('prc.prices.subtitleEditor')
            : can.review
              ? t('prc.prices.subtitleOps')
              : t('prc.prices.subtitleReader')
        }
        actions={
          <>
            {canEdit && <Button onClick={() => setAdding(true)}>{t(`prc.prices.add.${tab}`)}</Button>}
            {can.import && (
              <Button variant="secondary" onClick={() => setImporting(!importing)}>
                {t('prc.prices.import.open')}
              </Button>
            )}
            {can.export && (
              <Button variant="secondary" loading={exporting.isPending} onClick={() => exporting.mutate()}>
                {t('prc.prices.export')}
              </Button>
            )}
            {act.canReview && (
              <Button variant="secondary" onClick={() => setReviewing({ item: null })}>
                {t('prc.prices.review.onList')}
              </Button>
            )}
          </>
        }
      />
      {importing && <PricesImport canSave={can.saveImport} onClose={() => setImporting(false)} />}
      <Tabs
        items={tabs.map((k) => ({ key: k, label: t(`prc.prices.tabs.${k}`) }))}
        value={tab}
        onChange={(k) => (setQ(''), setSp({ tab: k }, { replace: true }))}
        label={t('prc.prices.title')}
      />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Rules tab={tab} rules={rules} canChange={can.rules} cost={can.cost} />
        <Input
          className="sm:max-w-64"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('prc.prices.search')}
          aria-label={t('prc.prices.search')}
        />
      </div>
      <div className="space-y-4">
        {tab === 'container' ? (
          PRC_PLACEMENTS.map((p) => (
            <Card key={p} title={t(`prc.prices.placement.${p}`)}>
              {p === 'indoor' && d.indoorNote && (
                <p className="mb-3 text-sm text-slate-600">{d.indoorNote}</p>
              )}
              <ContainersTable
                rows={rows.filter((x) => x.placement === p)}
                cost={can.cost}
                markup={rules.markupPercent}
                act={act}
              />
            </Card>
          ))
        ) : (
          <Card title={t(`prc.prices.tabs.${tab}`)}>
            <ServicesTable kind={tab} rows={rows} act={act} />
          </Card>
        )}
        {can.viewReviews && tab !== 'container' && <ReviewsCard key={`reviews-${tab}`} kind={tab} />}
        {act.canOpen && (
          <Card title={t('prc.prices.log.title')}>
            <PriceLog key={`log-${tab}`} kind={tab} />
          </Card>
        )}
      </div>
      {adding && (
        <ItemDialog kind={tab} item={null} rules={rules} canStop={false} onClose={() => setAdding(false)} />
      )}
      {editing && (
        <ItemDialog
          kind={editing.kind}
          item={editing}
          rules={rules}
          canStop={editing.kind === 'container' ? can.stopContainers : can.stopServices}
          onClose={() => setEditing(null)}
        />
      )}
      {pricing && <PriceDialog item={pricing} rules={rules} onClose={() => setPricing(null)} />}
      {history && (
        <HistoryDialog item={history} onClose={() => setHistory(null)}>
          <PriceLog itemId={history._id} />
        </HistoryDialog>
      )}
      {reviewing && tab !== 'container' && (
        <ReviewDialog kind={tab} item={reviewing.item} onClose={() => setReviewing(null)} />
      )}
    </>
  );
}

/** How the figures are computed, in one line, with «مؤقت» while the owner has not settled it. */
function Rules({
  tab,
  rules,
  canChange,
  cost,
}: {
  tab: PrcPriceKind;
  rules: PrcPriceList['rules'];
  canChange: boolean;
  cost: boolean;
}) {
  const { t } = useTranslation();
  const provisional = tab === 'container' ? rules.markupProvisional : rules.deliveryProvisional;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
      {tab === 'container'
        ? cost
          ? t('prc.prices.rules.container', { markup: rules.markupPercent, vat: rules.vatPercent })
          : t('prc.prices.rules.containerNoCost', { vat: rules.vatPercent })
        : t(rules.deliveryIncludesVat ? 'prc.prices.rules.serviceWithVat' : 'prc.prices.rules.service', {
            vat: rules.vatPercent,
          })}
      {provisional && <Badge tone="amber">{t('prc.settings.provisional')}</Badge>}
      {canChange && (
        <Link to="/procurement/settings" className={`text-brand-700 hover:underline ${TAP}`}>
          {t('prc.prices.rules.settings')}
        </Link>
      )}
    </p>
  );
}

interface RowActions {
  canEdit: boolean;
  canReview: boolean;
  canOpen: boolean;
  price: (x: PrcPriceRow) => void;
  edit: (x: PrcPriceRow) => void;
  open: (x: PrcPriceRow) => void;
  review: (x: PrcPriceRow) => void;
}
const hasActions = (a: RowActions) => a.canEdit || a.canReview;

/** The item's name: opens its own log for whoever may read it. */
function Name({ row, act, children }: { row: PrcPriceRow; act: RowActions; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {act.canOpen ? (
        <button
          type="button"
          className={`text-start font-medium text-brand-800 hover:underline ${TAP}`}
          title={t('prc.prices.log.ofItem')}
          onClick={() => act.open(row)}
        >
          {children}
        </button>
      ) : (
        <span className="font-medium">{children}</span>
      )}
      {!row.active && <Badge tone="red">{t('prc.prices.stopped')}</Badge>}
    </span>
  );
}
function Scheduled({ row }: { row: PrcPriceRow }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  if (!row.scheduled) return null;
  return (
    <div className="text-xs text-amber-800">
      {t('prc.prices.scheduled', {
        price: sar(row.scheduled.priceHalalas),
        date: formatDate(row.scheduled.validFrom),
      })}
    </div>
  );
}
function Actions({ row, act }: { row: PrcPriceRow; act: RowActions }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap gap-1">
      {act.canEdit && row.active && (
        <Button variant="secondary" onClick={() => act.price(row)}>
          {t('prc.prices.newPrice')}
        </Button>
      )}
      {act.canEdit && (
        <Button variant="secondary" onClick={() => act.edit(row)}>
          {t('actions.edit')}
        </Button>
      )}
      {act.canReview && (
        <Button variant="secondary" onClick={() => act.review(row)}>
          {t('prc.prices.review.add')}
        </Button>
      )}
    </span>
  );
}

function ContainersTable({
  rows,
  cost,
  markup,
  act,
}: {
  rows: PrcPriceRow[];
  cost: boolean;
  markup?: number;
  act: RowActions;
}) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  if (!rows.length) return <EmptyState title={t('prc.prices.empty')} />;
  const head = [
    t('prc.prices.fields.productCode'),
    t('prc.prices.fields.nameAr'),
    ...(cost ? [t('prc.prices.cost')] : []),
    cost ? t('prc.prices.minPriceMarkup', { markup }) : t('prc.prices.minPrice'),
    t('prc.prices.vat'),
    t('prc.prices.total'),
    t('prc.prices.fields.availabilityNote'),
    t('prc.prices.validFrom'),
    t('prc.prices.internalNumber'),
    ...(hasActions(act) ? [t('common.actions')] : []),
  ];
  // A phone card: the container, its lowest price and the price with VAT; the rest under «عرض التفاصيل».
  const first = cost ? 2 : 1;
  return (
    <Table primary={cost ? [1, 2, first + 1, first + 3] : [1, first + 1, first + 3]} head={head}>
      {rows.map((x) => (
        <tr key={x._id} className={x.active ? '' : 'opacity-60'}>
          <Td className="tabular whitespace-nowrap">
            <bdi>{x.productCode || '—'}</bdi>
          </Td>
          <Td>
            <Name row={x} act={act}>
              {x.nameAr}
            </Name>
          </Td>
          {cost && (
            <Td className="tabular">
              {x.costHalalas != null ? (
                sar(x.costHalalas)
              ) : (
                <Badge tone="amber">{t('prc.prices.noPrice')}</Badge>
              )}
              <Scheduled row={x} />
            </Td>
          )}
          <Td className="tabular font-semibold">
            {x.figures ? (
              sar(x.figures.netHalalas)
            ) : cost ? (
              '—'
            ) : (
              <Badge tone="amber">{t('prc.prices.noPrice')}</Badge>
            )}
          </Td>
          <Td className="tabular">{sar(x.figures?.vatHalalas)}</Td>
          <Td className="tabular">{sar(x.figures?.totalHalalas)}</Td>
          <Td>{x.availabilityNote || '—'}</Td>
          <Td className="tabular whitespace-nowrap">{x.validFrom ? formatDate(x.validFrom) : '—'}</Td>
          <Td className="tabular whitespace-nowrap">
            <bdi>{x.internalNumber}</bdi>
          </Td>
          {hasActions(act) && (
            <Td>
              <Actions row={x} act={act} />
            </Td>
          )}
        </tr>
      ))}
    </Table>
  );
}

function ServicesTable({
  kind,
  rows,
  act,
}: {
  kind: 'delivery' | 'crane';
  rows: PrcPriceRow[];
  act: RowActions;
}) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  if (!rows.length) return <EmptyState title={t('prc.prices.empty')} />;
  const places =
    kind === 'delivery' ? (['vehicleType', 'fromPlace', 'toPlace'] as const) : (['city'] as const);
  const head = [
    ...places.map((f) => t(`prc.prices.fields.${f}`)),
    t('prc.prices.netPrice'),
    t('prc.prices.vat'),
    t('prc.prices.total'),
    t('prc.prices.validFrom'),
    t('prc.prices.internalNumber'),
    ...(hasActions(act) ? [t('common.actions')] : []),
  ];
  const n = places.length;
  return (
    <Table primary={[...places.map((_, i) => i), n, n + 2]} head={head}>
      {rows.map((x) => (
        <tr key={x._id} className={x.active ? '' : 'opacity-60'}>
          {places.map((f, i) => (
            <Td key={f}>
              {i === 0 ? (
                <Name row={x} act={act}>
                  {x[f]}
                </Name>
              ) : (
                x[f]
              )}
            </Td>
          ))}
          <Td className="tabular font-semibold">
            {x.figures ? sar(x.figures.netHalalas) : <Badge tone="amber">{t('prc.prices.noPrice')}</Badge>}
            <Scheduled row={x} />
          </Td>
          <Td className="tabular">{sar(x.figures?.vatHalalas)}</Td>
          <Td className="tabular">{sar(x.figures?.totalHalalas)}</Td>
          <Td className="tabular whitespace-nowrap">{x.validFrom ? formatDate(x.validFrom) : '—'}</Td>
          <Td className="tabular whitespace-nowrap">
            <bdi>{x.internalNumber}</bdi>
          </Td>
          {hasActions(act) && (
            <Td>
              <Actions row={x} act={act} />
            </Td>
          )}
        </tr>
      ))}
    </Table>
  );
}

function Pager({
  page,
  total,
  limit,
  onPage,
}: {
  page: number;
  total: number;
  limit: number;
  onPage: (n: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-between text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('common.prev')}
      </Button>
      <span>{t('common.page', { page, pages })}</span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t('common.next')}
      </Button>
    </div>
  );
}

/** «ملاحظات مراجعة التشغيل» on this list, newest first, each with the rate it was written about. */
function ReviewsCard({ kind }: { kind: 'delivery' | 'crane' }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: [...PRICES_KEY, 'reviews', kind, page],
    queryFn: () =>
      get<Paged<PrcPriceReviewRow>>(`/procurement/prices/reviews${query({ kind, page, limit: 5 })}`),
  });
  return (
    <Card title={t('prc.prices.review.title')}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading ? (
        <Spinner />
      ) : !q.data!.items.length ? (
        <p className="text-sm text-slate-500">{t('prc.prices.review.empty')}</p>
      ) : (
        <ul className="space-y-3 text-sm">
          {q.data!.items.map((x) => (
            <li key={x._id} className="border-s-2 border-amber-300 ps-3">
              <div className="font-medium text-slate-800">
                {x.itemLabel || t('prc.prices.review.wholeList')}
                {x.priceHalalas != null && (
                  <span className="ms-2 text-xs font-normal text-slate-500">
                    {t('prc.prices.review.about', { price: sar(x.priceHalalas) })}
                  </span>
                )}
              </div>
              <div className="whitespace-pre-line text-slate-700">{x.note}</div>
              <div className="text-xs text-slate-500">
                {x.byName} — {formatDateTime(x.at)}
              </div>
            </li>
          ))}
        </ul>
      )}
      {q.data && <Pager page={page} total={q.data.total} limit={5} onPage={setPage} />}
    </Card>
  );
}

/** «سجل التغييرات»: every price, edit, stop and setting change of a list or of one item, with who and when. */
function PriceLog({ kind, itemId }: { kind?: PrcPriceKind; itemId?: string }) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const [page, setPage] = useState(1);
  const limit = 10;
  const q = useQuery({
    queryKey: [...PRICES_KEY, 'log', kind ?? '', itemId ?? '', page],
    queryFn: () =>
      get<Paged<PrcPriceLogRow>>(`/procurement/prices/log${query({ kind, itemId, page, limit })}`),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading) return <Spinner />;
  if (!q.data!.items.length) return <p className="text-sm text-slate-500">{t('prc.prices.log.empty')}</p>;
  const settingValue = (v: unknown) =>
    typeof v === 'boolean'
      ? t(v ? 'common.yes' : 'common.no')
      : typeof v === 'number'
        ? `${v}%`
        : String(v ?? '') || '—';
  const text = (x: PrcPriceLogRow) => {
    if (x.log === 'price')
      return x.fromHalalas === null
        ? t('prc.prices.log.firstPrice', { to: sar(x.toHalalas), date: formatDate(x.validFrom) })
        : t('prc.prices.log.price', {
            from: sar(x.fromHalalas),
            to: sar(x.toHalalas),
            date: formatDate(x.validFrom),
          });
    if (x.log === 'setting')
      return t('prc.prices.log.change', {
        field: x.label,
        from: settingValue(x.from),
        to: settingValue(x.to),
      });
    if (x.type !== 'updated') return t(`prc.prices.log.${x.type}`);
    return x.changes
      .map((c) =>
        t('prc.prices.log.change', {
          field: t(`prc.prices.fields.${c.field}`),
          from: c.from || '—',
          to: c.to || '—',
        }),
      )
      .join(t('common.listSeparator'));
  };
  return (
    <>
      <ol className="space-y-3 text-sm">
        {q.data!.items.map((x) => (
          <li key={`${x.log}-${x._id}`} className="border-s-2 border-slate-200 ps-3">
            {!itemId && x.log !== 'setting' && (
              <div className={`flex flex-wrap items-center gap-2 font-medium text-slate-800 ${TAP_ROW}`}>
                {x.label}
                <bdi className="text-xs font-normal text-slate-500">{x.internalNumber}</bdi>
              </div>
            )}
            <div className="text-slate-700">{text(x)}</div>
            {x.note && <div className="text-slate-600">{x.note}</div>}
            <div className="text-xs text-slate-500">
              {x.byName} — {formatDateTime(x.at)}
              {x.source !== 'manual' && ` — ${t(`prc.prices.log.source.${x.source}`)}`}
            </div>
          </li>
        ))}
      </ol>
      <Pager page={page} total={q.data!.total} limit={limit} onPage={setPage} />
    </>
  );
}
