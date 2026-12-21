import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serviceWorkerPlugin } from './src/pwa/serviceWorker';

/** The repo root (this worktree) holds the per-worktree `.env` — see docs/WORKTREES.md and `.env.example`. */
const root = fileURLToPath(new URL('../..', import.meta.url));

/**
 * The ports come from THIS folder's `.env`, never from the shell: a terminal can carry another checkout's values
 * (docs/WORKTREES.md §3, the same rule as apps/api/src/worktreeEnv.ts). The shell is used only when there is no `.env`.
 */
function worktreePort(key: 'WEB_PORT' | 'API_PORT', fallback: number): number {
  const file = join(root, '.env');
  const fromFile = existsSync(file) ? new RegExp(`^\\s*${key}\\s*=\\s*["']?(\\d+)`, 'm').exec(readFileSync(file, 'utf8'))?.[1] : undefined;
  if (fromFile && process.env[key] && process.env[key] !== fromFile) console.warn(`[worktree-env] ${key}=${process.env[key]} from the shell ignored — this folder's .env says ${fromFile}`);
  return Number(fromFile ?? process.env[key]) || fallback;
}

export default defineConfig(() => {
  const webPort = worktreePort('WEB_PORT', 5200);
  const apiPort = worktreePort('API_PORT', 4000);
  return {
    // serviceWorkerPlugin runs on `vite build` only: it writes dist/sw.js, the installable app's worker (DECISIONS §46)
    plugins: [react(), tailwindcss(), serviceWorkerPlugin()],
    envDir: root,
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: {
      port: webPort,
      strictPort: true, // another worktree's web server on this port is a configuration error, not something to hop over
      proxy: {
        '/api': { target: `http://localhost:${apiPort}`, changeOrigin: true },
      },
    },
  };
});
