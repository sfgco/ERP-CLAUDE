import { useEffect, useRef, useState, useSyncExternalStore, type FocusEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Megaphone, X } from 'lucide-react';
import type { NewsNotice, NewsNoticesPoll } from '@eayni/shared';
import { api } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Button, Dialog, FormActions } from '@/shared/ui';
import { createNewsNotices, type NewsNoticesState, type NewsSeenBody } from './newsNotices';

/** The server's seen mark; the top notice's is automatic, so it does not count as the user's activity (review C14). */
const markSeen = (body: NewsSeenBody) =>
  api('/news/seen', { method: 'POST', body, background: 'ids' in body });

/**
 * DECISIONS §52 ب: the news the employee has not seen, from the `news` part of the shell's periodic notifications
 * request — the list when he enters the site, the notice at the top of the page while he is inside (newsNotices.ts).
 */
export function NewsNotices({ poll }: { poll: NewsNoticesPoll | undefined }) {
  const [store] = useState(() => createNewsNotices(markSeen));
  useEffect(() => store.receive(poll), [poll, store]);
  useEffect(() => () => store.dispose(), [store]);
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return (
    <NewsNoticesView
      state={state}
      onCloseList={store.closeList}
      onCloseToast={store.closeToast}
      onPauseToast={store.pauseToast}
      onResumeToast={store.resumeToast}
    />
  );
}

/** What the store's state draws: the top notice (its live region always there) and the first-entry list. */
export function NewsNoticesView({
  state,
  onCloseList,
  onCloseToast,
  onPauseToast,
  onResumeToast,
}: {
  state: NewsNoticesState;
  onCloseList: () => void;
  onCloseToast: () => void;
  onPauseToast?: () => void;
  onResumeToast?: () => void;
}) {
  return (
    <>
      <NewsToast
        items={state.toast?.items ?? []}
        onClose={onCloseToast}
        onPause={onPauseToast}
        onResume={onResumeToast}
      />
      {state.list && (
        <UnseenNewsDialog items={state.list.items} total={state.list.total} onClose={onCloseList} />
      )}
    </>
  );
}

/**
 * The notice at the top of the page for an item published while he is inside: RTL, 375px wide on a phone, below the
 * phone's safe area, a polite live region (always in the page, so a reader announces what enters it), closable — its
 * button or Escape (unless a dialog holds Escape) — a link to the item. Its time stops while the pointer or the
 * focus is on it (WCAG 2.2.1) and runs on when both have left.
 */
export function NewsToast({
  items,
  onClose,
  onPause,
  onResume,
}: {
  items: NewsNotice[];
  onClose: () => void;
  onPause?: () => void;
  onResume?: () => void;
}) {
  const { t } = useTranslation();
  const [first] = items;
  const shown = !!first;
  const hold = useRef({ pointer: false, focus: false });
  const sync = () => (hold.current.pointer || hold.current.focus ? onPause?.() : onResume?.());
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    hold.current.focus = false;
    sync();
  };
  useEffect(() => {
    if (!shown) return;
    hold.current = { pointer: false, focus: false };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shown, onClose]);
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[max(0.5rem,env(safe-area-inset-top))] z-[70] flex justify-center px-3"
    >
      {first && (
        <div
          className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border border-brand-100 bg-white p-3 shadow-lg"
          onMouseEnter={() => {
            hold.current.pointer = true;
            sync();
          }}
          onMouseLeave={() => {
            hold.current.pointer = false;
            sync();
          }}
          onFocus={() => {
            hold.current.focus = true;
            sync();
          }}
          onBlur={onBlur}
        >
          <Megaphone className="mt-1 size-5 shrink-0 text-brand-700" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-brand-700">
              {first.kind === 'circular' ? t('news.notice.toastCircular') : t('news.notice.toastTitle')}
            </div>
            <Link
              to={`/news/${first._id}`}
              onClick={onClose}
              className="block break-words text-sm font-semibold text-slate-900 hover:underline max-md:flex max-md:min-h-11 max-md:items-center"
            >
              {first.title}
            </Link>
            {first.departmentName && <div className="text-xs text-slate-500">{first.departmentName}</div>}
            {items.length > 1 && (
              <Link
                to="/news"
                onClick={onClose}
                className="text-xs text-brand-700 underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
              >
                {t('news.notice.toastMore', { count: items.length - 1 })}
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('news.notice.close')}
            className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}

/** The first-entry list: the items he has not seen, each a link; closing it marks them seen. */
export function UnseenNewsDialog({
  items,
  total,
  onClose,
}: {
  items: NewsNotice[];
  total: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  return (
    <Dialog open onClose={onClose} title={t('news.notice.listTitle')}>
      <p className="text-sm text-slate-600">{t('news.notice.listIntro', { count: total })}</p>
      <ul className="mt-3 divide-y divide-slate-100">
        {items.map((n) => (
          <li key={n._id} className="py-2">
            <Link
              to={`/news/${n._id}`}
              onClick={onClose}
              className="block break-words font-medium text-brand-800 hover:underline max-md:flex max-md:min-h-11 max-md:items-center"
            >
              {n.title}
            </Link>
            <div className="text-xs text-slate-500">
              {n.kind === 'circular' ? t('news.kinds.circular') : t('news.kinds.news')}
              {n.departmentName && ` · ${n.departmentName}`}
              {n.publishFrom && ` · ${formatDate(n.publishFrom, { dateStyle: 'medium' })}`}
            </div>
          </li>
        ))}
      </ul>
      {total > items.length && (
        <Link
          to="/news"
          onClick={onClose}
          className="mt-2 inline-flex text-sm text-brand-700 underline underline-offset-2 max-md:min-h-11 max-md:items-center"
        >
          {t('news.notice.more', { count: total - items.length })}
        </Link>
      )}
      <FormActions>
        <Button type="button" onClick={onClose}>
          {t('news.notice.done')}
        </Button>
      </FormActions>
    </Dialog>
  );
}
