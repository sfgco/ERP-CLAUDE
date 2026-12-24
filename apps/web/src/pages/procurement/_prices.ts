import type { PrcImportChange, PrcPlacement, PrcPriceFigures, PrcPriceKind } from '@eayni/shared';
import { api } from '@/lib/api';

/** What `/procurement/prices` answers [DECISIONS §51]; the server leaves out what the reader may not see. */
export interface PrcScheduled {
  priceHalalas: number;
  validFrom: string;
}
export interface PrcPriceRow {
  _id: string;
  kind: PrcPriceKind;
  internalNumber: string;
  label: string;
  placement?: PrcPlacement;
  productCode?: string;
  nameAr?: string;
  availabilityNote?: string;
  vehicleType?: string;
  fromPlace?: string;
  toPlace?: string;
  city?: string;
  active: boolean;
  /** `null`: no price entered yet. */
  figures: PrcPriceFigures | null;
  validFrom: string | null;
  byName: string;
  /** A container's cost, for the roles that read it; a delivery's or a crane's rate is `priceHalalas`. */
  costHalalas?: number | null;
  priceHalalas?: number | null;
  scheduled?: PrcScheduled | null;
}
export interface PrcPriceList {
  can: {
    cost: boolean;
    containers: boolean;
    services: boolean;
    editContainers: boolean;
    editServices: boolean;
    stopContainers: boolean;
    stopServices: boolean;
    import: boolean;
    saveImport: boolean;
    export: boolean;
    /** May open and change the two rules on «إعدادات المشتريات». */
    rules: boolean;
    log: boolean;
    viewReviews: boolean;
    review: boolean;
  };
  rules: {
    markupPercent?: number;
    markupProvisional?: boolean;
    vatPercent: number;
    deliveryIncludesVat: boolean;
    deliveryProvisional: boolean;
  };
  indoorNote: string;
  containers: PrcPriceRow[];
  delivery: PrcPriceRow[];
  cranes: PrcPriceRow[];
}
interface LogBase {
  _id: string;
  at: string;
  kind: PrcPriceKind | null;
  internalNumber: string;
  label: string;
  byName: string;
  source: 'manual' | 'import' | 'seed';
  note: string;
}
export type PrcPriceLogRow =
  | (LogBase & { log: 'price'; fromHalalas: number | null; toHalalas: number; validFrom: string })
  | (LogBase & {
      log: 'item';
      type: 'created' | 'updated' | 'stopped' | 'restored';
      changes: { field: string; from: string; to: string }[];
    })
  | (LogBase & { log: 'setting'; setting: string; from: unknown; to: unknown });
export interface PrcPriceReviewRow {
  _id: string;
  kind: PrcPriceKind;
  itemLabel: string;
  priceHalalas: number | null;
  note: string;
  byName: string;
  at: string;
}
export const PRICES_KEY = ['procurement', 'prices'] as const;

export const CHANGE_TONE: Record<PrcImportChange, 'slate' | 'green' | 'red' | 'amber' | 'blue'> = {
  new: 'green',
  price: 'amber',
  details: 'blue',
  same: 'slate',
  error: 'red',
};

/** «تصدير Excel»: the whole list in the shape the import reads. */
export async function downloadPrices(): Promise<void> {
  const res = await api<Response>('/procurement/prices/export', { raw: true });
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = 'price-list.xlsx';
  a.click();
  URL.revokeObjectURL(url);
}
/** No day (the prices start now), today or a coming day; a day half typed («0002-…») or past is not sent. */
export const dayAccepted = (day: string, today: string): boolean =>
  !day || (/^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today);
/** The API reads 1.4 MB of file at most (its body limit): said before the upload, not after. */
export const MAX_FILE_BYTES = 1_400_000;
export async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
