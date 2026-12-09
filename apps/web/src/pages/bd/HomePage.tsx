import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Badge, Card, PageHeader } from '@/shared/ui';
import { useBdMeta, type BdTile } from './_data';
import { BdReaderOnly } from './_ui';

/**
 * «تطوير الأعمال» — the menu of [BD §1.7], drawn as the PDF draws it: twelve tiles with a title and a caption, in its order.
 * A tile whose screen is not built yet is shown and marked; «الشؤون القانونية» opens Legal's own sender screens (answer b).
 */
export function BdTiles({ tiles }: { tiles: BdTile[] }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tiles.map((tile) => {
        const body = (
          <>
            <p className="text-lg font-semibold text-slate-900">{tile.titleAr}</p>
            <p className="mt-1 text-sm text-slate-500">{tile.captionAr}</p>
            {!tile.ready && (
              <span className="mt-2 inline-block">
                <Badge tone="slate">{t('bd.home.notReady')}</Badge>
              </span>
            )}
          </>
        );
        return tile.ready ? (
          <Link key={tile.key} to={tile.to} className="block rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm transition hover:border-brand-400 hover:shadow">
            {body}
          </Link>
        ) : (
          <div key={tile.key} className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center">
            {body}
          </div>
        );
      })}
    </div>
  );
}

export function BdHomePage() {
  const { t } = useTranslation();
  const meta = useBdMeta();
  return (
    <BdReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('bd.home.title')} subtitle={t('bd.home.subtitle')} />
        <Card title={t('bd.home.menu')}>
          <BdTiles tiles={meta.data?.tiles ?? []} />
        </Card>
      </div>
    </BdReaderOnly>
  );
}
