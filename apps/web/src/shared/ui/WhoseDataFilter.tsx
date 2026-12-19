import { useTranslation } from 'react-i18next';
import { Select, cx } from '@/shared/ui';

/**
 * One bar for a manager's home: whose data, and «المهام فقط» [DECISIONS §42 Q1, Q2 — provisional, Q3]. Used by the Sales
 * home first; another department's home can adopt it as it is. The server decides what each choice counts and refuses
 * it to a caller whose scope does not reach the department — the bar only offers it.
 */
export type WhoseScope = 'all' | 'manager' | 'team' | 'user';
export const WHOSE_SCOPES: readonly WhoseScope[] = ['all', 'manager', 'team', 'user'];
export interface WhoseData {
  scope: WhoseScope;
  /** Set with `user` only. */
  userId?: string;
  /** «المهام فقط»: the task counts alone. */
  tasksOnly: boolean;
}
export const WHOSE_DEFAULT: WhoseData = { scope: 'all', tasksOnly: false };

/** The last choice, kept in this browser (Q2); any read or write may fail, and the default stands. */
export function readWhoseData(key: string): WhoseData {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<WhoseData> | null;
    if (!raw || !WHOSE_SCOPES.includes(raw.scope as WhoseScope)) return WHOSE_DEFAULT;
    if (raw.scope === 'user' && !raw.userId) return { ...WHOSE_DEFAULT, tasksOnly: !!raw.tasksOnly };
    return {
      scope: raw.scope as WhoseScope,
      userId: raw.scope === 'user' ? raw.userId : undefined,
      tasksOnly: !!raw.tasksOnly,
    };
  } catch {
    return WHOSE_DEFAULT;
  }
}
export function writeWhoseData(key: string, v: WhoseData): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // Private window or blocked storage: the choice lasts for this visit only.
  }
}

export function WhoseDataFilter({
  value,
  onChange,
  people,
}: {
  value: WhoseData;
  onChange: (v: WhoseData) => void;
  /** The people «موظف واحد» offers: the department's employees, from the server. */
  people: { userId: string; fullNameAr: string }[];
}) {
  const { t } = useTranslation();
  const segment = (active: boolean) =>
    cx(
      'min-h-9 rounded-md px-3 text-sm',
      active ? 'bg-brand-700 text-white' : 'text-slate-700 hover:bg-slate-50',
    );
  return (
    <div
      className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2"
      role="group"
      aria-label={t('whoseData.label')}
    >
      <span className="px-1 text-sm text-slate-500">{t('whoseData.label')}</span>
      <div className="inline-flex flex-wrap rounded-lg border border-slate-200 p-1" role="radiogroup">
        {WHOSE_SCOPES.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={value.scope === s}
            className={segment(value.scope === s)}
            onClick={() =>
              onChange({
                ...value,
                scope: s,
                userId: s === 'user' ? (value.userId ?? people[0]?.userId) : undefined,
              })
            }
          >
            {t(`whoseData.scopes.${s}`)}
          </button>
        ))}
      </div>
      {value.scope === 'user' && (
        <Select
          className="w-56"
          aria-label={t('whoseData.employee')}
          value={value.userId ?? ''}
          onChange={(e) => onChange({ ...value, userId: e.target.value || undefined })}
        >
          {!value.userId && <option value="">{t('whoseData.pickEmployee')}</option>}
          {people.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.fullNameAr}
            </option>
          ))}
        </Select>
      )}
      <div className="inline-flex rounded-lg border border-slate-200 p-1 ms-auto" role="radiogroup">
        {([false, true] as const).map((only) => (
          <button
            key={String(only)}
            type="button"
            role="radio"
            aria-checked={value.tasksOnly === only}
            className={segment(value.tasksOnly === only)}
            onClick={() => onChange({ ...value, tasksOnly: only })}
          >
            {t(only ? 'whoseData.tasksOnly' : 'whoseData.everything')}
          </button>
        ))}
      </div>
    </div>
  );
}
