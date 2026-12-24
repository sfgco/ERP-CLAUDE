import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

/**
 * DECISIONS §52 و [SAL §5.4–§5.7; OPS §2.2, §2.4], web side: the photos of an assessment's or an inspection's result are
 * picked as image files, several at once, under a heading that is not a `<label>` (a tap on it opens no camera on a
 * phone), and the form says a photo is needed before the server refuses it. The server checks every one of them again.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
type Tree = Record<string, unknown>;
const at = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), ar as unknown);
/** The source of one top-level function of a file, up to the next one. */
const fn = (src: string, name: string) => {
  const start = src.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const next = src.indexOf('\nfunction ', start + 1);
  const nextExport = src.indexOf('\nexport function ', start + 1);
  const ends = [next, nextExport].filter((i) => i > 0);
  return src.slice(start, ends.length ? Math.min(...ends) : undefined);
};

describe('§52 و — the photo pickers of a result', () => {
  const ui = read('../pages/ops/_ui.tsx');
  const job = read('../pages/ops/JobPage.tsx');
  const detail = read('../pages/sales/requests/RequestDetailPage.tsx');

  it("Operations' picker passes images-only and several files through, and groups them under a heading", () => {
    const input = fn(ui, 'FilesInput');
    expect(input).toMatch(/imagesOnly=\{imagesOnly\}/);
    expect(input).toMatch(/multiple=\{multiple\}/);
    const group = fn(ui, 'PhotosGroup');
    expect(group).toContain('role="group"');
    expect(group).toContain('aria-labelledby={id}');
    expect(group).toMatch(/<FilesInput[^>]*\bimagesOnly\b[^>]*\bmultiple\b/);
    expect(group).not.toContain('<label');
    expect(group).not.toContain('camera');
  });

  it("Operations' request page renders a `photos` field as that group, outside a <Field>, with no camera-only picker", () => {
    const dialog = fn(job, 'ActionDialog');
    expect(dialog).toMatch(/f\.kind === 'photos' \? \(\s*<PhotosGroup/);
    expect(dialog).not.toMatch(/f\.kind === 'photos' \? \(\s*<FilesInput/);
    expect(dialog).toContain("t('files.resultPhotoRequired')");
  });

  it("Sales' assessment and inspection forms use one photo group: images only, several, a heading, no <label>", () => {
    const photos = fn(detail, 'ResultPhotos');
    expect(photos).toContain('role="group"');
    expect(photos).toMatch(/<FileUploader[^>]*\bimagesOnly\b[^>]*\bmultiple\b/);
    expect(photos).not.toContain('<label');
    expect(photos).not.toContain('<Field');
    expect(photos).toContain("t('files.resultPhotoRequired')");
    for (const dialog of ['AssessmentDialog', 'InspectionDialog']) {
      const src = fn(detail, dialog);
      expect(src, dialog).toContain('<ResultPhotos');
      // The photos are no longer picked inside a <Field> (a <label>) in these two forms.
      expect(src, dialog).not.toMatch(/<Field[^>]*\n?[^>]*photos'\)/);
    }
  });

  it('every label of the pickers is in the Arabic file', () => {
    for (const key of [
      'files.resultPhotoRequired',
      'files.imagesOnly',
      'sales.requests.photos',
      'sales.requests.inspections.photos',
      'sales.requests.assessments.photos',
      'sales.requests.assessments.asset.photos',
    ])
      expect(typeof at(key), key).toBe('string');
  });
});
