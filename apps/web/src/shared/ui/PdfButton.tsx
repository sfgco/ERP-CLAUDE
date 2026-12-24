import { FileDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { openSignedUrl } from '@/lib/download';
import { Button, cx } from './index';
import { useToast } from './Toast';

/**
 * «تنزيل PDF» — one button for every document that is printed or sent [DECISIONS §52 ط]. The server-side PDF renderer is
 * not configured (§1 item 11), so the button opens the document's printable page in a new tab and the browser saves it
 * as PDF (the page says how, on screen only). The page comes from the API with the record's own access checks; the tab
 * is opened before any wait (iPhone Safari — `openSignedUrl`), and a blocked tab becomes a toast with the link.
 */

/** The printable page of a registered document: `GET /api/v1/print/:kind/:id` (`core/print`). */
export function printPath(kind: string, id: string): string {
  return `/api/v1/print/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`;
}

/**
 * Open printable HTML that has to be fetched first (a POST such as the export builder's «pdf» format): the tab opens
 * now, the HTML is fetched, then shown in it from a local copy.
 */
export function openPrintableHtml(load: () => Promise<Blob>): Promise<unknown> {
  return openSignedUrl(async () => {
    const blob = await load();
    const url = URL.createObjectURL(new Blob([blob], { type: 'text/html' }));
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return url;
  });
}

type Props = {
  /** A registered document: its kind and id. */
  kind?: string;
  id?: string;
  /** Or the document's own printable route, under `/api/v1`. */
  href?: string;
  /** Or HTML to fetch first (a POST). */
  load?: () => Promise<Blob>;
  variant?: 'primary' | 'secondary' | 'ghost';
  className?: string;
  disabled?: boolean;
};

export function PdfButton({ kind, id, href, load, variant = 'secondary', className, disabled }: Props) {
  const { t } = useTranslation();
  const toast = useToast();
  const url = href ?? (kind && id ? printPath(kind, id) : '');
  const onClick = () => {
    const opened = load ? openPrintableHtml(load) : openSignedUrl(() => Promise.resolve(url));
    opened.catch((e: unknown) =>
      toast(e instanceof Error && e.message ? e.message : t('pdfDoc.failed'), 'error'),
    );
  };
  return (
    <Button
      type="button"
      variant={variant}
      className={cx('print:hidden', className)}
      disabled={disabled || (!load && !url)}
      onClick={onClick}
      title={t('pdfDoc.hint')}
    >
      <FileDown className="size-4" aria-hidden />
      {t('pdfDoc.download')}
    </Button>
  );
}
