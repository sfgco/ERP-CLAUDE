import { connectDb } from '../db';
import { baselineGate, baselineHash, registerModules } from '../bootstrap';
import { bootstrapStage, purgeDemo, seedStagingDemo } from '../ops/stage';

/** `pnpm dlx serverless invoke -f bootstrap --stage staging --data '{"adminEmail":"you@eayni.local"}'` → first admin + departments. */
export const handler = async (event: { adminEmail?: string; displayNameAr?: string } = {}) => {
  if (!event.adminEmail) throw new Error('adminEmail is required');
  await connectDb();
  registerModules();
  return bootstrapStage({ adminEmail: event.adminEmail, displayNameAr: event.displayNameAr });
};

/** `pnpm dlx serverless invoke -f seedStagingDemo --stage staging` → sample people; passwords in the output only. */
export const seedDemoHandler = async () => {
  await connectDb();
  registerModules();
  return seedStagingDemo();
};

/** `pnpm dlx serverless invoke -f purgeDemo --stage staging` → removes everything the demo seed created. */
export const purgeDemoHandler = async () => {
  await connectDb();
  registerModules();
  return purgeDemo();
};

/**
 * `scripts/first-deploy.sh` invokes this right after `serverless deploy`, before any smoke request: it brings the
 * baseline up to date under the same lock the API uses (waiting if an API container holds it), so a deploy whose
 * definitions changed costs no user request. 120 s timeout instead of the API's 29 s.
 */
export const baselineHandler = async () => {
  await connectDb();
  registerModules();
  const started = Date.now();
  const outcome = await baselineGate({ waitUntilCurrent: true, waitMs: 100_000 })();
  return { outcome, hash: baselineHash(), ms: Date.now() - started };
};
