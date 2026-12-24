import { describe, expect, it } from 'vitest';
import { DEFAULT_SUS_MATERIALS } from '@eayni/shared';
import { materialNames } from './materials';
import { Material } from './model';

describe('the materials list on a fresh database [SUS §6.1, §11; DECISIONS §26 Q10, §28 Q8]', () => {
  it('a reader that comes while the first one is still writing the list waits for it, so it never shows a code for a name', async () => {
    expect(await Material.exists({})).toBeNull();
    const first = materialNames();
    // The second reader comes once the first material is written and before the list is complete — the moment the
    // customer file's two readers (Operations' and Sustainability's weights) met in CI and «paper» showed as its code.
    while (!(await Material.exists({}))) await new Promise((r) => setImmediate(r));
    const all = await Promise.all([first, materialNames(), materialNames()]);
    for (const names of all)
      for (const m of DEFAULT_SUS_MATERIALS) expect(names.get(m.code), m.code).toBe(m.nameAr);
    expect(await Material.countDocuments()).toBe(DEFAULT_SUS_MATERIALS.length);
  });
});
