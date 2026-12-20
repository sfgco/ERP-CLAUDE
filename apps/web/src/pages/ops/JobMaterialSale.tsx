import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/lib/preferences';
import { Card } from '@/shared/ui';
import type { JobFull } from './_data';
import { Attachments, Row } from './_ui';

interface MaterialSaleStage {
  materialAr: string;
  loadAt: string | null;
  weightOutKg: number | null;
  deliveryReportAttachmentIds: string[];
}

/**
 * OR11 — «بيع مواد» in Operations [OPS §2.1, §2.2; DECISIONS §44 Q40 (a), Q41 (a)]: the stage on the Sales record — the
 * material, the responsible employee, the scheduled load, the weight that left and the delivery note. The steps are the
 * request's actions above («جدولة التحميل», «تسجيل الوزن الخارج ومحضر التسليم»); the price stays with Sales and Finance.
 */
export function JobMaterialSale({ job }: { job: JobFull }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const s = (job.source.extra as { materialSale?: MaterialSaleStage | null }).materialSale;
  if (!s) return null;
  return (
    <Card title={t('ops.materialSale.title')}>
      <Row label={t('ops.materialSale.material')}>{s.materialAr || '—'}</Row>
      <Row label={t('ops.materialSale.responsible')}>{job.assigneeName || t('ops.job.unassigned')}</Row>
      <Row label={t('ops.materialSale.loadAt')}>{s.loadAt ? formatDateTime(s.loadAt) : '—'}</Row>
      <Row label={t('ops.materialSale.weightOut')}>
        {s.weightOutKg !== null
          ? t('ops.job.kg', { n: s.weightOutKg.toLocaleString('ar-SA-u-nu-latn') })
          : '—'}
      </Row>
      <Row label={t('ops.materialSale.deliveryNote')}>
        {s.deliveryReportAttachmentIds.length ? <Attachments ids={s.deliveryReportAttachmentIds} /> : '—'}
      </Row>
      <p className="mt-2 text-xs text-slate-500">{t('ops.materialSale.hint')}</p>
    </Card>
  );
}
