import { useTranslation } from 'react-i18next';

/**
 * A Sales document's number as the coding policy shows it [POL-ADM-001; DECISIONS §47 «NUM2: المبيعات»]: the official
 * code first once the system issued it, the record's own number under it as the internal reference; before the final
 * approval only the internal reference, marked as such (a draft contract, a quote not yet approved).
 */
export function DocNumber({
  code,
  number,
  pending,
}: {
  code?: string | null;
  number: string;
  /**
   * What to say while there is no code: «مرجع داخلي — مسودة», «بلا رمز رسمي حتى الاعتماد», or nothing (a document
   * approved before the policy was applied keeps no code — DECISIONS §47 NUM2).
   */
  pending: 'draft' | 'quote' | 'none';
}) {
  const { t } = useTranslation();
  if (code)
    return (
      <span className="inline-flex min-w-0 flex-col">
        <span dir="ltr" className="tabular break-all font-medium text-slate-800">
          {code}
        </span>
        <span className="tabular text-xs text-slate-500">{t('sales.coding.internalRef', { number })}</span>
      </span>
    );
  return (
    <span className="inline-flex min-w-0 flex-col">
      <span className="tabular text-xs text-slate-500">{number}</span>
      {pending !== 'none' && (
        <span className="text-xs text-amber-700">
          {t(pending === 'draft' ? 'sales.coding.draftRef' : 'sales.coding.pendingQuote')}
        </span>
      )}
    </span>
  );
}
