import type { PriceUnit, PrcPriceKind } from '@eayni/shared';
import { OID } from './access';
import { PrcPriceItem } from './prices.model';
import { currentPrices, figuresOf, priceRules, type PriceIdentity, type PriceItem } from './prices.service';

/**
 * What Sales reads of «قائمة أسعار الحاويات والتوصيل» to price a container sale [DECISIONS §51; SAL §5.1, §7.3]: the
 * item, whether it is still sold, and the lowest price before VAT in force. The cost and the markup never leave
 * Procurement. The record stays Procurement's: Sales keeps on its quote the item's id and the figures of that day.
 */
export interface SellablePrice {
  kind: PrcPriceKind;
  /** The name as the customer's document shows it: no product code and no internal note. */
  nameAr: string;
  unit: PriceUnit;
  active: boolean;
  /** «أقل سعر بيع» before VAT; null while Procurement has entered no price. */
  minHalalas: number | null;
}

/** The name on the customer's document. */
export function saleName(x: PriceIdentity): string {
  if (x.kind === 'delivery') return `توصيل (${x.vehicleType}) من ${x.fromPlace} إلى ${x.toPlace}`;
  if (x.kind === 'crane') return `رافعة — ${x.city}`;
  return x.nameAr ?? '';
}

export async function sellablePrices(
  ids: readonly string[],
  now = new Date(),
): Promise<Map<string, SellablePrice>> {
  const wanted = [...new Set(ids)].filter((id) => OID.test(id));
  if (!wanted.length) return new Map();
  const items = (await PrcPriceItem.find({ _id: { $in: wanted } }).lean()) as unknown as PriceItem[];
  const [prices, rules] = await Promise.all([
    currentPrices(
      items.map((i) => i._id),
      now,
    ),
    priceRules(),
  ]);
  return new Map(
    items.map((i) => {
      const kind = i.kind as PrcPriceKind;
      const price = prices.get(String(i._id));
      return [
        String(i._id),
        {
          kind,
          nameAr: saleName(i as unknown as PriceIdentity),
          unit: kind === 'container' ? 'piece' : 'trip',
          active: i.active !== false,
          minHalalas: price ? figuresOf(kind, price.priceHalalas, rules).netHalalas : null,
        },
      ];
    }),
  );
}
