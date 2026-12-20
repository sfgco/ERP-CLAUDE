import { useTranslation } from 'react-i18next';
import type { OpsSalesFacts } from '@eayni/shared';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card } from '@/shared/ui';
import type { JobFull } from './_data';
import { Row } from './_ui';

/**
 * OR4 — «بيانات المبيعات» [OPS §2.1; SAL §5, §7.4; DECISIONS §44 Q12–Q14]: the three facts Sales recorded, in fixed
 * places — the visits asked with what is scheduled and done (a delivery is not counted), the contract (its type with its
 * duration and dates, the service, one-off or periodic) and the named materials. Read-only: Operations never types them,
 * and a fact Sales did not record shows «—».
 */
export function JobSalesFacts({ job }: { job: JobFull }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const f = (job.source.extra as { salesFacts?: OpsSalesFacts }).salesFacts;
  if (job.sourceType !== 'sales_request' || !f) return null;
  const c = f.contract;
  const plan = job.visitPlan;
  const contractLine = [
    c.typeAr,
    c.durationMonths ? t('ops.salesFacts.duration', { n: c.durationMonths }) : '',
    c.start ? t('ops.salesFacts.from', { date: formatDate(c.start) }) : '',
    c.end ? t('ops.salesFacts.to', { date: formatDate(c.end) }) : '',
  ]
    .filter(Boolean)
    .join(' — ');
  return (
    <Card title={t('ops.salesFacts.title')}>
      <p className="mb-2 text-xs text-slate-500">{t('ops.salesFacts.hint')}</p>
      <Row label={t('ops.salesFacts.visits')}>
        {f.visitCount === null ? (
          '—'
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <span>{f.visitCount.toLocaleString('ar-SA-u-nu-latn')}</span>
            {plan && (
              <Badge tone={plan.scheduled >= plan.count ? 'green' : 'blue'}>
                {t('ops.contact.plan', { scheduled: plan.scheduled, count: plan.count })} —{' '}
                {t('ops.salesFacts.done', { n: plan.done })}
              </Badge>
            )}
          </span>
        )}
      </Row>
      {f.visitCount !== null && (
        <p className="py-1 text-xs text-slate-500">{t('ops.salesFacts.noDeliver')}</p>
      )}
      <Row label={t('ops.salesFacts.contract')}>{contractLine || '—'}</Row>
      <Row label={t('ops.salesFacts.service')}>
        <span className="flex flex-wrap items-center gap-2">
          <span>{f.serviceAr || '—'}</span>
          <Badge tone={f.periodic ? 'blue' : 'slate'}>
            {f.periodic ? t('ops.salesFacts.periodic') : t('ops.salesFacts.oneOff')}
          </Badge>
        </span>
      </Row>
      {c.number && (
        <Row label={t('ops.salesFacts.contractNo')}>
          <span dir="ltr" className="font-mono">
            {c.number}
          </span>
        </Row>
      )}
      {!!c.items.length && (
        <Row label={t('ops.salesFacts.items')}>
          {c.items
            .map((i) =>
              [
                i.descriptionAr,
                i.quantity !== null
                  ? `${i.quantity.toLocaleString('ar-SA-u-nu-latn')} ${i.unitAr}`.trim()
                  : '',
              ]
                .filter(Boolean)
                .join(' '),
            )
            .join(t('common.listSeparator'))}
        </Row>
      )}
      <Row label={t('ops.salesFacts.materials')}>
        {f.materials.length ? f.materials.join(t('common.listSeparator')) : '—'}
      </Row>
    </Card>
  );
}
