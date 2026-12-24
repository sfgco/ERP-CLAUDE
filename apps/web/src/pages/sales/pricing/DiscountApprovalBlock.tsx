import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card, Field, QueryError, Textarea } from '@/shared/ui';
import { sar } from '../../hr/_data';
import { TAP } from '../_mobile';
import { quoteTone, type QuoteRow } from './_data';
import { DISCOUNT_STATE_TONE, approverLine, draftsHaveDiscount, type DiscountApproval } from './_discount';

/**
 * «الخصم والاعتماد» [SAL §7.2, §7.3; DECISIONS §52 أ — قرار المالك]: the discount, its reason, its state and who
 * approved it and when — every discount is the executive management's to approve. Internal like the discount: the API
 * serves the summary only to those who see a quote's internal fields, and the customer's document never carries it.
 */
const pct = (bp: number) =>
  `⁦${(bp / 100).toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: 2 })}%⁩`;

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-slate-500">{k}:</dt>
      <dd className="min-w-0 break-words">{v}</dd>
    </div>
  );
}

function DiscountApprovalRows({ approval: a }: { approval: DiscountApproval }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  if (!a.hasDiscount)
    return <p className="text-sm text-slate-600">{t('sales.discountApproval.noDiscount')}</p>;
  const who = approverLine(a);
  const approver =
    who?.kind === 'approved'
      ? t('sales.discountApproval.approvedValue', {
          name: who.name,
          level: t(`sales.discountApproval.levels.${who.level ?? 'executive'}`),
          at: who.at ? formatDateTime(who.at) : '—',
        })
      : who?.kind === 'legacyAuto'
        ? t('sales.discountApproval.legacyAuto')
        : a.state === 'awaiting_executive'
          ? t('sales.discountApproval.states.awaiting_executive')
          : '—';
  return (
    <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
      <Row
        k={t('sales.discountApproval.discount')}
        v={
          <span className="tabular">
            {t('sales.discountApproval.discountValue', {
              pct: pct(a.maxDiscountBp),
              amount: sar(a.discountTotalHalalas),
            })}
          </span>
        }
      />
      <Row k={t('sales.discountApproval.reason')} v={a.reason ?? '—'} />
      <Row
        k={t('sales.discountApproval.state')}
        v={<Badge tone={DISCOUNT_STATE_TONE[a.state]}>{t(`sales.discountApproval.states.${a.state}`)}</Badge>}
      />
      <Row k={t('sales.discountApproval.approvedBy')} v={approver} />
      {a.state === 'awaiting_executive' && a.requestedAt && (
        <Row k={t('sales.discountApproval.requestedAt')} v={formatDateTime(a.requestedAt)} />
      )}
      {a.note && <Row k={t('sales.discountApproval.note')} v={a.note} />}
      {a.refused && (
        <Row
          k={t('sales.discountApproval.refusedTitle')}
          v={t('sales.discountApproval.refused', {
            name: a.refused.byName ?? '—',
            at: formatDateTime(a.refused.at),
            note: a.refused.note ?? '—',
          })}
        />
      )}
    </dl>
  );
}

/** The block on the quote page; nothing for a reader the API keeps the internal fields from. */
export function DiscountApprovalBlock({ approval }: { approval?: DiscountApproval | null }) {
  const { t } = useTranslation();
  if (!approval) return null;
  return (
    <Card title={t('sales.discountApproval.title')} className="mt-3">
      <DiscountApprovalRows approval={approval} />
      <p className="mt-2 text-xs text-slate-500">{t('sales.discountApproval.rule')}</p>
    </Card>
  );
}

/** The same summary on the request page, for each quote the request has — read from the quotes, never copied. */
export function RequestDiscountApprovals({ requestId }: { requestId: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const enabled = can('sales.quotes', 'view');
  const quotes = useQuery({
    queryKey: ['sales', 'quotes', 'discount-approvals', requestId],
    queryFn: () =>
      get<Paged<QuoteRow>>(`/sales/quotes?${new URLSearchParams({ requestId, limit: '50' }).toString()}`),
    enabled,
  });
  if (!enabled) return null;
  if (quotes.isError)
    return (
      <Card title={t('sales.discountApproval.requestTitle')} className="mt-3">
        <QueryError error={quotes.error} onRetry={() => quotes.refetch()} />
      </Card>
    );
  const rows = (quotes.data?.items ?? []).filter((q) => q.discountApproval);
  if (!rows.length) return null;
  return (
    <Card title={t('sales.discountApproval.requestTitle')} className="mt-3">
      <ul className="space-y-3">
        {rows.map((q) => (
          <li key={q._id} className="rounded-lg border border-slate-100 p-2">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <Link to={`/sales/quotes/${q._id}`} className={`text-brand-700 hover:underline ${TAP}`}>
                <bdi>{q.code ?? q.number}</bdi>
                {q.version > 1 ? ` (v${q.version})` : ''}
              </Link>
              <Badge tone={quoteTone[q.state]}>{q.stateAr}</Badge>
            </div>
            <DiscountApprovalRows approval={q.discountApproval!} />
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-500">
        {t('sales.discountApproval.rule')} · {t('sales.discountApproval.requestHint')}
      </p>
    </Card>
  );
}

/**
 * The quote form and the direct sale: the rule in words, and «سبب الخصم» — required — as soon as a line carries a
 * discount. Internal: the approver reads it; the customer never does.
 */
export function DiscountReasonField({
  lines,
  value,
  onChange,
}: {
  lines: readonly { discountPercent: string; itemId?: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-600">{t('sales.discountApproval.rule')}</p>
      {draftsHaveDiscount(lines) && (
        <Field
          label={t('sales.discountApproval.reason')}
          required
          hint={t('sales.discountApproval.reasonHint')}
        >
          <Textarea rows={2} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} />
        </Field>
      )}
    </div>
  );
}
