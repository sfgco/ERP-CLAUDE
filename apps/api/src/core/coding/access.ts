import type { AuthedRequest } from '../http/context';
import { logger } from '../../logger';

/**
 * Who opens a coded document from «سجل الترميز» [the owner's decision, DECISIONS §52 ز; §47 C10]. Every department reads
 * the whole register, read only; the link from a number to its document is given only to one who may open that document
 * itself. The module that owns a document type registers here the same check its own page's route applies (golden rule
 * 1) — never a copy of the rule in the register or in the UI. The document's own route keeps refusing everyone else.
 *
 * A check answers for a whole page or export of rows at once (one reach computation and one `$in` query per type, never
 * one query per row): for each document id `true` (the page recorded with the number), the caller's own page of the
 * document when it differs (a circular's recipient opens «تعاميمي», not Governance's desk), or `false`. An id the answer
 * leaves out is `false`, so a record that no longer exists has no link. A type with no check gives no link to anyone
 * (fail closed), and a check that throws answers no for its type, so one module's error never breaks the register.
 */
export type CodedDocumentAnswer = boolean | string;
export type CodedDocumentOpenMany = (
  req: AuthedRequest,
  documentIds: readonly string[],
) => Promise<ReadonlyMap<string, CodedDocumentAnswer>>;

interface Registration {
  openMany: CodedDocumentOpenMany;
  /**
   * The type's content is personal or sensitive (an HR letter naming an employee, a disciplinary or salary letter, a legal
   * request): its title, issuer, reasons and sender are shown only to one who may open the document — the readers of the
   * register's details (Governance, the executive, a department manager) included.
   */
  sensitive: boolean;
}
const registrations = new Map<string, Registration>();

/** Called once by the module that owns `documentType` (its `index.ts`), next to its record access. */
export function registerCodedDocumentAccess(
  documentType: string,
  openMany: CodedDocumentOpenMany,
  opts: { sensitive?: boolean } = {},
): void {
  registrations.set(documentType, { openMany, sensitive: !!opts.sensitive });
}

export function hasCodedDocumentAccess(documentType: string): boolean {
  return registrations.has(documentType);
}

/** The document types whose content is shown only to whoever may open the document. */
export function sensitiveCodedTypes(): string[] {
  return [...registrations].filter(([, r]) => r.sensitive).map(([type]) => type);
}
export function isSensitiveCodedType(documentType: string): boolean {
  return !!registrations.get(documentType)?.sensitive;
}

const OID = /^[0-9a-f]{24}$/i;
/** The distinct ids that can be a record's `_id` (an `$in` with anything else would fail the whole query). */
export const objectIdsOf = (ids: readonly string[]): string[] => [
  ...new Set(ids.filter((id) => OID.test(id))),
];

/** An answer from the ids the caller may open, each on `page(id)` — the recorded page by default. */
export function openOn(
  ids: Iterable<string>,
  page: (id: string) => CodedDocumentAnswer = () => true,
): Map<string, CodedDocumentAnswer> {
  return new Map([...ids].map((id) => [id, page(id)]));
}

type Linkable = { documentType: string; documentId: string; link: string };
const pageOf = (row: Linkable, answer: CodedDocumentAnswer | undefined): string | null => {
  if (answer === true) return row.link.startsWith('/') ? row.link : null;
  if (typeof answer === 'string' && answer.startsWith('/') && !answer.startsWith('//')) return answer;
  return null;
};

/**
 * The page on which the caller opens each row's document, in the rows' order: the link recorded at issue, the caller's
 * own page of it, or null (no check registered, refused, gone, or the check failed). A page is always inside the system
 * (C12: it starts with «/»). One call per document type.
 */
export async function openLinksFor(
  req: AuthedRequest,
  rows: readonly Linkable[],
): Promise<(string | null)[]> {
  const idsByType = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!registrations.has(r.documentType)) continue;
    const ids = idsByType.get(r.documentType) ?? new Set<string>();
    ids.add(r.documentId);
    idsByType.set(r.documentType, ids);
  }
  const answers = new Map<string, ReadonlyMap<string, CodedDocumentAnswer>>();
  await Promise.all(
    [...idsByType].map(async ([type, ids]) => {
      try {
        answers.set(type, await registrations.get(type)!.openMany(req, [...ids]));
      } catch (err) {
        logger.warn({ err, documentType: type }, 'coding register: open check failed; no link');
      }
    }),
  );
  return rows.map((r) => pageOf(r, answers.get(r.documentType)?.get(r.documentId)));
}
