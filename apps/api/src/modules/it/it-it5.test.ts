import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { IT_KPIS, IT_REPORTS } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { setSetting } from '../../core/settings/service';
import { Ticket } from '../tickets/model';
import { day, itAct, itApi as api, itSetup, itTicket, type ItFx } from '../../test/itFixtures';
import { ItAccessReview, ItBackup } from './security.model';

/**
 * IT it5 — «الأمن والصلاحيات»، لوحة التحكم، المؤشرات والتقارير [IT §7.5, §7.1, §7.2, §7.4; DECISIONS §32 Q25–Q30].
 * Every system, device, account and finding here is invented.
 */
type Card = { value: number | null; link: string };
type Kpi = { code: string; actual: number | null; basis: number; note: string; target: number | null; status: string; parts?: { labelAr: string; actual: number | null }[] };
const period = () => day(0).slice(0, 7);
const kpis = async (token: string) => {
  const res = await api(token).get(`/it/kpi?period=${period()}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return Object.fromEntries((res.body.items as Kpi[]).map((k) => [k.code, k])) as Record<string, Kpi>;
};
async function system(fx: ItFx, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.mohammed).post('/it/systems', { nameAr: `نظام تجريبي ${Math.floor(Math.random() * 1e6)}`, kindCode: 'internal', ownerUserId: String(fx.u.turki._id), critical: true, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; nameAr: string };
}
const item = (fx: ItFx, extra: Record<string, unknown> = {}) => ({
  kind: 'vulnerability',
  title: 'إصدار قديم من خادم الويب',
  severity: 'high',
  foundOn: day(-1),
  foundHow: 'فحص دوري للثغرات',
  ownerUserId: String(fx.u.turki._id),
  ...extra,
});
async function newItem(fx: ItFx, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.mohammed).post('/it/security/items', item(fx, extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; state: string; stateAr: string; updates: unknown[]; can: Record<string, boolean> };
}
const act = (token: string, id: string, body: Record<string, unknown>) => api(token).post(`/it/security/items/${id}/actions`, body);

describe('IT it5 — the security panel: who sees the platform\'s account facts [IT §7.5; DECISIONS §32 Q27]', () => {
  it('rows for the IT manager and the system admin, counts only for the executive, 403 to IT staff and everyone else', async () => {
    const fx = await itSetup();
    for (const who of ['faisal', 'admin'] as const) {
      const res = await api(fx.t[who]).get('/it/security/facts');
      expect(res.status, who).toBe(200);
      expect(res.body.rows, who).toBe(true);
      expect(res.body).toMatchObject({ counts: { lockedAccounts: expect.any(Number), activeSessions: expect.any(Number), withoutSecondFactor: expect.any(Number), endedServiceActive: expect.any(Number) } });
      expect(Array.isArray(res.body.activeSessions)).toBe(true);
      expect(res.body.activeSessions.length).toBeGreaterThan(0);
    }
    const ceo = await api(fx.t.ceo).get('/it/security/facts');
    expect(ceo.status).toBe(200);
    expect(ceo.body.rows).toBe(false);
    expect(ceo.body.activeSessions).toBeUndefined();
    expect(ceo.body.counts.activeSessions).toBeGreaterThan(0);
    const staff = await api(fx.t.mohammed).get('/it/security/facts');
    expect(staff.status).toBe(403);
    expect(staff.body.error.message).toContain('لمدير التقنية ومدير النظام');
    for (const who of ['omar', 'khalid', 'shahad'] as const) expect((await api(fx.t[who]).get('/it/security/facts')).status, who).toBe(403);
    // The register itself: IT, the executive and the admin read it; nobody else.
    for (const who of ['faisal', 'mohammed', 'ceo', 'admin'] as const) expect((await api(fx.t[who]).get('/it/security/items')).status, who).toBe(200);
    for (const who of ['omar', 'khalid', 'aziz'] as const) expect((await api(fx.t[who]).get('/it/security/items')).status, who).toBe(403);
    // The meta answer says what each one may open.
    expect((await api(fx.t.admin).get('/it/security/meta')).body).toMatchObject({ canWrite: false, accountRows: true, canReview: true });
    expect((await api(fx.t.mohammed).get('/it/security/meta')).body).toMatchObject({ canWrite: true, accountFacts: false, canReview: false });
    expect((await api(fx.t.ceo).get('/it/security/meta')).body).toMatchObject({ canWrite: false, accountFacts: true, accountRows: false, canReview: false });
    expect((await api(fx.t.admin).get('/it/meta')).body.admin).toBe(true);
  });

  it('an ended-service employee whose account is still active is shown; the second factor follows the setting', async () => {
    const fx = await itSetup();
    const { Employee } = await import('../hr/model');
    await Employee.updateOne({ userId: fx.u.turki._id }, { $set: { status: 'resigned' } });
    const facts = (await api(fx.t.faisal).get('/it/security/facts')).body;
    expect(facts.endedServiceActive.map((e: { userId: string }) => e.userId)).toContain(String(fx.u.turki._id));
    expect(facts.withoutSecondFactor).toHaveLength(0);
    await setSetting('auth.mfaRequiredRoles', ['executive'], SYSTEM_ACTOR);
    const after = (await api(fx.t.faisal).get('/it/security/facts')).body;
    expect(after.withoutSecondFactor.map((u: { userId: string }) => u.userId)).toContain(String(fx.u.ceo._id));
  });
});

describe('IT it5 — vulnerabilities and incidents [IT §7.5; DECISIONS §32 Q25]', () => {
  it('IT records them; the executive and the admin read and cannot write — refused before the body is read', async () => {
    const fx = await itSetup();
    const ceo = await api(fx.t.ceo).post('/it/security/items', {});
    expect(ceo.status).toBe(403);
    expect(ceo.body.error.message).toContain('تطّلع على سجل الأمن ولا تكتب');
    expect((await api(fx.t.admin).post('/it/security/items', {})).body.error.message).toContain('لمدير النظام الاطلاع');
    expect((await api(fx.t.omar).post('/it/security/items', {})).status).toBe(403);
    const bad = await api(fx.t.mohammed).post('/it/security/items', {});
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['kind', 'title', 'severity', 'foundOn', 'foundHow', 'ownerUserId']));
    expect((await api(fx.t.mohammed).post('/it/security/items', item(fx, { foundOn: day(2) }))).body.error.message).toContain('المستقبل');
    expect((await api(fx.t.mohammed).post('/it/security/items', item(fx, { ownerUserId: String(fx.u.omar._id) }))).body.error.message).toContain('من موظفي التقنية');
    const x = await newItem(fx);
    expect(x.number).toMatch(/^SEC-\d{4}-00001$/);
    expect(x).toMatchObject({ state: 'open', stateAr: 'مفتوحة' });
    expect((await act(fx.t.ceo, x._id, { action: 'close', note: 'تم' })).status).toBe(403);
    expect((await act(fx.t.admin, x._id, {})).status).toBe(403);
    expect(await AuditLog.countDocuments({ resource: 'it.security', action: 'create' })).toBe(1);
  });

  it('«مفتوحة → قيد المعالجة → مغلقة»: closing needs what was done, reopening its reason; the trail only grows', async () => {
    const fx = await itSetup();
    const x = await newItem(fx);
    const started = await act(fx.t.turki, x._id, { action: 'start' });
    expect(started.body).toMatchObject({ state: 'in_progress', stateAr: 'قيد المعالجة' });
    expect((await act(fx.t.turki, x._id, { action: 'start' })).body.error.message).toContain('«مفتوحة» فقط');
    const noNote = await act(fx.t.turki, x._id, { action: 'close' });
    expect(noNote.status).toBe(400);
    expect(noNote.body.error.details[0].message).toBe('اكتب ما الذي تم لمعالجتها قبل الإغلاق');
    const closed = await act(fx.t.turki, x._id, { action: 'close', note: 'حُدّث الخادم إلى الإصدار المدعوم وأعيد الفحص' });
    expect(closed.body).toMatchObject({ state: 'closed', stateAr: 'مغلقة', can: { reopen: true, close: false } });
    expect((await act(fx.t.turki, x._id, { action: 'note', note: 'ملاحظة متأخرة' })).body.error.message).toContain('أعد فتحه');
    expect((await act(fx.t.turki, x._id, { action: 'reopen' })).body.error.details[0].message).toBe('سبب إعادة الفتح مطلوب');
    const reopened = await act(fx.t.faisal, x._id, { action: 'reopen', note: 'ظهرت الثغرة في الفحص التالي' });
    expect(reopened.body).toMatchObject({ state: 'open', closedAt: null });
    expect(reopened.body.updates.map((u: { action: string }) => u.action)).toEqual(['opened', 'start', 'close', 'reopen']);
    expect((await act(fx.t.turki, x._id, { action: 'reopen', note: 'مرة أخرى' })).body.error.message).toContain('غير مغلق');
    // No route edits or deletes an item.
    expect((await api(fx.t.faisal).patch(`/it/security/items/${x._id}`, { title: 'عنوان آخر' })).status).toBe(404);
  });

  it('a critical one tells the IT manager and the system admins at once', async () => {
    const fx = await itSetup();
    const x = await newItem(fx, { kind: 'incident', severity: 'critical', title: 'دخول غير مصرح به إلى حساب بريد' });
    const told = await Notification.find({ type: 'it.security.critical' }).lean();
    expect(told.map((n) => String(n.userId)).sort()).toEqual([String(fx.u.faisal._id), String(fx.u.admin._id)].sort());
    expect(told[0]).toMatchObject({ link: `/it/security/items/${x._id}` });
    await newItem(fx, { severity: 'low' });
    expect(await Notification.countDocuments({ type: 'it.security.critical' })).toBe(2);
  });
});

describe('IT it5 — backups and access reviews [IT §7.5; DECISIONS §32 Q26, Q27]', () => {
  it('a backup run is appended per system; a failure says why; «فائت» only with the owner\'s days', async () => {
    const fx = await itSetup();
    const s = await system(fx);
    expect((await api(fx.t.ceo).post('/it/security/backups', {})).status).toBe(403);
    expect((await api(fx.t.admin).post('/it/security/backups', {})).status).toBe(403);
    const failed = await api(fx.t.mohammed).post('/it/security/backups', { systemId: s._id, day: day(0), kind: 'full', result: 'failed' });
    expect(failed.status).toBe(400);
    expect(failed.body.error.details[0].message).toBe('اكتب سبب فشل النسخة');
    expect((await api(fx.t.mohammed).post('/it/security/backups', { systemId: s._id, day: day(1), kind: 'full', result: 'success' })).body.error.message).toContain('المستقبل');
    const ok = await api(fx.t.mohammed).post('/it/security/backups', { systemId: s._id, day: day(-5), kind: 'full', result: 'success', restoreResult: 'success' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    let row = ok.body.systems.find((x: { systemId: string }) => x.systemId === s._id);
    expect(row).toMatchObject({ lastSuccess: day(-5), runs: 1, expectedEveryDays: null, missed: false });
    await api(fx.t.turki).post('/it/security/backups', { systemId: s._id, day: day(0), kind: 'incremental', result: 'failed', note: 'امتلأت مساحة التخزين' });
    await setSetting('it.backups.expectedEveryDays' as never, { [s._id]: 2 } as never, SYSTEM_ACTOR);
    row = (await api(fx.t.ceo).get('/it/security/backups')).body.systems.find((x: { systemId: string }) => x.systemId === s._id);
    expect(row).toMatchObject({ lastSuccess: day(-5), lastDay: day(0), runs: 2, expectedEveryDays: 2, missed: true });
    expect(await ItBackup.countDocuments()).toBe(2);
    expect((await api(fx.t.faisal).patch('/it/security/backups', {})).status).toBe(404);
  });

  it('reviews are written by the IT manager or the system admin; the reviewer is never one of the accounts reviewed', async () => {
    const fx = await itSetup();
    expect((await api(fx.t.mohammed).get('/it/security/reviews')).status).toBe(403);
    expect((await api(fx.t.mohammed).post('/it/security/reviews', {})).status).toBe(403);
    expect((await api(fx.t.ceo).post('/it/security/reviews', {})).body.error.message).toContain('ولا تسجّلها');
    expect((await api(fx.t.ceo).get('/it/security/reviews')).status).toBe(200);
    const bad = await api(fx.t.faisal).post('/it/security/reviews', { day: day(0), scope: 'department', findings: 'لا شيء' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0].message).toBe('حدّد الدور أو القسم أو النظام');
    const self = await api(fx.t.faisal).post('/it/security/reviews', { day: day(0), scope: 'department', scopeRef: String(fx.dept.it._id), findings: 'راجعت صلاحيات القسم' });
    expect(self.status).toBe(400);
    expect(self.body.error.message).toContain('لا يراجع المراجع صلاحيات نفسه');
    expect((await api(fx.t.faisal).post('/it/security/reviews', { day: day(0), scope: 'role', scopeRef: 'it_manager', findings: 'مراجعة' })).body.error.message).toContain('لا يراجع المراجع');
    // The admin is outside IT: he reviews IT's accounts.
    const dept = await api(fx.t.admin).post('/it/security/reviews', { day: day(0), scope: 'department', scopeRef: String(fx.dept.it._id), findings: 'حسابات القسم مطابقة للأدوار', nextReviewOn: day(90) });
    expect(dept.status, JSON.stringify(dept.body)).toBe(201);
    expect(dept.body.items[0]).toMatchObject({ accountsReviewed: 3, excludesReviewer: false, scopeLabelAr: 'قسم: التقنية' });
    // «كل الحسابات» covers everyone but the reviewer.
    const all = await api(fx.t.faisal).post('/it/security/reviews', { day: day(0), scope: 'all', findings: 'حساب موظف منتهي الخدمة ما زال نشطاً', actions: 'عُطّل الحساب من شاشة المستخدمين' });
    expect(all.status).toBe(201);
    expect(all.body.items[0]).toMatchObject({ scope: 'all', excludesReviewer: true, accountsReviewed: Object.keys(fx.u).length - 1 });
    expect((await api(fx.t.faisal).post('/it/security/reviews', { day: day(0), scope: 'system', scopeRef: String(fx.dept.it._id), findings: 'حسابات النظام مطابقة' })).body.error.message).toContain('سجل الأنظمة');
    // «مستحقة» only with the owner's days.
    expect(all.body).toMatchObject({ everyDays: null, due: false });
    await setSetting('it.accessReviews.everyDays' as never, 1 as never, SYSTEM_ACTOR);
    expect((await api(fx.t.faisal).get('/it/security/reviews')).body).toMatchObject({ everyDays: 1, due: false });
    expect(await ItAccessReview.countDocuments()).toBe(2);
    expect(await AuditLog.countDocuments({ resource: 'it.access_reviews' })).toBe(2);
  });
});

describe('IT it5 — the dashboard: each card equals the list it opens [IT §7.5; plan §7.1]', () => {
  it('per role: the IT manager, IT staff and the executive see the same totals as the lists; the admin sees the security panel only; others are refused', async () => {
    const fx = await itSetup();
    const t1 = await itTicket(fx.t.omar);
    await itTicket(fx.t.khalid, { subject: 'الشبكة بطيئة', fields: { itType: 'network' }, priority: 'urgent' });
    await itAct(fx.t.faisal, 'ticket', t1._id, { action: 'assign', values: { assigneeId: String(fx.u.mohammed._id) } });
    await api(fx.t.mohammed).post('/it/assets', { typeCode: 'laptop', serialNumber: 'SN-DASH-1', receivedAt: day(-10) });
    const a2 = await api(fx.t.mohammed).post('/it/assets', { typeCode: 'printer', serialNumber: 'SN-DASH-2', receivedAt: day(-10) });
    expect(a2.status, JSON.stringify(a2.body)).toBe(201);
    await newItem(fx);
    await newItem(fx, { kind: 'incident', severity: 'medium' });
    for (const who of ['faisal', 'mohammed', 'ceo'] as const) {
      const token = fx.t[who];
      const d = await api(token).get('/it/dashboard');
      expect(d.status, who).toBe(200);
      expect(d.body.scope).toBe('it');
      const total = async (path: string) => (await api(token).get(path)).body.total as number;
      expect(d.body.summary.openRequests.value, who).toBe(await total('/it/support?open=true'));
      expect(d.body.summary.openRequests.value).toBe(2);
      for (const [s, c] of Object.entries(d.body.support.byStatus as Record<string, Card>)) expect(c.value, `${who} ${s}`).toBe(await total(`/it/support?status=${s}`));
      for (const [p, c] of Object.entries(d.body.support.byPriority as Record<string, Card>)) expect(c.value, `${who} ${p}`).toBe(await total(c.link.replace('/it/support', '/it/support')));
      expect(d.body.support.unassigned.value).toBe(await total('/it/support?unassigned=true'));
      // «متأخر» needs the owner's target times: none while they are empty.
      expect(d.body.summary.lateRequests).toMatchObject({ value: 0, targetsSet: false });
      for (const [s, c] of Object.entries(d.body.assets.byStatus as Record<string, Card>)) expect(c.value, `${who} ${s}`).toBe(await total(`/it/assets?status=${s}`));
      expect(d.body.assets.byType.laptop.value).toBe(await total('/it/assets?typeCode=laptop'));
      expect(d.body.assets.inStock.value).toBe(await total('/it/assets?holder=free'));
      expect(d.body.assets.warrantySoon.value).toBeNull();
      const projects = (await api(token).get('/it/projects')).body;
      for (const [s, c] of Object.entries(d.body.projects.byState as Record<string, Card>)) expect(c.value, `${who} ${s}`).toBe(projects.counts[s] ?? 0);
      const open = (await api(token).get('/it/security/items?open=true')).body;
      expect(d.body.security.openVulnerabilities.value).toBe(open.counts.vulnerabilities);
      expect(d.body.security.incidents.value).toBe(1);
      expect(d.body.summary.openSecurityItems.value).toBe(open.items.length);
      expect(d.body.security.bySeverity.high.value).toBe((await api(token).get('/it/security/items?severity=high&open=true')).body.items.length);
      // Account facts on the panel: counts for the manager and the executive, nothing for IT staff.
      if (who === 'mohammed') expect(d.body.security.accountFacts).toBeNull();
      else expect(d.body.security.accountFacts.endedServiceActive).toMatchObject({ value: expect.any(Number) });
      expect(d.body.reports.kpis).toHaveLength(IT_KPIS.length);
      // QA-e: «أعطال هذا الشهر» opens the month's outages; «جاهزية الأنظمة» the critical systems it counts.
      const monthFirst = `${day(0).slice(0, 8)}01`;
      expect(d.body.networks.outagesThisMonth.link).toBe(`/it/outages?from=${monthFirst}`);
      expect(d.body.networks.outagesThisMonth.value).toBe((await api(token).get(`/it/outages?from=${monthFirst}`)).body.items.length);
      expect((await kpis(token))['it.k8_availability']).toMatchObject({ drill: '/it/systems?critical=true' });
    }
    const admin = await api(fx.t.admin).get('/it/dashboard');
    expect(admin.status).toBe(200);
    expect(admin.body.scope).toBe('admin');
    expect(admin.body.summary).toBeUndefined();
    expect(admin.body.security.openVulnerabilities.value).toBe(1);
    for (const who of ['omar', 'khalid', 'shahad'] as const) {
      const res = await api(fx.t[who]).get('/it/dashboard');
      expect(res.status, who).toBe(403);
      expect(res.body.error.message).toContain('لوحة التقنية');
    }
  });
});

describe('IT it5 — the KPIs [IT §7.1, §7.2, §7.4; plan §7.2; DECISIONS §32 Q29]', () => {
  it('computed from the records; K3 and K11 stay empty on empty rules; targets are empty until the IT manager sets them', async () => {
    const fx = await itSetup();
    let k = await kpis(fx.t.faisal);
    expect(Object.keys(k)).toEqual(IT_KPIS.map((x) => x.code));
    expect(k['it.k1_resolution_hours']).toMatchObject({ actual: null, basis: 0, target: null });
    expect(k['it.k3_late_rate'].actual).toBeNull();
    expect(k['it.k3_late_rate'].note).toContain('فارغ حتى يحدد المالك');
    expect(k['it.k11_preventive'].actual).toBeNull();
    expect(k['it.k8_availability'].actual).toBeNull();

    // One request resolved after 3 hours and closed by its requester with 5; another still open.
    const t1 = await itTicket(fx.t.omar);
    await itTicket(fx.t.khalid, { subject: 'لا يفتح البريد', fields: { itType: 'software' } });
    // `createdAt` is immutable through the model; the test backdates the stored document.
    await Ticket.collection.updateOne({ _id: new Types.ObjectId(t1._id) }, { $set: { createdAt: new Date(Date.now() - 3 * 3_600_000) } });
    await itAct(fx.t.faisal, 'ticket', t1._id, { action: 'assign', values: { assigneeId: String(fx.u.mohammed._id) } });
    expect((await itAct(fx.t.mohammed, 'ticket', t1._id, { action: 'resolve', values: { resolution: 'استُبدل خرطوش الحبر' } })).status).toBe(200);
    expect((await api(fx.t.omar).post(`/tickets/${t1._id}/transition`, { transition: 'close', rating: { score: 5 } })).status).toBe(200);
    k = await kpis(fx.t.ceo);
    expect(k['it.k1_resolution_hours'].actual).toBeGreaterThanOrEqual(2.9);
    expect(k['it.k1_resolution_hours'].basis).toBe(1);
    expect(k['it.k4_confirmed_close']).toMatchObject({ actual: 100, basis: 1 });
    expect(k['it.k5_closure_rate']).toMatchObject({ actual: 50, basis: 2 });
    expect(k['it.k10_satisfaction']).toMatchObject({ actual: 100, basis: 1 });
    expect(k['it.k10_satisfaction'].parts?.[0].actual).toBe(5);
    expect(k['it.k3_late_rate'].actual).toBeNull();
    // The owner's target times turn K3 on: resolved in 3 hours against 1 → late.
    await setSetting('it.support.targetHours' as never, { high: 1 } as never, SYSTEM_ACTOR);
    expect((await kpis(fx.t.faisal))['it.k3_late_rate']).toMatchObject({ actual: 100, basis: 1 });

    // K8: a critical system with an outage of an hour is below 100.
    const s = await system(fx);
    expect((await kpis(fx.t.faisal))['it.k8_availability'].actual).toBe(100);
    const started = new Date(Math.max(Date.now() - 3_600_000, new Date(`${period()}-01T00:00:00+03:00`).getTime() + 60_000)).toISOString();
    const o = await api(fx.t.mohammed).post('/it/outages', { kindCode: 'system', title: 'توقف الخادم', startedAt: started, systemIds: [s._id] });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect((await kpis(fx.t.faisal))['it.k8_availability'].actual).toBeLessThan(100);

    // K9: two vulnerabilities this month, one closed → 50%.
    const v = await newItem(fx);
    await newItem(fx, { title: 'منفذ مفتوح غير مستخدم' });
    await act(fx.t.turki, v._id, { action: 'close', note: 'أُغلق المنفذ وأعيد الفحص' });
    expect((await kpis(fx.t.faisal))['it.k9_vuln_closure']).toMatchObject({ actual: 50, basis: 2 });

    // K11: a laptop due for preventive maintenance today, with the owner's interval; done yesterday → on time.
    const a = await api(fx.t.mohammed).post('/it/assets', { typeCode: 'laptop', serialNumber: 'SN-PM-1', receivedAt: day(-10) });
    expect(a.status).toBe(201);
    await setSetting('it.assets.preventiveIntervalDays' as never, { laptop: 10 } as never, SYSTEM_ACTOR);
    expect((await kpis(fx.t.faisal))['it.k11_preventive']).toMatchObject({ actual: 0, basis: 1 });
    expect((await api(fx.t.mohammed).post(`/it/assets/${a.body._id}/maintenance`, { kind: 'preventive', day: day(-1), description: 'تنظيف وفحص', byUserId: String(fx.u.turki._id) })).status).toBe(201);
    expect((await kpis(fx.t.faisal))['it.k11_preventive']).toMatchObject({ actual: 100, basis: 1 });

    // Only IT and the executive read the KPIs.
    for (const who of ['omar', 'khalid', 'admin'] as const) expect((await api(fx.t[who]).get('/it/kpi')).status, who).toBe(403);
    expect((await api(fx.t.faisal).get('/it/kpi?period=2026-13')).status).toBe(400);
  });

  it('targets: the IT manager sets them as append-only versions with a reason on change; staff and the executive are refused first', async () => {
    const fx = await itSetup();
    for (const who of ['mohammed', 'ceo', 'admin', 'omar'] as const) expect((await api(fx.t[who]).post('/it/targets', {})).status, who).toBe(403);
    expect((await api(fx.t.ceo).post('/it/targets', {})).body.error.message).toContain('المستهدفات لمدير التقنية');
    expect((await api(fx.t.faisal).post('/it/targets', {})).status).toBe(400);
    const p = period();
    expect((await api(fx.t.faisal).post('/it/targets', { kpiCode: 'it.k5_closure_rate', period: p, value: 120 })).body.error.message).toContain('لا تتجاوز 100');
    expect((await api(fx.t.faisal).post('/it/targets', { kpiCode: 'it.k5_closure_rate', period: p, value: 90 })).status).toBe(201);
    expect((await api(fx.t.faisal).post('/it/targets', { kpiCode: 'it.k5_closure_rate', period: p, value: 90 })).body.error.message).toContain('مطابقة');
    expect((await api(fx.t.faisal).post('/it/targets', { kpiCode: 'it.k5_closure_rate', period: p, value: 85 })).body.error.message).toContain('سبب');
    expect((await api(fx.t.faisal).post('/it/targets', { kpiCode: 'it.k5_closure_rate', period: p, value: 85, reason: 'فريق أصغر هذا الشهر' })).body.version).toBe(2);
    const k = await kpis(fx.t.ceo);
    expect(k['it.k5_closure_rate'].target).toBe(85);
    expect(k['it.k1_resolution_hours'].target).toBeNull();
    expect((await api(fx.t.mohammed).get('/it/targets')).body.items).toMatchObject([{ value: 85, version: 2, previousValue: 90, reason: 'فريق أصغر هذا الشهر' }, { value: 90, version: 1 }]);
    expect(await AuditLog.countDocuments({ resource: 'it.kpi' })).toBe(2);
  });
});

describe('IT it5 — the ten reports [IT §7.5; plan §7.3; DECISIONS §32 Q30]', () => {
  it('the IT manager and the executive export; IT staff, other departments and Finance do not; each report answers with the filters', async () => {
    const fx = await itSetup();
    await itTicket(fx.t.omar);
    await api(fx.t.mohammed).post('/it/assets', { typeCode: 'laptop', serialNumber: 'SN-REP-1', receivedAt: day(-3) });
    await newItem(fx);
    const s = await system(fx);
    await api(fx.t.mohammed).post('/it/security/backups', { systemId: s._id, day: day(0), kind: 'full', result: 'success' });
    const res = await api(fx.t.faisal).get('/export/resources');
    expect(res.status).toBe(200);
    expect(res.body.items.filter((r: { resource: string }) => r.resource.startsWith('it.report.')).map((r: { resource: string }) => r.resource)).toEqual(IT_REPORTS.map((r) => r.resource));
    for (const token of [fx.t.mohammed, fx.t.khalid, fx.t.aziz]) {
      const other = await api(token).get('/export/resources');
      expect(other.status === 403 || !other.body.items.some((r: { resource: string }) => r.resource.startsWith('it.report.'))).toBe(true);
    }
    const run = async (token: string, resource: string, filters: Record<string, unknown> = {}) => {
      const fields = (res.body.items.find((r: { resource: string }) => r.resource === resource) as { fields: { key: string }[] }).fields.map((f) => f.key);
      return api(token).post('/export', { resource, fields, filters, format: 'preview', limit: 500 });
    };
    expect((await run(fx.t.mohammed, 'it.report.support')).status).toBe(403);
    expect((await run(fx.t.khalid, 'it.report.assets')).status).toBe(403);
    for (const r of IT_REPORTS) {
      const out = await run(fx.t.ceo, r.resource, { from: day(-1), to: day(0) });
      expect(out.status, `${r.resource} ${JSON.stringify(out.body).slice(0, 300)}`).toBe(200);
    }
    expect((await run(fx.t.faisal, 'it.report.support')).body.total).toBe(1);
    expect((await run(fx.t.faisal, 'it.report.support', { from: day(1), to: day(2) })).body.total).toBe(0);
    expect((await run(fx.t.faisal, 'it.report.assets')).body.total).toBe(1);
    expect((await run(fx.t.faisal, 'it.report.security')).body.total).toBe(2);
    expect((await run(fx.t.faisal, 'it.report.systems')).body.total).toBe(1);
    expect((await run(fx.t.faisal, 'it.report.support', { from: day(1), to: day(0) })).status).toBe(400);
    expect(await AuditLog.countDocuments({ resource: 'it.reports', action: 'export' })).toBeGreaterThan(0);
  });
});
