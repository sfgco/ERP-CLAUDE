#!/usr/bin/env node
// Per-file test durations for balancing the CI shards (apps/api/src/test/durationSequencer.ts, docs/DEPLOY.md "CI").
//   node scripts/test-durations.mjs <vitest json report> <shard label>
//     CI, after each api-tests shard: prints the shard's durations as one notice annotation (the job log needs admin
//     rights to read; annotations of this public repository do not).
//   node scripts/test-durations.mjs --from-run <run id>
//     reads those annotations of a finished run and rewrites apps/api/test-durations.json (seconds per file).
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const API = resolve(ROOT, 'apps/api');
const OUT = resolve(API, 'test-durations.json');
const REPO = process.env.GITHUB_REPOSITORY || 'sfgco/ERP-CLAUDE';
const TITLE = 'Test file durations';

async function fromRun(runId) {
  const gh = async (path) => {
    const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
      headers: { accept: 'application/vnd.github+json', ...(process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {}) },
    });
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    return res.json();
  };
  const { jobs } = await gh(`actions/runs/${runId}/jobs?per_page=50`);
  const durations = {};
  let shards = 0;
  for (const job of jobs.filter((j) => j.name.startsWith('api-tests'))) {
    for (const a of await gh(`check-runs/${job.id}/annotations?per_page=50`)) {
      if (!a.title?.startsWith(TITLE)) continue;
      Object.assign(durations, JSON.parse(a.message));
      shards++;
    }
  }
  if (!shards) throw new Error(`run ${runId}: no "${TITLE}" annotations`);
  const sorted = Object.fromEntries(Object.entries(durations).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(OUT, JSON.stringify(sorted, null, 2) + '\n');
  const total = Object.values(sorted).reduce((s, v) => s + v, 0);
  console.log(`${relative(ROOT, OUT)}: ${Object.keys(sorted).length} files from ${shards} shards, ${(total / 60).toFixed(1)} min in all`);
}

function annotate(reportPath, label) {
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const durations = {};
  for (const r of report.testResults ?? []) {
    durations[relative(API, r.name).split('\\').join('/')] = Math.round((r.endTime - r.startTime) / 100) / 10;
  }
  const total = Object.values(durations).reduce((s, v) => s + v, 0);
  console.log(`::notice title=${TITLE} (shard ${label}, ${(total / 60).toFixed(1)} min)::${JSON.stringify(durations)}`);
}

const [a, b] = process.argv.slice(2);
if (a === '--from-run' && b) await fromRun(b);
else if (a && b) annotate(a, b);
else {
  console.error('usage: test-durations.mjs <vitest json report> <shard label> | --from-run <run id>');
  process.exit(2);
}
