import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { CustomerCodeKind } from '@eayni/shared';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card, EmptyState } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { STATE_TONE, type CodeState } from '../coding/_data';
import { TAP_BLOCK } from './_mobile';

/** One official code of a customer's document, as `GET /sales/customers/:id/documents` returns it (DECISIONS §52 ح). */
export interface CustomerCode {
  code: string;
  kind: CustomerCodeKind;
  typeAr: string;
  classification: string;
  classificationAr: string;
  documentId: string;
  recordNumber: string;
  link: string;
  issuedAt: string;
  state: CodeState;
  stateAr: string;
  amendsCode: string | null;
  amendedBy: string | null;
  cancelledAt: string | null;
  cancelReason: string;
}
/** A customer's document still before its final approval: its own state, and no code until then. */
export interface CustomerCodePending {
  kind: 'quote' | 'contract';
  documentId: string;
  recordNumber: string;
  version: number;
  link: string;
  state: string;
  stateAr: string;
}

/** The note under a code: what replaced it, what it amends, or why it was cancelled — the register's own marks. */
export function codeNote(c: Pick<CustomerCode, 'state' | 'amendsCode' | 'amendedBy' | 'cancelReason'>) {
  if (c.state === 'superseded' && c.amendedBy) return { key: 'codeAmendedBy', code: c.amendedBy } as const;
  if (c.state === 'cancelled' && c.cancelReason)
    return { key: 'codeCancelReason', reason: c.cancelReason } as const;
  if (c.amendsCode) return { key: 'codeAmends', code: c.amendsCode } as const;
  return null;
}

/** The card's printable page (`core/print`, registered by Sales' `print.ts`); its id is the customer's. */
export const CUSTOMER_DOCUMENTS_PRINT = 'sales.customer-documents';

/**
 * «مستندات العميل» on the customer file [POL-ADM-001; DECISIONS §47, §52 ح]: every official code the customer's documents
 * had — the live one, one superseded by «إصدار معدّل», one cancelled with its reason — read from «سجل الترميز», and the
 * documents still before their approval with their own state and «يصدر الرمز عند الاعتماد» in place of a code. The API
 * lists only the documents the caller may see on their own lists, so each row opens its page; `null` means he may see
 * none of them. «تنزيل PDF» in the header prints the same rows for the same reader [DECISIONS §52 ط] — once the card
 * has loaded, an empty one too; not when he may see none of the lists.
 */
export function CustomerCodesCard({
  customerId,
  codes,
  pending = null,
}: {
  customerId: string;
  codes: CustomerCode[] | null;
  pending?: CustomerCodePending[] | null;
}) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const waiting = pending ?? [];
  return (
    <Card
      title={t('sales.customers.docs.codes')}
      actions={codes !== null ? <PdfButton kind={CUSTOMER_DOCUMENTS_PRINT} id={customerId} /> : undefined}
    >
      {codes === null ? (
        <p className="text-sm text-slate-500">{t('sales.customers.docs.noAccess')}</p>
      ) : !codes.length && !waiting.length ? (
        <EmptyState title={t('sales.customers.docs.codesEmpty')} />
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {waiting.map((p) => (
            <li
              key={`${p.kind}-${p.documentId}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <Link to={p.link} className={`min-w-0 hover:underline ${TAP_BLOCK}`}>
                <span className="text-xs text-amber-800">{t('sales.customers.docs.codeAwaiting')}</span>{' '}
                <span className="text-xs text-slate-600">
                  {t(`sales.customers.docs.codeKinds.${p.kind}`)}
                </span>
                <span className="block text-xs text-slate-500">
                  {t('sales.customers.docs.recordNumber')}:{' '}
                  <bdi dir="ltr" className="tabular">
                    {p.recordNumber}
                    {p.version > 1 && ` v${p.version}`}
                  </bdi>
                </span>
              </Link>
              <Badge tone="slate">{p.stateAr}</Badge>
            </li>
          ))}
          {codes.map((c) => {
            const note = codeNote(c);
            return (
              <li key={c.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link to={c.link} className={`min-w-0 hover:underline ${TAP_BLOCK}`}>
                  <bdi dir="ltr" className="tabular whitespace-nowrap font-medium">
                    {c.code}
                  </bdi>{' '}
                  <span className="text-xs text-slate-600">
                    {t(`sales.customers.docs.codeKinds.${c.kind}`)}
                    {c.classificationAr && ` · ${c.classificationAr}`}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {t('sales.customers.docs.recordNumber')}:{' '}
                    <bdi dir="ltr" className="tabular">
                      {c.recordNumber}
                    </bdi>{' '}
                    · {t('sales.customers.docs.issuedOn')} {formatDate(c.issuedAt)}
                  </span>
                  {note && (
                    <span className="block text-xs text-slate-500">
                      {t(`sales.customers.docs.${note.key}`)}{' '}
                      {'code' in note ? (
                        <bdi dir="ltr" className="tabular">
                          {note.code}
                        </bdi>
                      ) : (
                        note.reason
                      )}
                    </span>
                  )}
                </Link>
                <Badge tone={STATE_TONE[c.state]}>{c.stateAr}</Badge>
              </li>
            );
          })}
        </ul>
      )}
      {codes !== null && <p className="mt-2 text-xs text-slate-500">{t('sales.customers.docs.codesHint')}</p>}
    </Card>
  );
}
