import { describe, expect, it } from 'vitest';
import { OpsJob, OpsVisit } from './model';
import { WeightReceipt } from './weights/model';
import {
  initiativeAtOps,
  opsApi as api,
  opsSetup,
  rentalAtOps,
  transferToOps,
  type OpsFx,
} from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';

/**
 * CAL-ops — «التقويم المشترك» for Operations [OPS §3; EP §13; DECISIONS §44 Q45 (a), Q46 (b); §40 Q23, Q24]: the
 * fourth rule shows Operations' visits to the members of the department whose request they serve — Sales, Sustainability,
 * and every transfer Customer Service sent — read-only and opening the request, a done visit with its recorded weight;
 * Operations' members get the entry and read their visits there. Nothing is copied.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const range = () =>
  `from=${encodeURIComponent(inHours(-48).toISOString())}&to=${encodeURIComponent(inHours(24 * 7).toISOString())}`;
type Item = { _id: string; title: string; readOnly: boolean; link?: { type: string; id: string } };
const shared = async (token: string): Promise<Item[]> => {
  const r = await api(token).get(`/calendar/events?${range()}&shared=true`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.items as Item[];
};

async function visit(fx: OpsFx, sourceType: string, id: string, type = 'collect') {
  const v = await api(fx.t.turki).post(`/ops/requests/${sourceType}/${id}/visits`, {
    type,
    scheduledStart: inHours(20).toISOString(),
    assigneeUserIds: [String(fx.u.fahad._id)],
  });
  expect(v.status, JSON.stringify(v.body)).toBe(201);
  return v.body as { _id: string; number: string };
}

describe('CAL-ops — Operations in «التقويم المشترك»', () => {
  it('each source department reads the visits of its own requests, read-only, opening the request; Operations reads all three; Marketing none', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    const ini = await initiativeAtOps(fx);
    const trf = await transferToOps(fx);
    await rebuildJobs();
    const vs = await visit(fx, 'sales_request', rental.id, 'deliver');
    const vi = await visit(fx, 'sus_initiative', ini.id);
    // A transfer's visit, written as Operations writes it (the transfer's own steps are Customer Service's tests).
    const job = await OpsJob.findOne({ sourceType: 'cs_transfer', sourceId: trf.id }).lean();
    expect(job).toBeTruthy();
    const vt = await OpsVisit.create({
      number: 'VST-2026-99001',
      jobId: job!._id,
      sourceType: 'cs_transfer',
      sourceId: trf.id,
      sourceNumber: trf.number,
      departmentCode: 'cs',
      type: 'collect',
      beneficiaryName: 'جهة تجريبية للعملاء',
      scheduledStart: inHours(-3),
      scheduledEnd: inHours(-2),
      state: 'done',
      assigneeUserIds: [fx.u.fahad._id],
    });
    await WeightReceipt.create({
      number: 'WRC-2026-99001',
      receivedOn: new Date().toISOString().slice(0, 10),
      period: new Date().toISOString().slice(0, 7),
      sourceType: 'cs_transfer',
      sourceId: trf.id,
      lines: [{ materialCode: 'paper', weightKg: 320 }],
      totalKg: 320,
      visitId: vt._id,
      byUserId: fx.u.fahad._id,
    });

    const sales = await shared(fx.t.sami);
    const mineS = sales.filter((i) => i._id.startsWith('shared-visit-'));
    expect(mineS.map((i) => i.link)).toEqual([
      { type: 'sales_request', id: rental.id, label: rental.number },
    ]);
    expect(mineS[0].readOnly).toBe(true);

    const sus = (await shared(fx.t.reem)).filter((i) => i._id.startsWith('shared-visit-'));
    expect(sus.map((i) => i.link?.type)).toEqual(['sustainability_initiative']);

    const cs = (await shared(fx.t.arwa)).filter((i) => i._id.startsWith('shared-visit-'));
    expect(cs.map((i) => i.link?.id)).toEqual([trf.id]);
    expect(cs[0].title).toContain('320 كجم');

    const ops = (await shared(fx.t.turki)).filter((i) => i._id.startsWith('shared-visit-'));
    expect(ops.map((i) => i.link?.id).sort()).toEqual([vs._id, vi._id, String(vt._id)].sort());
    expect(ops.every((i) => i.link?.type === 'ops_visit')).toBe(true);

    expect((await shared(fx.t.lama)).filter((i) => i._id.startsWith('shared-visit-'))).toEqual([]);
    // The entry shows to Operations' members by the rule (§40 Q24).
    expect((await api(fx.t.fahad).get('/calendar/shared/meta')).body).toMatchObject({ reader: true });
  });
});

describe('BD-r (b) — «القسم» on Operations’ items in «التقويم المشترك» [DECISIONS §35 BD-r (b)]', () => {
  it('a visit is Operations’ and its source department’s: the filter keeps it for those two only, for each reader', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    const ini = await initiativeAtOps(fx);
    await rebuildJobs();
    const vs = await visit(fx, 'sales_request', rental.id, 'deliver');
    const vi = await visit(fx, 'sus_initiative', ini.id);
    const visits = async (token: string, departmentId?: unknown) => {
      const r = await api(token).get(
        `/calendar/events?${range()}&shared=true${departmentId ? `&departmentId=${String(departmentId)}` : ''}`,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return (r.body.items as (Item & { departmentIds?: string[] })[]).filter((i) =>
        i._id.startsWith('shared-visit-'),
      );
    };
    const mine = await visits(fx.t.turki);
    expect(mine.find((i) => i.link?.id === vs._id)?.departmentIds?.sort()).toEqual(
      [String(fx.dept.ops._id), String(fx.dept.sales._id)].sort(),
    );
    expect(mine.find((i) => i.link?.id === vi._id)?.departmentIds?.sort()).toEqual(
      [String(fx.dept.ops._id), String(fx.dept.sustainability._id)].sort(),
    );
    // Operations reads both: «المبيعات» keeps the Sales visit, «التنمية» the initiative's, «التشغيل» both, Marketing none.
    expect((await visits(fx.t.turki, fx.dept.sales._id)).map((i) => i.link?.id)).toEqual([vs._id]);
    expect((await visits(fx.t.turki, fx.dept.sustainability._id)).map((i) => i.link?.id)).toEqual([vi._id]);
    expect((await visits(fx.t.turki, fx.dept.ops._id)).map((i) => i.link?.id).sort()).toEqual(
      [vs._id, vi._id].sort(),
    );
    expect(await visits(fx.t.turki, fx.dept.marketing._id)).toEqual([]);
    // Sales reads its own visit only, under «التشغيل» too — never the initiative's.
    expect((await visits(fx.t.sami, fx.dept.ops._id)).map((i) => i.link?.id)).toEqual([rental.id]);
    expect(await visits(fx.t.sami, fx.dept.sustainability._id)).toEqual([]);
  });
});
