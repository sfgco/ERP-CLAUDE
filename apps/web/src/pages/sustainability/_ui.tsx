import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Button } from '@/shared/ui';
import type { LogRow } from './_data';

/** Small building blocks shared by the Sustainability screens. */

/**
 * A link or a small button outside running text (a record number, an entity's name, «إزالة»): a 44px touch target on a
 * phone; nothing changes from the `md` width up [CLAUDE.md golden rule 9; DECISIONS §46 M6].
 */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/**
 * A link that holds more than one piece (a record number and its name): the same 44px target, its pieces wrapping with
 * a small gap, since a flex line drops the space between them (M6).
 */
export const TAP_GROUP = `${TAP} max-md:flex-wrap max-md:gap-x-1`;
/**
 * A link cut to one line with an ellipsis (`truncate`), a list's title: a block 44px high on a phone, so the ellipsis
 * still shows (a flex box would drop it) (M6).
 */
export const TAP_LINE = 'max-md:block max-md:py-3';
/** A lone checkbox: its label is a 44px square on a phone (M6). */
export const TAP_BOX = 'max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center';
/** A checkbox with its words on one line: the label is 44px high on a phone (M6). */
export const TAP_ROW = 'max-md:min-h-11';
/**
 * A card that only holds a list page's filters: on a phone it steps aside (no border, no padding), so the «تصفية»
 * button of `FilterBar` stands on the page; from `md` up the card it always was (M6, as M2).
 */
export const FILTER_CARD = 'max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0';

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-slate-100 py-1.5 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-slate-900">{children}</span>
    </div>
  );
}

export function Attachments({ ids, labelKey = 'sus.common.attachment' }: { ids: string[]; labelKey?: string }) {
  const { t } = useTranslation();
  if (!ids.length) return <p className="text-xs text-slate-500">{t('sus.common.noAttachments')}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((a, i) => (
        <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
          {t(labelKey, { n: i + 1 })}
        </Button>
      ))}
    </div>
  );
}

export function LogList({ items }: { items: LogRow[] }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e) => (
        <li key={e._id} className="rounded-lg border border-slate-100 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-800">
              {t(`sus.log.${e.type}`, { defaultValue: e.type })}
              {e.to && e.from && e.from !== e.to && <span className="font-normal text-slate-600">{` — ${e.from} ← ${e.to}`}</span>}
            </span>
            <span className="text-xs text-slate-500 tabular">{formatDateTime(e.at)}</span>
          </div>
          <div className="text-xs text-slate-500">
            {e.byName}
            {e.note && ` — ${e.note}`}
          </div>
        </li>
      ))}
    </ol>
  );
}

export interface Picked {
  attachmentId: string;
  fileName: string;
}
/** Upload several files and keep their names in view. */
export function FilesInput({ files, onChange, label }: { files: Picked[]; onChange: (next: Picked[]) => void; label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <FileUploader label={label} onUploaded={(a) => onChange([...files, a])} />
      {files.map((x) => (
        <div key={x.attachmentId} className="flex items-center justify-between gap-2 text-xs text-slate-600">
          <span className="min-w-0 truncate">{x.fileName}</span>
          <button type="button" className={`shrink-0 text-red-700 hover:underline ${TAP}`} onClick={() => onChange(files.filter((f) => f.attachmentId !== x.attachmentId))}>
            {t('actions.remove')}
          </button>
        </div>
      ))}
    </div>
  );
}
export const useFiles = () => useState<Picked[]>([]);

/** A figure with its label (the home page's and the dashboard's counts). */
export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'red' | 'amber' }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-bold tabular ${tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : ''}`}>{value}</div>
    </div>
  );
}

/**
 * SR3 [SUS §5; DECISIONS §43 Q7 (a)]: the department's menu holds eight entries; what left it is a tab on its page. Every
 * address stays and opens its page on its tab; each tab shows by the grant that showed its entry before.
 */
const SUS_TABS = {
  initiatives: [
    { to: '/sustainability/initiatives', label: 'nav.susInitiatives', resource: 'sustainability.initiatives' },
    { to: '/sustainability/destruction', label: 'nav.susDestruction', resource: 'sustainability.destruction' },
  ],
  reports: [
    // SR5 [DECISIONS §43 Q10]: «التقرير الشهري» joins the tabs of «التقارير ومؤشرات الأداء».
    { to: '/sustainability/monthly-report', label: 'nav.susMonthlyReport', resource: 'sustainability.reports' },
    { to: '/sustainability/dashboard', label: 'nav.susDashboard', resource: 'sustainability.dashboard' },
    { to: '/sustainability/reports', label: 'nav.susReports', resource: 'sustainability.receipts' },
    { to: '/sustainability/annual-report', label: 'nav.susAnnualReport', resource: 'sustainability.reports' },
    { to: '/sustainability/impact', label: 'nav.susImpact', resource: 'sustainability.impact' },
  ],
  outcomes: [
    { to: '/sustainability/revenue', label: 'sus.tabs.revenue', resource: 'sustainability.revenue' },
    { to: '/sustainability/certificates', label: 'nav.susCertificates', resource: 'sustainability.certificates' },
  ],
} as const;
export type SusTabGroup = keyof typeof SUS_TABS;
export const susTabAddresses = (group: SusTabGroup): string[] => SUS_TABS[group].map((x) => x.to);

export function SusTabs({ group }: { group: SusTabGroup }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const here = useLocation().pathname;
  const tabs = SUS_TABS[group].filter((x) => can(x.resource, 'view'));
  if (tabs.length < 2) return null;
  return (
    <nav className="mb-4 flex flex-wrap gap-2" aria-label={t(`sus.tabs.${group}`)}>
      {tabs.map((x) => {
        const on = here === x.to || here.startsWith(`${x.to}/`);
        return (
          <Link
            key={x.to}
            to={x.to}
            aria-current={on ? 'page' : undefined}
            className={`rounded-lg border px-3 py-1.5 text-sm max-md:inline-flex max-md:min-h-11 max-md:items-center ${on ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-brand-300'}`}
          >
            {t(x.label)}
          </Link>
        );
      })}
    </nav>
  );
}
