import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { PAYROLL_RUN_STATES } from '@eayni/shared';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { setSetting } from '../../core/settings/service';
import { ensureCollectionsAndIndexes, type FieldsOf } from '../../db';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { LIVE_PAYROLL_RUN_STATES, PayrollRun } from './payroll.model';

/**
 * One live payroll run per period, in the database [HR §3.6; DECISIONS §1 status 2026-12-09, §38.3]. The index
 * `period_unique_live` filtered on `$ne`, which MongoDB refuses in a partial index, so it never existed and only the
 * service's check stood. It now filters on the live states with `$in`; these tests prove the index exists, refuses a
 * second live run of a period even when the service is bypassed, lets cancelled runs be, is built by the deploy
 * baseline, and what the baseline does when a database already holds two live runs of one period.
 */
const PERIOD = '2026-10';
let seq = 0;
const runDoc = (period: string, state: FieldsOf<typeof PayrollRun>['state']) => ({
  number: `PAY-2026-9${String(++seq).padStart(4, '0')}`,
  period,
  state,
  stateEnteredAt: new Date(),
});
const theIndex = async () =>
  (await PayrollRun.collection.indexes()).find((i) => i.name === 'period_unique_live');

describe('PayrollRun period_unique_live — one live run per period in the database [HR §3.6; DECISIONS §38.3]', () => {
  it('exists as a unique partial index on the period over every state but «ملغى»', async () => {
    await PayrollRun.init();
    const index = await theIndex();
    expect(index, 'period_unique_live is missing').toBeDefined();
    expect(index).toMatchObject({
      key: { period: 1 },
      unique: true,
      partialFilterExpression: { state: { $in: [...LIVE_PAYROLL_RUN_STATES] } },
    });
    // Every state is live except «ملغى» — a state added later and left out of the filter fails here.
    expect([...LIVE_PAYROLL_RUN_STATES, 'cancelled'].sort()).toEqual([...PAYROLL_RUN_STATES].sort());
  });

  it('refuses a second live run of the same period written straight to the database; «ملغى» runs do not count', async () => {
    await PayrollRun.init();
    const first = await PayrollRun.create(runDoc(PERIOD, 'draft'));
    // Bypassing the service: the database itself refuses, whatever live state the second run has.
    for (const state of LIVE_PAYROLL_RUN_STATES)
      await expect(PayrollRun.create(runDoc(PERIOD, state)), state).rejects.toMatchObject({ code: 11000 });
    await expect(PayrollRun.collection.insertOne(runDoc(PERIOD, 'paid'))).rejects.toMatchObject({
      code: 11000,
    });
    // Another period is free.
    await PayrollRun.create(runDoc('2026-09', 'draft'));
    // Cancelled runs of the period: as many as there are, beside the live one.
    await PayrollRun.create(runDoc(PERIOD, 'cancelled'));
    await PayrollRun.create(runDoc(PERIOD, 'cancelled'));
    // Once the live run is cancelled, a new one is accepted — and no update can bring a second one to life.
    await PayrollRun.updateOne({ _id: first._id }, { $set: { state: 'cancelled' } });
    await PayrollRun.create(runDoc(PERIOD, 'draft'));
    await expect(
      PayrollRun.updateOne({ _id: first._id }, { $set: { state: 'draft' } }),
    ).rejects.toMatchObject({ code: 11000 });
    expect(
      await PayrollRun.countDocuments({ period: PERIOD, state: { $in: [...LIVE_PAYROLL_RUN_STATES] } }),
    ).toBe(1);
    expect(await PayrollRun.countDocuments({ period: PERIOD })).toBe(4);
  });

  it('the service keeps its own check and words; two requests at once leave one run, the other answers the same words', async () => {
    await PayrollRun.init();
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    await makeUser('hro@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
    const hro = await loginAs('hro@eayni.local');
    const post = () => request(testApp()).post('/api/v1/hr/payroll').set(auth(hro)).send({ period: PERIOD });
    const words = `يوجد مسير رواتب للفترة ${PERIOD}`;
    const together = await Promise.all([post(), post()]);
    expect(together.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(together.find((r) => r.status === 409)!.body.error.message).toBe(words);
    // Later, the service's check answers first, as before.
    const again = await post();
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe(words);
    expect(await PayrollRun.countDocuments({ period: PERIOD })).toBe(1);
  });

  it('the deploy baseline builds it; on a database already holding two live runs of a period it reports the refusal and builds it once one is cancelled', async () => {
    await PayrollRun.init();
    // A deployed stage: the API's containers do not build indexes (MONGO_INDEXES=deploy); the baseline does.
    await PayrollRun.collection.dropIndex('period_unique_live');
    expect(await theIndex()).toBeUndefined();
    const built = await ensureCollectionsAndIndexes();
    expect(built.errors).toEqual([]);
    expect(await theIndex()).toMatchObject({
      unique: true,
      partialFilterExpression: { state: { $in: [...LIVE_PAYROLL_RUN_STATES] } },
    });

    // A database where the index never existed (staging until now) and two live runs of one period slipped in.
    await PayrollRun.collection.dropIndex('period_unique_live');
    const [a] = await PayrollRun.insertMany([
      runDoc(PERIOD, 'draft'),
      runDoc(PERIOD, 'paid'),
      runDoc('2026-09', 'draft'),
    ]);
    const refused = await ensureCollectionsAndIndexes();
    expect(refused.errors.map((e) => e.model)).toEqual(['PayrollRun']);
    expect(refused.errors[0]!.message).toMatch(/duplicate key/i);
    expect(await theIndex()).toBeUndefined();
    // Nothing was changed or deleted: both runs are still there and still read.
    expect(await PayrollRun.countDocuments({ period: PERIOD })).toBe(2);
    // Cancelling one (the HR manager's «إلغاء المسير») and running the baseline again builds it.
    await PayrollRun.updateOne({ _id: a!._id }, { $set: { state: 'cancelled' } });
    expect((await ensureCollectionsAndIndexes()).errors).toEqual([]);
    expect(await theIndex()).toBeDefined();
  });
});
