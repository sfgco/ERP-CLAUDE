import type { ReactNode } from 'react';
import { Alert, Spinner } from '@/shared/ui';
import { useBdMeta } from './_data';

/**
 * Business Development's screens reuse Governance's small pieces (numbers, dates, files, refusals that say why) — one look
 * and one rule for every oversight screen [BD; DECISIONS §35 Q1].
 */
export { Day, FileList, GovNumber as BdNumber, When, reason, useGovRefusal as useBdRefusal } from '../governance/_ui';
/** And the phone's helpers: one look on both oversight screens (DECISIONS §46 M8). */
export { FILTER_CARD, SheetLabel, TAP, TAP_ROW } from '../governance/_ui';

/** The registers are BD's and the executive's; anyone else reads the server's reason. */
export function BdReaderOnly({ children }: { children: ReactNode }) {
  const meta = useBdMeta();
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.reader) return <Alert kind="warning">{meta.data?.noPlaceAr ?? ''}</Alert>;
  return <>{children}</>;
}
/** The door to the other departments is BD's own (plan §15.2). */
export function BdDoorOnly({ children, noAccessAr }: { children: ReactNode; noAccessAr: string }) {
  const meta = useBdMeta();
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.door) return <Alert kind="warning">{meta.data?.noPlaceAr ?? noAccessAr}</Alert>;
  return <>{children}</>;
}
