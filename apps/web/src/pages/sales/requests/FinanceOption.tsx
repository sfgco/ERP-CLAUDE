import { useTranslation } from 'react-i18next';
import { FINANCE_OPTION_TYPES, isOpsStageState } from '@eayni/shared';
import { cx } from '@/shared/ui';
import { TAP_ROW } from '../_mobile';

/** The types whose pass through Finance is the request's option «تحويل للمالية» (FLW-1b, shared list). */
export const hasFinanceOption = (type: string) => (FINANCE_OPTION_TYPES as readonly string[]).includes(type);

export type FinanceOptionMode = 'none' | 'edit' | 'read';
export type FinanceOptionNote = 'managerOnly' | 'financeDecided' | 'afterOperations';

/**
 * What the request's page lets this reader do with «تحويل للمالية» [SAL §5.2, §5.3; DECISIONS §50 FLW-1b] — the API's
 * rule, the page only hides what it refuses: edited while Sales holds the request and before Finance approved it, as
 * the other answers are; once on, only the Sales manager takes it off, and not after Finance acted on it; and once the
 * contract was referred to Operations (its stage, or back from it) it changes no more.
 */
export function financeOptionMode(r: {
  type: string;
  state: string;
  needsFinanceApproval?: boolean;
  canEdit: boolean;
  holder: string;
  finance?: { decision?: string };
  relations: string[];
}): { mode: FinanceOptionMode; note?: FinanceOptionNote } {
  if (!hasFinanceOption(r.type)) return { mode: 'none' };
  if (isOpsStageState(r.state)) return { mode: 'read', note: 'afterOperations' };
  if (!(r.canEdit && r.holder === 'sales' && r.finance?.decision !== 'approved')) return { mode: 'read' };
  if (r.needsFinanceApproval) {
    if (!r.relations.includes('sales_manager')) return { mode: 'read', note: 'managerOnly' };
    if (r.finance?.decision) return { mode: 'read', note: 'financeDecided' };
  }
  return { mode: 'edit' };
}

/**
 * «تحويل للمالية» on the new request's form and on its page (FLW-1b): chosen, the contract reaches Operations only once
 * Finance approved it and «مسار الطلب» shows Finance; not chosen, it goes to Operations directly. A reader who may
 * not change it sees the answer, not the control.
 */
export function FinanceOption({
  checked,
  mode,
  note,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  mode: FinanceOptionMode;
  note?: FinanceOptionNote;
  disabled?: boolean;
  onChange?: (v: boolean) => void;
}) {
  const { t } = useTranslation();
  if (mode === 'none') return null;
  return (
    <div className="space-y-1">
      {mode === 'edit' ? (
        <label className={cx('flex items-center gap-2 text-sm font-medium text-slate-700', TAP_ROW)}>
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            onChange={(e) => onChange?.(e.target.checked)}
          />
          {t('sales.requests.route.needsFinanceApproval')}
        </label>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">{t('sales.requests.route.needsFinanceApproval')}</span>
          <strong>{checked ? t('sales.requests.route.yes') : t('sales.requests.route.no')}</strong>
        </div>
      )}
      <p className="text-xs text-slate-500">
        {note
          ? t(`sales.requests.route.financeOption.${note}`)
          : t(`sales.requests.route.financeOption.${checked ? 'on' : 'off'}`)}
      </p>
    </div>
  );
}
