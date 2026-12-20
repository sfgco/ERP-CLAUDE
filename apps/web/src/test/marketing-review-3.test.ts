import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  MKT_DOCUMENT_TYPES,
  MKT_PROJECT_FOLDERS,
  MKT_PROJECT_FOLDER_AR,
  MKT_PROJECT_FOLDER_TYPES,
  MKT_TEAM_FILE_EVENT_AR,
  MKT_TEAM_FILE_EXCEL_KINDS,
  MKT_TEAM_FILE_KINDS,
  addMktTeamFileVersionSchema,
  createMktTeamFileSchema,
  mktFolderOfDocumentType,
} from '@eayni/shared';
import ar from '../locales/ar/common.json';

/**
 * MKT-r2 — Marketing's own files [MKT §7.1, §14, §15.11; DECISIONS §25 MKT-r2]: «المؤثرون» and «حسابات السوشيال ميديا» in
 * the Marketing menu (Excel files, the old versions kept), «ملفات عامة» on the projects page, and «مرفقات المشروع» as the
 * team's five Teams folders. Every download through the API's own doors. The API decides who reads and uploads.
 */
/** The source with its whitespace folded, so a line broken by the formatter still matches. */
const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\s+/g, ' ');
const panel = read('../pages/marketing/TeamFilesPanel.tsx');
const pages = read('../pages/marketing/TeamFilesPages.tsx');
const folders = read('../pages/marketing/ProjectFolders.tsx');
const nav = read('../shared/layout/portalNav.ts');

describe('MKT-r2 (a), (b) — the two pages in the Marketing menu, for Marketing and the executive', () => {
  it('«المؤثرون» and «حسابات السوشيال ميديا» are menu entries shown to Marketing’s members and the executive only', () => {
    expect(ar.nav.mktInfluencers).toBe('المؤثرون');
    expect(ar.nav.mktSocialAccounts).toBe('حسابات السوشيال ميديا');
    for (const to of ['/marketing/influencers', '/marketing/social-accounts']) {
      const at = nav.indexOf(`to: '${to}'`);
      expect(at, to).toBeGreaterThan(0);
      expect(nav.slice(at, at + 300)).toContain(
        "c.hasRole('marketing_manager', 'marketing_staff', 'executive')",
      );
    }
    expect(read('../router.tsx')).toContain(
      "{ path: '/marketing/influencers', element: <InfluencersPage /> }",
    );
  });

  it('«المؤثرون» links the existing collaboration contracts instead of a second register', () => {
    expect(pages).toContain('<TeamFilesPanel kind="influencers"');
    expect(pages).toContain("'/marketing/influencer-contracts'");
    expect(pages).toContain('?tab=documents&folder=contracts');
    expect(ar.mkt.influencers.contractsSubtitle).toContain('لا تُكرَّر');
  });

  it('«حسابات السوشيال ميديا» says plainly not to upload passwords, on the page and on the upload', () => {
    expect(pages).toContain('<TeamFilesPanel kind="social_accounts"');
    expect(pages).toContain("notice={t('mkt.socialAccounts.noPasswords')}");
    expect(ar.mkt.socialAccounts.noPasswords.startsWith('لا ترفع كلمات المرور هنا')).toBe(true);
    // The upload dialog repeats the notice.
    expect(panel).toContain('{notice && <Alert kind="warning">{notice}</Alert>}');
  });

  it('the panel hides itself when the API refuses (403) and every download goes through the API’s own door', () => {
    expect(panel).toContain('isForbidden(q.error)) return null');
    expect(panel).toContain('/versions/${version}/url');
    expect(panel).not.toContain('downloadAttachment');
  });
});

describe('MKT-r2 (c) — «مرفقات المشروع» as five folders, and «ملفات عامة»', () => {
  it('the five folders are named as in Teams and every project document falls in exactly one of them', () => {
    expect(MKT_PROJECT_FOLDERS.map((f) => MKT_PROJECT_FOLDER_AR[f])).toEqual([
      'التقارير',
      'الخطة',
      'الشعار',
      'العقود',
      'المستندات',
    ]);
    const covered = MKT_PROJECT_FOLDERS.flatMap((f) => MKT_PROJECT_FOLDER_TYPES[f]);
    expect([...covered].sort()).toEqual([...MKT_DOCUMENT_TYPES].sort());
    expect(mktFolderOfDocumentType('contract:0123456789abcdef01234567')).toBe('contracts');
    expect(mktFolderOfDocumentType('operating_plan')).toBe('plan');
    expect(mktFolderOfDocumentType('official')).toBe('documents');
    expect(mktFolderOfDocumentType('performance_report')).toBe('reports');
    for (const f of MKT_PROJECT_FOLDERS)
      expect((ar.mkt.folders as Record<string, unknown>)[f], f).toBe(MKT_PROJECT_FOLDER_AR[f]);
  });

  it('the project page shows the folders in its files tab, downloads through the logged door, and no longer uses the generic link', () => {
    const project = read('../pages/marketing/ProjectPage.tsx');
    expect(project).toContain('<ProjectFoldersTab projectId={p._id} meta={meta.data} />');
    expect(project).not.toContain('downloadAttachment');
    expect(folders).toContain('/folders/files/${attachmentId}/url');
    expect(folders).not.toContain('downloadAttachment');
    expect(ar.mkt.projects.tabs.documents).toBe('المرفقات');
  });

  it('«ملفات عامة» sits on the projects page, in the same folders', () => {
    expect(read('../pages/marketing/ProjectsPage.tsx')).toContain('<TeamFilesPanel kind="general"');
    expect(panel).toContain("kind === 'general'");
    expect(ar.mkt.generalFiles.title).toBe('ملفات عامة');
  });
});

describe('MKT-r2 — the shared schemas and the copy', () => {
  it('three shelves; two of them Excel only; a folder only for the general files', () => {
    expect([...MKT_TEAM_FILE_KINDS]).toEqual(['influencers', 'social_accounts', 'general']);
    expect([...MKT_TEAM_FILE_EXCEL_KINDS]).toEqual(['influencers', 'social_accounts']);
    const id = '0123456789abcdef01234567';
    expect(
      createMktTeamFileSchema.safeParse({ kind: 'influencers', name: 'عملاء قسم التسويق', fileId: id })
        .success,
    ).toBe(true);
    expect(createMktTeamFileSchema.safeParse({ kind: 'general', name: 'دليل', fileId: id }).success).toBe(
      false,
    );
    expect(
      createMktTeamFileSchema.safeParse({ kind: 'general', name: 'دليل', folder: 'documents', fileId: id })
        .success,
    ).toBe(true);
    expect(
      createMktTeamFileSchema.safeParse({
        kind: 'social_accounts',
        name: 'الحسابات',
        folder: 'plan',
        fileId: id,
      }).success,
    ).toBe(false);
    // No password, no rows: only the file and a note.
    expect(
      createMktTeamFileSchema.safeParse({
        kind: 'social_accounts',
        name: 'الحسابات',
        fileId: id,
        password: 'x',
      }).success,
    ).toBe(false);
    expect(addMktTeamFileVersionSchema.safeParse({ fileId: id, note: 'تحديث' }).success).toBe(true);
    expect(addMktTeamFileVersionSchema.safeParse({ fileId: id, rows: [] }).success).toBe(false);
  });

  it('the history names each step in Arabic and the audit log names both resources', () => {
    expect(MKT_TEAM_FILE_EVENT_AR).toEqual({
      uploaded: 'رفع الملف',
      version_added: 'رفع نسخة جديدة',
      downloaded: 'تنزيل',
    });
    const names = ar.admin.audit.resourceNames as Record<string, string>;
    expect(names['marketing.team_files']).toBe('ملفات التسويق');
    expect(names['marketing.project_files']).toBe('مرفقات مشاريع التسويق');
    const c = ar.mkt.teamFiles;
    expect(c.logged).toContain('بيانات شخصية');
    expect(c.noImport).toContain('لا تُستورد');
    for (const k of [
      'upload',
      'newVersion',
      'download',
      'versions',
      'history',
      'notExcel',
      'excelHint',
      'pickFolder',
    ])
      expect((c as Record<string, string>)[k], k).toMatch(/[؀-ۿ]/);
  });
});
