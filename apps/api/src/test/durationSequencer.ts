import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/**
 * CI runs the API suite in shards (.github/workflows/ci.yml, `api-tests`). Vitest's own split sorts the files by a hash
 * of their path and cuts them into equal counts: on 2026-12-09 one shard took 8.5–12 minutes and another 4.3, and
 * adding a single file reshuffled every boundary. This one weighs each file by its measured duration
 * (test-durations.json, seconds per file, refreshed with `node scripts/test-durations.mjs --from-run <run id>`) plus a
 * fixed per-file overhead, a file not listed weighs the median, and assigns the heaviest first to the lightest shard. Every shard computes the same
 * assignment from the same inputs, so each file runs exactly once. Without --shard nothing changes.
 */
export function assignShards(files: { path: string; weight: number }[], count: number): string[][] {
  const shards = Array.from({ length: count }, () => ({ total: 0, paths: [] as string[] }));
  const ordered = [...files].sort(
    (a, b) => b.weight - a.weight || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
  for (const f of ordered) {
    let lightest = shards[0]!;
    for (const s of shards) if (s.total < lightest.total) lightest = s;
    lightest.total += f.weight;
    lightest.paths.push(f.path);
  }
  return shards.map((s) => s.paths);
}

/**
 * Seconds each file costs besides its own tests — import of the app, connect, baseline, the per-file database — which
 * the json reporter's durations leave out: 3.3–4.9 s per file on the CI runners (run 48272549260, 2026-12-09).
 */
export const FILE_OVERHEAD_S = 4;

export function weigh(
  paths: string[],
  durations: Record<string, number>,
  overhead = FILE_OVERHEAD_S,
): { path: string; weight: number }[] {
  const known = paths.map((p) => durations[p]).filter((v): v is number => typeof v === 'number' && v > 0);
  const sorted = [...known].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 1;
  return paths.map((path) => ({
    path,
    weight: (durations[path] && durations[path]! > 0 ? durations[path]! : median) + overhead,
  }));
}

export default class DurationSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const root = this.ctx.config.root;
    const file = resolve(root, 'test-durations.json');
    const durations = existsSync(file)
      ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, number>)
      : {};
    const byPath = new Map(files.map((spec) => [relative(root, spec.moduleId).split('\\').join('/'), spec]));
    const mine = assignShards(weigh([...byPath.keys()], durations), count)[index - 1] ?? [];
    return mine.map((p) => byPath.get(p)!);
  }
}
