import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { AuditLog } from '../audit/model';
import {
  buildFooter,
  buildRows,
  fieldsOf,
  getExportResource,
  listExportResources,
  registerExportResource,
} from './service';

describe('export builder [HR §4]', () => {
  it('previews chosen fields only, produces xlsx, refuses unknown fields and audits', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    await makeUser('adm@eayni.local', [{ role: 'system_admin' }]);
    const t = await loginAs('adm@eayni.local');
    const res = await request(testApp()).get('/api/v1/export/resources').set(auth(t));
    // The system admin may export users but not employee files (no hr.employees export grant, HR §6).
    expect(res.body.items.map((r: { resource: string }) => r.resource)).toContain('users');
    expect(res.body.items.map((r: { resource: string }) => r.resource)).not.toContain('employees');
    const preview = await request(testApp())
      .post('/api/v1/export')
      .set(auth(t))
      .send({ resource: 'users', fields: ['displayNameAr', 'roles'], format: 'preview' });
    expect(preview.status).toBe(200);
    expect(preview.body.header).toEqual(['الاسم', 'الأدوار']);
    expect(preview.body.rows[0][1]).toBe('system_admin');
    const bad = await request(testApp())
      .post('/api/v1/export')
      .set(auth(t))
      .send({ resource: 'users', fields: ['passwordHash'], format: 'preview' });
    expect(bad.status).toBe(400);
    const xlsx = await request(testApp())
      .post('/api/v1/export')
      .set(auth(t))
      .send({ resource: 'users', fields: ['email'], format: 'xlsx' })
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsx.status).toBe(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect(await AuditLog.countDocuments({ action: 'export' })).toBe(2);
  });
});

describe('export builder — columns from a list and lines under the rows [OPS §5, §6; DECISIONS §44 N6]', () => {
  it('a resource may add columns its owner keeps in a list; a reader of the fixed list still sees the fixed columns only', async () => {
    registerExportResource({
      resource: 'test.live',
      labelAr: 'تجربة',
      permissionResource: 'users',
      fields: [{ key: 'name', labelAr: 'الاسم' }],
      liveFields: async () => [
        { key: 'name', labelAr: 'الاسم' },
        { key: 'm:a', labelAr: 'أ (كجم)' },
      ],
      query: async () => [],
    });
    const def = getExportResource('test.live');
    expect(
      listExportResources()
        .find((r) => r.resource === 'test.live')!
        .fields.map((f) => f.key),
    ).toEqual(['name']);
    expect((await fieldsOf(def)).map((f) => f.key)).toEqual(['name', 'm:a']);
    const built = await buildRows(def, ['m:a', 'name'], [{ name: 'س', 'm:a': 7 }, { name: 'ص' }], new Set());
    expect(built.header).toEqual(['أ (كجم)', 'الاسم']);
    expect(built.data).toEqual([
      [7, 'س'],
      ['', 'ص'],
    ]);
    await expect(buildRows(def, ['m:b'], [], new Set())).rejects.toThrow(/حقل غير مسموح/);
  });

  it('a line under the rows keeps each value under its column and its label where the line is empty', () => {
    const lines = [{ labelAr: 'الإجمالي', values: { kg: 12, 'm:a': 0 } }, { labelAr: 'ملاحظة' }];
    expect(buildFooter(['name', 'm:a', 'kg'], lines)).toEqual([
      ['الإجمالي', 0, 12],
      ['ملاحظة', '', ''],
    ]);
    // The first column holds a value: the label takes the next empty one.
    expect(buildFooter(['kg', 'name'], lines)).toEqual([
      [12, 'الإجمالي'],
      ['ملاحظة', ''],
    ]);
    // No empty column: the label goes after the last one, and no number is replaced by text.
    expect(buildFooter(['kg', 'm:a'], lines)[0]).toEqual([12, 0, 'الإجمالي']);
  });
});
