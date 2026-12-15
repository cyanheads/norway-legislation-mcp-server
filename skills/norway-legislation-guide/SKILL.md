---
name: norway-legislation-guide
description: Use norlaw_* to verify Norwegian legal citations and provisions, distinguish consolidated text from Norsk Lovtidend announcements, and trace delegated authority, amendments, or commencement evidence.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.5"
---

## Scope

Use this keyless Lovdata mirror for consolidated Norwegian laws and central regulations, and national and local gazette announcements from 2001 onward. For case law, translations, a repealed-law archive, or the consolidated wording as of an earlier date, use a source that covers that material. Incorporated instruments can retain their published languages.

## Identifiers

- `refId` identifies an instrument across records. A citation such as `LOV-2005-06-17-62` can lead to both a consolidated record and an announcement. A gazette journal number can identify multiple candidates. Check edition and language before choosing.
- `recordId` is the opaque `norlaw:` identity for one source record. Copy it from the selected document summary. Use the exact record when moving between tools so a title or shorthand cannot resolve to a different edition or candidate. When a title itself contains `§` or a chapter marker, try the complete title first. To select a provision of a different work with the same leading words, use that work’s `recordId` and an explicit selector.
- A source locator binds `sourcePath` to a specific `build` of that record. Take it from a verified `provisionCitation`, a full-text hit, or a full or overflow outline. For a compact or groups-only outline, pair the row's `sourcePath` with `document.build`. On `source_build_changed`, repeat the lookup or outline read and select the part again.

## Gates

- Check `coverage.incomplete` and `coverage.stale` before drawing a negative or time-sensitive conclusion. A stale package can answer from its prior build. For `mirror_not_ready`, including a per-citation reason, check `norlaw_list_reference` on freshness and retry the affected request once the package is readable. Report the scope and gaps of any evidence still missing.
- Before quoting, independently check the document outcome and the cited provision's availability. Resolve ambiguity from returned candidates and their source context. For an unverified sentence, read the enclosing part and verify the sentence against the actual text. Preserve the source URL and distinguish current, future, and repealed provision text. If a notice says an embedded address was left unapplied, check the returned node against the intended provision before citing it.
- Before asserting commencement or applicability, inspect the returned status and its basis. The consolidated `current` search also returns `partly_pending` and `unknown` records. A commencement date is evaluated against the source build. Use a gazette announcement as evidence of publication and recorded commencement, and verify continued applicability separately. When a record's commencement is left to royal or ministry resolution (`Kongen bestemmer`/`fastset`, `Departementet bestemmer`), follow the returned `norlaw_search_documents` (`edition: "promulgated"`, `ikraft* …`) query to find the separate commencement announcement.
- When a summary carries `withdrawn: true`, read `gazetteNotes` with `norlaw_get_document` and the exact `recordId`. Follow any replacement and check its own status before citing it.

## Core chain

Resolve an exact citation such as `lovdata.no/lov/2005-06-17-62/§14-9`, host-less paths from `links[].raw` (`lov/2005-06-17-62/§14-1b/ledd/2`, `eli/lov/2005/06/17/62`), space-separated ISO dates (`lov 2023-03-17-3`), or dated citations as Lovdata prints them (`lov av 17. des. 2021 nr 145`; `res.` cites the regulation) with `norlaw_lookup_citation`. If the part is verified, carry its locator and the exact record into `norlaw_get_provision`. For an unparsed or ambiguous part, inspect `norlaw_get_document` and choose the specific source node. For a large Act, start with `outline: "groups"`, then pass the selected chapter as `part` with `outline: "compact"` to list its sections. Omit `outline` when reading the selected text. Copy chapter links directly from the outline. A URL suffix such as `KAPITTEL_15` can identify printed chapter 14. Use a full outline when labels repeat or the target has no printed label. `norlaw_list_reference` on provision addresses gives examples for `ledd`, `nr.`, `bokstav`, `setning`/`punktum`, alphanumeric chapters (`kapittel 2A`), and incorporated articles such as `gdpr/a6` and protocol addresses such as `emke/p1/a1`. Continue any `deferred` items with the original selection context.

## Workflows

**Research by topic.** Use `norlaw_search_documents` for titles and metadata and `norlaw_search_text` for wording. Try the other Norwegian written standard or a word prefix on a text miss. If a document-restricted text search reports `unresolved` inputs, resolve those to exact records and repeat the search before calling it exhaustive. Each `documents` entry is searched whole; a part in a citation is not applied, and a notice names it. A snippet may come from a title or heading (title snippets appear when a document matched only in its title). Follow its locator to the source passage before quoting it, or inspect the document when the hit covers the whole body.

**Find referring passages.** To see which provisions link to arbeidsmiljøloven § 14-9, call `norlaw_search_text` with `cites: { document: "arbeidsmiljøloven", section: "§ 14-9" }`. Follow a hit’s locator into its exact record to read the reference in context. This search covers links present in the published text. Use the authority search for the narrower question of which regulations rely on a provision as legal basis.

**Follow an EU reference.** Use `norlaw_search_text` with `celex: "32016R0679"` for passages linking to the GDPR. Add `query` or `cites` to narrow those passages. For a document-level match without a linked passage, inspect the record from `norlaw_search_documents` with the same `celex` and `amendingActs: "include"`. To find unlinked gazette mentions, search `edition: "promulgated"` for the quoted phrase `"2016/679"` without `celex`.

**Choose the scope for authority and amendment searches.** Pass a group as `section` (for example, `"kapittel 14"`) to include its own evidence and provisions beneath it in the selected outline. For historical work, check earlier section labels separately. Membership may have changed. A group embedded in `document` alone leaves the search unrestricted. A Lovdata URL with a unique element ID inside a provision selects that whole provision. Check the notice for dropped subdivisions, unresolved anchors or an explicit `section` overriding the citation. Split lists into separate calls.

**Trace authority.** Resolve the authority and run `norlaw_find_regulations` at the section level, with `section` or a whole section in `document`. If the section search misses, try the whole authority and check whether local announcements are relevant. For a delegated path, cite both the regulation's basis and the delegation decision's link to the Act. Searches follow published legal-basis references with one delegation hop for Acts. Describe a miss within that scope.

**Trace a change.** Read the consolidated provision and run `norlaw_list_amendments` for its section, passed as `section` or written in `document` (`arbeidsmiljøloven § 14-9`). Set `kind: "commencement"` to isolate commencement decisions or `kind: "amendment"` for amending instruments. Omit `kind` to see both. On a miss, check the filters and any excluded withdrawals in the notice. Open the exact gazette records returned with the amendment evidence. A note row gives the act’s clause. Pair its `noteLocator` with its `recordId` to read the full note. When `modifiesAmendmentRefId` is present, distinguish the modifying act from the earlier amendment it changed. Read linked change notes, announcement headers, and structured targets alongside one another. Use target-specific commencement where it is evidenced. If the row falls back to commencement of the amending record, report that basis and leave the precise target date unresolved. If section-level evidence is sparse, widen to the instrument and inspect the announcements. An instrument-level hit alone cannot establish that the section changed.
