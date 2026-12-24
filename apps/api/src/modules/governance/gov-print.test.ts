import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { govApi as api, govSetup, type GovFx } from '../../test/govFixtures';

/**
 * «تنزيل PDF» for Governance's documents [GOV §1.7, §4; DECISIONS §34, §52 ط]: the notice — Governance's copy with the
 * read state (Governance and the executive) and the recipient's copy (only someone it reached) — and the oversight note
 * (Governance, the executive, the department's manager; not its other staff nor another department). Every name and
 * text is invented.
 */
const print = (token: string, kind: string, id: string) => api(token).get(`/print/${kind}/${id}`);

async function sentNotice(fx: GovFx) {
  const res = await api(fx.t.ziad).post('/governance/notices', {
    recipientKind: 'employee',
    recipientUserIds: [String(fx.u.reem._id)],
    title: 'تذكير تجريبي بتحديث البيانات',
    body: 'نرجو تحديث البيانات قبل نهاية الأسبوع (نص تجريبي)',
    type: 'reminder',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return String(res.body._id);
}

describe('«التعميم / الإشعار» as a PDF [GOV §1.7; DECISIONS §52 ط]', () => {
  it('Governance and the executive print the desk copy with «حالة القراءة»; the recipient and others are refused', async () => {
    const fx = await govSetup();
    const id = await sentNotice(fx);
    for (const who of ['ziad', 'bassam', 'ceo'] as const) {
      const res = await print(fx.t[who], 'governance.notice', id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('تذكير تجريبي بتحديث البيانات');
      expect(res.text).toContain('حالة القراءة');
      expect(res.text).toContain('ريم');
    }
    for (const who of ['reem', 'sultan', 'admin'] as const)
      expect((await print(fx.t[who], 'governance.notice', id)).status, who).toBe(403);
  });

  it('the recipient prints his copy (without the others’ read state); someone it did not reach gets 404', async () => {
    const fx = await govSetup();
    const id = await sentNotice(fx);
    const unread = { userId: fx.u.reem._id, type: 'gov.notice' as const, 'data.noticeId': id };
    const before = await Notification.findOne(unread).lean();
    expect(before, 'the notice reached the recipient').toBeTruthy();
    expect(before?.readAt ?? null).toBeNull();
    const mine = await print(fx.t.reem, 'governance.my-notice', id);
    expect(mine.status, mine.text).toBe(200);
    // Ruling 3 of §52 ط: printing his copy marks it read, as opening it does.
    expect((await Notification.findOne(unread).lean())?.readAt).toBeInstanceOf(Date);
    expect(mine.text).toContain('نرجو تحديث البيانات قبل نهاية الأسبوع');
    expect(mine.text).not.toContain('حالة القراءة');
    for (const who of ['majed', 'rashed', 'admin'] as const)
      expect((await print(fx.t[who], 'governance.my-notice', id)).status, who).toBe(404);
    expect(
      await AuditLog.countDocuments({ action: 'download', resource: 'governance.notices', resourceId: id }),
    ).toBe(1);
  });
});

describe('«الملاحظة الرقابية» as a PDF [GOV §1.5; DECISIONS §52 ط]', () => {
  it('Governance, the executive and the department’s manager print it; its other staff, another department and the admin cannot', async () => {
    const fx = await govSetup();
    const made = await api(fx.t.ziad).post('/governance/notes', {
      departmentId: String(fx.dept.sales._id),
      kind: 'violation',
      title: 'ملاحظة تجريبية على سجل العملاء',
      description: 'وصف تجريبي للملاحظة',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = String(made.body._id);
    for (const who of ['ziad', 'ceo', 'sultan'] as const) {
      const res = await print(fx.t[who], 'governance.note', id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('ملاحظة رقابية');
      expect(res.text).toContain('ملاحظة تجريبية على سجل العملاء');
    }
    for (const who of ['reem', 'rashed', 'admin'] as const)
      expect((await print(fx.t[who], 'governance.note', id)).status, who).toBe(404);
  });
});
