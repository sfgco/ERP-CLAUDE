import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_REPORT_TYPES,
  EVENT_REPORT_TYPE,
  createEmployeeReportSchema,
  withFixedReportTypes,
} from '@eayni/shared';
import ar from '../locales/ar/common.json';

/**
 * MKT-r ب (DECISIONS §25 — «مؤقت حتى تمشيها المراجِعة على رابط التجربة») [EP §14], web side: «حضور مؤتمر أو فعالية»
 * asks the event's name, date and place instead of the period, takes many photos (images only) and shows them as
 * thumbnails in the form and inside the report; every label is in the Arabic file. MKT-r ج has no screen of its own.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
type Tree = Record<string, unknown>;
const at = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), ar as unknown);

describe('MKT-r ب — the «حضور مؤتمر أو فعالية» report', () => {
  const dialog = read('../pages/reports/NewReportDialog.tsx');
  const detail = read('../pages/reports/ReportDetailPage.tsx');
  const uploader = read('../shared/files/FileUploader.tsx');

  it('is a default type, and a stored list that predates it still offers it before «أخرى»', () => {
    expect(DEFAULT_REPORT_TYPES.map((t) => t.code)).toContain(EVENT_REPORT_TYPE);
    expect(
      withFixedReportTypes([
        { code: 'weekly', labelAr: 'أسبوعي' },
        { code: 'other', labelAr: 'أخرى' },
      ]),
    ).toEqual([
      { code: 'weekly', labelAr: 'أسبوعي' },
      { code: 'event_attendance', labelAr: 'حضور مؤتمر أو فعالية' },
      { code: 'other', labelAr: 'أخرى' },
    ]);
    const relabelled = [{ code: 'event_attendance', labelAr: 'حضور فعالية' }];
    expect(withFixedReportTypes(relabelled)).toEqual(relabelled);
  });

  it('the shared schema asks the three fields for that type only, and photos only on it', () => {
    const base = { title: 'حضور المؤتمر', body: 'تفاصيل الحضور' };
    const paths = (v: Record<string, unknown>) => {
      const r = createEmployeeReportSchema.safeParse({ ...base, ...v });
      return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
    };
    expect(paths({ type: EVENT_REPORT_TYPE })).toEqual(['event.name', 'event.date', 'event.place']);
    expect(
      paths({ type: EVENT_REPORT_TYPE, event: { name: 'مؤتمر', date: '2026-12-10', place: 'الرياض' } }),
    ).toEqual([]);
    expect(
      paths({ type: EVENT_REPORT_TYPE, event: { name: 'مؤتمر', date: '2026-02-30', place: 'الرياض' } }),
    ).toEqual(['event.date']);
    expect(paths({ type: 'weekly', photoIds: ['a'.repeat(24)] })).toEqual(['photoIds']);
    expect(paths({ type: 'weekly', event: { name: 'مؤتمر' } })).toEqual(['event']);
    expect(paths({ type: 'weekly' })).toEqual([]);
  });

  it('the form shows the event fields instead of the period and uploads many images, shown as thumbnails', () => {
    expect(dialog).toContain("form.watch('type') === EVENT_REPORT_TYPE");
    expect(dialog).toMatch(/isEvent \? \(/);
    expect(dialog).toContain("register('eventName'");
    expect(dialog).toContain("register('eventDate'");
    expect(dialog).toContain("register('eventPlace'");
    expect(dialog).toMatch(/<FileUploader\s+imagesOnly\s+multiple/);
    expect(dialog).toContain('<PhotoThumbs ids={[p.attachmentId]} />');
    expect(dialog).toContain("'event.name': 'eventName'");
    expect(dialog).toContain('photoIds: photos.map((p) => p.attachmentId)');
    expect(uploader).toContain('multiple={multiple}');
    expect(uploader).toMatch(/camera \|\| imagesOnly \? IMAGE_MIME_TYPES/);
  });

  it('the report shows the event and its photos as thumbnails', () => {
    expect(detail).toContain('<PhotoThumbs ids={r.photoIds} />');
    expect(detail).toContain("t('reports.event.place')");
  });

  it('every label is in the Arabic file', () => {
    const keys = [
      ...`${dialog}\n${detail}\n${uploader}`.matchAll(/t\('((?:reports\.event|files)\.[a-zA-Z.]+)'/g),
    ].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(8);
    for (const k of keys) expect(typeof at(k), k).toBe('string');
    expect(at('reports.event.removePhoto')).toContain('{{name}}');
  });
});
