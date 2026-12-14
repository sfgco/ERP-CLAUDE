import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandLockup } from './BrandLockup';

/** Login-side layout with the cooperative's logo (DECISIONS §39) [EP §3.1]. The lockup carries the name. */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-brand-50 to-slate-100 px-4 py-8">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <BrandLockup className="mx-auto mb-3 block h-auto w-full max-w-[360px]" />
          <div className="text-sm text-slate-600">{t('app.tagline')}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="mb-4 text-lg font-semibold text-slate-900">{title}</h1>
          {children}
        </div>
      </div>
    </div>
  );
}
