#!/usr/bin/env node
/** @fileoverview MCP entry point for Norway's legislation mirror. @module index */
import { createApp } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from './config/server-config.js';
import { findRegulations } from './mcp-server/tools/definitions/find-regulations.tool.js';
import { getDocument } from './mcp-server/tools/definitions/get-document.tool.js';
import { getProvision } from './mcp-server/tools/definitions/get-provision.tool.js';
import { listAmendments } from './mcp-server/tools/definitions/list-amendments.tool.js';
import { listReference } from './mcp-server/tools/definitions/list-reference.tool.js';
import { lookupCitation } from './mcp-server/tools/definitions/lookup-citation.tool.js';
import { searchDocuments } from './mcp-server/tools/definitions/search-documents.tool.js';
import { searchText } from './mcp-server/tools/definitions/search-text.tool.js';
import { startMirror, stopMirror } from './mirror/legislation-mirror.js';
import { attribution } from './shared/result.js';

await createApp({
  name: 'norway-legislation-mcp-server',
  title: 'norway-legislation-mcp-server',
  sessionMode: 'stateless',
  skills: 'skills',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  tools: [
    getProvision,
    getDocument,
    searchDocuments,
    searchText,
    findRegulations,
    listAmendments,
    lookupCitation,
    listReference,
  ],
  instructions: `Resolve Norwegian citations with norlaw_lookup_citation, then use the returned record ID and locator to read the published text. Consolidated law and gazette announcements have distinct editions and commencement evidence. Check norlaw_list_reference with topic freshness while the local mirror builds. ${attribution.credit}. Source: ${attribution.source}. Licence: ${attribution.license}. ${attribution.modifications}`,
  setup() {
    getServerConfig();
    startMirror();
  },
  teardown() {
    return stopMirror();
  },
});
