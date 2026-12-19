import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { downloadAttachment } from '@/shared/files/FileUploader';

/**
 * Small previews of photos already on a record (OR10 [DECISIONS §44 N11]): each is drawn from its signed URL and a tap
 * opens it. A file that is not an image shows its number instead. Nothing is uploaded, replaced or removed here.
 */
export function PhotoThumbs({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((id, i) => (
        <Thumb key={id} id={id} n={i + 1} />
      ))}
    </div>
  );
}

function Thumb({ id, n }: { id: string; n: number }) {
  const { t } = useTranslation();
  const [broken, setBroken] = useState(false);
  const q = useQuery({
    queryKey: ['files', 'url', id],
    queryFn: () => get<{ url: string }>(`/files/${id}/url`),
    staleTime: 4 * 60_000,
    retry: false,
  });
  return (
    <button
      type="button"
      onClick={() => downloadAttachment(id)}
      aria-label={t('photos.open', { n })}
      className="flex size-20 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      {q.data && !broken ? (
        <img
          src={q.data.url}
          alt=""
          loading="lazy"
          className="size-full object-cover"
          onError={() => setBroken(true)}
        />
      ) : (
        <span>{t('photos.file', { n })}</span>
      )}
    </button>
  );
}
