import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { day, deptAct, inboxAct, prcApi as api, prcSetup, requestBody, sentRequest, upload } from '../../test/prcFixtures';

/**
 * The owner's walk of `procurement-p5` (2026-12-06). Each slice adds the points it owns. Point 2 (P1): a Procurement
 * write refused for a list of field problems says why — the first field message is the headline, with its line; every
 * message stays on its field.
 */
const messages = (res: { body: { error: { details?: { message: string }[] } } }) => (res.body.error.details ?? []).map((d) => d.message);

describe('Procurement walk 2026-12-06 — a refused write says why [owner point 2]', () => {
  it('no Procurement service heads a list of field problems with a generic message: every list goes through `refuse`', () => {
    const dir = __dirname;
    const offenders: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && !x.endsWith('.test.ts') && x !== 'errors.ts')) {
      readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          for (const m of line.matchAll(/badRequest\((?:'[^']*'|`[^`]*`)\s*,\s*(\S)/g)) if (m[1] !== '[') offenders.push(`${f}:${i + 1}`);
        });
    }
    expect(offenders).toEqual([]);
  });

  it('sending an incomplete request, a past need date, a bad setting and a type still in use: the headline is the reason', async () => {
    const fx = await prcSetup();
    const empty = await api(fx.t.khalid).post('/procurement/requests', {});
    const refused = await deptAct(fx.t.khalid, empty.body._id, { action: 'send' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe('اختر نوع الطلب');
    expect(messages(refused)).toEqual(['اختر نوع الطلب', 'أضف سطراً واحداً على الأقل: وصف الاحتياج والكمية', 'حدّد تاريخ الحاجة', 'حدّد الأولوية']);
    const past = await api(fx.t.khalid).post('/procurement/requests', requestBody({ neededBy: day(-1) }));
    expect((await deptAct(fx.t.khalid, past.body._id, { action: 'send' })).body.error.message).toBe('تاريخ الحاجة مضى');
    // A setting: the first field message, with the line of the list it belongs to.
    const zero = await api(fx.t.nasser).put('/procurement/settings/procurement.stageTargetDays', { value: { review: 0 } });
    expect(zero.status).toBe(400);
    expect(zero.body.error.message).toBe('المدة يوم عمل واحد على الأقل');
    const unnamed = await api(fx.t.nasser).put('/procurement/settings/procurement.requestTypes', { value: [{ code: 'supplies', nameAr: 'مواد تشغيلية', active: true }, { code: 'tools', nameAr: '', active: true }] });
    expect(unnamed.body.error.message).toBe('الاسم مطلوب (البند 2)');
    const unit = await api(fx.t.nasser).put('/procurement/settings/procurement.units', { value: ['قطعة', ''] });
    expect(unit.body.error.message).toBe('اسم الوحدة مطلوب (البند 2)');
    // A typed amount says its limit.
    const negative = await api(fx.t.khalid).post('/procurement/requests', requestBody({ estimatedBudgetHalalas: -100 }));
    expect(negative.status).toBe(400);
    expect(negative.body.error.message).toBe('المبلغ لا يكون سالباً');
    // A type already used on a request is named in the headline.
    const dropped = await api(fx.t.nasser).put('/procurement/settings/procurement.requestTypes', { value: [{ code: 'tools', nameAr: 'أدوات', active: true }] });
    expect(dropped.status).toBe(400);
    expect(dropped.body.error.message).toBe('لا يُحذف النوع «supplies»: استُخدم في طلبات سابقة؛ عطّله بدلاً من حذفه');
  });
});

// ---- P2: quotes and their settings -------------------------------------------------------------------------------
describe('Procurement walk 2026-12-06 — quotes and their settings say why [PRC §3; owner point 2]', () => {
  it('a quote\'s delivery days and VAT, the quote rules and the direct-purchase ceiling say their limits', async () => {
    const fx = await prcSetup();
    const r = await sentRequest(fx.t.khalid);
    expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
    const quote = async (extra: Record<string, unknown>) =>
      api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/quotes`, { supplier: { partyId: String(fx.p.paper._id) }, netHalalas: 100_000, vatRateBp: 1500, vatHalalas: 15_000, totalHalalas: 115_000, deliveryDays: 7, validUntil: day(30), attachmentId: await upload(fx.t.talal), ...extra });
    expect((await quote({ deliveryDays: -1 })).body.error.message).toBe('مدة التوريد لا تكون سالبة');
    expect((await quote({ vatRateBp: 20_000 })).body.error.message).toBe('نسبة الضريبة لا تتجاوز 100٪');
    const rules = await api(fx.t.nasser).put('/procurement/settings/procurement.quoteRules', { value: [{ fromHalalas: 0, minQuotes: 0 }] });
    expect(rules.body.error.message).toBe('عرض واحد على الأقل (البند 1)');
    const ceiling = await api(fx.t.nasser).put('/procurement/settings/procurement.directPurchaseCeilingHalalas', { value: 0 });
    expect(ceiling.body.error.message).toBe('هللة واحدة على الأقل');
  });
});
