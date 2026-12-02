/** @fileoverview Source attribution and package coverage shared by legislation tools. @module shared/result */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { sourceBuildSchema } from '../lookup/document-row.js';
import type { Freshness } from '../mirror/legislation-mirror.js';
import type { PackageFamily } from '../mirror/source.js';

const mirrorFamilies: readonly PackageFamily[] = ['laws', 'central', 'gazette1', 'gazette2'];
export const attribution = {
  credit:
    'Contains data under the Norwegian licence for Open Government data (NLOD) distributed by Lovdata',
  source: 'https://api.lovdata.no/',
  license: 'https://data.norge.no/nlod/no/2.0',
  modifications:
    'The server converts source markup to Markdown and derives status and amendment fields.',
};
export const resultFields = {
  attribution: z
    .object({
      credit: z.string().describe('Required Lovdata source credit.'),
      source: z.string().describe('Source data service URL.'),
      license: z.string().describe('NLOD 2.0 licence URL.'),
      modifications: z.string().describe('Transformations applied to the source.'),
    })
    .describe('Source, licence, and conversion notice.'),
  coverage: z
    .object({
      builds: z.array(sourceBuildSchema).describe('Active builds available for this request.'),
      incomplete: z
        .array(z.string())
        .describe('Required packages or families without a local build.'),
      stale: z.array(z.string()).describe('Packages served from a prior successful build.'),
      checkedAt: z.string().optional().describe('Most recent manifest check, when available.'),
    })
    .describe('Package coverage of this response.'),
};
/** Evaluate the required package coverage inside the query snapshot. */
export function resultContext(
  freshness: Freshness,
  families: readonly PackageFamily[] = mirrorFamilies,
  mode: 'complete' | 'partial' | 'reference' = 'partial',
) {
  const packages = freshness.packages.filter((p) => families.includes(p.family));
  const incomplete = [
    ...packages.filter((p) => !p.active).map((p) => p.filename),
    ...families.filter((f) => !packages.some((p) => p.family === f)),
  ];
  const builds = packages.flatMap((p) => (p.active ? [p.active] : []));
  if (mode !== 'reference' && (!builds.length || (mode === 'complete' && incomplete.length))) {
    throw serviceUnavailable('The requested legislation packages are still unavailable.', {
      reason: 'mirror_not_ready',
      retryable: true,
      recovery: {
        hint: 'Call norlaw_list_reference with topic freshness to check package progress, then retry.',
      },
    });
  }
  return {
    attribution,
    coverage: {
      builds,
      incomplete,
      stale: packages.filter((p) => p.active && p.status !== 'ready').map((p) => p.filename),
      ...(freshness.checkedAt ? { checkedAt: freshness.checkedAt } : {}),
    },
  };
}
/** Preserve every value and embedded Markdown string on the text result. */
export function formatResult(value: object) {
  return [{ type: 'text' as const, text: JSON.stringify(value) }];
}
