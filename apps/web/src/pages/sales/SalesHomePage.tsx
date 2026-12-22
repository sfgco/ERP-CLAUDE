import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  AlarmClock,
  Building2,
  ChevronDown,
  Inbox,
  KanbanSquare,
  ListTodo,
  PhoneCall,
  UserPlus,
} from 'lucide-react';
import { SALES_SERVICE_TYPES } from '@eayni/shared';
import { Badge, Button, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { WhoseDataFilter, readWhoseData, writeWhoseData, type WhoseData } from '@/shared/ui/WhoseDataFilter';
import { NewCustomerDialog } from './NewCustomerDialog';
import { useSalesHome, useSalesTeam } from './_data';
import { TAP } from './_mobile';

const WHOSE_KEY = 'sales.home.whose';

/**
 * الواجهة الرئيسية لقسم المبيعات [SAL §13, §18; DECISIONS §42 Q1–Q3]: the two main buttons «عميل جديد / فرصة بيعية جديدة»
 * and «الخدمات» (the seven services [SAL §5]), then Sales' records only — each card once, its number following the
 * filter, its link carrying the same filter so the list it opens has the same length. The personal cards are the
 * portal's «الصفحة الرئيسية». A representative sees his own records and no filter.
 */
export function SalesHomePage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [whose, setWhoseState] = useState<WhoseData>(() => readWhoseData(WHOSE_KEY));
  const setWhose = (v: WhoseData) => {
    setWhoseState(v);
    writeWhoseData(WHOSE_KEY, v);
  };
  // A representative's first answer says he may not filter; the choice is then never sent.
  const probe = useSalesHome();
  const canFilter = !!probe.data?.canFilter;
  const asked = canFilter && (whose.scope !== 'user' || whose.userId);
  const chosen = useSalesHome(
    asked ? { scope: whose.scope, userId: whose.scope === 'user' ? whose.userId : undefined } : {},
  );
  const home = asked ? chosen : probe;
  const team = useSalesTeam(canFilter);
  const [newOpen, setNewOpen] = useState(false);
  const [servicesOpen, setServicesOpen] = useState(false);
  const data = home.data;
  // The same choice on every list a card opens [DECISIONS §42 R9].
  const scope = data?.scope ?? 'me';
  const uid = data?.userId ?? '';
  const ownerQ =
    scope === 'user'
      ? `ownerUserId=${uid}`
      : scope === 'manager' || scope === 'team'
        ? `ownerGroup=${scope}`
        : '';
  const leadQ =
    scope === 'user'
      ? `assigneeUserId=${uid}`
      : scope === 'manager' || scope === 'team'
        ? `ownerGroup=${scope}`
        : '';
  const taskQ =
    scope === 'user' ? `assigneeId=${uid}` : scope === 'manager' || scope === 'team' ? `group=${scope}` : '';
  const link = (path: string, ...parts: string[]) => {
    const q = parts.filter(Boolean).join('&');
    return q ? `${path}?${q}` : path;
  };
  const card = (
    to: string,
    icon: typeof Inbox,
    label: string,
    value: number | null | undefined,
    tone?: 'red' | 'amber',
    extra?: { to: string; label: string },
  ) => {
    const Icon = icon;
    return (
      <div className="relative rounded-xl border border-slate-200 bg-white p-4 hover:bg-slate-50">
        <Link to={to} className="block">
          <div className="flex items-center justify-between">
            <Icon className="size-5 text-slate-500" aria-hidden />
            {tone && value ? (
              <Badge tone={tone}>{value}</Badge>
            ) : (
              <span className="text-2xl font-bold tabular">{value ?? '—'}</span>
            )}
          </div>
          <div className="mt-2 text-sm text-slate-700">{label}</div>
        </Link>
        {extra && (
          <Link to={extra.to} className={`mt-1 block text-xs text-amber-800 hover:underline ${TAP}`}>
            {extra.label}
          </Link>
        )}
      </div>
    );
  };
  return (
    <>
      <PageHeader
        title={t('sales.home.title')}
        subtitle={t('sales.home.subtitle')}
        actions={
          <>
            <Button onClick={() => setNewOpen(true)}>
              <UserPlus className="size-4" aria-hidden /> {t('sales.newCustomer')}
            </Button>
            <div className="relative">
              <Button
                variant="secondary"
                onClick={() => setServicesOpen((o) => !o)}
                aria-expanded={servicesOpen}
              >
                {t('sales.services.title')} <ChevronDown className="size-4" aria-hidden />
              </Button>
              {servicesOpen && (
                <ul
                  className="absolute end-0 z-20 mt-1 w-72 rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
                  role="menu"
                >
                  {SALES_SERVICE_TYPES.map((s) => (
                    <li key={s}>
                      <button
                        type="button"
                        role="menuitem"
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-start text-sm hover:bg-slate-50"
                        onClick={() => {
                          setServicesOpen(false);
                          nav(`/sales/requests/new/${s}`);
                        }}
                      >
                        <span>{t(`sales.services.${s}`)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        }
      />
      {canFilter && (
        <WhoseDataFilter
          value={whose}
          onChange={setWhose}
          people={(team.data?.items ?? []).map((p) => ({ userId: p.userId, fullNameAr: p.fullNameAr }))}
        />
      )}
      {home.isError ? (
        <QueryError error={home.error} onRetry={() => home.refetch()} />
      ) : home.isLoading || !data ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {!(canFilter && whose.tasksOnly) && (
            <>
              {data.customers !== null &&
                card(link('/sales/customers', ownerQ), Building2, t('sales.home.customers'), data.customers)}
              {data.followUpsDue !== null &&
                card(
                  link('/sales/customers', 'followUpToday=true', ownerQ),
                  PhoneCall,
                  t('sales.home.followUpsDue'),
                  data.followUpsDue,
                  'amber',
                )}
              {card(
                link('/sales/pipeline', 'open=true', ownerQ),
                KanbanSquare,
                t('sales.home.openOpportunities'),
                data.openOpportunities,
              )}
              {card(
                link('/sales/pipeline', 'followUpDue=true', ownerQ),
                KanbanSquare,
                t('sales.home.overdueOpportunities'),
                data.overdueOpportunities,
                'red',
              )}
              {data.leads !== null &&
                card(
                  link('/sales/leads', 'open=true', leadQ),
                  Inbox,
                  t('sales.home.leads'),
                  data.leads,
                  undefined,
                  data.unassignedLeads
                    ? {
                        to: '/sales/leads?open=true&unassigned=true',
                        label: t('sales.home.unassignedOf', { count: data.unassignedLeads }),
                      }
                    : undefined,
                )}
            </>
          )}
          {data.tasks && (
            <>
              {card(link('/sales/tasks', taskQ), ListTodo, t('sales.home.openTasks'), data.tasks.open)}
              {card(
                link('/sales/tasks', 'overdue=true', taskQ),
                AlarmClock,
                t('sales.home.lateTasks'),
                data.tasks.late,
                'red',
              )}
            </>
          )}
        </div>
      )}
      <NewCustomerDialog open={newOpen} onClose={() => setNewOpen(false)} />
    </>
  );
}
