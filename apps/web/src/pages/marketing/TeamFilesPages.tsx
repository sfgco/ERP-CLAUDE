import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { isForbidden } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card, EmptyState, PageHeader, QueryError, Spinner, Table, Td } from '@/shared/ui';
import { TeamFilesPanel } from './TeamFilesPanel';

/**
 * «المؤثرون» [MKT §6.3, §7.1; DECISIONS §25 MKT-r2 (a)]: the Excel files the team keeps on influencers (such as «عملاء قسم
 * التسويق.xlsx»), and — linked, not copied — the collaboration contracts already kept in each project file, each opening
 * its project's «العقود» folder.
 */
export function InfluencersPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('mkt.influencers.title')} subtitle={t('mkt.influencers.subtitle')} />
      <div className="space-y-4">
        <TeamFilesPanel
          kind="influencers"
          title={t('mkt.influencers.files')}
          subtitle={t('mkt.influencers.filesSubtitle')}
        />
        <InfluencerContracts />
      </div>
    </>
  );
}

interface ContractRow {
  _id: string;
  kind: string;
  counterpartyName: string;
  startDate: string;
  endDate: string | null;
  expired: boolean;
  projectId: string;
  projectNumber: string;
  projectNameAr: string;
}
function InfluencerContracts() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({
    queryKey: ['mkt', 'influencer-contracts'],
    queryFn: () => get<{ items: ContractRow[] }>('/marketing/influencer-contracts'),
  });
  if (q.isError && isForbidden(q.error)) return null;
  return (
    <Card title={t('mkt.influencers.contracts')}>
      <p className="mb-3 text-sm text-slate-600">{t('mkt.influencers.contractsSubtitle')}</p>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('mkt.influencers.contractsEmpty')} />
      ) : (
        <Table
          head={[
            t('mkt.contracts.counterparty'),
            t('mkt.contracts.kind'),
            t('mkt.influencers.project'),
            t('mkt.influencers.period'),
            '',
          ]}
        >
          {q.data.items.map((c) => (
            <tr key={c._id} className="border-t border-slate-100">
              <Td className="font-medium">{c.counterpartyName}</Td>
              <Td>{c.kind}</Td>
              <Td>
                {c.projectNameAr}
                <div className="text-xs text-slate-500 tabular">{c.projectNumber}</div>
              </Td>
              <Td className="tabular">
                {formatDate(c.startDate)} — {c.endDate ? formatDate(c.endDate) : t('mkt.projects.open')}
                {c.expired && (
                  <span className="ms-2">
                    <Badge tone="red">{t('mkt.contracts.expired')}</Badge>
                  </span>
                )}
              </Td>
              <Td>
                <Link
                  className="text-sm text-brand-700 hover:underline"
                  to={`/marketing/projects/${c.projectId}?tab=documents&folder=contracts`}
                >
                  {t('mkt.influencers.openContract')}
                </Link>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

/**
 * «حسابات السوشيال ميديا» [MKT §7.1, §15.11; DECISIONS §25 MKT-r2 (b), Q1]: the team's files on the accounts (such as
 * «السوشيال ميديا.xlsx»), uploaded by the whole team. Passwords never go here: the screen says so on the page and on the
 * upload; a login stays where «المنصات والحسابات» in the project says it is kept, or the account is linked by OAuth.
 */
export function SocialAccountsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('mkt.socialAccounts.title')} subtitle={t('mkt.socialAccounts.subtitle')} />
      <TeamFilesPanel
        kind="social_accounts"
        title={t('mkt.socialAccounts.files')}
        subtitle={t('mkt.socialAccounts.filesSubtitle')}
        notice={t('mkt.socialAccounts.noPasswords')}
      />
    </>
  );
}
