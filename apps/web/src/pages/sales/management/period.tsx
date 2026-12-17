import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { salesPeriodMonths } from '@eayni/shared';
import { Input, Select } from '@/shared/ui';
import { currentPeriod } from './_data';

/**
 * The one period choice of the Sales dashboard, «مؤشرات الأداء», «مستندات المبيعات المحققة» and «تقرير أداء القسم»
 * [SAL §13; DECISIONS §42 Q5, Q6 (b)]: the current month, a chosen month, a calendar quarter, a Gregorian year, or
 * «من شهر – إلى شهر». It lives in the page's address, so a link carries the period and the three screens never read two
 * different periods side by side. The server decides what a period contains.
 */
export interface SalesPeriod {
  period?: string;
  from?: string;
  to?: string;
}
export type SalesPeriodChoice = 'current' | 'month' | 'quarter' | 'year' | 'range';
export const SALES_PERIOD_CHOICES: SalesPeriodChoice[] = ['current', 'month', 'quarter', 'year', 'range'];

const QUARTER = /^(\d{4})-Q([1-4])$/;
const YEAR = /^\d{4}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** What the address asks for; anything it does not spell correctly is the current month. */
export function readSalesPeriod(get: (key: string) => string | null): SalesPeriod {
  const from = get('from') ?? '';
  const to = get('to') ?? '';
  if (MONTH.test(from) && MONTH.test(to)) return { from, to };
  const period = get('period') ?? '';
  return MONTH.test(period) || QUARTER.test(period) || YEAR.test(period) ? { period } : {};
}

export function choiceOf(p: SalesPeriod): SalesPeriodChoice {
  if (p.from && p.to) return 'range';
  if (!p.period) return 'current';
  if (QUARTER.test(p.period)) return 'quarter';
  if (YEAR.test(p.period)) return 'year';
  return 'month';
}

const quarterOfMonth = (month: string) => `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5)) / 3)}`;

/** The period a choice starts from, around the month given (the current Riyadh month). */
export function startOfChoice(choice: SalesPeriodChoice, month: string): SalesPeriod {
  switch (choice) {
    case 'month':
      return { period: month };
    case 'quarter':
      return { period: quarterOfMonth(month) };
    case 'year':
      return { period: month.slice(0, 4) };
    case 'range':
      return { from: `${month.slice(0, 4)}-01`, to: month };
    default:
      return {};
  }
}

/** More than one month: the labels say «الفترة» where one month says «الشهر». */
export const isSeveralMonths = (p: SalesPeriod, month = currentPeriod()) =>
  salesPeriodMonths(p, month).months.length > 1;

/** The query of a link or of an API call for the same period. */
export function periodQuery(p: SalesPeriod): Record<string, string> {
  if (p.from && p.to) return { from: p.from, to: p.to };
  return p.period ? { period: p.period } : {};
}

const monthName = (month: string) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));

/** The period in words: «ديسمبر 2026», «الربع الرابع 2026», «2026», «من يناير 2025 إلى مارس 2025». */
export function periodLabel(t: TFunction, p: SalesPeriod, month = currentPeriod()): string {
  if (p.from && p.to)
    return p.from === p.to
      ? monthName(p.from)
      : t('sales.period.rangeLabel', { from: monthName(p.from), to: monthName(p.to) });
  const period = p.period ?? month;
  const quarter = QUARTER.exec(period);
  if (quarter) return `${t(`sales.period.quarters.${quarter[2]}`)} ${quarter[1]}`;
  return YEAR.test(period) ? period : monthName(period);
}

/** The period of the page's address, and a setter that keeps the address's other filters. */
export function useSalesPeriod() {
  const [params, setParams] = useSearchParams();
  const value = useMemo(() => readSalesPeriod((k) => params.get(k)), [params]);
  const set = useCallback(
    (next: SalesPeriod) => {
      const out = new URLSearchParams(params);
      for (const k of ['period', 'from', 'to']) out.delete(k);
      for (const [k, v] of Object.entries(periodQuery(next))) out.set(k, v);
      setParams(out, { replace: true });
    },
    [params, setParams],
  );
  return { value, set };
}

export function SalesPeriodControl({
  value,
  onChange,
  className,
}: {
  value: SalesPeriod;
  onChange: (next: SalesPeriod) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const month = currentPeriod();
  const choice = choiceOf(value);
  const quarter = QUARTER.exec(value.period ?? '');
  const year = quarter
    ? quarter[1]
    : YEAR.test(value.period ?? '')
      ? (value.period as string)
      : month.slice(0, 4);
  return (
    <div className={className ?? 'flex flex-wrap items-end gap-2'}>
      <label className="space-y-1 text-sm text-slate-600">
        <span>{t('sales.period.label')}</span>
        <Select
          value={choice}
          onChange={(e) => onChange(startOfChoice(e.target.value as SalesPeriodChoice, month))}
        >
          {SALES_PERIOD_CHOICES.map((c) => (
            <option key={c} value={c}>
              {t(`sales.period.choices.${c}`)}
            </option>
          ))}
        </Select>
      </label>
      {choice === 'month' && (
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('sales.period.month')}</span>
          <Input
            type="month"
            dir="ltr"
            className="w-40"
            value={value.period ?? month}
            onChange={(e) => e.target.value && onChange({ period: e.target.value })}
          />
        </label>
      )}
      {choice === 'quarter' && (
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('sales.period.quarter')}</span>
          <Select
            value={quarter?.[2] ?? '1'}
            onChange={(e) => onChange({ period: `${year}-Q${e.target.value}` })}
          >
            {['1', '2', '3', '4'].map((n) => (
              <option key={n} value={n}>
                {t(`sales.period.quarters.${n}`)}
              </option>
            ))}
          </Select>
        </label>
      )}
      {(choice === 'quarter' || choice === 'year') && (
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('sales.period.year')}</span>
          <YearInput
            year={year}
            onYear={(y) => onChange({ period: choice === 'quarter' ? `${y}-Q${quarter?.[2] ?? '1'}` : y })}
          />
        </label>
      )}
      {choice === 'range' && (
        <>
          <label className="space-y-1 text-sm text-slate-600">
            <span>{t('sales.period.from')}</span>
            <Input
              type="month"
              dir="ltr"
              className="w-40"
              value={value.from ?? ''}
              // The end never comes before the start: it follows it.
              onChange={(e) =>
                e.target.value &&
                onChange({
                  from: e.target.value,
                  to: value.to && value.to >= e.target.value ? value.to : e.target.value,
                })
              }
            />
          </label>
          <label className="space-y-1 text-sm text-slate-600">
            <span>{t('sales.period.to')}</span>
            <Input
              type="month"
              dir="ltr"
              className="w-40"
              value={value.to ?? ''}
              onChange={(e) =>
                e.target.value &&
                onChange({
                  from: value.from && value.from <= e.target.value ? value.from : e.target.value,
                  to: e.target.value,
                })
              }
            />
          </label>
        </>
      )}
    </div>
  );
}

/** A year typed digit by digit: sent only once it is a whole year, and never while it is half-typed. */
function YearInput({ year, onYear }: { year: string; onYear: (year: string) => void }) {
  const [text, setText] = useState(year);
  useEffect(() => setText(year), [year]);
  return (
    <Input
      type="number"
      dir="ltr"
      inputMode="numeric"
      min={2000}
      max={2100}
      className="w-28"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        if (/^(19|20|21)\d{2}$/.test(e.target.value) && e.target.value !== year) onYear(e.target.value);
      }}
      onBlur={() => setText(year)}
    />
  );
}

/** «مستهدف 2 من 3 أشهر» [DECISIONS §42 Q7]: said when a period's target is the sum of only some of its months. */
export function TargetMonthsMark({
  entered,
  months,
  className,
}: {
  entered?: number;
  months?: number;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!entered || !months || months < 2 || entered >= months) return null;
  return (
    <div className={className ?? 'mt-0.5 text-xs text-amber-700'}>
      {t('sales.period.targetMonths', { entered, months })}
    </div>
  );
}
