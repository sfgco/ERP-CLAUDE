import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const ar = JSON.parse(src('locales/ar/common.json')) as Record<string, unknown>;
const value = (key: string) =>
  key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], ar);

/**
 * R6 on the web side [SAL §7.3; FIN §7 ب; DECISIONS §42 Q14, Q18, Q20, Q26]. The API test proves who may send and what
 * the documents print; here the screens are held to the actions, the links and the Arabic copy they need.
 */
describe("R6 — Finance's side of the Sales review", () => {
  it('the invoice page gives Sales «طباعة», «تنزيل PDF» and «إرسال للعميل», and each send its state and confirmation', () => {
    const page = src('pages/finance/InvoicesPages.tsx');
    expect(page).toContain("t('fin.inv.print')");
    expect(page).toContain("t('fin.inv.downloadPdf')");
    expect(page).toContain('inv.can.send');
    expect(page).toContain('/sends/${messageId}/sent-externally');
    expect(page).toContain('fin.inv.emailStates.${s.emailState}');
    for (const s of ['draft_unsent', 'sent_externally', 'sent', 'failed'])
      expect(typeof value(`fin.inv.emailStates.${s}`), s).toBe('string');
    expect(value('fin.inv.print')).toBe('طباعة');
    expect(value('fin.inv.downloadPdf')).toBe('تنزيل PDF');
    expect(value('fin.inv.send')).toBe('إرسال للعميل');
    expect(value('fin.inv.markSent')).toBe('أُرسلت خارج النظام');
    expect(typeof value('fin.inv.events.sent_externally')).toBe('string');
  });

  it('«الطلبات المالية» links to «المفوضون عن القسم» for the department manager, and the page links back', () => {
    const requests = src('pages/finance/RequestsPage.tsx');
    expect(requests).toMatch(/m\.canSend && \(\s*<Link to="\/financial-requests\/delegates">/);
    expect(value('fin.delegates.linkFromRequests')).toBe('المفوضون عن القسم');
    expect(src('pages/finance/StatementsPages.tsx')).toContain("t('fin.delegates.backToRequests')");
  });

  it('«البيانات الرسمية للجمعية» takes the logo upload; the quote page names what is missing', () => {
    const settings = src('pages/finance/SettingsPage.tsx');
    expect(settings).toContain('logoAttachmentId: a.attachmentId');
    for (const k of [
      'logo',
      'logoHint',
      'logoUpload',
      'logoReplace',
      'logoRemove',
      'logoDefault',
      'logoPending',
      'logoAlt',
    ])
      expect(typeof value(`fin.settings.seller.${k}`), k).toBe('string');
    const quote = src('pages/sales/pricing/QuotePage.tsx');
    expect(quote).toContain("t('sales.quotes.sellerIncomplete'");
    expect(value('sales.quotes.sellerIncomplete')).toContain('{{fields}}');
    for (const f of ['vatNumber', 'nationalAddress', 'phone'])
      expect(typeof value(`sales.quotes.sellerFields.${f}`), f).toBe('string');
  });
});
