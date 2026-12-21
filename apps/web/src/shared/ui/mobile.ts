import { isValidElement } from 'react';

/**
 * The phone layout of the shared components [CLAUDE.md golden rule 9; DECISIONS §46 M1]. One breakpoint for all of
 * them: Tailwind's `md`, 768px. Below it the phone layout (`max-md:` in classes, `width < 48rem` in styles.css); from
 * it up the desktop, unchanged. It is the width the hand-made phone lists and the header search already switch at.
 */
export const PHONE_BELOW_PX = 768;

/** The same width for `matchMedia`, as the stylesheet writes it. */
export const PHONE_QUERY = '(width < 48rem)';

/** How many titled columns a phone card shows before «عرض التفاصيل», when the page names none (DECISIONS §46 M1). */
export const CARD_PRIMARY_COLUMNS = 3;

/**
 * A column's place on a phone card:
 * - `lead`: an untitled column before the first titled one (a row's checkbox) — on the card's first line, no label;
 * - `title`: the first visible titled column — the card's heading, no label;
 * - `primary`: shown with its label;
 * - `detail`: shown with its label once the row is opened with «عرض التفاصيل»;
 * - `action`: an untitled column after the first titled one, or one titled «إجراءات» — always shown, no label.
 */
export type ColumnRole = 'lead' | 'title' | 'primary' | 'detail' | 'action';

export interface CardLayout {
  labels: string[];
  roles: ColumnRole[];
}

/** The props a heading given as an element may carry its words in, in this order. */
const TEXT_PROPS = ['children', 'label', 'title', 'aria-label'] as const;

/**
 * The plain text of a table heading, for the label a phone card shows above each value: a string or a number as it
 * is; an element by its children, or else its `label`, `title` or `aria-label` prop (a heading component such as
 * `<SortHeader label="…" />`). The table also reads its rendered headings, for one whose words come from inside it.
 */
export function textOf(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node === 'object' && isValidElement(node)) {
    const props = (node.props ?? {}) as Record<string, unknown>;
    for (const key of TEXT_PROPS) {
      const text = textOf(props[key]);
      if (text.trim()) return text;
    }
  }
  return '';
}

/**
 * A status column: titled «الحالة» or «حالة …» («حالة الطلب», «حالة العقد») — the words come from the Arabic file. Not
 * «تاريخ الإحالة» or «الموقع الحالي».
 */
export function isStatusLabel(label: string, words: { status: string; word: string }): boolean {
  const l = label.trim();
  const word = words.word.trim();
  return !!l && (l === words.status.trim() || l === word || (!!word && l.startsWith(`${word} `)));
}

/**
 * Which columns a phone card shows (DECISIONS §46 M1). Untitled and «إجراءات» columns always stay. The page may name
 * the titled columns it wants visible (`primary`, by index); otherwise the first three titled ones and every status
 * column (`isStatus`). A single remaining column is shown too: a button that hides one value is not worth a tap.
 */
export function cardLayout(
  labels: readonly string[],
  opts: {
    primary?: readonly number[];
    actionsLabel?: string;
    isStatus?: (label: string) => boolean;
    max?: number;
  } = {},
): CardLayout {
  const max = opts.max ?? CARD_PRIMARY_COLUMNS;
  const clean = labels.map((l) => l.trim());
  const untitled = (i: number) => !clean[i] || (!!opts.actionsLabel && clean[i] === opts.actionsLabel.trim());
  const firstTitled = clean.findIndex((_, i) => !untitled(i));
  const titled = clean.map((_, i) => i).filter((i) => !untitled(i));
  let shown: Set<number>;
  if (opts.primary) shown = new Set(opts.primary.filter((i) => titled.includes(i)));
  else {
    shown = new Set([...titled.slice(0, max), ...titled.filter((i) => !!opts.isStatus?.(clean[i]))]);
    if (titled.length - shown.size <= 1) shown = new Set(titled);
  }
  const title = titled.find((i) => shown.has(i));
  const roles = clean.map<ColumnRole>((_, i) => {
    if (untitled(i)) return firstTitled === -1 || i < firstTitled ? 'lead' : 'action';
    if (i === title) return 'title';
    return shown.has(i) ? 'primary' : 'detail';
  });
  return { labels: clean, roles };
}

/** A row's cell as the table draws it: how many columns it spans, and whether it is the shared `Td`. */
export interface CellInfo {
  span: number;
  managed: boolean;
}

export interface CellPlan {
  /** The first column the cell occupies. */
  column: number;
  /**
   * The column's role; `whole` in a row with a merged cell (a total, a group line), where every cell is shown;
   * `message` for a row that is one merged cell (an empty-state line), drawn as a single message.
   */
  role: ColumnRole | 'whole' | 'message';
  /** The label shown above the value on a phone; empty for none. */
  label: string;
  /**
   * This cell carries the row's «عرض التفاصيل» button, drawn just after it: the last shared cell the card shows (its
   * heading or a primary column), so the button closes the card's visible part even when a page names columns that are
   * not side by side (DECISIONS §46 M4); without one, the first shared detail cell. Only in a row with a detail.
   */
  toggle: boolean;
}

/** Where each cell of a row goes on its phone card. */
export function rowPlan(cells: readonly CellInfo[], layout: CardLayout): CellPlan[] {
  let column = 0;
  const columns = cells.map((c) => {
    const at = column;
    column += Math.max(1, c.span || 1);
    return at;
  });
  if (cells.some((c) => c.span > 1)) {
    return cells.map((c, i) => ({
      column: columns[i],
      role: cells.length === 1 ? 'message' : 'whole',
      label: cells.length > 1 && c.span <= 1 ? (layout.labels[columns[i]] ?? '') : '',
      toggle: false,
    }));
  }
  const roles = cells.map((_, i) => layout.roles[columns[i]] ?? 'primary');
  const shown = (r: ColumnRole) => r === 'lead' || r === 'title' || r === 'primary';
  let bearer = -1;
  if (cells.some((c, i) => c.managed && roles[i] === 'detail')) {
    for (let i = cells.length - 1; i >= 0 && bearer < 0; i--)
      if (cells[i].managed && shown(roles[i])) bearer = i;
    if (bearer < 0) bearer = cells.findIndex((c, i) => c.managed && roles[i] === 'detail');
  }
  return cells.map((_, i) => ({
    column: columns[i],
    role: roles[i],
    label: roles[i] === 'primary' || roles[i] === 'detail' ? (layout.labels[columns[i]] ?? '') : '',
    toggle: i === bearer,
  }));
}

/**
 * How many filters are set, for the «تصفية» button on a phone (DECISIONS §46 M1): a key counts when its value is not
 * empty (`''`, `false`, `'false'`, `null`, `undefined`, `[]`) and not its default. `page` is never a filter; pass the
 * sort and any other non-filter keys in `ignore`.
 */
export function activeFilterCount(
  values: URLSearchParams | Readonly<Record<string, unknown>>,
  opts: { ignore?: readonly string[]; defaults?: Readonly<Record<string, unknown>> } = {},
): number {
  const ignore = new Set(['page', ...(opts.ignore ?? [])]);
  const entries: [string, unknown][] =
    values instanceof URLSearchParams
      ? [...new Set(values.keys())].map((k) => {
          const all = values.getAll(k);
          return [k, all.length > 1 ? all : all[0]];
        })
      : Object.entries(values);
  let n = 0;
  for (const [key, value] of entries) {
    if (ignore.has(key)) continue;
    if (value === undefined || value === null || value === false) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    const fallback = opts.defaults?.[key];
    if (fallback !== undefined && String(fallback) === String(value)) continue;
    if (value === 'false') continue;
    n++;
  }
  return n;
}
