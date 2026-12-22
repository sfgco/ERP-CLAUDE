import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { APPROVED_ATTACHMENT_CATEGORIES, type ApprovedAttachmentCategory } from '@eayni/shared';
import { get } from '@/lib/api';
import { Alert, Card, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { useGovMeta } from './_data';
import { TAP, When } from './_ui';
import { useOpenFile } from './AttachmentsPage';

/**
 * One entry of the «الحوكمة» menu [GOV-r ج, the reviewer's note of 2026-12-20; DECISIONS §34]: the names of the files
 * of one category of «المرفقات الإدارية المعتمدة» (BD-r د) that the reader may read, each name opening its current
 * version. The list, the file and the download log are the place's own (`/governance/attachments`): the API decides who
 * reads which file and logs every download; the place's keepers also find the way to manage the category.
 */
interface Row {
  _id: string;
  title: string;
  version: number;
  at: string | null;
}
interface Answer {
  items: Row[];
  total: number;
  keeper: boolean;
  canManage: boolean;
}

export function GovLibraryPage() {
  const { t } = useTranslation();
  const { category = '' } = useParams();
  const known = (APPROVED_ATTACHMENT_CATEGORIES as readonly string[]).includes(category);
  const meta = useGovMeta();
  const list = useQuery({
    queryKey: ['/governance', 'attachments', 'library', category],
    queryFn: () => get<Answer>(`/governance/attachments?category=${category}&limit=100`),
    enabled: known,
  });
  const { open, error } = useOpenFile('/governance');
  if (!known) return <EmptyState title={t('gov.library.unknown')} />;
  const name = t(`approvedAttachments.categories.${category as ApprovedAttachmentCategory}`);
  // Governance and the executive manage the place from Governance's page, Business Development from its own.
  const manage = meta.data?.member || meta.data?.executive ? '/governance/attachments' : '/bd/attachments';
  return (
    <div className="space-y-4">
      <PageHeader
        title={name}
        subtitle={t(list.data?.keeper ? 'gov.library.subtitleKeeper' : 'gov.library.subtitle')}
        actions={
          list.data?.keeper ? (
            <Link
              to={`${manage}?category=${category}`}
              className={`text-sm text-brand-700 hover:underline ${TAP}`}
            >
              {t('gov.library.manage')}
            </Link>
          ) : undefined
        }
      />
      {error && <Alert kind="error">{error}</Alert>}
      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={t('gov.library.empty')} />
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {list.data.items.map((r) => (
              <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <button
                  type="button"
                  className="min-h-11 text-start font-medium text-brand-800 hover:underline"
                  onClick={() => void open(r._id, r.version)}
                >
                  {r.title}
                </button>
                <span className="text-xs text-slate-500">
                  {t('gov.library.version', { n: r.version })} · <When at={r.at} />
                </span>
              </li>
            ))}
          </ul>
          {list.data.total > list.data.items.length && (
            <p className="mt-2 text-sm text-slate-500">
              {t('gov.library.more', { shown: list.data.items.length, total: list.data.total })}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
