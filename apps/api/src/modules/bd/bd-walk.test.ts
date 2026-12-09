import { describe, expect, it } from 'vitest';
import { bdApi as api, bdSetup, dayFromToday, type BdFx } from '../../test/bdFixtures';

/**
 * The owner's walk of Business Development, 2026-12-09 [BD; DECISIONS §35 «after the walk»] — the API's points:
 *  4. «الفرص والشراكات»: a second opportunity for an entity that already has one open or handed over is registered with a
 *     warning that names it — never refused.
 *  5. A non-BD employee sees only the BD projects, tasks and actions where they are the responsible.
 * Points 1–3 are the web's (apps/web/src/test/bd-walk.test.ts). Invented data only.
 */
type Same = { _id: string; number: string; stateAr: string };
const numbers = (items: Same[]) => items.map((g) => g.number);

async function growth(fx: BdFx, partyName: string, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.raghad).post('/bd/growth', { kind: 'commercial', title: 'توريد حاويات لمجمع سكني', description: 'مجمع سكني تجريبي يطلب حاويات فرز', partyName, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; state: string; sameParty: Same[] };
}

describe('BD walk, point 4 — «الفرص والشراكات»: the same entity twice is a warning, never a refusal', () => {
  it('the second opportunity is registered and names the first, whatever the spelling; dropped ones do not count; handed-over ones do', async () => {
    const fx = await bdSetup();
    const first = await growth(fx, 'شركة المجمع التجريبي');
    expect(first.sameParty).toEqual([]);

    // The form asks while the name is typed: ة/ه, extra spaces and case are the same entity.
    const check = await api(fx.t.raghad).get(`/bd/growth/same-party?partyName=${encodeURIComponent('  شركه   المجمع التجريبي ')}`);
    expect(check.status).toBe(200);
    expect(numbers(check.body.items)).toEqual([first.number]);
    expect((await api(fx.t.raghad).get(`/bd/growth/same-party?partyName=${encodeURIComponent('جهة أخرى تجريبية')}`)).body.items).toEqual([]);

    // Registered anyway (201), with the warning on the record.
    const second = await growth(fx, 'شركه المجمع  التجريبي', { departmentId: String(fx.dept.sales._id) });
    expect(numbers(second.sameParty)).toEqual([first.number]);
    expect(second.sameParty[0].stateAr).toBe('مرصودة');
    expect(numbers((await api(fx.t.raghad).get(`/bd/growth/${first._id}`)).body.sameParty)).toEqual([second.number]);

    // A dropped opportunity is not the entity's any more.
    const third = await growth(fx, 'شركة المجمع التجريبي');
    expect(numbers(third.sameParty)).toEqual([first.number, second.number]);
    expect((await api(fx.t.raghad).post(`/bd/growth/${third._id}/actions/drop`, { note: 'مكررة مع فرصة قائمة' })).body.state).toBe('dropped');
    expect(numbers((await api(fx.t.raghad).get(`/bd/growth/${first._id}`)).body.sameParty)).toEqual([second.number]);

    // A handed-over one still counts, shown with its state.
    expect((await api(fx.t.nawaf).post(`/bd/growth/${first._id}/actions/approve`, {})).body.state).toBe('approved');
    expect((await api(fx.t.raghad).post(`/bd/growth/${first._id}/actions/handover`, { to: 'sales' })).body.state).toBe('handed_over');
    const seen = (await api(fx.t.raghad).get(`/bd/growth/${second._id}`)).body.sameParty as Same[];
    expect(seen.map((g) => [g.number, g.stateAr])).toEqual([[first.number, 'محالة']]);
  });

  it('BD and the executive see the warning; the concerned manager reads the record without it; the check is BD\'s, in Arabic', async () => {
    const fx = await bdSetup();
    const first = await growth(fx, 'مؤسسة الفرز التجريبية');
    const second = await growth(fx, 'مؤسسة الفرز التجريبية', { departmentId: String(fx.dept.sales._id) });
    expect(numbers((await api(fx.t.ceo).get(`/bd/growth/${second._id}`)).body.sameParty)).toEqual([first.number]);
    const manager = await api(fx.t.sultan).get(`/bd/growth/${second._id}`);
    expect(manager.status).toBe(200);
    expect(manager.body.sameParty).toEqual([]);
    for (const who of ['reem', 'sultan', 'ceo'] as const) {
      const res = await api(fx.t[who]).get(`/bd/growth/same-party?partyName=${encodeURIComponent('مؤسسة الفرز التجريبية')}`);
      expect(res.status, who).toBe(403);
      expect(res.body.error.message, who).toMatch(/[؀-ۿ]/);
    }
  });
});

describe('BD walk, point 5 — a non-BD employee sees only the BD work they are responsible for', () => {
  it('projects, stage tasks, plan activities, risks and recommendations: reem sees hers, majed his, rashed none; each acts on their own only', async () => {
    const fx = await bdSetup();
    const sales = String(fx.dept.sales._id);
    const reemId = String(fx.u.reem._id);
    const majedId = String(fx.u.majed._id);
    const project = async (responsibleUserId: string, nameAr: string) => {
      const res = await api(fx.t.raghad).post('/bd/projects', { nameAr, goal: 'تقليل مدة إصدار العروض', departmentId: sales, responsibleUserId, startDate: dayFromToday(0), endDate: dayFromToday(30) });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body as { _id: string; number: string };
    };
    const pReem = await project(reemId, 'مشروع عروض الأسعار');
    const pMajed = await project(majedId, 'مشروع متابعة العملاء');
    // A stage of each project, assigned to its responsible.
    for (const [p, who] of [[pReem, reemId], [pMajed, majedId]] as const) {
      const res = await api(fx.t.raghad).post(`/bd/projects/${p._id}/tasks`, { title: 'جمع بيانات المرحلة الأولى', assigneeUserId: who, dueDate: dayFromToday(7), priority: 'medium' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    // One plan with an activity for each of them; a risk and a recommendation for each.
    const plan = await api(fx.t.raghad).post('/bd/plans', { title: 'خطة المبيعات التجريبية', year: Number(dayFromToday(0).slice(0, 4)), scopeDepartmentId: sales });
    expect(plan.status).toBe(201);
    for (const who of [reemId, majedId]) {
      const res = await api(fx.t.raghad).post(`/bd/plans/${plan.body._id}/activities`, { title: 'تدريب الفريق على النموذج', departmentId: sales, responsibleUserId: who, startDate: dayFromToday(0), endDate: dayFromToday(20), weight: 1 });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    expect((await api(fx.t.nawaf).post(`/bd/plans/${plan.body._id}/actions/approve`, {})).body.state).toBe('approved');
    const risk = async (ownerUserId: string) =>
      (await api(fx.t.raghad).post('/bd/risks', { kind: 'challenge', title: 'تأخر اعتماد العروض', description: 'اعتماد يدوي', departmentId: sales, likelihood: 'medium', impact: 'high', ownerUserId, deadline: dayFromToday(10) })).body as { _id: string; number: string };
    const rReem = await risk(reemId);
    const rMajed = await risk(majedId);
    const rec = async (responsibleUserId: string) => {
      const res = await api(fx.t.raghad).post('/bd/recommendations', { text: 'اعتماد نموذج موحد لعروض الأسعار', source: 'analysis', departmentId: sales, responsibleUserId, dueDate: dayFromToday(15) });
      await api(fx.t.nawaf).post(`/bd/recommendations/${res.body._id}/actions/approve`, {});
      return res.body as { _id: string; number: string };
    };
    const cReem = await rec(reemId);
    const cMajed = await rec(majedId);
    // A development opportunity and a growth opportunity: BD's own, no responsible outside BD.
    await api(fx.t.raghad).post('/bd/improvements', { title: 'اعتماد العروض من النظام', description: 'بدل البريد', kind: 'process', departmentId: sales, source: 'analysis' });
    await growth(fx, 'شركة تجريبية للحاويات', { departmentId: sales });

    const list = async (who: 'reem' | 'majed' | 'rashed', path: string) => {
      const res = await api(fx.t[who]).get(path);
      expect(res.status, `${who} ${path}`).toBe(200);
      return (res.body.items as { number: string }[]).map((x) => x.number).sort();
    };
    // Projects.
    expect(await list('reem', '/bd/projects')).toEqual([pReem.number]);
    expect(await list('majed', '/bd/projects')).toEqual([pMajed.number]);
    expect(await list('rashed', '/bd/projects')).toEqual([]);
    expect((await api(fx.t.reem).get(`/bd/projects/${pMajed._id}`)).status).toBe(404);
    expect((await api(fx.t.reem).post(`/bd/projects/${pMajed._id}/start`)).status).toBe(404);
    expect((await api(fx.t.reem).get(`/bd/projects/${pReem._id}`)).body.can).toMatchObject({ start: true, obstacle: true, edit: false, addTask: false, complete: false });

    // Tasks: «إدارة المهام» is BD's screen; each sees their own stage in «مهامي».
    expect((await api(fx.t.reem).get('/bd/tasks')).status).toBe(403);
    const mine = async (who: 'reem' | 'majed') => ((await api(fx.t[who]).get('/tasks?limit=50')).body.items as { assigneeId: string; source?: { type: string; id: string } }[]).filter((t) => t.source?.type === 'bd_project');
    const reemTasks = await mine('reem');
    expect(reemTasks.map((t) => [t.assigneeId, t.source!.id])).toEqual([[reemId, pReem._id]]);
    expect((await mine('majed')).map((t) => t.source!.id)).toEqual([pMajed._id]);

    // Plans: the plan with her activity; only her activity moves.
    expect(await list('reem', '/bd/plans')).toEqual([plan.body.number]);
    expect(await list('rashed', '/bd/plans')).toEqual([]);
    const acts = (await api(fx.t.reem).get(`/bd/plans/${plan.body._id}`)).body.activities as { seq: number; responsibleUserId: string }[];
    const own = acts.find((a) => a.responsibleUserId === reemId)!;
    const other = acts.find((a) => a.responsibleUserId === majedId)!;
    expect((await api(fx.t.reem).post(`/bd/plans/${plan.body._id}/activities/${other.seq}/state`, { state: 'done' })).status).toBe(403);
    expect((await api(fx.t.reem).post(`/bd/plans/${plan.body._id}/activities/${own.seq}/state`, { state: 'done' })).status).toBe(200);

    // Risks: hers, and her actions on it; his is not found.
    expect(await list('reem', '/bd/risks')).toEqual([rReem.number]);
    expect(await list('majed', '/bd/risks')).toEqual([rMajed.number]);
    expect(((await api(fx.t.reem).get(`/bd/risks/${rReem._id}`)).body.actions as { code: string }[]).map((a) => a.code).sort()).toEqual(['treat', 'treated']);
    expect((await api(fx.t.reem).get(`/bd/risks/${rMajed._id}`)).status).toBe(404);
    expect((await api(fx.t.reem).post(`/bd/risks/${rMajed._id}/actions/treat`, {})).status).toBe(404);

    // Recommendations: hers only; she has no BD action on it (her follow-up task is her work).
    expect(await list('reem', '/bd/recommendations')).toEqual([cReem.number]);
    expect(await list('majed', '/bd/recommendations')).toEqual([cMajed.number]);
    expect((await api(fx.t.reem).get(`/bd/recommendations/${cMajed._id}`)).status).toBe(404);
    expect((await api(fx.t.reem).get(`/bd/recommendations/${cReem._id}`)).body.actions).toEqual([]);

    // Development and growth opportunities have no responsible outside BD: none for a Sales employee.
    expect(await list('reem', '/bd/improvements')).toEqual([]);
    expect(await list('reem', '/bd/growth')).toEqual([]);

    // The concerned department's manager reads his department's records (the read rule of b3–b4); another department's employee none.
    expect(await list('rashed', '/bd/recommendations')).toEqual([]);
    expect((await api(fx.t.sultan).get('/bd/projects')).body.items).toHaveLength(2);
  });
});
