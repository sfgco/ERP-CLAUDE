import mongoose, { type InferSchemaType, type QueryFilter, type Types } from 'mongoose';
import { env, isProd } from './config';
import { logger } from './logger';

/**
 * A record's id as a query or a new row takes it: the ObjectId itself or its 24-character text (mongoose casts the text
 * on an ObjectId path). mongoose 9 types a filter's and a new row's ObjectId paths this way (`ObjectIdQueryTypeCasting`),
 * where mongoose 8 took anything — DECISIONS §48.
 */
export type Id = Types.ObjectId | string;

/**
 * A model's fields as its schema declares them (an enum field is the union of its values), for a helper that writes or
 * filters a model's rows with values it receives: mongoose 9 checks them against the schema — DECISIONS §48.
 */
export type FieldsOf<M extends { schema: unknown }> = InferSchemaType<M['schema']>;
/** A filter on a model's rows, kept in a constant or built in pieces (`const OPEN: FilterOf<typeof Task> = …`). */
export type FilterOf<M extends { schema: unknown }> = QueryFilter<FieldsOf<M>>;
/**
 * `ids.filter(isPresent)` keeps what `ids.filter(Boolean)` keeps of a list of ids (an id is never `''` or `0`), and tells
 * the compiler the nulls are gone — a filter's `$in` takes ids, not `null` (DECISIONS §48).
 */
export const isPresent = <T>(v: T | null | undefined): v is T => v !== null && v !== undefined;

/**
 * One cached connection per process (CLAUDE.md "Serverless rules": connect once outside the handler,
 * cache the promise, small pool).
 */
let connecting: Promise<typeof mongoose> | undefined;

export interface ConnectOptions {
  /** Emit the driver's command events (the API's cold-start probe counts them — handlers/coldStart.ts). */
  monitorCommands?: boolean;
}

/**
 * Options for mongoose.connect. With `MONGO_INDEXES=deploy` (deployed stages) a new process does not send
 * createCollection + createIndexes for every model on connect: on Atlas M0 a burst of ~20 cold containers each sending
 * ~900 of them delayed every container's first query by seconds (docs/DEPLOY.md "Cold starts"). The post-deploy
 * `baseline` function creates them instead (ensureCollectionsAndIndexes).
 */
export function mongooseConnectOptions(indexes: 'connect' | 'deploy', options: ConnectOptions = {}) {
  return {
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 10_000,
    monitorCommands: options.monitorCommands ?? false,
    ...(indexes === 'deploy' ? { autoIndex: false, autoCreate: false } : {}),
  };
}

/**
 * A deployed stage should use Atlas's standard `mongodb://host1,host2,host3/…` string, not `mongodb+srv://`: the driver
 * 6.x checked the hosts an SRV lookup returns against the wrong form of the name (GHSA-qmhq-mh7j-xr7c, fixed in driver
 * 7.8; this API runs 7.9 since mongoose 9). The warning stays until the owner decides (DECISIONS §48 «فحص المكتبات»).
 * Returns the warning to log, or undefined.
 */
export function srvConnectionWarning(uri: string, production: boolean): string | undefined {
  return production && /^mongodb\+srv:\/\//i.test(uri.trim())
    ? 'MONGODB_URI is a mongodb+srv:// string: use the standard mongodb:// host list (DECISIONS §48, GHSA-qmhq-mh7j-xr7c)'
    : undefined;
}

export async function connectDb(
  uri = env().MONGODB_URI,
  options: ConnectOptions = {},
): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (!connecting) {
    if (!uri) throw new Error('MONGODB_URI is not set');
    const srv = srvConnectionWarning(uri, isProd());
    if (srv) logger.warn(srv); // once per container: connectDb caches the connection
    mongoose.set('strictQuery', true);
    connecting = mongoose
      .connect(uri, mongooseConnectOptions(env().MONGO_INDEXES, options))
      .then((m) => {
        logger.info({ host: m.connection.host, db: m.connection.name }, 'mongo connected');
        assertTransactionSupport(isProd(), supportsTransactions()); // review F5
        return m;
      })
      .catch((err) => {
        connecting = undefined;
        throw err;
      });
  }
  return connecting;
}

export interface IndexSyncResult {
  models: number;
  indexes: number;
  ms: number;
  errors: { model: string; message: string }[];
}

/**
 * What autoCreate + autoIndex do on connect, done once: every registered model's collection, then its schema indexes.
 * Idempotent (an existing collection or an identical index is a no-op), never drops anything. A failure (e.g. an index
 * whose options changed, or duplicates under a new unique index) is reported, not thrown — like autoIndex, which only
 * emits it. Run by the post-deploy `baseline` function and the stage bootstrap (handlers/bootstrap.ts).
 */
export async function ensureCollectionsAndIndexes(concurrency = 4): Promise<IndexSyncResult> {
  const started = Date.now();
  const names = mongoose.modelNames();
  const errors: IndexSyncResult['errors'] = [];
  let indexes = 0;
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const name = names[next++]!;
      const model = mongoose.model(name);
      try {
        await model.createCollection();
      } catch (err) {
        if ((err as { code?: number }).code !== 48)
          errors.push({ model: name, message: (err as Error).message }); // 48 NamespaceExists
      }
      try {
        await model.createIndexes();
        indexes += model.schema.indexes().length;
      } catch (err) {
        errors.push({ model: name, message: (err as Error).message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
  const result = { models: names.length, indexes, ms: Date.now() - started, errors };
  if (errors.length) logger.error({ errors }, 'collections and indexes: some failed');
  return result;
}

export async function disconnectDb(): Promise<void> {
  connecting = undefined;
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

/** True when the server supports multi-document transactions (replica set / Atlas). */
export function supportsTransactions(): boolean {
  const topology = (
    mongoose.connection.getClient() as unknown as { topology?: { description?: { type?: string } } }
  ).topology;
  const type = topology?.description?.type ?? '';
  return type.includes('ReplicaSet') || type === 'Sharded' || type === 'LoadBalanced';
}

/**
 * Run `fn` inside a transaction when the deployment supports it, otherwise plainly.
 * Used so the outbox write and the business write commit together (CLAUDE.md "Domain events").
 */
export async function withTransaction<T>(
  fn: (session: mongoose.ClientSession | undefined) => Promise<T>,
): Promise<T> {
  if (!supportsTransactions()) return fn(undefined);
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/** In production a deployment without multi-document transactions (e.g. a directConnection URI) must not start (review F5). */
export function assertTransactionSupport(production: boolean, supports: boolean): void {
  if (production && !supports)
    throw new Error(
      'MongoDB transactions are required in production: connect to a replica set / Atlas without directConnection',
    );
}
