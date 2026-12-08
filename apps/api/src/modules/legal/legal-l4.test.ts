import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { setSetting } from '../../core/settings/service';
import { LegalEvent, LegalRequest } from './model';
import { runLegalNoReplyAlerts } from './reports';
import { legalApi as api, legalSetup, sendLegal, setRepresentative } from '../../test/legalFixtures';

/**
 * Legal Affairs l4 [LEG §1.8; docs/LEGAL_PLAN.md §7; DECISIONS §33 Q19, Q20, d]: the archive search, the summary of
 * counts per circle, the two registers (Legal only) and the no-reply alert. Every name and address is invented.
 */
const DAY = 86_400_000;

describe('LEG l4 — the archive finds a request by any of its versions and replies [LEG §1.8]', () => {
  it('words from version 1, from the officer\'s reply and the number all find it; another department does not see it', async () => {
    const fx = await legalSetup();
    const sent = await sendLegal(fx.t.ziad, { title: 'مراجعة عقد صيانة المستودع', details: 'بند الغرامات اليومية في عقد الصيانة' });
    await api(fx.t.ziad).post(`/legal/requests/${sent._id}/resend`, {
      type: 'contract_review',
      title: 'مراجعة عقد تشغيل',
      details: 'نسخة جديدة دون بند الغرامات',
      priority: 'normal',
      changeNote: 'تغيير العنوان',
    });
    await api(fx.t.maha).post(`/legal/requests/${sent._id}/reply`, { body: 'ننصح بإضافة سقف للتعويضات', outcome: 'none' });
    // «الصيانه» finds «الصيانة»: the text is Arabic-normalised, as CLAUDE.md asks.
    for (const q of ['الصيانة', 'الصيانه', 'سقف للتعويضات', 'تشغيل']) {
      const res = await api(fx.t.maha).get(`/legal/requests?q=${encodeURIComponent(q)}`);
      expect(res.body.items.map((x: { number: string }) => x.number), q).toEqual([sent.number]);
    }
    expect((await api(fx.t.maha).get(`/legal/requests?number=${sent.number}`)).body.items).toHaveLength(1);
    expect((await api(fx.t.raghad).get(`/legal/requests?q=${encodeURIComponent('الصيانة')}`)).body.items).toHaveLength(0);
  });
});

describe('LEG l4 — «ملخص الطلبات القانونية» [plan §7.2; answer d]', () => {
  it('Legal sees every department and the unmatched queue; a requester his own; a manager his department; the executive is refused', async () => {
    const fx = await legalSetup();
    await sendLegal(fx.t.ziad);
    await sendLegal(fx.t.ziad, { priority: 'urgent' });
    await sendLegal(fx.t.raghad);
    const legal = (await api(fx.t.maha).get('/legal/summary')).body;
    expect(legal).toMatchObject({ officer: true, total: 3, urgentOpen: 1, unmatchedWaiting: 0 });
    expect(legal.states.find((s: { code: string }) => s.code === 'sent')).toMatchObject({ labelAr: 'مرسل', n: 3 });
    // Each tile equals the list it opens.
    for (const s of legal.states as { code: string; n: number }[]) expect((await api(fx.t.maha).get(`/legal/requests?state=${s.code}`)).body.total, s.code).toBe(s.n);
    expect((await api(fx.t.maha).get('/legal/requests?priority=urgent&open=true')).body.total).toBe(legal.urgentOpen);
    expect(legal.departments.map((d: { nameAr: string }) => d.nameAr).sort()).toEqual(['الحوكمة والرقابة', 'تطوير الأعمال'].sort());
    const ziad = (await api(fx.t.ziad).get('/legal/summary')).body;
    expect(ziad).toMatchObject({ officer: false, total: 2, unmatchedWaiting: null });
    const bassam = (await api(fx.t.bassam).get('/legal/summary')).body;
    expect(bassam.total).toBe(2);
    expect(bassam.departments.map((d: { nameAr: string }) => d.nameAr)).toEqual(['الحوكمة والرقابة']);
    for (const who of ['ceo', 'admin', 'reem'] as const) {
      const res = await api(fx.t[who]).get('/legal/summary');
      expect(res.status, who).toBe(403);
      expect(res.body.error.message, who).toMatch(/[؀-ۿ]/);
    }
  });
});

describe('LEG l4 — the two registers, Legal only [plan §7.3; Q19]', () => {
  it('Legal previews both; the senders and the executive cannot list or export them; the correspondence carries no body', async () => {
    const fx = await legalSetup();
    await setRepresentative(fx);
    const sent = await sendLegal(fx.t.ziad);
    await api(fx.t.maha).post(`/legal/requests/${sent._id}/reply`, { body: 'نص سري لا يظهر في السجل', outcome: 'needs_changes' });
    const list = (await api(fx.t.maha).get('/export/resources')).body.items.map((r: { resource: string }) => r.resource);
    expect(list).toEqual(expect.arrayContaining(['legal.report.requests', 'legal.report.correspondence']));
    const reqs = await api(fx.t.maha).post('/export', { resource: 'legal.report.requests', fields: ['number', 'departmentAr', 'stateAr', 'replyCount'], format: 'preview' });
    expect(reqs.status, JSON.stringify(reqs.body)).toBe(200);
    expect(reqs.body.rows).toEqual([[sent.number, 'الحوكمة والرقابة', 'يتطلب تعديلًا', 1]]);
    const mail = await api(fx.t.maha).post('/export', { resource: 'legal.report.correspondence', fields: ['number', 'kindAr', 'deliveryAr', 'to'], format: 'preview' });
    expect(mail.status).toBe(200);
    expect(mail.body.total).toBe(2);
    expect(JSON.stringify(mail.body)).not.toContain('نص سري');
    const bad = await api(fx.t.maha).post('/export', { resource: 'legal.report.requests', fields: ['number'], filters: { state: 'lost' }, format: 'preview' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('حالة الطلب غير معروفة');
    for (const who of ['ziad', 'bassam', 'ceo'] as const) {
      const items = ((await api(fx.t[who]).get('/export/resources')).body.items ?? []) as { resource: string }[];
      expect(items.some((r) => r.resource.startsWith('legal.')), who).toBe(false);
      const res = await api(fx.t[who]).post('/export', { resource: 'legal.report.requests', fields: ['number'], format: 'preview' });
      expect(res.status, who).toBe(403);
    }
  });
});

describe('LEG l4 — «تأخر الرد القانوني» [plan §7.4; Q20]', () => {
  it('silent while the days are empty; once per version after the set business days; a reply after the send answers it', async () => {
    const fx = await legalSetup();
    const a = await sendLegal(fx.t.ziad);
    const b = await sendLegal(fx.t.raghad, { priority: 'urgent' });
    const later = new Date(Date.now() + 20 * DAY);
    expect(await runLegalNoReplyAlerts(later)).toBe(0);
    await setSetting('legal.noReplyAlertDays', { normal: 3, urgent: 1 }, SYSTEM_ACTOR);
    await api(fx.t.maha).post(`/legal/requests/${b._id}/reply`, { body: 'رد داخلي مبدئي', outcome: 'none' });
    expect(await runLegalNoReplyAlerts(new Date(Date.now() + 1000))).toBe(0);
    expect(await runLegalNoReplyAlerts(later)).toBe(1);
    expect(await runLegalNoReplyAlerts(later)).toBe(0);
    expect(await Notification.countDocuments({ userId: fx.u.maha._id, type: 'legal.request.no_reply' })).toBe(1);
    expect(await LegalEvent.countDocuments({ requestId: a._id, type: 'no_reply_alert' })).toBe(1);
    // A new version is a new wait.
    await api(fx.t.ziad).post(`/legal/requests/${a._id}/resend`, { type: 'contract_review', title: 'نسخة ثانية', details: 'تفاصيل النسخة الثانية', priority: 'normal', changeNote: 'تعديل' });
    expect((await LegalRequest.findById(a._id).lean())!.version).toBe(2);
    expect(await runLegalNoReplyAlerts(new Date(Date.now() + 40 * DAY))).toBe(1);
  });
});
