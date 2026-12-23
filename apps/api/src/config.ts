import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { WorktreeEnvError, applyWorktreeEnv } from './worktreeEnv';

/**
 * Per-worktree settings (docs/WORKTREES.md): the repo root's `.env` (gitignored, see `.env.example`) sets the API
 * port, the web port and the local database name so every department worktree runs beside the others.
 * Loaded once, development only, never in tests or deployed stages. **For those three the folder's `.env` always wins
 * over the shell**, and a department worktree refuses to run without it or on `eayni_main` (`worktreeEnv.ts`).
 */
const worktreeRoot = fileURLToPath(new URL('../../..', import.meta.url));
if (!process.env.VITEST && process.env.NODE_ENV !== 'test' && process.env.NODE_ENV !== 'production') {
  try {
    const { overridden } = applyWorktreeEnv(worktreeRoot, process.env);
    for (const o of overridden) console.warn(`[worktree-env] ${o.key}=${o.shell} from the shell ignored — this folder's .env says ${o.file}`);
  } catch (err) {
    if (!(err instanceof WorktreeEnvError)) throw err;
    console.error(`[worktree-env] ${err.message}`);
    process.exit(1);
  }
}
const apiPort = Number(process.env.API_PORT) || 4000;
const webPort = Number(process.env.WEB_PORT) || 5200;

/**
 * Environment configuration. Secrets come from SSM in deployed stages (serverless.yml);
 * locally from the worktree's `.env` or the defaults below (development only).
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Deployment stage from serverless.yml (`staging`, `prod`); unset locally. Gates the staging-only demo seed. */
  STAGE: z.string().optional(),
  /** `API_PORT` in the worktree's .env (PORT still wins when set by the shell or a host). */
  PORT: z.coerce.number().int().default(apiPort),
  MONGODB_URI: z.string().optional(),
  /**
   * Who creates the collections and indexes of the ~200 models (docs/DEPLOY.md "Cold starts"). `connect` (local dev,
   * tests): Mongoose does it on every connect (autoCreate/autoIndex, ~900 commands per process). `deploy` (serverless.yml):
   * Lambda containers skip it and the post-deploy `baseline` function creates them once per deploy.
   */
  MONGO_INDEXES: z.enum(['connect', 'deploy']).default('connect'),
  /** Local database name on the shared dev MongoDB when MONGODB_URI is empty — one per worktree (docs/WORKTREES.md). */
  DEV_DB_NAME: z.string().regex(/^[a-z0-9_]+$/).default('eayni'),
  /** Data directory of the shared dev MongoDB; defaults to the main checkout's apps/api/.data/mongo so every worktree shares one server. */
  DEV_MONGO_DIR: z.string().optional(),
  /** Root secret: per-purpose keys are derived from it (HKDF). Must be set in production. */
  APP_SECRET: z.string().min(16).default('dev-only-secret-change-me-0123456789'),
  /** Previous root secret, accepted for decryption only, while rotating APP_SECRET (review D21). */
  APP_SECRET_PREVIOUS: z.string().min(16).optional(),
  /** scrypt cost as log2(N); 17 in deployed stages (review D20). Tests lower it to keep the suite fast. */
  SCRYPT_LOG2_N: z.coerce.number().int().min(12).max(20).default(17),
  APP_URL: z.string().default(`http://localhost:${webPort}`),
  /**
   * Origins, besides APP_URL's, that may send a write to the API (comma-separated, e.g. a second staging domain) —
   * core/http/csrf.ts, DECISIONS §48 «CSRF». Empty: APP_URL's origin only (and its loopback aliases outside production).
   */
  CSRF_ALLOWED_ORIGINS: z.string().optional(),
  /**
   * Proxy hops in front of the API whose X-Forwarded-For entries are trusted (review E11). Locally 1 (Vite proxy);
   * CloudFront → API Gateway → Lambda = 2 (the client address is the entry before the two proxies).
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /**
   * Shared secret CloudFront adds as `x-origin-secret` (go-live follow-up 2). When set, every request except the health
   * check must carry it, and the client IP is read from `CloudFront-Viewer-Address`. Required in production.
   */
  ORIGIN_SECRET: z.string().min(16).optional(),
  /** The previous origin secret, accepted during a rotation (empty string = none). */
  ORIGIN_SECRET_PREVIOUS: z
    .string()
    .optional()
    .transform((v) => (v && v.length >= 16 ? v : undefined)),
  API_URL: z.string().default(`http://localhost:${apiPort}`),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  FILE_STORAGE: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('.data/files'),
  S3_BUCKET: z.string().optional(),
  AWS_REGION: z.string().optional(),
  EMAIL_FROM: z.string().default('no-reply@eayni.local'),
  LOG_LEVEL: z.string().default('info'),
  /** Dev convenience: when MONGODB_URI is empty, start an in-process MongoDB that persists under .data/mongo. */
  DEV_AUTO_MONGO: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  SEED_ADMIN_EMAIL: z.string().default('admin@eayni.local'),
  SEED_ADMIN_PASSWORD: z.string().default('Admin12345!'),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;
export function env(): Env {
  if (!cached) {
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error(
        `Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      );
    }
    cached = parsed.data;
    if (cached.NODE_ENV === 'production' && !cached.ORIGIN_SECRET) {
      throw new Error('ORIGIN_SECRET must be set in production (CloudFront origin header)');
    }
    if (cached.NODE_ENV === 'production' && cached.APP_SECRET.startsWith('dev-only')) {
      throw new Error('APP_SECRET must be set in production');
    }
  }
  return cached;
}

/** Tests only: forget the parsed environment so changed variables are read again. */
export function resetEnvCache(): void {
  cached = undefined;
}

export const isProd = () => env().NODE_ENV === 'production';
export const isTest = () => env().NODE_ENV === 'test';
