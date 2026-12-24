import type { ClientSession } from 'mongoose';
import { GovLetterEvent } from './letters.model';
import type { Id } from '../../db';

/**
 * «رقم الصادر» [POL-ADM-001; DECISIONS §47 NUM2 G1–G4]: an outgoing letter takes its official code `LTR-OUT-YYYY-NNN` from
 * the platform's coding service (`core/coding` `issueCode`) at the executive's approval, in the approval's transaction —
 * no number before it. The policy replaced the two-hour hold of 2026-12-20 (§34 GOV-r د L1–L5): the hold, its job and the
 * `NNNNN/ع` series are gone; letters approved before keep the number they were given (`outgoing.label`).
 */
export const LETTER_CODE_CLASSIFICATION = 'LTR-OUT';
export const LETTER_DOCUMENT_TYPE = 'gov.letter';

export interface LetterEventInput {
  letterId: Id;
  type: string;
  number?: string;
  note?: string;
  byUserId?: Id;
  byName?: string;
  at?: Date;
}
export async function letterEvent(e: LetterEventInput, session?: ClientSession | null): Promise<void> {
  await GovLetterEvent.create([{ ...e, at: e.at ?? new Date() }], session ? { session } : {});
}
