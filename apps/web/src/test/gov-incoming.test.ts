import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GOV_INCOMING_EVENT_AR,
  GOV_INCOMING_STATE_AR,
  GOV_INCOMING_STATES,
  govIncomingEditSchema,
  govIncomingInputSchema,
  NOTIFICATION_TYPES,
} from '@eayni/shared';
import ar from '../locales/ar/common.json';
import { GROUPS } from '../shared/layout/portalNav';

/**
 * NUM2 G9 «الخطابات والمستندات الواردة» [POL-ADM-001 control 8; DECISIONS §47 «الوارد» I1–I10]: the web's side — the
 * shared schema refuses any number from the form, only the summary, notes and files change after registration, the
 * menu entry beside «الخطابات الصادرة», the pages' copy and their phone rules. The web tests run without a DOM, so the
 * pages are checked on their source.
 */
const page = readFileSync(join(__dirname, '..', 'pages', 'governance', 'IncomingPages.tsx'), 'utf8');
const DOC = {
  senderName: 'جهة تجريبية',
  originalNumber: 'T-1',
  receivedDate: '2026-12-01',
  subject: 'موضوع تجريبي',
};

describe('NUM2 G9 — the form never names the registration number', () => {
  it('a code, a number or a state is refused; the required fields say what is missing in Arabic', () => {
    expect(govIncomingInputSchema.safeParse(DOC).success).toBe(true);
    for (const extra of [{ code: 'NTC-REC-2026-001' }, { number: '1' }, { seq: 1 }, { state: 'cancelled' }]) {
      const r = govIncomingInputSchema.safeParse({ ...DOC, ...extra });
      expect(r.success, JSON.stringify(extra)).toBe(false);
      expect(r.success ? '' : r.error.issues[0]!.message).toMatch(/رقم القيد يصدره النظام/);
    }
    const r = govIncomingInputSchema.safeParse({});
    const msgs = r.success ? [] : r.error.issues.map((i) => i.message);
    expect(msgs).toEqual(
      expect.arrayContaining([
        'اسم الجهة المرسلة مطلوب',
        'رقم المستند لدى الجهة المرسلة مطلوب',
        'تاريخ الاستلام مطلوب',
        'موضوع المستند مطلوب',
      ]),
    );
  });

  it('after registration only the summary, the notes and added files change', () => {
    expect(govIncomingEditSchema.safeParse({ summary: 'ملخص', notes: '', attachmentIds: [] }).success).toBe(
      true,
    );
    for (const field of ['senderName', 'originalNumber', 'originalDate', 'receivedDate', 'subject', 'code'])
      expect(govIncomingEditSchema.safeParse({ [field]: 'x' }).success, field).toBe(false);
  });

  it('every state and event has its Arabic name; the referral has its notification', () => {
    expect(GOV_INCOMING_STATES).toEqual(['registered', 'cancelled']);
    expect(GOV_INCOMING_STATE_AR.cancelled).toBe('ملغي');
    expect(Object.keys(GOV_INCOMING_EVENT_AR).sort()).toEqual(
      ['cancelled', 'edited', 'files_added', 'referred', 'registered'].sort(),
    );
    expect(NOTIFICATION_TYPES).toContain('gov.incoming.referred');
    expect(ar.notifications.types.gov.incoming.referred).toBe('مستند وارد محال إلى إدارتك');
    expect(ar.admin.audit.resourceNames['governance.incoming']).toBe('الخطابات والمستندات الواردة');
  });
});

describe('NUM2 G9 — the menu and the pages', () => {
  const items = GROUPS.find((g) => g.code === 'governance')!.items;
  const entry = items.find((i) => i.to === '/governance/incoming')!;
  const ctx = (incoming: boolean) =>
    ({
      meta: {
        governance: {
          member: false,
          manager: false,
          executive: false,
          reader: false,
          targetsReader: false,
          incoming,
        },
      },
    }) as never;
  it('«الوارد» sits right after «الخطابات الصادرة» and shows to whoever the API lets read the register', () => {
    expect(entry.label).toBe('nav.govIncoming');
    expect(ar.nav.govIncoming).toBe('الوارد');
    expect(items.indexOf(entry)).toBe(items.findIndex((i) => i.to === '/governance/letters') + 1);
    expect(entry.show(ctx(true))).toBe(true);
    expect(entry.show(ctx(false))).toBe(false);
    expect(ar.gov.incoming.title).toBe('الخطابات والمستندات الواردة');
  });

  it('every copy key the pages use is in the Arabic file; the code is never typed on a form', () => {
    const keys = [...page.matchAll(/t\('(gov\.incoming\.[\w.]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(25);
    const missing = keys.filter(
      (k) =>
        typeof k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], ar) !==
        'string',
    );
    expect(missing).toEqual([]);
    // The form sends what the shared schema accepts: no code field anywhere on it.
    expect(page).not.toMatch(/upd\('code'|code:\s*form/);
  });

  it('on a phone: filters behind «تصفية», table cards, the shared date field and the bottom action bar', () => {
    expect(page).toContain('<FilterBar');
    expect(page).toContain('className={FILTER_CARD}');
    expect(page).toMatch(/<Table\s+primary=\{\[0, 1, 3, 4, 6\]\}/);
    expect(page).not.toMatch(/<Input\s+type="date"/);
    expect(page.match(/<DateInput/g)?.length).toBeGreaterThanOrEqual(4);
    expect(page.match(/<FormActions/g)?.length).toBeGreaterThanOrEqual(4);
  });
});
