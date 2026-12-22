import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * «السابق · اليوم · التالي» of a calendar [EP §13; MKT §9; MKT §11]: the box the calendars drew by hand, the same from
 * the `md` width up; on a phone each button is a 44px target (DECISIONS §46 M3). `onMove(-1 | 0 | 1)`: 0 is today.
 */
export function PeriodNav({ onMove }: { onMove: (step: -1 | 0 | 1) => void }) {
  const { t } = useTranslation();
  const arrow =
    'rounded-md p-2 hover:bg-slate-100 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center';
  return (
    <div
      role="group"
      aria-label={t('calendar.periodNav')}
      className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5"
    >
      <button type="button" className={arrow} onClick={() => onMove(-1)} aria-label={t('common.prev')}>
        <ChevronRight className="size-4" />
      </button>
      <button type="button" className="px-2 text-sm max-md:min-h-11 max-md:px-3" onClick={() => onMove(0)}>
        {t('calendar.today')}
      </button>
      <button type="button" className={arrow} onClick={() => onMove(1)} aria-label={t('common.next')}>
        <ChevronLeft className="size-4" />
      </button>
    </div>
  );
}
