# Developer Protocol

**Server:** norway-legislation-mcp-server
**Version:** 0.3.4
**Framework:** [@cyanheads/mcp-ts-core](https://www.npmjs.com/package/@cyanheads/mcp-ts-core) `^0.13.27`
**Engines:** Bun ≥1.4.4, Node ≥24.0.0
**MCP SDK:** `@modelcontextprotocol/server` ^2.5.0
**Zod:** ^4.6.7

> **Read the framework docs first:** `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` contains the full API reference — builders, Context, error codes, exports, patterns. This file covers server-specific conventions only. Keep it and `AGENTS.md` identical.

---

## What's Next?

When the user asks what's next or needs direction, suggest options based on the current project state. Common next steps:

1. **Re-run the `setup` skill** — ensures CLAUDE.md, skills, structure, and metadata are populated and up to date with the current codebase
2. **Run the `design-mcp-server` skill** — if the tool/resource surface hasn't been mapped yet, work through domain design
3. **Add tools/resources/prompts** — scaffold new definitions using the `add-tool`, `add-app-tool`, `add-resource`, `add-prompt` skills
4. **Add services** — scaffold domain service integrations using the `add-service` skill
5. **Add tests** — scaffold tests for existing definitions using the `add-test` skill
6. **Field-test definitions** — exercise tools/resources/prompts with real inputs using the `field-test` skill, get a report of issues and pain points
7. **Run `devcheck`** — lint, format, typecheck, and security audit
8. **Run the `security-pass` skill** — audit handlers for MCP-specific security gaps: output injection, scope blast radius, input sinks, tenant isolation
9. **Run the `polish-docs-meta` skill** — finalize README, CHANGELOG, metadata, and agent protocol for shipping
10. **Run the `maintenance` skill** — investigate changelogs, adopt upstream changes, and sync skills after `bun update --latest`

Tailor suggestions to what's actually missing or stale — don't recite the full list every time.

---

## Core Rules

- **Logic throws, framework catches.** Tool handlers are pure — throw on failure, no `try/catch`. Plain `Error` is fine; the framework catches, classifies, and formats. Use error factories (`notFound()`, `validationError()`, etc.) when the error code matters.
- **Use `ctx.log`** for request-scoped logging. No `console` calls.
- **Read the mirror in one snapshot.** A handler runs every lookup, count, and read inside one `withMirrorSnapshot()` call (`src/mirror/legislation-mirror.ts`) and builds its coverage with `resultContext()` from that snapshot's freshness, so coverage and rows always describe the same builds. Network I/O never runs in a handler: the worker (`src/mirror/worker.ts`) owns Lovdata downloads and activates a complete staged generation atomically, keeping the previous build when a sync fails.
- **Keep editions distinct.** Consolidated records are Lovdata's editorial text; promulgated records are Norsk Lovtidend announcements. A gazette commencement record never establishes current applicability.
- **Locators are build-bound.** A `sourcePath` is valid only with the `recordId` and `build` that produced it. Compact outline rows share `document.build`. Full and selected overflow outlines carry portable locators. Pass the whole locator through a retrieval chain and report a mismatched build as `source_build_changed`. Bump `PARSER_VERSION` (`src/domain/document.ts`) when a parser change invalidates stored rows or selectors.
- **Attribution and coverage on every result.** Spread `resultFields` into each output schema and return `resultContext()`'s `attribution` and `coverage`. Keep unsupported or unavailable evidence explicit; never infer a missing value.
- **Need input the caller didn't supply?** `return ctx.requestInput(...)` and read `ctx.inputs` when the handler is re-entered. Never `await` for user input mid-handler.
- **Secrets in env vars only** — never hardcoded.
- **Cut noise.** Add only what earns its place: no speculative generality, no guards for states the framework already prevents (Zod-validated params, classified errors), no abstraction until a third caller proves it, no option nothing sets.
- **Close the loop on issues.** When implementing work tracked by a GitHub issue, comment on the issue with what landed and close it. Do both — a comment without a close leaves stale issues open; a close without a comment leaves no record of what shipped. The comment is for future readers — state the concrete changes, not the conversation that produced them.

---

## Patterns

### Tool

Excerpt from `src/mcp-server/tools/definitions/search-documents.tool.ts`:

```ts
import { tool, z } from '@cyanheads/mcp-ts-core';
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import {
  baseFilters,
  effectiveScope,
  page,
  pageFields,
  paging,
  readOnly,
  searchFilters,
} from '../../../search/filters.js';
import { formatResult, resultContext, resultFields } from '../../../shared/result.js';

export const searchDocuments = tool('norlaw_search_documents', {
  title: 'Search Norwegian legislation by metadata',
  annotations: readOnly,
  description:
    'Find Norwegian legislation by title, abbreviation, kind, legal area, ministry, place, commencement or European Union citation. Use norlaw_search_text for words inside provisions.',
  input: z.strictObject({
    ...searchFilters, // kinds, edition, status, legalArea
    ...paging,
    limit: paging.limit.describe('Document records per page, capped at 500. Defaults to 25.'),
    // … query, amendingActs, ministry, appliesTo, celex, date ranges, sort
  }),
  output: z.object({
    ...resultFields, // attribution, coverage
    ...pageFields, // total, limit, offset, requestedLimit, nextOffset
    items: z.array(item).describe('Matching legislation records.'),
    filters: z.record(z.string(), z.json()).describe('Effective search filters and ordering.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('Guidance for a zero-result search.'),
  },
  handler(i, ctx) {
    const scope = effectiveScope(i); // edition and status defaults; throws incompatible_filters
    return withMirrorSnapshot((db, freshness) => {
      // Throws retryable mirror_not_ready unless every package the scope needs is active
      const context = resultContext(freshness, scope.families, 'complete');
      const p = baseFilters(i, scope);
      // … more filter clauses, then COUNT and the page query against this snapshot
      const pagination = page(total, i.limit, i.offset, 500);
      if (total === 0) ctx.enrich.notice('Try a broader status, a title in Bokmål or Nynorsk, or norlaw_search_text for words inside a document.');
      return { ...context, ...pagination, items, filters };
    });
  },
  // content[] carries the result serialized as JSON, identical to structuredContent
  format: formatResult,
});
```

Follow `norlaw_get_provision` for per-item outcomes and batch continuation with `deferred`. Follow `norlaw_lookup_citation` for coverage-aware outcomes, including `mirror_not_ready` on an unmatched item when every eligible package is unreadable. `resultContext()` in its default `'partial'` mode answers from the active builds and lists the rest in `coverage.incomplete`. Follow `norlaw_list_reference` for diagnostics before the first import.

### Server settings

`src/config/server-config.ts` validates `NORLAW_ACCEPT_BLANK_DATE_BOUNDS` at startup. Set it to `false` to reject blank date bounds. `src/mirror/store.ts` resolves `NORLAW_MIRROR_DIR` once, falling back to the platform cache directory, and both the serving process and the worker import it from there. Keep the SQLite database, its WAL, and temporary files on a writable local filesystem. Bun uses its native SQLite driver; Node uses the bundled `better-sqlite3`.

### Server identity and instructions

```ts
await createApp({
  name: 'norway-legislation-mcp-server',
  title: 'norway-legislation-mcp-server', // must match the unscoped package name — enforced by lint:packaging
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  tools: [getProvision, getDocument, searchDocuments, searchText, findRegulations, listAmendments, lookupCitation, listReference],
  instructions: `Resolve Norwegian citations with norlaw_lookup_citation, then use the returned record ID and locator to read the published text. … ${attribution.credit}. Source: ${attribution.source}. Licence: ${attribution.license}. ${attribution.modifications}`,
  setup() { getServerConfig(); startMirror(); },
  teardown() { return stopMirror(); },
});
```

`instructions` is sent on every `initialize` as session-level context. It carries the citation → read chain, the edition distinction, the freshness check, and the NLOD attribution from `src/shared/result.ts`. `usageReporting` is off until a user sets `MCP_USAGE_REPORTING=true`.

### Session posture and shutdown

No tool calls `ctx.requestInput`, so `createApp()` declares `sessionMode: 'stateless'`, the default for a deployment that leaves `MCP_SESSION_MODE` unset. `.env.example`, the `Dockerfile`, and the README env table say the same; keep all four in agreement. Add `sessionMode: { require: 'stateful' }` if a tool ever asks the caller for input mid-handler. `setup()` starts the supervised worker without awaiting the network or the first import; `teardown()` sends the worker `stop`, kills that exact child after 1.5 s if it hasn't exited, and closes the store.

---

## Context

Handlers receive a unified `ctx` object. The properties this server uses:

| Property | Description |
|:---------|:------------|
| `ctx.log` | Request-scoped logger — `.debug()`, `.info()`, `.notice()`, `.warning()`, `.error()`. Auto-correlates requestId, traceId, tenantId. Dual-sink: Pino **and** `notifications/message` to the client, so treat it as client-visible. |
| `ctx.enrich` | Success-path agent context (empty-result notices, query echo, pagination totals) — `ctx.enrich(...)` or `.notice()` / `.total()` / `.echo()` / `.truncated()`. Reaches `structuredContent` and `content[]`; lands only when the definition declares an `enrichment` block (no-op otherwise). |
| `ctx.signal` | `AbortSignal` for cancellation. Batch handlers call `ctx.signal.throwIfAborted()` per item. |
| `ctx.requestId` | Request ID — the one every log record of the call carries and its error envelope returns as `data.requestId`. |

---

## Errors

Handlers throw — the framework catches, classifies, and formats. Domain misses are successful results (`found: false`, a per-item `outcome`, `partReason`); infrastructure failures throw.

**Recommended: typed error contract.** Declare `errors: [{ reason, code, when, recovery, retryable?, severity?, thrownBy? }]` on `tool()` to receive `ctx.fail(reason, …)` typed against the reason union. `recovery` is required (≥ 5 words, lint-validated) — the single source of truth for the agent's next move. The framework puts it on the wire whenever a failure carrying that `reason` arrives without a hint, as `data.recovery.hint`, mirrored into `content[]` text. A declared `retryable` reaches the same failures as `data.retryable`, unless the throw sets its own. Every error envelope also carries `data.requestId`. Mark an entry the shared code throws with `thrownBy: 'service'` so `error-contract-unthrown` skips it. Baseline codes (`InternalError`, `ServiceUnavailable`, `Timeout`, `ValidationError`, `SerializationError`, `RequestCancelled`) bubble freely and don't need declaring.

```ts
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

errors: [
  {
    reason: 'mirror_not_ready',
    code: JsonRpcErrorCode.ServiceUnavailable,
    retryable: true,
    when: 'A required package has no readable build.',
    recovery: 'Call norlaw_list_reference with topic freshness to check package progress.',
  },
],
```

`resultContext()` and `withMirrorSnapshot()` throw `mirror_not_ready` through `serviceUnavailable()`. Invalid filter combinations throw `validationError()` with `reason: 'incompatible_filters'` (also `invalid_celex`, `empty_terms`) and a `recovery.hint` where the fix isn't obvious.

**Declare contracts inline on each tool.** The contract is part of the tool's public surface — one file should give the full picture. Don't extract a shared `errors[]` constant; per-tool repetition is the intended cost of locality.

**Fallback (no contract entry fits):** throw via factories or plain `Error`.

```ts
import { serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';
throw validationError('Use a CELEX identifier such as 32016R0679.', { reason: 'invalid_celex' });
throw serviceUnavailable('The requested legislation packages are still unavailable.', { reason: 'mirror_not_ready', retryable: true });
```

See framework CLAUDE.md and the `api-errors` skill for the full auto-classification table, all available factories, and the contract reference.

---

## Structure

```text
src/
  index.ts                              # createApp(): eight tools, instructions, mirror setup/teardown
  config/server-config.ts               # Input settings validated at startup
  mcp-server/
    tools/definitions/                  # 8 tool definitions (*.tool.ts)
  mirror/
    legislation-mirror.ts               # Read snapshots, freshness, worker supervision
    worker.ts                           # Sync worker entry (child process)
    sync.ts                             # Manifest check, package download, generation activation
    source.ts                           # Lovdata manifest, resumable transfer, disk-space check
    archive.ts                          # bz2 + tar stream reader
    store.ts                            # SQLite schema, mirror directory, sync lease
    write-document.ts                   # Staged document rows, FTS, evidence
  domain/                               # Source identity, HTML parsing, Markdown rendering, commencement
  lookup/                               # Citation parsing and resolution, record and provision selection
  search/                               # Shared filters, paging, FTS query compilation
  shared/result.ts                      # Attribution, coverage, formatResult
tests/
  mirror/                               # Archive, sync, and source-evidence tests
  tools/                                # Tool contract tests over a fixture mirror
```

See [docs/tree.md](docs/tree.md) for the file inventory and [docs/design.md](docs/design.md) for package coverage and contracts.

---

## Naming

| What | Convention | Example |
|:-----|:-----------|:--------|
| Files | kebab-case with suffix | `search-documents.tool.ts` |
| Tool names | snake_case, `norlaw_` prefix | `norlaw_search_documents` |
| Directories | kebab-case | `src/mcp-server/tools/definitions/` |
| Descriptions | Single string or template literal, no `+` concatenation | `'Search Norwegian legislation text.'` |

---

## Skills

Two skill trees live at the project root, written for different readers:

| Tree | For | Written by |
|:-----|:----|:-----------|
| `framework-skills/` | The agent developing this server — framework skills (`metadata.audience: external`) plus any development-time skills of the server's own | `init` and the `maintenance` sync (framework skills); you (your own) |
| `skills/` | The agents that install the server and call its tools — tool chains, identifier sources, gates | You, deliberately, with the `add-skill` skill. Absent by default; usually none is needed |

Development skills are modular instructions. Read them directly when a task matches — e.g., `framework-skills/add-tool/SKILL.md` when adding a tool. `bun run list-skills` prints the full registry. Their directory is deliberately not `skills/`: Claude Code and Codex auto-load a plugin's root `skills/`, so a server that ships `.claude-plugin/` or `.codex-plugin/` would hand them to every agent that installs it.

The [Norwegian legislation guide](skills/norway-legislation-guide/SKILL.md) ships with plugin installs, the `.mcpb` bundle, npm, and Docker. `createApp({ skills: 'skills' })` serves it to MCP clients that support the Skills extension. `lint:packaging` validates the tree.

**Agent skill directory:** Copy `framework-skills/` into the directory your agent discovers (Claude Code: `.claude/skills/`, others: equivalent). Skills then load as context without referencing `framework-skills/` paths. After framework updates, run the `maintenance` skill — Phase B re-syncs the agent directory.

Available skills:

| Skill | Purpose |
|:------|:--------|
| `setup` | Post-init project orientation |
| `design-mcp-server` | Design tool surface, resources, and services for a new server |
| `add-tool` | Scaffold a new tool definition |
| `add-app-tool` | Scaffold an MCP App tool + paired UI resource |
| `add-resource` | Scaffold a new resource definition |
| `add-prompt` | Scaffold a new prompt definition |
| `add-skill` | Author a skill the server publishes in root `skills/` for the agents that use it — when one earns its place, structure, validation, delivery |
| `add-service` | Scaffold a new service integration |
| `add-test` | Scaffold test file for a tool, resource, or service |
| `field-test` | Exercise tools/resources/prompts with real inputs, verify behavior, report issues |
| `tool-defs-analysis` | Read-only audit of MCP definition language across the surface — voice, leaks, defaults, recovery hints, output descriptions |
| `security-pass` | Audit server for MCP-flavored security gaps: output injection, scope blast radius, input sinks, tenant isolation |
| `code-simplifier` | Post-session cleanup against `git diff` — modernize syntax, consolidate duplication, align with the codebase |
| `polish-docs-meta` | Finalize docs, README, metadata, and agent protocol for shipping |
| `git-wrapup` | Land working-tree changes as a commit stack — version bump, changelog, verify, commit by concern, release commit on top. No tag, no push to main; opens the release PR when the project declares release PR mode |
| `release-pr-review` | Review pass on an open release PR — simplifier + correctness review, fixes as ordinary commits on top of the stack, PR body kept in sync. Release PR mode only |
| `release-and-publish` | Fast-forward merge (release PR mode) + tag + push + npm + MCP Registry + GH Release + Docker. Picks up from `git-wrapup` |
| `maintenance` | Investigate changelogs, adopt upstream changes, sync skills to agent dirs |
| `orchestrations` | Chain task skills into a gated multi-phase pipeline — build-out, QA-fix, update-ship — when you can spawn sub-agents |
| `report-issue-framework` | File a bug or feature request against `@cyanheads/mcp-ts-core` via `gh` CLI |
| `report-issue-local` | File a bug or feature request against this server's own repo via `gh` CLI |
| `techniques` | Catalog of response/data-shaping techniques — overflow handling, payload shaping, retrieval patterns |
| `api-auth` | Auth modes, scopes, JWT/OAuth |
| `api-canvas` | DataCanvas: register tabular data, run SQL, export, plus the `spillover()` helper for big result sets — Tier 3 opt-in |
| `api-config` | AppConfig, parseConfig, env vars |
| `api-context` | Context interface, RequestContext, logger, state, multi-round-trip input |
| `api-errors` | McpError, JsonRpcErrorCode, error patterns |
| `api-linter` | Definition linter rule catalog — invoked by `bun run lint:mcp` and `devcheck` |
| `api-mirror` | MirrorService: persistent self-refreshing local mirror (embedded SQLite + FTS5) of a bulk upstream dataset — Tier 3 opt-in |
| `api-services` | LLM, Speech, Graph services |
| `api-testing` | createMockContext, test patterns |
| `api-utils` | Formatting, parsing, security, pagination, scheduling, telemetry helpers |
| `api-telemetry` | OTel catalog: spans, metrics, completion logs, env config, cardinality rules |
| `api-workers` | Cloudflare Workers runtime |

**Chaining skills into pipelines.** When the user wants a multi-phase effort — build this server out, QA-and-fix the surface, update-and-ship — *and you can spawn sub-agents*, `framework-skills/orchestrations/SKILL.md` sequences the task skills above into a gated pipeline with verification at each step. Read it to drive the run. Optional: skip it if you can't orchestrate sub-agents, and ignore it entirely if you were *spawned* as one — you've already been scoped to a single phase.

When you complete a skill's checklist, check the boxes and add a completion timestamp at the end (e.g., `Completed: 2026-03-11`).

---

## Commands

**Runtime:** Scripts use Bun's native TypeScript execution — `bun run <cmd>` is the standard invocation.

| Command | Purpose |
|:--------|:--------|
| `bun run build` | Compile TypeScript, including the mirror worker |
| `bun run rebuild` | Clean + build |
| `bun run clean` | Remove build artifacts |
| `bun run devcheck` | Lint + format + typecheck + security + changelog sync + packaging alignment |
| `bun run audit:fix` | `bun audit fix` — upgrade vulnerable packages to the lowest safe version within existing ranges (`--dry-run` previews, `--latest` rewrites ranges). First response when `devcheck` flags a transitive advisory; then `bun update <name>`, then `bun dedupe` |
| `bun run audit:refresh` | Delete `bun.lock` and reinstall. Last resort after `audit:fix`, `bun update <name>`, and `bun dedupe` — re-resolves every ranged dep (the framework pin included) and rewrites the lockfile as `lockfileVersion: 2` |
| `bun run lint:mcp` | Run the MCP definition linter standalone (rule catalog: `api-linter` skill) |
| `bun run lint:packaging` | Packaging surface checks — `package.json` `author`, `server.json`/`manifest.json` env-var parity, `.mcpbignore` coverage, plugin manifests, the published `skills/` tree (run by devcheck) |
| `bun run list-skills` | Print the skill registry |
| `bun run tree` | Generate directory structure doc |
| `bun run format` | Auto-fix formatting (safe fixes only) |
| `bun run format:unsafe` | Also apply Biome's unsafe autofixes — review the diff; they can change behavior |
| `bun run test` | Run tests (Vitest — use `bun run test`, not `bun test`) |
| `bun run test:coverage` | Run tests with coverage |
| `bun run start:stdio` | Production mode (stdio) |
| `bun run start:http` | Production mode (HTTP) |
| `bun run changelog:build` | Regenerate `CHANGELOG.md` from `changelog/*.md` |
| `bun run changelog:check` | Verify `CHANGELOG.md` is in sync (used by devcheck) |
| `bun run bundle` | Build, pack, and clean a `.mcpb` for one-click Claude Desktop install |
| `bun run release:github` | Create the GitHub Release from an annotated tag and attach the `.mcpb` bundle |
| `bun run publish-mcp` | Publish `server.json` to the MCP Registry |

**CI is one file.** `.github/workflows/codeql.yml` is the only GitHub Actions workflow: CodeQL is GitHub-owned end to end, and the file runs only while the repo's CodeQL *default setup* is turned off. Verification — `devcheck`, tests, the release gates — runs locally; don't add a workflow that re-runs it.

---

## Bundling

`bun run bundle` produces `dist/norway-legislation-mcp-server.mcpb` for one-click install in Claude Desktop. The bundle and the npm package must stay cwd-independent and carry the compiled worker (`dist/mirror/worker.js`) and `better-sqlite3` for Node (`bundledDependencies`); check packed artifacts through their actual entry points. `mcpb pack` reads `.mcpbignore`, not `.gitignore`, so every root path the bundle must not ship — source, tests, docs, caches, logs, agent docs, plugin manifests, gitignored local files such as `/.mirror/` — needs a root-anchored line there (`/docs/`, never `docs/`, which also strips `node_modules/*/docs/`); `lint:packaging` names each missing or unanchored line. The pack step is followed by `scripts/clean-mcpb.ts`, which prunes dev dependencies (`mcpb clean`) and strips dependency test suites, dependency-shipped agent docs, platform-specific native bindings, node-gyp build output, and build-only package files that root-anchored `.mcpbignore` patterns cannot reach. MCPB is stdio-only — HTTP and Docker deployments are unaffected.

**Adding an env var requires both files:** `server.json` (registry discovery, `environmentVariables[]`) and `manifest.json` (bundle install UX, `mcp_config.env` + `user_config`). `lint:packaging` (run by `devcheck`) verifies the env var names match, that every `user_config` option is wired into `mcp_config.env` as `"X": "${user_config.X}"` (the host substitutes nothing else — `"${X}"` reaches the server as that literal string), and that an optional string option carries `"default": ""`. A user-supplied variable also goes into the plugin manifests — `.claude-plugin/plugin.json` `userConfig` + `env`, `.codex-plugin/mcp.json` `env_vars` (see Checklist).

---

## Changelog

Directory-based, grouped by minor series via the `.x` semver-wildcard convention. Source of truth: `changelog/<major.minor>.x/<version>.md` (e.g. `changelog/0.1.x/0.1.1.md`) — one file per release, shipped in the npm package. At release, author the per-version file with a concrete version and date, then run `bun run changelog:build` to regenerate the rollup. `changelog/template.md` is a **pristine format reference** — never edited or moved; read it for the frontmatter + section layout when scaffolding. `CHANGELOG.md` is a **navigation index** (header + link + summary per version), regenerated by `bun run changelog:build` — devcheck hard-fails on drift; never hand-edit it.

Each per-version file opens with YAML frontmatter:

```markdown
---
summary: "One-line headline, ≤350 chars"  # required — powers the rollup index
breaking: false                            # optional — true flags breaking changes
security: false                            # optional — true ONLY for a source-code security fix, never a dependency CVE bump
---

# 0.1.1 — YYYY-MM-DD
...
```

`breaking: true` renders a `· ⚠️ Breaking` badge — use it when consumers must update code on upgrade (signature changes, removed APIs, config renames). `security: true` renders a `· 🛡️ Security` badge and pairs with a `## Security` body section — set it only for a security fix in this server's *own source code*, never for a routine dependency or transitive CVE bump (record those under `## Dependencies`).

`agent-notes` is an optional free-form field for maintenance agents processing the release downstream. Content here won't appear in the rendered CHANGELOG. Omit it entirely when there's nothing to say.

**Section order:** the Keep a Changelog sequence — Added, Changed, Deprecated, Removed, Fixed, Security — then `Dependencies` last. Include only sections with entries — don't ship empty headers.

**Tag annotations** render as GitHub Release bodies via `--notes-from-tag`. They must be structured markdown — never a flat comma-separated string. Subject omits the version number (GitHub prepends it). See `changelog/template.md` for the full format reference.

---

## Publishing

Use `git-wrapup`'s "Release PR mode", mode `straight-through`. Run `release-and-publish` after wrap-up to fast-forward `main` and publish to npm, the MCP Registry, GHCR, and GitHub Releases.

Keep the npm name scoped (`@cyanheads/norway-legislation-mcp-server`), the MCP Registry name reverse-domain qualified (`io.github.cyanheads/norway-legislation-mcp-server`), and the display and executable name bare (`norway-legislation-mcp-server`).

---

## Imports

```ts
// Framework — z is re-exported, no separate zod import needed
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, validationError } from '@cyanheads/mcp-ts-core/errors';

// Server's own code — relative .js paths in src/; tests use the @/ alias
import { withMirrorSnapshot } from '../../../mirror/legislation-mirror.js';
import { parseDocument } from '@/domain/parse-document.js';
```

---

## Checklist

- [ ] Zod schemas: all fields have `.describe()`, only JSON-Schema-serializable types (no `z.custom()`, `z.date()`, `z.bigint()`, `z.symbol()`, `z.void()`, `z.map()`, `z.set()`, `z.function()`, `z.nan()`; no `.transform()` in `output`, though one in `input` lists as its input type)
- [ ] Inputs are `z.strictObject`; optional nested objects get handler guards for empty inner values from form-based clients. When regex/length constraints matter, use `z.union([z.literal(''), z.string().regex(...).describe(...)])` — literal variants are exempt from `describe-on-fields`
- [ ] JSDoc `@fileoverview` + `@module` on every file
- [ ] `ctx.log` for logging; mirror reads through `withMirrorSnapshot()`, never a direct store handle in a handler
- [ ] Handlers throw on failure — error factories or plain `Error`, no try/catch
- [ ] Output spreads `resultFields`, and the handler returns `resultContext()` from the same snapshot as its rows
- [ ] `format: formatResult` — `content[]` and `structuredContent` carry the same data
- [ ] Lovdata parsing: sparse source fields stay optional with their raw evidence; normalization never fabricates a date, status, or identity the markup doesn't state
- [ ] Parser changes that invalidate rows or selectors bump `PARSER_VERSION`
- [ ] Registered in the `createApp()` `tools` array in `src/index.ts`
- [ ] Tool tests run through `runToolContract()` from `@cyanheads/mcp-ts-core/testing` against a fixture mirror in a temporary `NORLAW_MIRROR_DIR` (`tests/tools/mirror-fixture.ts`)
- [ ] `plugin.json` + `mcp.json` (Agent Plugins 1.0.0 — read by Codex, GitHub Copilot, VS Code, Kiro) populated — `plugin.json` `name` = the unscoped repo name; `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords` from `package.json`; no other top-level field, `extensions` included. `mcp.json` holds one `"type": "stdio"` entry keyed by the unscoped name, `npx -y @cyanheads/norway-legislation-mcp-server`, and the same fixed `env` as `.codex-plugin/mcp.json`. Neither file carries a user-supplied variable: `NORLAW_MIRROR_DIR` and `NORLAW_ACCEPT_BLANK_DATE_BOUNDS` reach Codex through `.codex-plugin/mcp.json` `env_vars`, which works only while `.codex-plugin/plugin.json` keeps `"mcpServers": "./.codex-plugin/mcp.json"`
- [ ] `.codex-plugin/plugin.json` populated — `name`, `version`, `description`, `repository`, `license` from `package.json`; `interface.displayName` = the unscoped repo name; `interface.shortDescription` from `package.json` description
- [ ] `.codex-plugin/mcp.json` updated — server name key is the unscoped repo name; every user-supplied variable is listed in `env_vars`. Never write `"KEY": ""` into `env`
- [ ] `.claude-plugin/plugin.json` populated — `name`, `version`, `description`, `author`, `repository`, `license`, `keywords` from `package.json`; inline `mcpServers` entry keyed by the unscoped repo name; every user-supplied variable declared under `userConfig` (`default: ""` when optional) and referenced from `env` as `"KEY": "${user_config.<option>}"`, mirroring `manifest.json` `user_config`
- [ ] Any new root dev path has a root-anchored line in `.mcpbignore`; `bun run bundle` and `lint:packaging` pass
- [ ] `bun run devcheck` passes
