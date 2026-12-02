# Developer Protocol

**Server:** norway-legislation-mcp-server
**Version:** 0.1.0
**Framework:** [@cyanheads/mcp-ts-core](https://www.npmjs.com/package/@cyanheads/mcp-ts-core) `^0.13.25`
**Engines:** Bun ≥1.4.4, Node ≥24.0.0
**MCP SDK:** `@modelcontextprotocol/server` ^2.4.0
**Zod:** ^4.6.7

Read `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` for framework builders, context, error handling, and utilities. Keep this file and `AGENTS.md` identical.

## Structure

| Path | Purpose |
|:---|:---|
| `src/index.ts` | Registers the eight read-only tools and supervises the mirror lifecycle through setup and teardown |
| `src/mcp-server/tools/definitions/` | Strict tool inputs, handlers, and result schemas |
| `src/mirror/` | Lovdata manifest and archive reader, worker, and SQLite package generations |
| `src/domain/` | Source identity, HTML parsing, Markdown rendering, and commencement evidence |
| `src/lookup/` | Citation resolution and exact record and provision selection |
| `src/search/` | Shared filters, paging, and FTS query compilation |
| `src/shared/result.ts` | Source attribution, coverage, and identical text and structured result values |
| `tests/mirror/` and `tests/tools/` | Archive, SQLite, and tool contract fixtures |

See [docs/tree.md](docs/tree.md) for the file inventory and [docs/design.md](docs/design.md) for package coverage and contracts.

## Working on tool and mirror contracts

- Define tools with the framework’s `tool()` builder and strict Zod inputs. Keep schemas, handler behavior, and recovery guidance together in the tool file. Throw typed errors and let the framework classify and render them. Use `ctx.log` for request-scoped logs.
- Follow `norlaw_list_reference` for the offline diagnostics pattern and `norlaw_get_provision` for per-item lookup outcomes. Use `formatResult` so the text and structured result carry the same fields and authored text.
- Keep consolidated and promulgated editions distinct. Source paths are tied to the parser and source build. Pass the entire locator and `recordId` through a retrieval chain and reject mismatched builds.
- Index from public Lovdata bulk packages in the worker. Keep network I/O outside tool handlers. Reads and coverage come from the same SQLite snapshot. Activate a complete staged generation atomically and retain the previous build on failure.
- Preserve the source citation, credit, licence, and conversion notice on results. Keep unsupported or unavailable evidence explicit. A Gazette commencement record does not establish current applicability.
- `NORLAW_MIRROR_DIR` overrides the platform cache path. Keep SQLite and its temporary files on a writable local filesystem. Bun uses its native SQLite implementation and Node uses the packaged `better-sqlite3` driver.

## Skills

Run `bun run list-skills` to locate the development skills. Read `add-tool` before extending the tool surface, `field-test` for live MCP checks, `security-pass` for pre-release review, and `polish-docs-meta` for README and manifest work. Sync framework-owned skill copies through `maintenance`.

## Commands

| Command | Purpose |
|:---|:---|
| `bun run devcheck` | Run formatting, lint, type and audit gates |
| `bun run test` | Run Vitest |
| `bun run rebuild` | Rebuild the compiled entry point and mirror worker |
| `bun run lint:packaging` | Check package, registry, and plugin manifests |
| `bun run bundle` | Build the Claude Desktop extension |
| `bun run tree` | Regenerate the project tree |

## Publishing

Use `git-wrapup`'s "Release PR mode", mode `straight-through`. Run `release-and-publish` after wrap-up to fast-forward `main` and publish to npm, the MCP Registry, GHCR, and GitHub Releases.

Use `changelog/template.md` for per-version entries and regenerate the rollup with `bun run changelog:build`. Keep the npm name scoped, the MCP Registry name reverse-domain qualified, and the display and executable name bare. Keep the Desktop and npm artifacts cwd-independent and include the compiled worker and Node SQLite driver. Check the packed artifacts through their actual entry points.
