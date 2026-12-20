import type { ClientSession } from 'mongoose';
import { formatOutgoingNumber, GOV_LETTER_HOLDER, type GovLetterState } from '@eayni/shared';
import { withTransaction } from '../../db';
import { getSetting } from '../../core/settings/service';
import { nextSequence } from '../../core/numbering/service';
import { conflict } from '../../core/http/errors';
import { GovLetter, GovLetterEvent, GovLetterNumber } from './letters.model';

/**
 * «رقم الصادر» `NNNNN/ع` [DECISIONS §34 GOV-r د]: one series per Gregorian year (Riyadh), gap-free among the approved
 * numbers. A hold first takes the lowest number of the year whose hold ended or was given back, and only otherwise the
 * next value of the year's atomic counter; an approved number is never given again. A hold lasts
 * `governance.letters.holdHours` (the owner's value: two hours); once it ends the number goes back for the next request
 * and the letter keeps its content without a number until a new one is held. Ends are swept on every hold and every read
 * and by a frequent job; each is logged «انتهاء الحجز».
 */
export const riyadhYear = (now: Date) =>
  Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(now));
const counterKey = (year: number) => `GOVOUT-${year}`;
const FREE = { state: 'free', letterId: null, heldAt: null, heldUntil: null } as const;
/** A write's options inside the transaction when there is one. */
const inSession = (s: ClientSession | null | undefined) => (s ? { session: s } : {});

export interface LetterEventInput {
  letterId: unknown;
  type: string;
  number?: string;
  note?: string;
  byUserId?: unknown;
  byName?: string;
  at?: Date;
}
export async function letterEvent(e: LetterEventInput, session?: ClientSession | null): Promise<void> {
  await GovLetterEvent.create([{ ...e, at: e.at ?? new Date() }], session ? { session } : {});
}

/** Ends every hold whose time is up (lazily, on holds and reads, and from the job). Returns how many ended. */
export async function expireHolds(now = new Date()): Promise<number> {
  let ended = 0;
  for (let round = 0; round < 50; round++) {
    const due = await GovLetterNumber.find({ state: 'held', heldUntil: { $lte: now } })
      .sort({ heldUntil: 1 })
      .limit(100)
      .select('_id')
      .lean();
    if (!due.length) break;
    for (const d of due) {
      const done = await withTransaction(async (session) => {
        const s = session ?? null;
        // The condition makes the end and an approval of the same number exclusive: only one of them moves it.
        const prev = await GovLetterNumber.findOneAndUpdate(
          { _id: d._id, state: 'held', heldUntil: { $lte: now } },
          { $set: FREE },
          { new: false, session: s },
        ).lean();
        if (!prev) return false;
        await GovLetter.updateOne(
          { _id: prev.letterId, 'hold.numberId': prev._id },
          { $set: { hold: null } },
          inSession(s),
        );
        await letterEvent(
          {
            letterId: prev.letterId,
            type: 'hold_expired',
            number: formatOutgoingNumber(prev.seq),
            byName: 'النظام',
            at: now,
          },
          session,
        );
        return true;
      });
      if (done) ended++;
    }
    if (due.length < 100) break;
  }
  return ended;
}

export interface Hold {
  numberId: unknown;
  year: number;
  seq: number;
  heldAt: Date;
  heldUntil: Date;
}

/**
 * Holds a number for a letter that has none, atomically: two requests at the same moment never take the same number,
 * and a number whose hold ended goes to the very next request. `states` are the letter states the hold is allowed in.
 */
export async function holdNumber(
  letterId: unknown,
  by: { userId: unknown; name: string },
  now = new Date(),
  states: readonly GovLetterState[] = Object.keys(GOV_LETTER_HOLDER).filter(
    (k) => GOV_LETTER_HOLDER[k as GovLetterState],
  ) as GovLetterState[],
  session?: ClientSession | null,
): Promise<Hold> {
  // Inside a caller's transaction the caller ends the due holds before it starts (a transaction reads the snapshot of its
  // first operation: a number freed after it would not be seen, and would go to the counter instead).
  if (session === undefined) await expireHolds(now);
  const hours = (await getSetting('governance.letters.holdHours')) as number;
  const year = riyadhYear(now);
  const heldUntil = new Date(now.getTime() + hours * 3_600_000);
  const run = async (s: ClientSession | null) => {
    const set = { state: 'held', letterId, heldAt: now, heldUntil };
    const free = await GovLetterNumber.findOneAndUpdate(
      { year, state: 'free' },
      { $set: set },
      { sort: { seq: 1 }, new: true, ...inSession(s) },
    ).lean();
    let numberId: unknown;
    let seq: number;
    if (free) {
      numberId = free._id;
      seq = free.seq;
    } else {
      seq = await nextSequence(counterKey(year), s ?? undefined);
      const [created] = await GovLetterNumber.create([{ year, seq, ...set }], inSession(s));
      numberId = created._id;
    }
    const hold: Hold = { numberId, year, seq, heldAt: now, heldUntil };
    const taken = await GovLetter.updateOne(
      { _id: letterId, hold: null, state: { $in: states } },
      { $set: { hold } },
      inSession(s),
    );
    if (taken.modifiedCount !== 1) {
      // Another request held a number for this letter first, or it moved on: the number goes straight back.
      await GovLetterNumber.updateOne(
        { _id: numberId, letterId, state: 'held' },
        { $set: FREE },
        inSession(s),
      );
      throw conflict('للخطاب رقم صادر محجوز، أو تغيّرت حالته؛ أعد فتح الخطاب');
    }
    await letterEvent(
      {
        letterId,
        type: 'held',
        number: formatOutgoingNumber(seq),
        byUserId: by.userId,
        byName: by.name,
        at: now,
      },
      s,
    );
    return hold;
  };
  return session !== undefined ? run(session) : withTransaction((s) => run(s ?? null));
}

/** At approval: the letter's live hold becomes its final number — refused (null) once the hold has ended. */
export async function approveNumber(
  letterId: unknown,
  hold: Pick<Hold, 'numberId'>,
  now: Date,
  session: ClientSession | null,
) {
  return GovLetterNumber.findOneAndUpdate(
    { _id: hold.numberId, letterId, state: 'held', heldUntil: { $gt: now } },
    { $set: { state: 'approved', approvedAt: now, heldUntil: null } },
    { new: true, session },
  ).lean();
}

/** A cancelled letter gives its held number back for the next request. */
export async function releaseNumber(
  letterId: unknown,
  hold: Pick<Hold, 'numberId'> | null | undefined,
  by: { userId: unknown; name: string },
  now: Date,
  session: ClientSession | null,
) {
  if (!hold) return false;
  const prev = await GovLetterNumber.findOneAndUpdate(
    { _id: hold.numberId, letterId, state: 'held' },
    { $set: FREE },
    { new: false, session },
  ).lean();
  if (!prev) return false;
  await letterEvent(
    {
      letterId,
      type: 'released',
      number: formatOutgoingNumber(prev.seq),
      byUserId: by.userId,
      byName: by.name,
      at: now,
    },
    session,
  );
  return true;
}
