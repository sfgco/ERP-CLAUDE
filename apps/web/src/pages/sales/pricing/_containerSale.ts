import { useQuery } from '@tanstack/react-query';
import { isPrcUnit, type PriceUnit, type QuoteLineInput } from '@eayni/shared';
import { get } from '@/lib/api';
import { fromHalalas, toHalalas } from '../../finance/_data';
import { PRICES_KEY, type PrcPriceList, type PrcPriceRow } from '../../procurement/_prices';
import type { QuoteLine } from './_data';

/**
 * The lines of a container sale's quote [DECISIONS §51; SAL §5.1, §7.3]: a container, a delivery (vehicle, then route) or
 * a crane (city) of Procurement's list, at the lowest price or above; or another service of Sales' own list. The browser
 * only warns early: the API computes every figure and refuses a price under the lowest.
 */
export const SALE_SOURCES = ['container', 'delivery', 'crane', 'own'] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];
export interface SaleLineDraft {
  source: SaleSource;
  /** The item of Procurement's list, or of Sales' list when `source` is `own`. */
  itemId: string;
  /** Delivery: chosen first, it narrows the routes. */
  vehicleType: string;
  quantity: string;
  /** Riyals before VAT for one, on Procurement's items. */
  price: string;
  /** Sales' own items only: Procurement's have no discount. */
  discountPercent: string;
  /** A description of its own saved on the line; it goes with the item it describes. */
  description?: string;
  /** The saved line's name when its item is no longer sold: said until another is chosen. */
  gone?: string;
}
export const newSaleLine = (source: SaleSource, quantity = 1): SaleLineDraft => ({
  source,
  itemId: '',
  vehicleType: '',
  quantity: String(quantity),
  price: '',
  discountPercent: '',
});

/** `/procurement/prices` as Sales reads it: the lowest prices, without the cost. The same cache as Procurement's page. */
export const useSalePrices = () =>
  useQuery({
    queryKey: [...PRICES_KEY, 'list'],
    queryFn: () => get<PrcPriceList>('/procurement/prices'),
  });
export type SalePrices = Pick<PrcPriceList, 'containers' | 'delivery' | 'cranes'>;
export const rowsOf = (list: SalePrices, source: SaleSource): PrcPriceRow[] =>
  (source === 'container'
    ? list.containers
    : source === 'delivery'
      ? list.delivery
      : source === 'crane'
        ? list.cranes
        : []
  ).filter((x) => x.active);
export const minOf = (row: PrcPriceRow | undefined): number | null => row?.figures?.netHalalas ?? null;
const rowOf = (list: SalePrices, l: SaleLineDraft) => rowsOf(list, l.source).find((x) => x._id === l.itemId);
/** Sales' own list on this quote: its services and materials with a price, never a unit of Procurement's list. */
export const ownItems = <T extends { active: boolean; priceHalalas: number | null; unit: PriceUnit }>(
  items: readonly T[],
): T[] => items.filter((i) => i.active && i.priceHalalas !== null && !isPrcUnit(i.unit));

/** An item chosen: its lowest price fills the price, and what was said of the one before it goes. */
export const pickItem = (list: SalePrices, l: SaleLineDraft, itemId: string): SaleLineDraft => {
  const next = { ...l, itemId, description: undefined, gone: undefined };
  return l.source === 'own' ? next : { ...next, price: fromHalalas(minOf(rowOf(list, next))) };
};

export type SaleLineIssue = 'item' | 'quantity' | 'price' | 'belowMin' | 'discount';
export function issueOf(list: SalePrices, l: SaleLineDraft): SaleLineIssue | null {
  if (!l.itemId) return 'item';
  if (!/^[1-9]\d*$/.test(l.quantity.trim())) return 'quantity';
  if (l.source === 'own') {
    const pct = Number(l.discountPercent || 0);
    return pct >= 0 && pct <= 100 ? null : 'discount';
  }
  const min = minOf(rowOf(list, l));
  if (min === null) return 'item';
  const price = toHalalas(l.price);
  if (price === null) return 'price';
  return price < min ? 'belowMin' : null;
}

/** What the API reads: a price is sent only when it was raised, so the lowest is always the one in force there. */
export const salePayload = (list: SalePrices, lines: readonly SaleLineDraft[]): QuoteLineInput[] =>
  lines.map((l) => {
    const quantity = Number(l.quantity);
    const described = l.description ? { descriptionAr: l.description } : {};
    if (l.source === 'own') {
      const bp = Math.round(Number(l.discountPercent || 0) * 100);
      return { itemId: l.itemId, quantity, ...described, ...(bp ? { discountPercentBp: bp } : {}) };
    }
    const price = toHalalas(l.price);
    const raised = price !== null && price > (minOf(rowOf(list, l)) ?? 0);
    return { prcItemId: l.itemId, quantity, ...described, ...(raised ? { unitPriceHalalas: price } : {}) };
  });

/**
 * A saved draft opened again: a raised price stays while it is above today's lowest, any other becomes today's lowest.
 * An item no longer sold comes back unchosen with its name said, so its line is seen and settled, not dropped.
 */
export const draftsOf = (list: SalePrices, lines: readonly QuoteLine[]): SaleLineDraft[] =>
  lines.map((l) => {
    const quantity = l.quantity;
    const gone = l.itemNameAr ?? l.descriptionAr;
    const described =
      l.itemNameAr && l.descriptionAr !== l.itemNameAr ? { description: l.descriptionAr } : {};
    // A piece of Sales' own list, on a draft older than this rule: its container is chosen from Procurement's list.
    if (!l.prcItemId && isPrcUnit(l.unit)) return { ...newSaleLine('container', quantity), gone };
    if (!l.prcItemId)
      return {
        ...newSaleLine('own', quantity),
        ...described,
        itemId: l.itemId ?? '',
        discountPercent: l.discountPercentBp ? String(l.discountPercentBp / 100) : '',
      };
    const source = l.prcKind ?? 'container';
    const row = rowsOf(list, source).find((x) => x._id === l.prcItemId);
    const min = minOf(row);
    if (!row || min === null) return { ...newSaleLine(source, quantity), gone };
    const raised = l.listPriceHalalas !== undefined && l.netUnitPriceHalalas > l.listPriceHalalas;
    return {
      ...newSaleLine(source, quantity),
      ...described,
      itemId: row._id,
      vehicleType: row.vehicleType ?? '',
      price: fromHalalas(raised ? Math.max(l.netUnitPriceHalalas, min) : min),
    };
  });
