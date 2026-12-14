import { connectDb, ensureCollectionsAndIndexes } from '../db';
import { baselineGate, baselineHash, registerModules } from '../bootstrap';
// The API's routes register models that bootstrap.ts never imports (207 vs 202 on 2026-12-09): the collections and
// indexes below must cover every model the API uses.
import '../app';
import { bootstrapStage, purgeDemo, seedStagingDemo } from '../ops/stage';

/** `pnpm dlx serverless invoke -f bootstrap --stage staging --data '{"adminEmail":"you@eayni.local"}'` → first admin + departments. */
export const handler = async (event: { adminEmail?: string; displayNameAr?: string } = {}) => {
  if (!event.adminEmail) throw new Error('adminEmail is required');
  await connectDb();
  registerModules();
  await ensureCollectionsAndIndexes(); // a fresh database: before the first admin is written
  return bootstrapStage({ adminEmail: event.adminEmail, displayNameAr: event.displayNameAr });
};

/**
 * `scripts/seed-staging-demo.sh` → every department's sample data over several calls (each runs the next steps while
 * its time allows and returns `done: false` until all have run); each call's passwords are in its output only.
 */
export const seedDemoHandler = async (
  _event?: unknown,
  context?: { getRemainingTimeInMillis?: () => number },
) => {
  await connectDb();
  registerModules();
  const remaining = context?.getRemainingTimeInMillis;
  return seedStagingDemo(remaining ? { remainingMs: () => remaining.call(context) } : {});
};

/** `aws lambda invoke --function-name eayni-system-staging-purgeDemo …` → removes exactly what the demo seed did. */
export const purgeDemoHandler = async () => {
  await connectDb();
  registerModules();
  return purgeDemo();
};

/**
 * `scripts/first-deploy.sh` invokes this right after `serverless deploy`, before any smoke request: it creates every
 * model's collection and indexes (the API's containers no longer do it on connect — MONGO_INDEXES=deploy, docs/DEPLOY.md
 * "Cold starts") and brings the baseline up to date under the same lock the API uses (waiting if an API container holds
 * it), so a deploy costs no user request. 120 s timeout instead of the API's 29 s.
 */
export const baselineHandler = async () => {
  await connectDb();
  registerModules();
  const indexes = await ensureCollectionsAndIndexes();
  const started = Date.now();
  const outcome = await baselineGate({ waitUntilCurrent: true, waitMs: 100_000 })();
  return {
    outcome,
    hash: baselineHash(),
    ms: Date.now() - started,
    indexes: { models: indexes.models, indexes: indexes.indexes, ms: indexes.ms, failed: indexes.errors },
  };
};
