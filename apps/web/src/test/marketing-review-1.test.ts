import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  MKT_CAMPAIGN_FILE_EVENT_AR,
  MKT_CAMPAIGN_FILE_EVENTS,
  MKT_CAMPAIGN_FILE_MIME,
  NOTIFICATION_TITLES_AR,
  NOTIFICATION_TYPES,
  addMktCampaignFileVersionSchema,
  createMktCampaignFileSchema,
} from '@eayni/shared';
import ar from '../locales/ar/common.json';

/**
 * MKT-r (a) «ملفات الحملات للمبيعات» [MKT §4, §14; DECISIONS §25 MKT-r]: one panel on Marketing's «العملاء المحتملون
 * المحولون إلى المبيعات» (with the upload) and on Sales' «العملاء المحتملون» (read-only); every download through the API's
 * own door; the notice to Sales in the Marketing group of «مركز الإشعارات». The API decides who reads and uploads.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const panel = read('../pages/marketing/CampaignFilesPanel.tsx');

describe('MKT-r (a) — where the campaign files are found', () => {
  it('Marketing finds the panel, with the upload, on «العملاء المحتملون المحولون إلى المبيعات»', () => {
    expect(ar.mkt.leads.title).toBe('العملاء المحتملون المحولون إلى المبيعات');
    expect(read('../pages/marketing/GrowthPages.tsx')).toContain('<CampaignFilesPanel side="marketing" />');
    expect(panel).toContain("side === 'marketing' && d?.can.upload");
  });

  it('Sales reads the same files on its leads page, without the upload', () => {
    expect(read('../pages/sales/LeadsPage.tsx')).toContain('<CampaignFilesPanel side="sales" />');
    // The notice opens the file on that page.
    expect(panel).toContain("params.get('campaignFile')");
  });

  it('a caller who is neither Marketing nor Sales does not see the panel (the API answers 403)', () => {
    expect(panel).toContain('isForbidden(q.error)) return null');
  });

  it("every download goes through the API's own door, never the generic file link", () => {
    expect(panel).toContain('/versions/${version}/url');
    expect(panel).not.toContain('downloadAttachment');
  });
});

describe('MKT-r (a) — Excel only, versions, the notice and the copy', () => {
  it('only .xlsx is offered and the API schemas take a file and an optional note', () => {
    expect(MKT_CAMPAIGN_FILE_MIME).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(panel).toContain('/\\.xlsx$/i');
    const id = '0123456789abcdef01234567';
    expect(createMktCampaignFileSchema.safeParse({ campaignId: id, fileId: id }).success).toBe(true);
    expect(createMktCampaignFileSchema.safeParse({ fileId: id }).success).toBe(false);
    expect(addMktCampaignFileVersionSchema.safeParse({ fileId: id, note: 'تحديث' }).success).toBe(true);
    expect(addMktCampaignFileVersionSchema.safeParse({ fileId: id, rows: [] }).success).toBe(false);
  });

  it('the history names each step in Arabic', () => {
    expect([...MKT_CAMPAIGN_FILE_EVENTS]).toEqual(['uploaded', 'version_added', 'downloaded']);
    expect(MKT_CAMPAIGN_FILE_EVENT_AR).toEqual({
      uploaded: 'رفع الملف',
      version_added: 'رفع نسخة جديدة',
      downloaded: 'تنزيل',
    });
  });

  it('the notice to Sales is a known type with an Arabic title, in the Marketing group of the notification center', () => {
    expect(NOTIFICATION_TYPES as readonly string[]).toContain('marketing.campaign_file.shared');
    expect(NOTIFICATION_TITLES_AR['marketing.campaign_file.shared']).toBe(
      'ملف عملاء محتملين من حملة تسويقية',
    );
    expect(read('../pages/NotificationsPage.tsx')).toContain("'marketing.campaign_file.shared'");
  });

  it('all copy is in the Arabic locale, with the personal-data note and «no import»', () => {
    const c = ar.mkt.campaignFiles;
    expect(c.title).toBe('ملفات الحملات للمبيعات');
    expect(c.subtitle).toContain('التسويق والمبيعات فقط');
    expect(c.subtitle).toContain('بيانات شخصية');
    expect(c.noImport).toContain('لا تُستورد');
    expect(c.salesNotice).toContain('المبيعات');
    expect((ar.admin.audit.resourceNames as Record<string, string>)['marketing.campaign_files']).toBe(
      'ملفات الحملات للمبيعات',
    );
    for (const k of ['upload', 'newVersion', 'download', 'versions', 'history', 'notExcel', 'fileHint'])
      expect((c as Record<string, string>)[k], k).toMatch(/[؀-ۿ]/);
  });
});
