import { describe, expect, it, vi } from 'vitest';
import mongoose, { Schema } from 'mongoose';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import './app'; // every model the API registers
import { ensureCollectionsAndIndexes, mongooseConnectOptions } from './db';
import { User } from './core/auth/model';
import { createColdStartProbe } from './handlers/coldStart';
import { logger } from './logger';

/**
 * Staging cold starts (docs/DEPLOY.md "Cold starts", DECISIONS §1 status 2026-12-09): a deployed container no longer
 * sends createCollection + createIndexes for every model on connect; the post-deploy `baseline` function does it once.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const CFN = yaml.DEFAULT_SCHEMA.extend(
  ['Ref', 'GetAtt', 'Sub', 'Select', 'Split', 'Join'].flatMap((tag) =>
    (['scalar', 'sequence', 'mapping'] as const).map(
      (kind) => new yaml.Type(`!${tag}`, { kind, construct: (data) => ({ [`Fn::${tag}`]: data }) }),
    ),
  ),
);
const serverless = () =>
  yaml.load(readFileSync(root + 'serverless.yml', 'utf8'), { schema: CFN }) as {
    provider: { environment: Record<string, string> };
    functions: Record<string, { reservedConcurrency?: number }>;
  };

describe('who creates collections and indexes', () => {
  it('deployed stages (MONGO_INDEXES=deploy) connect without autoIndex and autoCreate; local dev and tests keep them', () => {
    expect(mongooseConnectOptions('deploy')).toMatchObject({ autoIndex: false, autoCreate: false, maxPoolSize: 5 });
    const local = mongooseConnectOptions('connect');
    expect(local).not.toHaveProperty('autoIndex');
    expect(local).not.toHaveProperty('autoCreate');
    expect(mongooseConnectOptions('connect', { monitorCommands: true }).monitorCommands).toBe(true);
    expect(serverless().provider.environment.MONGO_INDEXES).toBe('deploy');
  });

  it('ensureCollectionsAndIndexes recreates a missing index for every model, and is idempotent', async () => {
    await User.collection.dropIndexes();
    expect((await User.collection.indexes()).some((i) => i.key.email === 1 && i.unique)).toBe(false);

    const first = await ensureCollectionsAndIndexes();
    // An index MongoDB refuses is reported by model (2026-12-09: PayrollRun's partial index uses $ne, which partial
    // indexes do not support — autoIndex hid it); every other model gets all of its indexes.
    const failed = new Set(first.errors.map((e) => e.model));
    expect(failed.has('User')).toBe(false);
    expect(first.models).toBe(mongoose.modelNames().length);
    expect(first.indexes).toBe(
      mongoose
        .modelNames()
        .filter((name) => !failed.has(name))
        .reduce((n, name) => n + mongoose.model(name).schema.indexes().length, 0),
    );
    expect((await User.collection.indexes()).some((i) => i.key.email === 1 && i.unique)).toBe(true);

    const again = await ensureCollectionsAndIndexes();
    expect(again.errors.map((e) => e.model)).toEqual(first.errors.map((e) => e.model));
  });

  it('reports an index it cannot build instead of failing the deploy (like autoIndex, which only emits it)', async () => {
    const probeSchema = new Schema({ k: String }, { autoIndex: false });
    probeSchema.index({ k: 1 }, { unique: true });
    const Probe = mongoose.model('ColdStartIndexProbe', probeSchema);
    try {
      await Probe.collection.insertMany([{ k: 'same' }, { k: 'same' }]);
      const r = await ensureCollectionsAndIndexes();
      const mine = r.errors.filter((e) => e.model === 'ColdStartIndexProbe');
      expect(mine).toHaveLength(1);
      expect(mine[0]!.message).toMatch(/duplicate key/i);
    } finally {
      await Probe.collection.drop().catch(() => undefined);
      mongoose.deleteModel('ColdStartIndexProbe');
    }
  });

  it('the post-deploy baseline function creates them, with every model the API registers; so does the stage bootstrap', () => {
    const src = readFileSync(root + 'apps/api/src/handlers/bootstrap.ts', 'utf8');
    expect(src).toContain("import '../app';");
    const baseline = src.slice(src.indexOf('export const baselineHandler'));
    expect(baseline.indexOf('ensureCollectionsAndIndexes()')).toBeGreaterThan(0);
    expect(baseline.indexOf('ensureCollectionsAndIndexes()')).toBeLessThan(baseline.indexOf('baselineGate('));
    const bootstrap = src.slice(src.indexOf('export const handler'), src.indexOf('export const seedDemoHandler'));
    expect(bootstrap.indexOf('ensureCollectionsAndIndexes()')).toBeLessThan(bootstrap.indexOf('bootstrapStage('));
  });
});

describe('free-tier guard and the cold-start probe', () => {
  it('the API function is capped at a reserved concurrency of 50 (50 × 8 connections < Atlas M0 500)', () => {
    expect(serverless().functions.api!.reservedConcurrency).toBe(50);
  });

  it('logs one line per container with its phases and the commands it started, then stops counting', () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    try {
      const probe = createColdStartProbe(1234);
      mongoose.connection.emit('commandStarted', { commandName: 'create' });
      mongoose.connection.emit('commandStarted', { commandName: 'create' });
      mongoose.connection.emit('commandStarted', { commandName: 'find' });
      probe.mark('connectMs');
      probe.mark('baselineMs');
      probe.done(401);
      mongoose.connection.emit('commandStarted', { commandName: 'find' }); // after the answer: not counted
      const call = info.mock.calls.find((c) => c[1] === 'cold start');
      expect(call).toBeDefined();
      const line = (call![0] as unknown as { coldStart: Record<string, unknown> }).coldStart;
      expect(line).toMatchObject({ initMs: 1234, statusCode: 401, commands: { create: 2, find: 1 }, commandsTotal: 3 });
      expect(line.connectMs).toEqual(expect.any(Number));
      expect(line.requestMs).toEqual(expect.any(Number));
      expect(line.models).toBe(mongoose.modelNames().length);
    } finally {
      info.mockRestore();
    }
  });
});
