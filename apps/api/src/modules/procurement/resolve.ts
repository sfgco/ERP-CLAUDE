import { Party } from '../../core/parties/model';
import { PrcSupplierRequest } from './quotes.model';

/**
 * Which party a supplier typed on a quote or an RFQ stands for now [docs/PRC_PLAN.md §3.4, §3.8; DECISIONS §31 Q8].
 * Only model reads — every screen and every other module may call it without loading Procurement's services.
 */
type SupplierLike = { partyId?: unknown; normalizedName?: string | null; crNumber?: string | null; vatNumber?: string | null };
/**
 * The party each supplier resolves to now: its own party, a party carrying the same official numbers, or the party
 * Finance named when it decided «طلب إضافة مورد» for the same name. Null = still a proposed supplier.
 */
export async function resolveSuppliers(list: SupplierLike[]): Promise<(string | null)[]> {
  const open = list.filter((s) => !s.partyId);
  const crs = [...new Set(open.map((s) => s.crNumber).filter(Boolean))] as string[];
  const vats = [...new Set(open.map((s) => s.vatNumber).filter(Boolean))] as string[];
  const names = [...new Set(open.map((s) => s.normalizedName).filter(Boolean))] as string[];
  const [byNumber, added] = await Promise.all([
    crs.length || vats.length
      ? Party.find({ deletedAt: null, roles: 'supplier', $or: [...(crs.length ? [{ crNumber: { $in: crs } }] : []), ...(vats.length ? [{ vatNumber: { $in: vats } }] : [])] })
          .select('crNumber vatNumber')
          .lean()
      : [],
    names.length ? PrcSupplierRequest.find({ state: 'added', normalizedName: { $in: names } }).select('normalizedName decision.partyId').lean() : [],
  ]);
  return list.map((s) => {
    if (s.partyId) return String(s.partyId);
    const n = byNumber.find((p) => (s.crNumber && p.crNumber === s.crNumber) || (s.vatNumber && p.vatNumber === s.vatNumber));
    if (n) return String(n._id);
    const a = added.find((x) => x.normalizedName === s.normalizedName && x.decision?.partyId);
    return a ? String(a.decision!.partyId) : null;
  });
}
export async function partyNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  if (!unique.length) return new Map();
  return new Map((await Party.find({ _id: { $in: unique } }).select('legalNameAr').lean()).map((p) => [String(p._id), p.legalNameAr]));
}
