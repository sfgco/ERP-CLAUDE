import { describe, expect, it } from 'vitest';
import { act, conversation, csApi as api, csSetup } from '../../test/csFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Department } from '../../core/org/model';
import { ratingFacts } from './reads';

/**
 * CS-b — «رضاء العملاء» for Operations' monthly report [OPS §5; DECISIONS §44 Q23, O4]: Customer Service's ratings as a
 * whole, read as counts and a rate; negative is below Customer Service's satisfied level; nothing is «مكررة». Names are
 * invented.
 */
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

async function rated(token: string, score: number) {
  const c = (await api(token).post('/cs/conversations', conversation())).body;
  await act(token, c._id, { action: 'start' });
  await act(token, c._id, { action: 'complete', resolution: 'أُجيب عن الاستفسار' });
  const closed = await act(token, c._id, { action: 'close', rating: { score } });
  expect(closed.status, JSON.stringify(closed.body)).toBe(200);
}

describe('CS-b — Customer Service ratings as a whole, for Operations', () => {
  it('reviews, negative ones and the satisfied share as Customer Service counts them; repeated ones stay empty', async () => {
    const fx = await csSetup();
    for (const score of [5, 4, 2]) await rated(fx.t.arwa, score);
    // A conversation with no rating is no review.
    const open = (await api(fx.t.arwa).post('/cs/conversations', conversation())).body;
    expect(open._id).toBeTruthy();

    const facts = await ratingFacts(today(), today());
    expect(facts).toEqual({
      reviews: 3,
      negative: 1,
      satisfactionPct: 66.7,
      repeatedNegative: null,
      repeatedNegativePct: null,
      satisfiedFromScore: 4,
    });
    // The same rate as Customer Service's own measure «نسبة رضا العملاء».
    const kpi = await api(fx.t.muneera).get('/cs/kpi');
    expect(kpi.status, JSON.stringify(kpi.body).slice(0, 300)).toBe(200);
    expect(JSON.stringify(kpi.body)).toContain('66.7');

    // The level is Customer Service's setting, not a new one.
    await setSetting('cs.satisfiedFromScore', 5, SYSTEM_ACTOR);
    expect(await ratingFacts(today(), today())).toMatchObject({
      reviews: 3,
      negative: 2,
      satisfactionPct: 33.3,
      satisfiedFromScore: 5,
    });
    // A period with no rating: no rate, no zero.
    expect(await ratingFacts('2020-01-01', '2020-01-31')).toMatchObject({
      reviews: 0,
      negative: 0,
      satisfactionPct: null,
    });
    // Without Customer Service in the org chart, nothing is read.
    await Department.updateOne({ code: 'cs' }, { $set: { deletedAt: new Date() } });
    expect(await ratingFacts(today(), today())).toBeNull();
  });
});
