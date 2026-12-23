import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { KpiComparisonWindow } from '@eayni/shared';
import { Badge, cx } from '@/shared/ui';
import { KpiDelta, LastEntry } from '@/shared/ui/KpiDelta';
import { useCanOpen } from '@/shared/layout/guards';
import { figure, pct, sourceTone, statusTone, type KpiCard } from './_data';

/** Progress bar capped at 100% (the number beside it shows the real ratio). */
export function Progress({ bp, tone = 'bg-brand-600' }: { bp: number | null; tone?: string }) {
  const width = Math.max(0, Math.min(100, (bp ?? 0) / 100));
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" role="presentation">
      <div className={cx('h-full rounded-full', tone)} style={{ width: `${width}%` }} />
    </div>
  );
}

/**
 * One indicator card [MKT §13 «طريقة العرض»]: target and actual in numbers, completion ratio, what is left, the status
 * (محقق / أقل من المستهدف / متجاوز للمستهدف, or قيد التنفيذ while the month is open), the pace against the elapsed
 * days, the source of the figure, and a link to the project, campaign or report behind it.
 */
export function KpiCardView({ card, window }: { card: KpiCard; window?: KpiComparisonWindow | null }) {
  const { t } = useTranslation();
  const canOpen = useCanOpen();
  // QA-c MKT-1 [MKT §13, §14]: the report behind a card is exported by the manager; staff read the card alone.
  const to = card.link && canOpen(card.link) ? card.link : null;
  const body = (
    <div className={cx('flex h-full flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm', to && 'transition hover:border-brand-300')}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">{card.nameAr}</span>
        <span className="shrink-0 whitespace-nowrap">
          <Badge tone={statusTone[card.status]}>{card.statusAr}</Badge>
        </span>
      </div>
      <div className="mt-2 text-2xl font-bold tabular text-slate-900">{figure(card.unit, card.actual)}</div>
      <KpiDelta compare={card.compare} value={card.actual} untilEnd={card.untilEnd} window={window} />
      <LastEntry at={card.enteredAt} />
      <dl className="mt-1 grid grid-cols-2 gap-x-2 text-xs text-slate-500 tabular">
        <dt>{t('mkt.kpi.target')}</dt>
        <dd className="text-end text-slate-700">
          {figure(card.unit, card.target)}
          {card.targetFrom === 'spec' && <span className="ms-1 text-slate-400">{t('mkt.kpi.fromSpec')}</span>}
        </dd>
        {card.achievementBp !== null && (
          <>
            <dt>{t('mkt.kpi.achievement')}</dt>
            <dd className="text-end text-slate-700">{pct(card.achievementBp)}</dd>
          </>
        )}
        {card.remaining !== null && (
          <>
            <dt>{t('mkt.kpi.remaining')}</dt>
            <dd className="text-end text-slate-700">{figure(card.unit, card.remaining)}</dd>
          </>
        )}
      </dl>
      {card.achievementBp !== null && (
        <div className="mt-2">
          <Progress bp={card.achievementBp} tone={card.status === 'below' ? 'bg-red-500' : 'bg-brand-600'} />
        </div>
      )}
      {card.pace && (
        <p className="mt-2 text-xs tabular">
          <span className={card.pace === 'ahead' ? 'text-emerald-700' : 'text-amber-700'}>{t(`mkt.kpi.pace.${card.pace}`)}</span>{' '}
          <span className="text-slate-500">
            ({t('mkt.kpi.expectedNow')}: {figure(card.unit, card.expectedNow)})
          </span>
        </p>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-1 pt-2">
        {card.pendingSlice ? (
          <span className="text-[11px] text-slate-500">{t(`mkt.kpi.pending.${card.pendingSlice}`)}</span>
        ) : (
          card.sources.map((s) => (
            <Badge key={s} tone={sourceTone[s]}>
              {t(`mkt.sources.${s}`)}
            </Badge>
          ))
        )}
      </div>
    </div>
  );
  return to ? (
    <Link to={to} className="block h-full" aria-label={card.nameAr}>
      {body}
    </Link>
  ) : (
    body
  );
}

export function KpiGrid({ cards, window }: { cards: KpiCard[]; window?: KpiComparisonWindow | null }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {cards.map((c) => (
        <KpiCardView key={c.code} card={c} window={window} />
      ))}
    </div>
  );
}
