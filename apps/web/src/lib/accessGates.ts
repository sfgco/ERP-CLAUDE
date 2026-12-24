/**
 * Route gates for module pages whose API admits by a module's own reach (role codes, department membership), not by a
 * plain permission grant that `can()` could read (QA ERP-020). Each gate reads the same `/meta` flags the menu reads
 * for the page's link, and each equals the API's check for the page's data:
 *
 * - financeReader — `/finance/meta` reader = Finance staff or manager, or the executive (finance/access.ts)
 * - procurementReader — `/procurement/meta` reader = Procurement staff or manager, or the executive
 * - procurementSuppliers — that reader, or whoever edits the party master (`parties:edit`, Finance) (suppliers.service)
 * - procurementPrices — either list of «قائمة الأسعار»: the containers, or the delivery and crane rates (prices.service)
 * - itReader — `/it/meta` reader = IT staff or manager, or the executive
 * - itSecurity — that reader, or the system admin (security.service)
 * - governanceReader, bdReader — the department's members or the executive
 * - opsWeights — Operations' reader, or a reader of Sustainability's receipts (ops/weights/service canReadWeights)
 * - opsReader — `/ops/meta` reader = Operations' desk or an all-scope reader: the one request page (`getJob`, 404 to
 *   anyone else — field staff and the referring departments included; QA-c OPS-2)
 *
 * The API stays the gate (golden rule 1); this only answers before the page loads, with the one no-permission page.
 */
type Meta = Record<string, unknown>;
type Can = (resource: string, action: string) => boolean;
export interface MetaSource {
  key: readonly string[];
  url: string;
}

const FINANCE: MetaSource = { key: ['finance', 'meta'], url: '/finance/meta' };
const PROCUREMENT: MetaSource = { key: ['procurement', 'meta'], url: '/procurement/meta' };
const IT: MetaSource = { key: ['it', 'meta'], url: '/it/meta' };
const GOVERNANCE: MetaSource = { key: ['governance', 'meta'], url: '/governance/meta' };
const BD: MetaSource = { key: ['bd', 'meta'], url: '/bd/meta' };
const OPS: MetaSource = { key: ['ops', 'meta'], url: '/ops/meta' };
const SUSTAINABILITY: MetaSource = { key: ['sus', 'meta'], url: '/sustainability/meta' };

type Gate = { metas: MetaSource[]; allow: (metas: Meta[], can: Can) => boolean };

const GATES = {
  financeReader: { metas: [FINANCE], allow: ([m]: Meta[]) => !!m.reader },
  procurementReader: { metas: [PROCUREMENT], allow: ([m]: Meta[]) => !!m.reader },
  procurementSuppliers: {
    metas: [PROCUREMENT],
    allow: ([m]: Meta[], can: Can) => !!m.reader || can('parties', 'edit'),
  },
  procurementPrices: {
    metas: [],
    allow: (_metas: Meta[], can: Can) =>
      can('procurement.prices', 'view') || can('procurement.deliveryPrices', 'view'),
  },
  itReader: { metas: [IT], allow: ([m]: Meta[]) => !!m.reader },
  itSecurity: { metas: [IT], allow: ([m]: Meta[]) => !!m.reader || !!m.admin },
  governanceReader: { metas: [GOVERNANCE], allow: ([m]: Meta[]) => !!m.reader },
  bdReader: { metas: [BD], allow: ([m]: Meta[]) => !!m.reader },
  opsWeights: {
    metas: [OPS, SUSTAINABILITY],
    allow: ([ops, sus]: Meta[]) => !!ops.reader || !!(sus.can as Meta | undefined)?.viewWeights,
  },
  opsReader: { metas: [OPS], allow: ([m]: Meta[]) => !!m.reader },
} satisfies Record<string, Gate>;

export type AccessGate = keyof typeof GATES;
export const ACCESS_GATES: Record<AccessGate, Gate> = GATES;
/** Every `/meta` a gate reads, once each — what a link to a gated page waits for (guards.tsx `useCanOpen`). */
export const GATE_METAS: MetaSource[] = [FINANCE, PROCUREMENT, IT, GOVERNANCE, BD, OPS, SUSTAINABILITY];
