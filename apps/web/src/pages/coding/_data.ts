import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from '@/lib/api';
import { errorMessage } from '@/lib/errors';

/**
 * «الترميز» [POL-ADM-001; DECISIONS §47, §52 ز]: what the register and the registry screen read from `/api/v1/coding`.
 * The API decides who reads what — every department's staff read the whole register; a row's link and its content come
 * only for one who may open its document (or, for its content, a reader of the register's details) — and the pages only
 * show its answer.
 */
export type CodingScope = 'all' | 'department' | 'team' | 'own';
export interface CodingMeta {
  register: boolean;
  scope: CodingScope | null;
  /** The rows read in full whatever each document's own check: Governance and the executive `all`, a manager `department`. */
  details: CodingScope | null;
  registry: boolean;
  editor: boolean;
  departments: { id: string; nameAr: string }[];
  classifications: { code: string; type: string; groupAr: string; nameAr: string; active: boolean }[];
  states: { code: CodeState; labelAr: string }[];
}
export type CodeState = 'approved' | 'cancelled' | 'superseded';

export interface CodeRow {
  code: string;
  classification: string;
  type: string;
  typeAr: string;
  classificationAr: string;
  title: string;
  departmentNameAr: string;
  /** Only when the caller may open the document itself (§52 ز); null otherwise. */
  link: string | null;
  /** The row shows only its code, type, department, dates and state: the caller may not open its document. */
  restricted: boolean;
  issuedAt: string;
  issuedBy: { userId: string | null; nameAr: string };
  state: CodeState;
  stateAr: string;
  amendsCode: string | null;
  amendmentReason: string;
  amendedBy: string | null;
  cancelledAt: string | null;
  cancelledBy: { nameAr: string } | null;
  cancelReason: string;
  incoming: { originalNumber: string; senderName: string } | null;
}
export interface CodeEvent {
  type: string;
  at: string;
  by: { nameAr: string };
  reason: string;
  relatedCode: string | null;
}

export interface RegistryRow {
  code: string;
  type: string;
  classification: string;
  groupAr: string;
  nameAr: string;
  nameEn: string;
  seeded: boolean;
  active: boolean;
  used: number;
  renamable: boolean;
  deactivationNote: string;
  approvalRef: string;
}
export interface RegistryAnswer {
  canEdit: boolean;
  items: RegistryRow[];
  types: { type: string; groupAr: string }[];
}
export interface EditorsAnswer {
  canEdit: boolean;
  registryEditors: {
    key: string;
    labelAr: string;
    descriptionAr: string;
    value: string[];
    provisional: boolean;
    roles: { code: string; nameAr: string }[];
  };
}

export const codingKeys = {
  meta: ['coding', 'meta'] as const,
  register: (qs: string) => ['coding', 'register', qs] as const,
  code: (code: string) => ['coding', 'register', 'one', code] as const,
  registry: ['coding', 'registry'] as const,
  settings: ['coding', 'settings'] as const,
};

export const useCodingMeta = () =>
  useQuery({ queryKey: codingKeys.meta, queryFn: () => get<CodingMeta>('/coding/meta'), staleTime: 60_000 });

/** A refusal says why, in the server's own Arabic words (the rule of every module since the IT walk). */
export function reasonOf(e: unknown): string {
  return e instanceof ApiError && e.message ? e.message : errorMessage(e);
}

export const STATE_TONE: Record<CodeState, 'green' | 'red' | 'amber'> = {
  approved: 'green',
  cancelled: 'red',
  superseded: 'amber',
};
