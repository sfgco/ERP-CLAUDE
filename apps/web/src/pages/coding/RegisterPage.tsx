import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { useExportResources } from '@/lib/exportResources';
import {
  Alert,
  Badge,
  Button,
  Card,
  DateInput,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Table,
  Td,
  activeFilterCount,
} from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { STATE_TONE, codingKeys, reasonOf, useCodingMeta, type CodeEvent, type CodeRow } from './_data';

const LIMIT = 25;
const FILTERS = ['q', 'type', 'classification', 'departmentId', 'state', 'from', 'to'] as const;

/** A number: left to right, isolated from the Arabic around it, never cut across two lines. */
export function CodeNumber({ value }: { value: string }) {
  return (
    <bdi dir="ltr" className="whitespace-nowrap font-mono">
      {value}
    </bdi>
  );
}

/**
 * A number's way to its document [DECISIONS §52 ز]: the API sends the link only to one who may open the document itself;
 * without it the number stays plain text — the document's own page refuses anyone else anyway.
 */
export function DocumentCell({ code, link }: { code: string; link: string | null }) {
  const { t } = useTranslation();
  if (!link)
    return (
      <span className="inline-flex flex-col text-sm text-slate-500">
        <CodeNumber value={code} />
        <span className="text-xs">{t('coding.register.notOpenable')}</span>
      </span>
    );
  return (
    <Link
      className="inline-flex min-h-11 items-center whitespace-nowrap text-brand-700 hover:underline"
      to={link}
      aria-label={t('coding.register.openCode', { code })}
    >
      {t('coding.register.open')}
    </Link>
  );
}

/** A row's title, or why it is not shown: the caller may not open its document (§52 ز). */
export function TitleCell({ row }: { row: Pick<CodeRow, 'title' | 'restricted'> }) {
  const { t } = useTranslation();
  return row.restricted ? (
    <span className="text-sm text-slate-500">{t('coding.register.restricted')}</span>
  ) : (
    <>{row.title}</>
  );
}

/**
 * «سجل الترميز» [the owner's request for NUM1; POL-ADM-001 control 7; DECISIONS §47, §52 ز]: every number issued at a
 * final approval, with its document's type and classification, issue date, responsible department, state and page;
 * search and export. Every department reads the whole register, read only; a row's title and link come only for one who
 * may open its document (Governance, the executive and a department manager in his department read the titles as
 * before) — the API decides, the page shows its answer.
 */
export function CodingRegisterPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = useCodingMeta();
  const [sp, setSp] = useSearchParams();
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page' && k !== 'open') next.delete('page');
    if (k === 'type') next.delete('classification');
    setSp(next, { replace: true });
  };
  const [text, setText] = useState(sp.get('q') ?? '');
  const [error, setError] = useState('');
  useEffect(() => setError(''), [sp]);
  const page = Number(sp.get('page') ?? 1);
  const params = new URLSearchParams();
  for (const k of FILTERS) if (sp.get(k)) params.set(k, sp.get(k)!);
  params.set('page', String(page));
  params.set('limit', String(LIMIT));
  const enabled = !!meta.data?.register;
  const q = useQuery({
    queryKey: codingKeys.register(params.toString()),
    queryFn: () => get<{ items: CodeRow[]; total: number }>(`/coding/register?${params.toString()}`),
    enabled,
  });
  const resources = useExportResources<{ resource: string; fields: { key: string }[] }>(enabled);
  const types = useMemo(() => {
    const out = new Map<string, string>();
    for (const c of meta.data?.classifications ?? []) if (!out.has(c.type)) out.set(c.type, c.groupAr);
    return [...out];
  }, [meta.data]);
  const classes = (meta.data?.classifications ?? []).filter(
    (c) => !sp.get('type') || c.type === sp.get('type'),
  );
  const download = async (format: 'xlsx' | 'pdf') => {
    const fields =
      resources.data?.items.find((r) => r.resource === 'coding.register')?.fields.map((f) => f.key) ?? [];
    const filters = Object.fromEntries(FILTERS.map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v));
    try {
      const res = await api<Response>('/export', {
        method: 'POST',
        body: { resource: 'coding.register', fields, filters, format, limit: 5000 },
        raw: true,
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(format === 'pdf' ? new Blob([blob], { type: 'text/html' }) : blob);
      if (format === 'pdf') window.open(url, '_blank', 'noopener');
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = 'coding-register.xlsx';
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setError('');
    } catch (e) {
      setError(reasonOf(e));
    }
  };

  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data?.register) return <Alert kind="warning">{t('coding.register.noPlace')}</Alert>;
  const details = meta.data.details;
  const open = sp.get('open');
  const exportable = !!resources.data?.items.some((r) => r.resource === 'coding.register');

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('coding.register.title')}
        subtitle={
          details === 'all'
            ? t('coding.register.subtitle')
            : details
              ? t('coding.register.subtitleDepartment')
              : t('coding.register.subtitleReader')
        }
        actions={
          exportable ? (
            <>
              <Button variant="secondary" onClick={() => void download('xlsx')}>
                {t('coding.register.excel')}
              </Button>
              <Button variant="secondary" onClick={() => void download('pdf')}>
                {t('coding.register.pdf')}
              </Button>
            </>
          ) : undefined
        }
      />
      <Alert kind="info">{t('coding.register.policyNote')}</Alert>
      {error && <Alert kind="error">{error}</Alert>}
      <FilterBar
        as="form"
        className="grid gap-3 sm:grid-cols-3 lg:grid-cols-8"
        active={activeFilterCount(sp, { ignore: ['open'] })}
        onClear={() => {
          setText('');
          setSp(new URLSearchParams(), { replace: true });
        }}
        onSubmit={(e) => {
          e.preventDefault();
          set('q', text.trim());
        }}
      >
        <div className="sm:col-span-3 lg:col-span-2">
          <Field label={t('actions.search')}>
            <Input
              value={text}
              placeholder={details ? t('coding.register.searchHint') : t('coding.register.searchHintCode')}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => set('q', text.trim())}
            />
          </Field>
        </div>
        <Field label={t('coding.register.type')}>
          <Select value={sp.get('type') ?? ''} onChange={(e) => set('type', e.target.value)}>
            <option value="">{t('coding.register.all')}</option>
            {types.map(([type, groupAr]) => (
              <option key={type} value={type}>
                {groupAr} ({type})
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('coding.register.classification')}>
          <Select
            value={sp.get('classification') ?? ''}
            onChange={(e) => set('classification', e.target.value)}
          >
            <option value="">{t('coding.register.all')}</option>
            {classes.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        {meta.data.departments.length > 1 && (
          <Field label={t('coding.register.department')}>
            <Select
              value={sp.get('departmentId') ?? ''}
              onChange={(e) => set('departmentId', e.target.value)}
            >
              <option value="">{t('coding.register.all')}</option>
              {meta.data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('coding.register.state')}>
          <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)}>
            <option value="">{t('coding.register.all')}</option>
            {meta.data.states.map((st) => (
              <option key={st.code} value={st.code}>
                {st.labelAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('coding.register.from')}>
          <DateInput value={sp.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
        </Field>
        <Field label={t('coding.register.to')}>
          <DateInput value={sp.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
        </Field>
      </FilterBar>
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState title={t('coding.register.empty')} hint={t('coding.register.emptyHint')} />
      ) : (
        <Card>
          <Table
            head={[
              t('coding.register.code'),
              t('coding.register.titleCol'),
              t('coding.register.state'),
              t('coding.register.issuedAt'),
              t('coding.register.type'),
              t('coding.register.classification'),
              t('coding.register.department'),
              t('coding.register.document'),
            ]}
            primary={[0, 1, 2, 3]}
          >
            {q.data.items.map((r) => (
              <tr key={r.code}>
                <Td>
                  <button
                    type="button"
                    className="min-h-11 text-brand-700 hover:underline"
                    onClick={() => set('open', r.code)}
                    aria-label={t('coding.register.detailsOf', { code: r.code })}
                  >
                    <CodeNumber value={r.code} />
                  </button>
                </Td>
                <Td className="min-w-48">
                  <TitleCell row={r} />
                </Td>
                <Td>
                  <Badge tone={STATE_TONE[r.state]}>{r.stateAr}</Badge>
                </Td>
                <Td>
                  <bdi className="whitespace-nowrap">{formatDate(r.issuedAt)}</bdi>
                </Td>
                <Td>{r.typeAr}</Td>
                <Td>{r.classificationAr}</Td>
                <Td>{r.departmentNameAr || '—'}</Td>
                <Td>
                  <DocumentCell code={r.code} link={r.link} />
                </Td>
              </tr>
            ))}
          </Table>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
            <span>{t('coding.register.total', { n: q.data.total })}</span>
            <span className="flex gap-2">
              <Button variant="secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
                {t('common.prev')}
              </Button>
              <Button
                variant="secondary"
                disabled={page * LIMIT >= q.data.total}
                onClick={() => set('page', String(page + 1))}
              >
                {t('common.next')}
              </Button>
            </span>
          </div>
        </Card>
      )}
      <CodeDialog code={open} onClose={() => set('open', '')} onOpen={(c) => set('open', c)} />
    </div>
  );
}

/** One number: what was recorded at issue, its state and links, and its history. */
function CodeDialog({
  code,
  onClose,
  onOpen,
}: {
  code: string | null;
  onClose: () => void;
  onOpen: (code: string) => void;
}) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({
    queryKey: codingKeys.code(code ?? ''),
    queryFn: () => get<CodeRow & { events: CodeEvent[] }>(`/coding/register/${encodeURIComponent(code!)}`),
    enabled: !!code,
  });
  const r = q.data;
  const row = (label: string, value: ReactNode) => (
    <div className="grid gap-1 py-2 sm:grid-cols-[10rem_1fr]">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="text-sm text-slate-900">{value}</dd>
    </div>
  );
  const linkTo = (c: string) => (
    <button type="button" className="min-h-11 text-brand-700 hover:underline" onClick={() => onOpen(c)}>
      <CodeNumber value={c} />
    </button>
  );
  return (
    <Dialog open={!!code} onClose={onClose} title={code ? t('coding.register.detailsOf', { code }) : ''}>
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <Alert kind="error">{reasonOf(q.error)}</Alert>
      ) : r ? (
        <div className="space-y-4 pb-4">
          {r.restricted && <Alert kind="info">{t('coding.register.restrictedNote')}</Alert>}
          <dl className="divide-y divide-slate-100">
            {row(t('coding.register.code'), <CodeNumber value={r.code} />)}
            {row(t('coding.register.titleCol'), <TitleCell row={r} />)}
            {row(t('coding.register.state'), <Badge tone={STATE_TONE[r.state]}>{r.stateAr}</Badge>)}
            {row(t('coding.register.type'), `${r.typeAr} (${r.type})`)}
            {row(t('coding.register.classification'), `${r.classificationAr} (${r.classification})`)}
            {row(t('coding.register.issuedAt'), <bdi>{formatDate(r.issuedAt)}</bdi>)}
            {!r.restricted && row(t('coding.register.issuedBy'), r.issuedBy.nameAr || '—')}
            {row(t('coding.register.department'), r.departmentNameAr || '—')}
            {r.incoming &&
              row(t('coding.register.originalNumber'), <bdi dir="auto">{r.incoming.originalNumber}</bdi>)}
            {r.incoming && row(t('coding.register.senderName'), r.incoming.senderName)}
            {r.amendsCode && row(t('coding.register.amends'), linkTo(r.amendsCode))}
            {r.amendsCode &&
              r.amendmentReason &&
              row(t('coding.register.amendmentReason'), r.amendmentReason)}
            {r.amendedBy && row(t('coding.register.amendedBy'), linkTo(r.amendedBy))}
            {r.state === 'cancelled' &&
              !r.restricted &&
              row(t('coding.register.cancelReason'), r.cancelReason)}
            {r.state === 'cancelled' &&
              r.cancelledAt &&
              row(t('coding.register.cancelledAt'), <bdi>{formatDateTime(r.cancelledAt)}</bdi>)}
            {row(t('coding.register.document'), <DocumentCell code={r.code} link={r.link} />)}
          </dl>
          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">{t('coding.register.history')}</h3>
            <ol className="space-y-2">
              {r.events.map((e, i) => (
                <li key={i} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{t(`coding.events.${e.type}`)}</span>
                    <bdi className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(e.at)}</bdi>
                  </div>
                  {e.by?.nameAr && <div className="text-xs text-slate-600">{e.by.nameAr}</div>}
                  {e.reason && <p className="mt-1 text-slate-700">{e.reason}</p>}
                  {e.relatedCode && <div className="mt-1">{linkTo(e.relatedCode)}</div>}
                </li>
              ))}
            </ol>
          </section>
        </div>
      ) : null}
    </Dialog>
  );
}
