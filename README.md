<div align="center">
  <h1>@cyanheads/norway-legislation-mcp-server</h1>
  <p><b>Search and read Norwegian laws and regulations from Lovdata, resolve legal citations, find regulations made under an Act, and trace amendments via MCP. STDIO or Streamable HTTP.</b>
  <div>8 Tools</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.3.4-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/norway-legislation-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/norway-legislation-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/norway-legislation-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.0.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/norway-legislation-mcp-server/releases/latest/download/norway-legislation-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22norway-legislation-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fnorway-legislation-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://norway-legislation.caseyjhand.com/mcp](https://norway-legislation.caseyjhand.com/mcp)

</div>

---

## Overview

Norwegian legislation from Lovdata's public bulk data: consolidated laws and central regulations, and Norsk Lovtidend announcements from 2001. Resolve citations, read documents and provisions, search titles and full text, find the regulations made under an Act, and trace amendments to their published evidence. Runs over a SQLite mirror it builds itself, with no Lovdata account or API key, as a stdio process, a local Streamable HTTP server, or the public hosted endpoint above.

The [agent skill](skills/norway-legislation-guide/SKILL.md) covers verifying citations, following delegated authority, and tracing amendment evidence. It ships with the plugin and MCPB bundle and is available to MCP clients that support the Skills extension.

### Tools

| Tool | Description |
|:---|:---|
| `norlaw_lookup_citation` | Resolve up to 25 citations, identifiers, or titles to records, verifying any cited provision |
| `norlaw_get_document` | Read a document's metadata and outline, or the complete text of a part or section range up to 64 KiB |
| `norlaw_get_provision` | Read up to 10 provisions from one record, with change notes, footnotes, and future variants |
| `norlaw_search_documents` | Find documents by title, kind, legal area, ministry, place, date, or EU citation |
| `norlaw_search_text` | Search titles, headings and passages, or follow published links to Norwegian instruments and EU acts |
| `norlaw_find_regulations` | Find regulations citing a consolidated authority, section, or group of provisions |
| `norlaw_list_amendments` | Trace amendments to a law, regulation, section, or group through change notes and gazette evidence |
| `norlaw_list_reference` | Look up document kinds, legal areas, ministries, citation grammar, status rules, coverage, mirror freshness, and attribution |

## Capability reference

### `norlaw_lookup_citation` <sub>tool</sub>

- Resolves the first 25 `citations` in request order. Resubmit `deferred` with the same `language` and `edition` to continue. Accepts returned `recordId`s, Lovdata URLs, host-less paths (`lov/2005-06-17-62/§14-9`, `lov/2005-06-17-62/§14-1b/ledd/2`, `eli/lov/2005/06/17/62`), dokIDs and refIDs, space-separated ISO dates (`lov 2023-03-17-3`, `forskrift 2023-03-17-341`), Norwegian date citations (`lov 17. juni 2005 nr. 62`; `av`, months abbreviated as Lovdata prints them such as `des` or `sept.`, and `nr` without a period are accepted, and `res.`, `kgl.res.` or `kongelig resolusjon` cite the regulation), gazette journal numbers, and exact titles, short titles, or abbreviations. Accepts `lovdata.no/lov/2005-06-17-62/§14-9` and `LOV-2005-06-17-62-§14-9` for a provision. Incorporated articles can follow the name or identifier, as in `personopplysningsloven gdpr/a6` and `menneskerettsloven emke/p1/a1`. Optional `language` (BCP 47) and `edition` (`consolidated` or `promulgated`). Without `edition`, prefers consolidated text and falls back to a promulgated-only match
- A matching indexed title, short title or abbreviation takes precedence over a part marker within the name. If the whole name is ambiguous, choose a `recordId` from `candidates`. For a language filter, use a BCP 47 tag such as `nb` or `nn`
- Each result has an `outcome` (`found`, `not_found`, `ambiguous`, `language_unavailable`, `edition_unavailable`) with `document` and `alternatives`, or `candidates` and a `notice` when unresolved. Found records whose commencement is left to royal or ministry resolution also include a `notice` pointing to `norlaw_search_documents` for the commencement announcement
- A summary with `withdrawn: true` identifies an explicit gazette withdrawal. The published commencement still determines `status`. Pass the exact `recordId` to `norlaw_get_document` and read `gazetteNotes` for any replacement
- An unmatched citation has `reason: "mirror_not_ready"` when none of its eligible packages has a readable build. Check freshness and retry that citation. A batch with no readable coverage for any processed citation returns a retryable tool error
- A cited provision is checked against the record. `availability` is `found`, `not_found`, `ambiguous`, or `unparsed`. A verified part includes a build-bound `provisionCitation` for `norlaw_get_provision`. Unverified parts may include `partCandidates`
- Split lists into separate citations. `§ 14-9, annet ledd, bokstav a)` identifies one part. `§ 14-9 (2) a, (3)` is a list and returns `availability: "unparsed"`

---

### `norlaw_get_document` <sub>tool</sub>

- `document` takes a citation or returned `recordId`, with optional `language` and `edition`. `part` selects a section or group citation, a build-bound `sourcePath` locator, or a sibling section range (`{ from, to }` or `§ 1 til § 5`). `§ 2–1` can select a section written as `§ 2-1`
- Use the chapter URL from the outline as `document`, `part`, or a `norlaw_get_provision` selector. In `lov/2005-06-17-62/KAPITTEL_15`, the link selects printed chapter 14. The number in a URL can differ from the chapter label
- Without a part selection, the default compact outline returns groups and labelled provisions in source order. For an exact read, call `norlaw_get_provision` with `document.recordId` as the input `document` and a selector containing the row's `sourcePath` and `document.build`. An instrument without groups or labelled provisions returns its readable body row. Set `outline: "groups"` for groups alone or `outline: "full"` to get every source node, including unlabelled text, with ready-to-use locators
- With both `part` and an explicit `outline`, the selected part or sibling range returns that outline projection. Omit `outline` to read the selected text. `view: "text"` returns complete `markdown` for a selection up to 64 KiB. A larger selection comes back as `view: "outline"` with each node's `sizeBytes` and exact locator. Metadata covers ministries, legal areas, commencement, legal basis, CELEX links, legislative history, gazette notes, `statusBasis`, and `withdrawn`. Records whose commencement is left to royal or ministry resolution also carry a `notice` pointing to `norlaw_search_documents` for the commencement announcement
- A miss returns `found: false` with a `reason` and `candidates`. An unresolved part has a `partReason` (`not_found`, `ambiguous`, `unverified_address`, `source_build_changed`, `unparsed`) and `partCandidates` when available

---

### `norlaw_get_provision` <sub>tool</sub>

- Reads the first 10 `provisions` from one `document` in request order, keeping repeats. Resubmit `deferred` with the same `document`, `edition`, and `language` to continue. Selectors can be citation strings (`§ 14-9 annet ledd bokstav b`, `§ 14-9 (2) bokstav b` or `§ 14-9, annet ledd, bokstav b)`), locator objects, or build-bound `sourcePath` locators, which require the returned `recordId` as `document`
- One `outcome` per provision (`found`, `pending`, `repealed`, `ambiguous`, `not_found`, `unverified_address`, `source_build_changed`); a match returns the node's complete Markdown with no size cap, plus links, per-act change-note clauses, footnotes, and parallel `future` variants
- On either read tool, an explicit selection outside a verified embedded part fails with `conflicting_citation_part`. When a missing, ambiguous or unverified address cannot constrain the returned selection, a notice explains which restriction was left unapplied
- A sentence (`setning`, `punktum`, or `pkt.`) address without explicit source markup returns `unverified_address` with the enclosing part as its candidate. If a known document citation contains an unsupported part, the response sets `partReason: "unparsed"` and provides the resolved record for a retry with a selector

---

### `norlaw_search_documents` <sub>tool</sub>

- `query` matches every word against titles, short titles, and abbreviations. A trailing `*` matches indexed word prefixes, as in `barnehage*`. Filters: `kinds`, `edition`, `status`, `legalArea`, `ministry`, `appliesTo`, `celex`, `promulgation` and `inForce` date ranges, and `amendingActs` (`exclude` by default, `include`, `only`); title queries default to `relevance` (exact aliases, then other laws, then remaining records). Searches without a query default to `date`, newest first. Explicit sorts also include `last_change` and `title`. A title search under `current` reports how many otherwise matching records it excluded
- Up to 500 results per page (default 25) with offset paging; the response echoes the effective `filters`
- Here and in `norlaw_list_amendments`, `from` and `to` are inclusive ISO dates. Blank bounds are omitted by default. A range without either bound keeps undated rows and disappears from the search filter echo
- Defaults to consolidated records with status `current` (`in_force`, `partly_pending`, or `unknown`). Use `in_force` for a strict filter. A search of only `local_regulation` defaults to the promulgated edition, where status defaults to `any` and `current` fails as `incompatible_filters`
- The `ministry` filter matches any individual issuing ministry. Results list the individual `ministries` alongside the published `ministry` string once the package has refreshed
- A nonblank `ministry` or `legalArea` that normalizes to no terms fails with `empty_terms` wherever the filter is accepted. Use `norlaw_list_reference` with `ministries` or `legal_areas` to choose an indexed value. Blank filters are ignored

---

### `norlaw_search_text` <sub>tool</sub>

- Supply `query`, `cites`, or `celex` in any combination. All criteria apply to the same searchable passage. Use `celex: "32016R0679"` to find published links to the GDPR. Document-level links may have no matching passage. Gazette text can mention an act without an indexed link, so also try a quoted text query such as `"2016/679"` without `celex`
- `query` takes words, quoted phrases, prefix terms such as `skatt*`, parentheses, and uppercase `AND`, `OR`, and binary `NOT` across titles, headings, and body text. An unquoted `§`, period, comma, slash, question mark or colon followed by whitespace separates terms. Paired `«…»` quotes a phrase. Each operand must contain an indexable term, including inside quotes. A tokenless operand returns `invalid_fts_query` with its position. Uses the same `kinds`, `edition`, `status`, and `legalArea` filters and defaults as `norlaw_search_documents`
- Up to 200 hits per page (default 25), paged before grouping by document. With `query`, heading and body matches rank ahead of title-only matches. A title-only document contributes one hit at its earliest matching position. BM25 orders each tier (title 4, heading 2, body 1). Each hit supplies a `locator` for `norlaw_get_provision` and a `snippet` that marks query matches with `⟦ ⟧`, preferring body or heading excerpts on content hits
- Supply `cites: { document, section? }` for passages with published links to an instrument or section. A whole section embedded in the citation also sets the target. If the two section selectors disagree, the call returns `conflicting_cited_sections`. Combine it with `query` to rank text matches within those passages, or omit `query` to page by document and source position with unmarked excerpts.
- `documents` limits the search to the given citations or record IDs; any it cannot resolve are listed in `unresolved`. Each document is searched whole: a part in a citation, such as `§ 14-9`, is not applied, and a notice names those entries

---

### `norlaw_find_regulations` <sub>tool</sub>

- `document` names an Act or another consolidated authority, such as a regulation or delegation decision. Optional filters include `section` (`§ 4` or `4`), `kinds`, an individual `ministry`, `status` (default `current`), and `includeLocal` to add local regulations from Lovtidend department II. Up to 500 per page (default 25), newest first
- The authority is returned in `act`. Each item lists its `paths` to that authority with source URLs. `direct` is a legal-basis citation. For Acts, `via_delegation` identifies a path through one delegation decision (`delegationRefId`, `delegationRecordId`)
- An unresolved authority returns `candidates` and a notice. A `law` result kind or `local_regulation` without `includeLocal` fails as `incompatible_filters`
- Both this tool and `norlaw_list_amendments` accept a whole section, an authored label, or a group in `section`. For example, `section: "kapittel 14"` matches the chapter itself and provisions beneath it in the selected record. Historical membership can differ. Lists, subdivisions, unreadable labels, and missing or ambiguous groups fail as `invalid_section_filter`
- In `document`, a cited section (`forurensningsloven § 9`) or a unique Lovdata element ID within a provision selects the whole provision. A notice identifies dropped subdivisions or chapter qualifiers. Embedded groups, unparsed parts, and anchors without a unique enclosing provision stay unapplied. An explicit `section` takes precedence

---

### `norlaw_list_amendments` <sub>tool</sub>

- `document` names a law or regulation; optional `section`, `promulgation` and `inForce` date ranges, `includePending` (default `true`), and `includeWithdrawn` (default `false`). Up to 500 amending instruments per page (default 25), newest first
- Set `kind` to `amendment` or `commencement` to filter rows before counting and paging. Omit it for both. A resolved history with `total: 0` explains the applied filters and any otherwise matching withdrawals excluded by default. Check `scope` and `coverage.incomplete` before drawing conclusions from a miss
- Each item (`amendingRefId`) carries a `kind` (`amendment` or `commencement`), derived `status` (`in_force`, `pending`, `partly_pending`, `withdrawn`, `unknown`), `effectiveDates`, its published `records` with gazette corrections and withdrawals, and `evidence` typed by `source`: `note`, `announcement_header`, or `structured_target`
- `statusBasis` is `target_commencement`, `amending_record_commencement`, `withdrawal`, or `unavailable`. Use `section` with a bare or marked section label or a group, or write a whole section in `document` (`arbeidsmiljøloven § 14-9`), which applies under the same rules as `norlaw_find_regulations`. Section filtering also matches announcement-header entries that name the section. The row uses commencement evidence for the affected text when available and keeps each amending record's own status in `records`
- A note’s `wording` gives the source clause for the listed amendment. Pass its `recordId` and `noteLocator` to `norlaw_get_provision` for the whole note. `modifiesAmendmentRefId` identifies an earlier amendment modified by the cited act. An undated note with no recognized commencement flag falls back to the amending record and identifies that basis.
- Gazette announcement headers start in 2001, and structured part-level targets appear in some recent laws, mostly from 2023 on; each response's `scope` says so

---

### `norlaw_list_reference` <sub>tool</sub>

- `topic`: `kinds`, `legal_areas`, `ministries`, `provision_addresses`, `status`, `coverage`, `freshness`, or `attribution`
- `freshness` reports the worker state and each package's readiness (`missing`, `building`, `ready`, `stale`, `failed`) with its advertised and active builds and last failure. Static topics answer before the first import. `legal_areas` and `ministries` list the indexed vocabulary, including individual issuer names

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Lovdata-specific:

- Local SQLite mirror with an FTS5 index over Lovdata's public bulk packages: consolidated laws, consolidated central regulations, and Norsk Lovtidend departments I and II from 2001. Tool calls read SQLite and never contact Lovdata
- A background worker builds the mirror on first start and checks Lovdata every four hours after a successful sync; a failed refresh keeps the previous build and marks it `stale`
- Two editions: `consolidated` is Lovdata's editorial text at the indexed build and `promulgated` is the Norsk Lovtidend announcement with its published corrections and withdrawals. Document detail, search, and regulation results use `consolidated_commencement` or `announcement_commencement` for `statusBasis`. Announcement commencement describes the source build. The `current` filter applies to consolidated records
- Norwegian citation and address parsing: date citations and datokoder, journal numbers, short titles and abbreviations, and provision addresses down to `ledd`, `nr.`, and `bokstav`, including chapters, parts, appendices, and incorporated instruments (`gdpr/a6`)
- Text stays in its published language (Bokmål, Nynorsk, or an incorporated instrument's own); the packages hold no translations, case law, or earlier consolidations

Agent-friendly output:

- Provenance on every response: `attribution` carries the NLOD credit, source, licence, and conversion notice, and `coverage` names the package `builds` behind the answer plus any `incomplete` or `stale` packages
- Build-bound locators: search hits, verified citations, and full outline nodes carry a `sourcePath` and `build`. Compact outline nodes share `document.build`. A stale locator returns `source_build_changed` with guidance to get a fresh outline
- Per-item outcomes: `norlaw_lookup_citation` and `norlaw_get_provision` return one typed `outcome` per processed input in request order, with any remaining inputs in `deferred`
- Explicit readiness: while packages are still being indexed, `norlaw_lookup_citation`, `norlaw_find_regulations`, and `norlaw_list_amendments` answer from the built packages and list the rest in `coverage.incomplete`; the document, provision, and search tools fail with retryable `mirror_not_ready`

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http norway-legislation-mcp-server https://norway-legislation.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add norway-legislation-mcp-server -- npx -y @cyanheads/norway-legislation-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "norway-legislation-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/norway-legislation-mcp-server"]
    }
  }
}
```

The first start builds the mirror in the background: about 125 MB of Lovdata downloads, indexed into roughly 11 GB of SQLite, plus headroom for downloads, the write-ahead log, and a second build during refreshes. Call `norlaw_list_reference` with `topic: "freshness"` to follow progress. `NORLAW_MIRROR_DIR` moves the mirror out of the OS cache directory (`-e NORLAW_MIRROR_DIR=/absolute/path`, or an `env` entry). For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `NORLAW_MIRROR_DIR` | Writable directory for the SQLite mirror; use an absolute path on a local filesystem. The default is `norway-legislation-mcp-server` under `~/Library/Caches` (macOS), `%LOCALAPPDATA%` (Windows), or `$XDG_CACHE_HOME` / `~/.cache` (Linux). | OS cache directory |
| `NORLAW_ACCEPT_BLANK_DATE_BOUNDS` | Set `false` to reject empty or whitespace-only `from` and `to` dates in document searches and amendment lists. | `true` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_HOST` | HTTP listener address. | `127.0.0.1` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_HTTP_ENDPOINT_PATH` | Streamable HTTP endpoint path. | `/mcp` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for every server setting and the common framework overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.4.4](https://bun.sh/) or higher (or Node.js v24+).

- **Clone and install**:

  ```sh
  git clone https://github.com/cyanheads/norway-legislation-mcp-server.git
  cd norway-legislation-mcp-server && bun install
  cp .env.example .env   # optional: set NORLAW_MIRROR_DIR
  ```

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  ```

### Docker

```sh
docker run --rm -p 127.0.0.1:3010:3010 -v norlaw-mirror:/usr/src/app/.mirror ghcr.io/cyanheads/norway-legislation-mcp-server:latest
```

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/norway-legislation-mcp-server`. It keeps the mirror in `/usr/src/app/.mirror` (`NORLAW_MIRROR_DIR`), so mount a volume there to keep the index across containers; a mounted host directory must be writable by the container's `bun` user. Its `/healthz` check reports whether the process is up; mirror readiness comes from the freshness topic. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "-v", "norlaw-mirror:/usr/src/app/.mirror", "ghcr.io/cyanheads/norway-legislation-mcp-server:latest"]`. To build locally, `docker build -t norway-legislation-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point. Registers the eight tools and starts and stops the mirror worker. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`): inputs, handlers, and result schemas. |
| `src/mirror` | Lovdata manifest and archive download, the sync worker, and SQLite package generations. |
| `src/config` | Server-specific input settings. |
| `src/domain` | Source identity, HTML parsing, Markdown rendering, and commencement evidence. |
| `src/lookup` | Citation parsing and resolution, and record and provision selection. |
| `src/search` | Shared search filters, paging, and FTS query compilation. |
| `src/shared` | Source attribution, package coverage, and result formatting. |
| `tests/` | Archive, SQLite, and tool contract tests with their fixtures. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Tool handlers read the mirror inside one `withMirrorSnapshot()` transaction; network I/O stays in the worker
- Register new tools in the `createApp()` `tools` array in `src/index.ts`
- Parse source markup → normalize to the domain type → return the output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.

Contains data under the Norwegian licence for Open Government data (NLOD) distributed by [Lovdata](https://api.lovdata.no/), licensed under [NLOD 2.0](https://data.norge.no/nlod/no/2.0). The server converts source markup to Markdown and derives status and amendment fields.
