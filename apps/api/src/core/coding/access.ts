import type { AuthedRequest } from '../http/context';
import { logger } from '../../logger';

/**
 * Who opens a coded document from «سجل الترميز» [the owner's decision, DECISIONS §52 ز; §47 C10]. Every department reads
 * the whole register, read only; the link from a number to its document is given only to one who may open that document
 * itself. The module that owns a document type registers here the same check its own page's route applies (golden rule
 * 1) — never a copy of the rule in the register or in the UI. The document's own route keeps refusing everyone else.
 *
 * A check answers `true` (the page recorded with the number), the caller's own page of the document when it differs (a
 * circular's recipient opens «تعاميمي», not Governance's desk), or `false`. A type with no check gives no link to anyone
 * (fail closed), and a check that throws answers no, so one module's error never breaks the register.
 */
export type CodedDocumentOpen = (req: AuthedRequest, documentId: string) => Promise<boolean | string>;

interface Registration {
  open: CodedDocumentOpen;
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
  open: CodedDocumentOpen,
  opts: { sensitive?: boolean } = {},
): void {
  registrations.set(documentType, { open, sensitive: !!opts.sensitive });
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

/**
 * The page on which the caller opens the document: the link recorded at issue, the caller's own page of it, or null
 * (no check registered, refused, or the check failed). A page is always inside the system (C12: it starts with «/»).
 */
export async function openLinkFor(
  req: AuthedRequest,
  row: { documentType: string; documentId: string; link: string },
): Promise<string | null> {
  const reg = registrations.get(row.documentType);
  if (!reg) return null;
  try {
    const answer = await reg.open(req, row.documentId);
    if (answer === true) return row.link.startsWith('/') ? row.link : null;
    if (typeof answer === 'string' && answer.startsWith('/') && !answer.startsWith('//')) return answer;
    return null;
  } catch (err) {
    logger.warn({ err, documentType: row.documentType }, 'coding register: open check failed; no link');
    return null;
  }
}
