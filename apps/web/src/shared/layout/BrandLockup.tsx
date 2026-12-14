import { useTranslation } from 'react-i18next';

/**
 * The cooperative's horizontal lockup, as the owner gave it on 2026-12-14 (DECISIONS §39) [EP §3.1]. The file is served
 * unchanged from `public/brand/`; its natural size is given so the browser reserves the box before the image loads.
 */
export function BrandLockup({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <img
      src="/brand/eayni-lockup.png"
      alt={t('app.logoAlt')}
      width={764}
      height={104}
      className={className}
    />
  );
}
