import { describe, expect, it } from 'vitest';
import { english, legalApi as api, legalSetup, messagesOf, sendLegal, type LegalFx } from '../../test/legalFixtures';
import { receiveInbound } from './inbound';
import { legalRouter } from './routes';

/**
 * The owner's rules for every Legal write [DECISIONS §33; owner prompt 2026-12-07]: a refusal says why, every missing
 * required field answers in Arabic, and the headline is the first field's message. The sweep walks the router, so a
 * write added in a later slice is covered without editing this file (only its id and its actor below).
 */
type ErrBody = { error?: { code?: string; message?: string; details?: { path: string; message: string }[] } };

function legalWrites(): { method: 'post' | 'put' | 'patch'; path: string }[] {
  type Layer = { route?: { path: string; methods: Record<string, boolean> } };
  const out: { method: 'post' | 'put' | 'patch'; path: string }[] = [];
  for (const layer of (legalRouter as unknown as { stack: Layer[] }).stack) {
    if (!layer.route) continue;
    for (const m of ['post', 'put', 'patch'] as const) if (layer.route.methods[m]) out.push({ method: m, path: layer.route.path });
  }
  return out;
}

/** Who may make each write: the sender sends, the legal manager sets, the officer does the rest. */
const actorOf = (fx: LegalFx, path: string) => (path === '/requests' || path.endsWith('/resend') ? fx.t.ziad : path.startsWith('/settings') ? fx.t.layan : fx.t.maha);

describe('LEG walk — a missing field answers in Arabic [DECISIONS §33]', () => {
  it('every Legal write sent an empty body answers in Arabic, never 500, and the headline is the first field\'s message', async () => {
    const fx = await legalSetup();
    const req = await sendLegal(fx.t.ziad);
    const mail = await receiveInbound({ messageId: 'walk-1', from: 'someone@example.com', subject: 'رسالة', bodyText: 'نص', source: 'provider' });
    const pathOf = (p: string) => p.replace(':key', 'legal.representativeEmails').replace(':id', p.startsWith('/inbound') ? String(mail.inbound._id) : req._id);
    const writes = legalWrites();
    expect(writes.length).toBeGreaterThanOrEqual(10);
    const offenders: string[] = [];
    let refused = 0;
    for (const w of writes) {
      const res = await api(actorOf(fx, w.path))[w.method](`/legal${pathOf(w.path)}`, {});
      const body = res.body as ErrBody;
      for (const m of messagesOf(body)) if (english(m)) offenders.push(`${w.method.toUpperCase()} ${w.path}: ${m}`);
      expect(res.status, `${w.method} ${w.path} ${JSON.stringify(res.body).slice(0, 200)}`).toBeLessThan(500);
      if (res.status === 400) {
        refused++;
        const first = body.error?.details?.[0]?.message;
        if (first) expect(body.error!.message, `${w.method} ${w.path}`).toMatch(new RegExp(`^${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\(البند \\d+\\))?$`));
      }
    }
    expect(offenders).toEqual([]);
    expect(refused).toBeGreaterThanOrEqual(7);
  });

  it('wrong types and wrong values answer in Arabic too: settings, filters and the request form', async () => {
    const fx = await legalSetup();
    const cases: [string, string, 'get' | 'post' | 'put', object | undefined][] = [
      [fx.t.layan, '/legal/settings/legal.representativeEmails', 'put', { value: 'ليست قائمة' }],
      [fx.t.layan, '/legal/settings/legal.mailboxAddress', 'put', { value: 'not-an-email' }],
      [fx.t.layan, '/legal/settings/legal.maxAttachmentMb', 'put', { value: 'عشرة' }],
      [fx.t.layan, '/legal/settings/legal.noReplyAlertDays', 'put', { value: { normal: 'خمسة' } }],
      [fx.t.layan, '/legal/settings/legal.senderDepartmentCodes', 'put', { value: [] }],
      [fx.t.maha, '/legal/requests?state=closed&type=x&from=yesterday', 'get', undefined],
      [fx.t.ziad, '/legal/requests', 'post', { type: 7, title: [], details: {}, priority: 'high', attachmentIds: 'x' }],
    ];
    for (const [token, path, method, body] of cases) {
      const res = method === 'get' ? await api(token).get(path) : await api(token)[method](path, body);
      expect(res.status, `${path} ${JSON.stringify(res.body).slice(0, 200)}`).toBe(400);
      const bad = messagesOf(res.body as ErrBody).filter(english);
      expect(bad, path).toEqual([]);
    }
    const unknownKey = await api(fx.t.layan).put('/legal/settings/legal.unknown', { value: 1 });
    expect(unknownKey.status).toBe(404);
    expect(unknownKey.body.error.message).toBe('الإعداد غير موجود');
  });
});
