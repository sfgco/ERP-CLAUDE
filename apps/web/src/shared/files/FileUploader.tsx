import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Paperclip, Loader2 } from 'lucide-react';
import { ALLOWED_MIME_TYPES, MAX_FILE_BYTES, VIDEO_MIME_TYPES, isVideoMime } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { openSignedUrl } from '@/lib/download';
import i18n from '@/i18n';
import { cx } from '@/shared/ui';

interface Props {
  ownerType?: string;
  ownerId?: string;
  sensitive?: boolean;
  onUploaded: (att: { attachmentId: string; fileName: string }) => void;
  label?: string;
  className?: string;
  /** Marketing material only [MKT §15.6]: also accept video; the server checks who may upload it and the size limit. */
  allowVideo?: boolean;
  /** Field photos [OPS §2.4, §7]: images only, and the phone opens its rear camera directly. */
  camera?: boolean;
  /** Images only, from the gallery or the camera (MKT-r ب: the photos of «حضور مؤتمر أو فعالية»). */
  imagesOnly?: boolean;
  /** Several files in one pick; each is uploaded and reported on its own. */
  multiple?: boolean;
}

/** Browser → storage directly through a presigned URL, then confirm (CLAUDE.md "Files"). */
export async function uploadFile(
  file: File,
  { allowVideo, ...opts }: { ownerType?: string; ownerId?: string; sensitive?: boolean; allowVideo?: boolean } = {},
): Promise<{ attachmentId: string; fileName: string }> {
  const video = !!allowVideo && isVideoMime(file.type);
  if (!video && !(ALLOWED_MIME_TYPES as readonly string[]).includes(file.type))
    throw new Error(i18n.t('files.typeNotAllowed'));
  if (!video && file.size > MAX_FILE_BYTES)
    throw new Error(i18n.t('files.tooLarge', { mb: MAX_FILE_BYTES / 1024 / 1024 }));
  const pre = await post<{
    attachmentId: string;
    upload: { url: string; method: string; headers: Record<string, string> };
  }>('/files/presign', {
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
    ...opts,
  });
  // The presigned URL carries its own authorization; cookies must not be sent to the bucket (review C15).
  const put = await fetch(pre.upload.url, {
    method: pre.upload.method,
    headers: pre.upload.headers,
    body: file,
    credentials: 'omit',
  });
  if (!put.ok) throw new Error(i18n.t('files.uploadFailed'));
  await post(`/files/${pre.attachmentId}/complete`);
  return { attachmentId: pre.attachmentId, fileName: file.name };
}

const IMAGE_MIME_TYPES = ALLOWED_MIME_TYPES.filter((m) => m.startsWith('image/'));

/**
 * The camera on a phone [DECISIONS §46 M1]: every picker here accepts images, so a phone's own chooser already offers
 * the camera beside the gallery and the files — `capture` is left off, which would force the camera and hide the rest.
 * Only `camera` (field photos) forces it. Below the `md` width a second button, «التقاط صورة», opens the rear camera
 * directly, one photo a tap, since a chooser for several files (Android) does not offer the camera.
 */
export function FileUploader({ onUploaded, label, className, camera, imagesOnly, multiple, ...opts }: Props) {
  const { t } = useTranslation();
  const ref = useRef<HTMLInputElement>(null);
  const shot = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [name, setName] = useState<string>();
  const pick = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    setError(undefined);
    try {
      for (const file of files) {
        if (imagesOnly && !file.type.startsWith('image/')) throw new Error(t('files.imagesOnly'));
        const r = await uploadFile(file, opts);
        setName(r.fileName);
        onUploaded(r);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (multiple && ref.current) ref.current.value = '';
      if (shot.current) shot.current.value = '';
    }
  };
  return (
    <div className={cx('space-y-1', className)}>
      {!camera && (
        <>
          <input
            ref={shot}
            type="file"
            className="hidden"
            accept={IMAGE_MIME_TYPES.join(',')}
            capture="environment"
            onChange={(e) => pick(Array.from(e.target.files ?? []))}
          />
          {/* Before the picker: hidden from the `md` width up, it leaves the picker's row exactly as it was. */}
          <button
            type="button"
            onClick={() => shot.current?.click()}
            disabled={busy}
            className="me-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 md:hidden"
          >
            <Camera className="size-4" aria-hidden />
            {t('files.takePhoto')}
          </button>
        </>
      )}
      <input
        ref={ref}
        type="file"
        className="hidden"
        accept={camera || imagesOnly ? IMAGE_MIME_TYPES.join(',') : [...ALLOWED_MIME_TYPES, ...(opts.allowVideo ? VIDEO_MIME_TYPES : [])].join(',')}
        {...(camera ? { capture: 'environment' as const } : {})}
        multiple={multiple}
        onChange={(e) => pick(Array.from(e.target.files ?? []))}
      />
      <button
        type="button"
        onClick={() => ref.current?.click()}
        disabled={busy}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
        {name ?? label ?? t('files.choose')}
      </button>
      {error && <div className="text-xs text-red-600">{error}</div>}
    </div>
  );
}

/** Open a signed download URL for an attachment (tab opened before the await — iPhone Safari, review C19). */
export function downloadAttachment(id: string) {
  return openSignedUrl(() => get<{ url: string }>(`/files/${id}/url`).then((r) => r.url));
}
