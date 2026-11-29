import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Alert } from '@/shared/ui';

/**
 * Dashboard drill-downs [HR §5]: a list screen forwards the allow-listed query keys of its URL to the API unchanged
 * (`HR_DRILL_PARAMS` in the shared package), so the rows are exactly the ones the dashboard card counted.
 */
export function drillParams(search: URLSearchParams, keys: readonly string[], skip: readonly string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) {
    const v = search.get(k);
    if (v && !skip.includes(k)) out[k] = v;
  }
  return out;
}

/** «تصفية من لوحة التحكم» with a link that removes it; shown only when the URL carries a drill-down. */
export function DrillNotice({ active, label, clearTo }: { active: boolean; label?: string; clearTo: string }) {
  const { t } = useTranslation();
  if (!active) return null;
  return (
    <Alert kind="info">
      {t('hr.drill.notice')}
      {label ? ` ${label}` : ''}{' '}
      <Link to={clearTo} className="underline">
        {t('hr.drill.clear')}
      </Link>
    </Alert>
  );
}
