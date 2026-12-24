import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createPrcPriceItemSchema, prcIndoorNoteSchema, type CreatePrcPriceItemInput } from '@eayni/shared';
import type { AuthedRequest } from './core/http/context';
import { SYSTEM_ACTOR } from './core/http/context';
import { getSetting, setSetting } from './core/settings/service';
import { env } from './config';
import { withTransaction } from './db';
import { PrcPriceItem } from './modules/procurement/prices.model';
import { insertItem } from './modules/procurement/prices.service';

/**
 * «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51]. The repository is public and the cost of a container is for
 * Procurement, Finance and the executive only, so the owner's own list is never committed: when the git-ignored file
 * `apps/api/seed-private/price-list.json` is on the machine, the seed loads it; everywhere else (CI, another laptop) it
 * writes the invented sample below. A list that exists is left as it is — prices are append-only.
 *
 * The file is for `pnpm seed` on a developer's machine only. A test run must not depend on what the machine holds, and
 * a deployed stage's demo data must be removable whole: the file also fills a setting (the note over the indoor list),
 * and `purgeDemo` never touches settings.
 */
const PRIVATE_PRICE_LIST = fileURLToPath(new URL('../seed-private/price-list.json', import.meta.url));
export const privatePriceList = (e: { STAGE?: string; NODE_ENV: string } = env()): string | null =>
  e.STAGE || e.NODE_ENV !== 'development' ? null : PRIVATE_PRICE_LIST;
const fileSchema = z.object({
  indoorNote: prcIndoorNoteSchema.optional(),
  items: z.array(createPrcPriceItemSchema).min(1),
});
type PriceSeed = z.infer<typeof fileSchema>;

const container = (
  placement: 'outdoor' | 'indoor',
  productCode: string,
  nameAr: string,
  priceSar: number | null,
  availabilityNote = '',
): CreatePrcPriceItemInput => ({
  kind: 'container',
  placement,
  productCode,
  nameAr,
  availabilityNote,
  ...(priceSar === null ? {} : { priceHalalas: Math.round(priceSar * 100) }),
});
const delivery = (vehicleType: string, toPlace: string, priceSar: number): CreatePrcPriceItemInput => ({
  kind: 'delivery',
  vehicleType,
  fromPlace: 'الرياض',
  toPlace,
  priceHalalas: priceSar * 100,
});
const crane = (city: string, priceSar: number): CreatePrcPriceItemInput => ({
  kind: 'crane',
  city,
  priceHalalas: priceSar * 100,
});
/** Invented names and prices; a repeated product code and an item without a price are there on purpose. */
const SAMPLE: PriceSeed = {
  items: [
    container('outdoor', 'DEMO-01', 'حاوية تجريبية بلا سعر', null),
    container('outdoor', 'DEMO-02', 'حاوية تجريبية صغيرة', 800),
    container('outdoor', 'DEMO-02', 'حاوية تجريبية صغيرة مع غطاء', 925.5),
    container('outdoor', '', 'حاوية تجريبية كبيرة', 4_000),
    container('indoor', 'DEMO-10', 'سلة فرز تجريبية ثلاثية', 600, 'متوفر 5 حبات (مثال)'),
    container('indoor', '', 'سلة فرز تجريبية رباعية', 700),
    delivery('سيارة تجريبية صغيرة', 'الرياض', 45),
    delivery('سيارة تجريبية صغيرة', 'جدة', 510),
    delivery('سيارة تجريبية كبيرة', 'جدة', 620),
    crane('الرياض', 90),
    crane('جدة', 75),
  ],
};

function listToSeed(path: string | null): PriceSeed {
  if (!path || !existsSync(path)) return SAMPLE;
  return fileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/** Written as the Procurement manager, one entry per item, in the order of the list. */
export async function seedPriceList(
  manager: AuthedRequest,
  path = privatePriceList(),
): Promise<{ prices: number }> {
  if (await PrcPriceItem.exists({})) return { prices: 0 };
  const list = listToSeed(path);
  const start = new Date();
  await withTransaction(async (session) => {
    for (const item of list.items) await insertItem(manager, item, start, 'seed', session);
  });
  if (list.indoorNote && !(await getSetting('procurement.prices.indoorNote')))
    await setSetting('procurement.prices.indoorNote', list.indoorNote, SYSTEM_ACTOR);
  return { prices: list.items.length };
}
