import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { Party } from '../../core/parties/model';
import { DocumentRecord } from '../../core/documents/model';
import { makeDepartment, makeUser, loginAs } from '../../test/helpers';
import { Lead } from '../crm/model';
import { SusEntity, SusPartnership } from '../sustainability/model';
import { bdApi as api, bdFile, bdSetup, expectArabicOnEmptyBodies, messagesOf, english, type BdFx } from '../../test/bdFixtures';

/**
 * Business Development b5 [BD §1.7; DECISIONS §35 Q22, Q26; answer b]: growth opportunities studied by BD and handed to
 * their owners through the owners' services (port P8) — Sales as a CRM lead, Sustainability as a partnership prospect —
 * once, with a link back and the owner's state read live; the legal tile through Legal's own sender screens; the archive
 * with document versions and the files of every BD record. Invented data only.
 */
async function growth(fx: BdFx, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.raghad).post('/bd/growth', { kind: 'commercial', title: 'توريد حاويات لمجمع تجريبي', description: 'مجمع سكني تجريبي يطلب حاويات فرز', partyName: 'شركة المجمع التجريبي', expectedValueHalalas: 5_000_000, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; state: string };
}
async function susSide() {
  const dept = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const noura = await makeUser('noura@eayni.local', [{ role: 'employee' }], { departmentId: dept._id, displayNameAr: 'نورة' });
  const party = await Party.create({ legalNameAr: 'جمعية تجريبية للبيئة', normalizedName: 'جمعيه تجريبيه للبيئه', roles: ['partner'] });
  const entity = await SusEntity.create({ partyId: party._id, sector: 'جمعيات', region: 'منطقة تجريبية', createdByUserId: noura._id });
  return { dept, noura, entity, token: await loginAs(noura.email) };
}

describe('BD b5 — «الفرص والشراكات» [BD §1.7; Q22, P8]', () => {
  it('BD studies, the BD manager approves, a member hands it to Sales: one CRM lead with the link back, its state read live', async () => {
    const fx = await bdSetup();
    const g = await growth(fx);
    expect(g.number).toMatch(/^BDG-\d{4}-\d{5}$/);
    expect(g.state).toBe('identified');
    expect((await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/handover`, { to: 'sales' })).status).toBe(400); // not approved yet
    expect((await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/approve`, {})).status).toBe(403);
    expect((await api(fx.t.ceo).post(`/bd/growth/${g._id}/actions/approve`, {})).status).toBe(403);
    expect((await api(fx.t.nawaf).post(`/bd/growth/${g._id}/actions/approve`, {})).body.state).toBe('approved');
    expect((await api(fx.t.reem).post(`/bd/growth/${g._id}/actions/handover`, { to: 'sales' })).status).toBe(404);
    const bad = await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/handover`, { to: 'nowhere' });
    expect(bad.status).toBe(400);
    expect(messagesOf(bad.body).filter(english)).toEqual([]);
    const done = await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/handover`, { to: 'sales' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.state).toBe('handed_over');
    const lead = await Lead.findOne({ originType: 'bd_growth', originId: g._id }).lean();
    expect(lead).toMatchObject({ customerName: 'شركة المجمع التجريبي', targetDepartment: 'sales', state: 'new' });
    expect(done.body.handover).toMatchObject({ to: 'sales', refType: 'lead', refNumber: lead!.number });
    expect(done.body.owner).toMatchObject({ to: 'sales', number: lead!.number, stateAr: expect.any(String) });
    // Sales' managers hear of it by Sales' own rule; the lead moves in Sales and BD reads the new state.
    expect(await Notification.countDocuments({ userId: fx.u.sultan._id, type: 'crm.lead.referred' })).toBe(1);
    await Lead.updateOne({ _id: lead!._id }, { $set: { state: 'contacted' } });
    expect((await api(fx.t.ceo).get(`/bd/growth/${g._id}`)).body.owner.state).toBe('contacted');
    // Once handed over nothing more is possible, and the lead is never made twice.
    expect((await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/handover`, { to: 'sales' })).status).toBe(400);
    expect(await Lead.countDocuments({ originType: 'bd_growth' })).toBe(1);
  });

  it('a partnership goes to Sustainability as a prospect, by Sustainability\'s rules: a registered entity and an owner of the department', async () => {
    const fx = await bdSetup();
    const sus = await susSide();
    const g = await growth(fx, { kind: 'partnership', title: 'شراكة توعية بيئية', partyName: 'جمعية تجريبية للبيئة' });
    await api(fx.t.nawaf).post(`/bd/growth/${g._id}/actions/approve`, {});
    const missing = await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/handover`, { to: 'sustainability' });
    expect(missing.status).toBe(400);
    expect(messagesOf(missing.body)).toEqual(expect.arrayContaining(['اختر الجهة من جهات التنمية المستدامة المسجلة', 'اختر مسؤول المتابعة من موظفي التنمية المستدامة']));
    const options = await api(fx.t.raghad).get('/bd/growth/handover-options');
    expect(options.body.entities).toEqual([{ id: String(sus.entity._id), nameAr: 'جمعية تجريبية للبيئة' }]);
    expect(options.body.owners.map((o: { nameAr: string }) => o.nameAr)).toEqual(['نورة']);
    expect((await api(fx.t.ceo).get('/bd/growth/handover-options')).status).toBe(403);
    const notSus = await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/handover`, { to: 'sustainability', entityId: String(sus.entity._id), ownerUserId: String(fx.u.reem._id) });
    expect(notSus.status).toBe(400);
    const ok = await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/handover`, { to: 'sustainability', entityId: String(sus.entity._id), ownerUserId: String(sus.noura._id) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const p = await SusPartnership.findOne({ originType: 'bd_growth', originId: g._id }).lean();
    expect(p).toMatchObject({ state: 'prospect', titleAr: 'شراكة توعية بيئية' });
    expect(ok.body.owner).toMatchObject({ to: 'sustainability', number: p!.number, stateAr: 'محتملة', assigneeName: 'نورة', entityNameAr: 'جمعية تجريبية للبيئة' });
    expect(await Notification.countDocuments({ userId: sus.noura._id, type: 'sustainability.partnership.assigned' })).toBe(1);
  });

  it('dropping needs a reason; the creator hears of a hand-over by another member; every write answers in Arabic', async () => {
    const fx = await bdSetup();
    const g = await growth(fx);
    expect((await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/drop`, {})).status).toBe(400);
    expect((await api(fx.t.raghad).post(`/bd/growth/${g._id}/actions/drop`, { note: 'خارج نطاق الجمعية' })).body.state).toBe('dropped');
    const g2 = await growth(fx);
    await api(fx.t.nawaf).post(`/bd/growth/${g2._id}/actions/approve`, {});
    await api(fx.t.fahad).post(`/bd/growth/${g2._id}/actions/handover`, { to: 'sales' });
    expect(await Notification.countDocuments({ userId: fx.u.raghad._id, type: 'bd.growth.handed_over' })).toBe(1);
    await expectArabicOnEmptyBodies(fx.t.raghad, ['/bd/growth', '/bd/archive']);
  });
});

describe('BD b5 — «الشؤون القانونية» through Legal\'s sender screens [answer b]', () => {
  it('a BD member sends a legal request in Legal; the executive sees none of them', async () => {
    const fx = await bdSetup();
    const res = await api(fx.t.raghad).post('/legal/requests', { type: 'contract_review', title: 'مراجعة عقد شراكة تجريبي', details: 'نرجو مراجعة بنود عقد الشراكة التجريبي', priority: 'normal' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await api(fx.t.raghad).get('/legal/requests')).body.items.map((x: { number: string }) => x.number)).toContain(res.body.number);
    expect((await api(fx.t.ceo).get('/legal/requests')).status).toBe(403);
    const tile = (await api(fx.t.raghad).get('/bd/meta')).body.tiles.find((x: { key: string }) => x.key === 'legal');
    expect(tile).toMatchObject({ to: '/legal/requests', ready: true });
  });
});

describe('BD b5 — «الأرشيف» [BD §1.7; Q26]', () => {
  it('a document with its versions in the platform\'s documents (added, never replaced); the records\' files listed read-only', async () => {
    const fx = await bdSetup();
    const noFile = await api(fx.t.raghad).post('/bd/archive', { title: 'دراسة سوق الحاويات', kind: 'study', year: 2026 });
    expect(noFile.status).toBe(400);
    expect(messagesOf(noFile.body)).toContain('أرفق ملف المستند');
    const g = await growth(fx);
    const res = await api(fx.t.raghad).post('/bd/archive', { title: 'دراسة سوق الحاويات', kind: 'study', year: 2026, linkedType: 'bd_growth', linkedId: g._id, fileId: await bdFile(fx.u.raghad) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.number).toMatch(/^BDD-\d{4}-\d{5}$/);
    expect(res.body.versions).toHaveLength(1);
    expect((await api(fx.t.ceo).post(`/bd/archive/${res.body._id}/versions`, { fileId: await bdFile(fx.u.ceo) })).status).toBe(403);
    const v2 = await api(fx.t.fahad).post(`/bd/archive/${res.body._id}/versions`, { fileId: await bdFile(fx.u.fahad, 'دراسة-محدثة.pdf'), note: 'تحديث الأرقام' });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body.versions.map((v: { version: number; uploadedByName: string }) => [v.version, v.uploadedByName])).toEqual([[2, 'فهد'], [1, 'رغد']]);
    expect(await DocumentRecord.countDocuments({ ownerType: 'bd_document', ownerId: res.body._id })).toBe(2);
    // The archive is BD's and the executive's; another department reads neither the documents nor the files list.
    expect((await api(fx.t.ceo).get(`/bd/archive/${res.body._id}`)).status).toBe(200);
    expect((await api(fx.t.sultan).get(`/bd/archive/${res.body._id}`)).status).toBe(404);
    expect((await api(fx.t.sultan).get('/bd/archive/files')).status).toBe(403);
    // A file attached to a BD record shows in the archive's list with its record; search by file name.
    await api(fx.t.raghad).post('/bd/risks', { kind: 'risk', title: 'تأخر توريد', description: 'مورد واحد', departmentId: String(fx.dept.ops._id), likelihood: 'medium', impact: 'high', ownerUserId: String(fx.u.rashed._id), attachmentIds: [await bdFile(fx.u.raghad, 'تقييم-المخاطر.pdf')] });
    const files = await api(fx.t.ceo).get('/bd/archive/files?q=المخاطر');
    expect(files.status).toBe(200);
    expect(files.body.items).toEqual([expect.objectContaining({ fileName: 'تقييم-المخاطر.pdf', recordType: 'bd_risk' })]);
  });
});
