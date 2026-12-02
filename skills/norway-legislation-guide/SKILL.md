---
name: norway-legislation-guide
description: Use norlaw_* to verify Norwegian legal citations and provisions, distinguish consolidated text from Norsk Lovtidend announcements, and trace delegated authority, amendments, or commencement evidence.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.0"
---

## Scope

Use this keyless Lovdata mirror for consolidated Norwegian laws and central regulations, and national and local gazette announcements from 2001 onward. For case law, translations, a repealed-law archive, or the consolidated wording as of an earlier date, use a source that covers that material. Incorporated instruments can retain their published languages.

## Identifiers

- `refId` identifies an instrument across records. A citation such as `LOV-2005-06-17-62` can lead to both a consolidated record and an announcement. A gazette journal number can identify multiple candidates. Check edition and language before choosing.
- `recordId` is the opaque `norlaw:` identity for one source record. Copy it from the selected document summary. Use the exact record when moving between tools so a title or shorthand cannot resolve to a different edition or candidate.
- A source locator binds `sourcePath` to a specific `build` of that record. Take it from a verified `provisionCitation`, a full-text hit, or a full or overflow outline. For a compact outline, pair the row's `sourcePath` with `document.build`. On `source_build_changed`, repeat the lookup or outline read and select the part again.

## Gates

- Check `coverage.incomplete` and `coverage.stale` before drawing a negative or time-sensitive conclusion. A stale package can answer from its prior build. For `mirror_not_ready`, including a per-citation reason, check `norlaw_list_reference` on freshness and retry the affected request once the package is readable. Report the scope and gaps of any evidence still missing.
- Before quoting, independently check the document outcome and the cited provision's availability. Resolve ambiguity from returned candidates and their source context. For an unverified sentence, read the enclosing part and verify the sentence against the actual text. Preserve the source URL and distinguish current, future, and repealed provision text.
- Before asserting commencement or applicability, inspect the returned status and its basis. The consolidated `current` search also returns `partly_pending` and `unknown` records. A commencement date is evaluated against the source build. Use a gazette announcement as evidence of publication and recorded commencement, and verify continued applicability separately.

## Core chain

Resolve an exact citation such as `lovdata.no/lov/2005-06-17-62/§14-9` with `norlaw_lookup_citation`. If the part is verified, carry its locator and the exact record into `norlaw_get_provision`. For an unparsed or ambiguous part, inspect `norlaw_get_document` and choose the specific source node. Use a full outline when labels repeat or the target has no printed label. `norlaw_list_reference` on provision addresses gives examples for `ledd`, `nr.`, `bokstav`, and incorporated articles such as `gdpr/a6`. Continue any `deferred` items with the original selection context.

## Workflows

**Research by topic.** Use `norlaw_search_documents` for titles and metadata and `norlaw_search_text` for wording. Try the other Norwegian written standard or a word prefix on a text miss. If a document-restricted text search reports `unresolved` inputs, resolve those to exact records and repeat the search before calling it exhaustive. A snippet may come from a title or heading. Follow its locator to the source passage before quoting it, or inspect the document when the hit covers the whole body.

**Trace authority.** Resolve the authority and run `norlaw_find_regulations` at the section level. If the section search misses, try the whole authority and check whether local announcements are relevant. For a delegated path, cite both the regulation's basis and the delegation decision's link to the Act. Searches follow published legal-basis references with one delegation hop for Acts. Describe a miss within that scope.

**Trace a change.** Read the consolidated provision and run `norlaw_list_amendments` for its section. Open the exact gazette records returned with the amendment evidence. Read linked change notes, announcement headers, and structured targets alongside one another. Use target-specific commencement where it is evidenced. If the row falls back to commencement of the amending record, report that basis and leave the precise target date unresolved. If section-level evidence is sparse, widen to the instrument and inspect the announcements. An instrument-level hit alone cannot establish that the section changed.
