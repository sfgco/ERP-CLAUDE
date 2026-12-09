import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FILE_OVERHEAD_S, assignShards, weigh } from './durationSequencer';

/** CI shard balance (docs/DEPLOY.md "CI"): every file in exactly one shard, heavy files spread, same answer every time. */
describe('duration-weighted shards', () => {
  const files = [
    { path: 'a.test.ts', weight: 300 },
    { path: 'b.test.ts', weight: 290 },
    { path: 'c.test.ts', weight: 100 },
    { path: 'd.test.ts', weight: 100 },
    { path: 'e.test.ts', weight: 90 },
    { path: 'f.test.ts', weight: 10 },
    { path: 'g.test.ts', weight: 10 },
  ];

  it('puts every file in exactly one shard and keeps the two heaviest apart', () => {
    const shards = assignShards(files, 4);
    expect(shards).toHaveLength(4);
    expect(shards.flat().sort()).toEqual(files.map((f) => f.path).sort());
    const shardOf = (p: string) => shards.findIndex((s) => s.includes(p));
    expect(shardOf('a.test.ts')).not.toBe(shardOf('b.test.ts'));
    const totals = shards.map((s) => s.reduce((n, p) => n + files.find((f) => f.path === p)!.weight, 0));
    expect(Math.max(...totals)).toBe(300); // the heaviest file alone bounds the slowest shard
  });

  it('is deterministic whatever order the files arrive in (each shard computes it on its own)', () => {
    expect(assignShards([...files].reverse(), 4)).toEqual(assignShards(files, 4));
  });

  it('a file without a measured duration weighs the median; with no durations at all every file weighs the same', () => {
    expect(
      weigh(['x', 'y', 'z', 'new'], { x: 10, y: 20, z: 30 }, 0).find((f) => f.path === 'new')!.weight,
    ).toBe(20);
    expect(new Set(weigh(['x', 'y'], {}).map((f) => f.weight)).size).toBe(1);
  });

  it('every file also costs the fixed per-file overhead the reporter does not count', () => {
    expect(weigh(['x'], { x: 10 })[0]!.weight).toBe(10 + FILE_OVERHEAD_S);
  });

  it('vitest uses it, and the durations file is plain seconds per file', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    expect(readFileSync(root + 'vitest.config.ts', 'utf8')).toContain('sequencer: DurationSequencer');
    const durations = JSON.parse(readFileSync(root + 'test-durations.json', 'utf8')) as Record<
      string,
      unknown
    >;
    for (const [file, seconds] of Object.entries(durations)) {
      expect(file).toMatch(/^src\/.+\.test\.ts$/);
      expect(typeof seconds).toBe('number');
    }
  });
});
