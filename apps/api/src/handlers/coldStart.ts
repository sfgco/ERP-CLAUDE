import mongoose from 'mongoose';
import { logger } from '../logger';

/**
 * One log line per new Lambda container, written when its first request has been answered (docs/DEPLOY.md "Cold
 * starts"). scripts/coldstart-report.sh pairs it with Lambda's REPORT line (Init Duration) after every staging deploy.
 * - initMs: process start → handler module evaluated (runtime start + bundle load);
 * - connectMs / baselineMs / requestMs: the first request's phases, from the start of the invocation;
 * - commands: database commands this container started before its first answer, by name (needs monitorCommands);
 * - mongo: the primary's region tag (Atlas tags every member) and the driver's measured round trip.
 */
export interface ColdStartProbe {
  mark(phase: 'connectMs' | 'baselineMs'): void;
  done(statusCode: number | undefined, error?: unknown): void;
}

interface ServerDescriptionLike {
  type?: string;
  roundTripTime?: number;
  tags?: Record<string, string>;
}

function mongoSummary() {
  try {
    const topology = (
      mongoose.connection.getClient() as unknown as {
        topology?: { description?: { type?: string; servers?: Map<string, ServerDescriptionLike> } };
      }
    ).topology;
    const servers = [...(topology?.description?.servers?.values() ?? [])];
    const primary = servers.find((s) => s.type === 'RSPrimary') ?? servers[0];
    return {
      topology: topology?.description?.type,
      members: servers.length,
      region: primary?.tags?.region ?? null,
      provider: primary?.tags?.provider ?? null,
      rttMs: primary?.roundTripTime != null ? Math.round(primary.roundTripTime) : null,
    };
  } catch {
    return null;
  }
}

function schemaIndexCount(): number {
  return mongoose.modelNames().reduce((n, name) => n + mongoose.model(name).schema.indexes().length, 0);
}

export function createColdStartProbe(initMs: number): ColdStartProbe {
  const started = performance.now();
  const phases: Record<string, number> = {};
  const commands: Record<string, number> = {};
  const onCommand = (e: { commandName?: string }) => {
    const name = e.commandName ?? '?';
    commands[name] = (commands[name] ?? 0) + 1;
  };
  mongoose.connection.on('commandStarted', onCommand);
  const since = () => Math.round(performance.now() - started);
  return {
    mark(phase) {
      phases[phase] = since();
    },
    done(statusCode, error) {
      mongoose.connection.off('commandStarted', onCommand);
      logger.info(
        {
          coldStart: {
            initMs,
            ...phases,
            requestMs: since(),
            statusCode: statusCode ?? null,
            error: error ? String((error as Error).message ?? error) : undefined,
            commands,
            commandsTotal: Object.values(commands).reduce((a, b) => a + b, 0),
            models: mongoose.modelNames().length,
            schemaIndexes: schemaIndexCount(),
            autoIndex: mongoose.connection.config?.autoIndex ?? mongoose.get('autoIndex') ?? true,
            autoCreate: mongoose.connection.config?.autoCreate ?? mongoose.get('autoCreate') ?? null,
            mongo: mongoSummary(),
          },
        },
        'cold start',
      );
    },
  };
}
