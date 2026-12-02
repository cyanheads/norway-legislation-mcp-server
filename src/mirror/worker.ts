/** @fileoverview One-shot compiled mirror worker for bootstrap or refresh. @module mirror/worker */
import { config } from '@cyanheads/mcp-ts-core/config';
import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { logger } from '@cyanheads/mcp-ts-core/utils';
import { store } from './store.js';
import { mirror } from './sync.js';

const controller = new AbortController();
if (process.connected) {
  process.on('message', (message: unknown) => {
    if (message === 'stop') controller.abort();
  });
  process.once('disconnect', () => controller.abort());
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => controller.abort());
}

try {
  await logger.initialize(config.logLevel, 'stdio');
  const state = await store.readState();
  await mirror.runSync({ mode: state.completedAt ? 'refresh' : 'init', signal: controller.signal });
} catch (error) {
  const data = error instanceof McpError ? error.data : undefined;
  if (!controller.signal.aborted) {
    if (data && 'reason' in data && data.reason === 'sync_locked') {
      process.exitCode = 75;
    } else {
      process.stderr.write('Legislation mirror worker failed\n');
      process.exitCode = 1;
    }
  }
} finally {
  await store.close();
  if (process.connected) process.disconnect?.();
}
