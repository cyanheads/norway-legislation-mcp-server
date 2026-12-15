# norway-legislation-mcp-server - Directory Structure

Generated on: 2026-12-15 12:09:05

```text
norway-legislation-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── prune-musl-packages.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── norway-legislation-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── domain/
│   │   ├── change-note.ts
│   │   ├── commencement.ts
│   │   ├── document.ts
│   │   ├── identity.ts
│   │   ├── parse-document.ts
│   │   ├── read-parts.ts
│   │   ├── render-markdown.ts
│   │   └── source-html.ts
│   ├── lookup/
│   │   ├── document-row.ts
│   │   ├── document-view.ts
│   │   ├── lookup-input.ts
│   │   ├── parse-document-citation.ts
│   │   ├── parse-part-locator.ts
│   │   ├── parse-section-filter.ts
│   │   ├── part-schema.ts
│   │   ├── resolve-document.ts
│   │   └── select-part.ts
│   ├── mcp-server/
│   │   └── tools/
│   │       └── definitions/
│   │           ├── find-regulations.tool.ts
│   │           ├── get-document.tool.ts
│   │           ├── get-provision.tool.ts
│   │           ├── list-amendments.tool.ts
│   │           ├── list-reference.tool.ts
│   │           ├── lookup-citation.tool.ts
│   │           ├── search-documents.tool.ts
│   │           └── search-text.tool.ts
│   ├── mirror/
│   │   ├── archive.ts
│   │   ├── legislation-mirror.ts
│   │   ├── source.ts
│   │   ├── store.ts
│   │   ├── sync.ts
│   │   ├── worker.ts
│   │   └── write-document.ts
│   ├── search/
│   │   ├── filters.ts
│   │   └── fts-expression.ts
│   ├── shared/
│   │   └── result.ts
│   └── index.ts
├── tests/
│   ├── domain/
│   │   └── render-markdown.test.ts
│   ├── lookup/
│   │   ├── citation-forms.test.ts
│   │   └── citation-parser-timing.test.ts
│   ├── mirror/
│   │   ├── archive-fixtures.ts
│   │   ├── central-archive.test.ts
│   │   ├── source-evidence.test.ts
│   │   └── sync.test.ts
│   └── tools/
│       ├── amendment-notes.test.ts
│       ├── batch-lookup.test.ts
│       ├── citation-and-metadata.test.ts
│       ├── citation-language.test.ts
│       ├── document-outline.test.ts
│       ├── embedded-parts.test.ts
│       ├── input-spellings.test.ts
│       ├── mirror-contract.test.ts
│       ├── mirror-fixture.ts
│       ├── numbered-lookup.test.ts
│       ├── search-startup.test.ts
│       ├── search-text.test.ts
│       ├── source-label-and-snippet.test.ts
│       ├── status-and-issuers.test.ts
│       ├── strict-date-bounds.test.ts
│       ├── title-and-issuer-search.test.ts
│       └── whole-title.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
