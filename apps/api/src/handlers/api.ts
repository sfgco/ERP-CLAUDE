import serverless from 'serverless-http';
import { connectDb } from '../db';
import { createApp } from '../app';
import { ensureBaselineOnce } from '../bootstrap';
import { createColdStartProbe, type ColdStartProbe } from './coldStart';

// Imports are evaluated before this line: process start → bundle loaded (docs/DEPLOY.md "Cold starts").
const initMs = Math.round(performance.now());

const app = createApp();
const wrapped = serverless(app, {
  binary: [
    'application/octet-stream',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
    'image/*',
  ],
});

/** Measures this container's first request only; a container serves one request at a time. */
let probe: ColdStartProbe | undefined = createColdStartProbe(initMs);

export const handler = async (event: unknown, context: { callbackWaitsForEmptyEventLoop?: boolean }) => {
  context.callbackWaitsForEmptyEventLoop = false;
  const first = probe;
  probe = undefined;
  try {
    await connectDb(undefined, { monitorCommands: true });
    first?.mark('connectMs');
    // One findOne per cold container when the baseline marker is current (core/baseline/service.ts).
    await ensureBaselineOnce();
    first?.mark('baselineMs');
    const res = await wrapped(event as Parameters<typeof wrapped>[0], context as Parameters<typeof wrapped>[1]);
    first?.done((res as { statusCode?: number } | undefined)?.statusCode);
    return res;
  } catch (err) {
    first?.done(undefined, err);
    throw err;
  }
};
