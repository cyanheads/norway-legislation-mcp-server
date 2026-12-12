/** @fileoverview Operator settings for Norwegian legislation tools. @module config/server-config */
import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const schema = z.object({ acceptBlankDateBounds: z.stringbool().default(true) });
let config: z.infer<typeof schema> | undefined;

/** Validate once at startup, before the mirror worker starts. */
export function getServerConfig() {
  config ??= parseEnvConfig(schema, { acceptBlankDateBounds: 'NORLAW_ACCEPT_BLANK_DATE_BOUNDS' });
  return config;
}
