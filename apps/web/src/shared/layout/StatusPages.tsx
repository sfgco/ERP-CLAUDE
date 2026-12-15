import { useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { FileQuestion, ShieldX } from 'lucide-react';

/** One page for every "you may not" and "there is no such page" answer (QA ERP-020, ERP-029). */
function StatusPage({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  const { t } = useTranslation();
  return (
    <section className="mx-auto max-w-lg py-12 text-center" aria-labelledby="status-page-title">
      <div className="mx-auto mb-4 grid size-14 place-items-center rounded-full bg-slate-100 text-slate-500">
        {icon}
      </div>
      <h1 id="status-page-title" className="text-xl font-semibold text-slate-900">
        {title}
      </h1>
      <p className="mt-2 text-sm text-slate-600">{body}</p>
      <Link
        to="/"
        className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-800"
      >
        {t('statusPage.home')}
      </Link>
    </section>
  );
}

/**
 * The reader's role does not reach this page. Shown by the route guards (RequirePermission, RequireGate) before the page
 * loads, so every page a role cannot open answers the same way (QA ERP-020); a part of a page the API refuses keeps its
 * inline message, without a retry (QueryError).
 */
export function ForbiddenPage() {
  const { t } = useTranslation();
  return (
    <StatusPage
      icon={<ShieldX className="size-7" aria-hidden />}
      title={t('statusPage.forbiddenTitle')}
      body={t('statusPage.forbiddenBody')}
    />
  );
}

/** No route matches the address (QA ERP-029). */
export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <StatusPage
      icon={<FileQuestion className="size-7" aria-hidden />}
      title={t('statusPage.notFoundTitle')}
      body={t('statusPage.notFoundBody')}
    />
  );
}

/**
 * An address the server answers, not the app (`/api/…`, e.g. the API document): if the client router ever reaches one,
 * load it from the server instead of showing an error (QA ERP-016). Arriving at the same address again within a few
 * seconds means the server sent the app back, so the page stops there and offers the link instead of reloading forever.
 */
export function ServerAddressPage() {
  const loc = useLocation();
  const { t } = useTranslation();
  const href = loc.pathname + loc.search;
  const last = JSON.parse(sessionStorage.getItem(SERVER_ADDRESS_KEY) ?? 'null') as {
    href: string;
    at: number;
  } | null;
  const looped = !!last && last.href === href && Date.now() - last.at < 5000;
  useEffect(() => {
    if (looped) return;
    sessionStorage.setItem(SERVER_ADDRESS_KEY, JSON.stringify({ href, at: Date.now() }));
    window.location.replace(href);
  }, [href, looped]);
  if (!looped) return null;
  return (
    <StatusPage
      icon={<FileQuestion className="size-7" aria-hidden />}
      title={t('statusPage.notFoundTitle')}
      body={t('statusPage.serverAddressBody', { href })}
    />
  );
}

const SERVER_ADDRESS_KEY = 'server-address';
