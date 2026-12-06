/** @fileoverview Public provision selectors and source-citation payloads. @module lookup/part-schema */
import { z } from '@cyanheads/mcp-ts-core';
import { sourceBuildSchema } from './document-row.js';

export const partLocatorSchema = z
  .strictObject({
    label: z.string().min(1).describe('Norwegian provision, article or group label.'),
    chapterPath: z.array(z.string().min(1)).optional().describe('Ordered enclosing group labels.'),
    elementId: z.string().min(1).optional().describe('Exact Lovdata element ID.'),
    tail: z
      .array(
        z
          .discriminatedUnion('kind', [
            z
              .strictObject({
                kind: z.enum(['ledd', 'nr', 'setning']).describe('Numbered subdivision kind.'),
                value: z.number().int().positive().describe('Printed number or ordinal.'),
              })
              .describe('Numbered subdivision.'),
            z
              .strictObject({
                kind: z.literal('bokstav').describe('Lettered subdivision kind.'),
                value: z
                  .string()
                  .regex(/^[a-zæøå]$/i)
                  .describe('Printed letter.'),
              })
              .describe('Lettered subdivision.'),
          ])
          .describe('One numbered or lettered subdivision.'),
      )
      .optional()
      .describe('Ordered subdivisions within the provision.'),
  })
  .describe('One legal citation locator.');

export const sourcePartLocatorSchema = z
  .strictObject({
    sourcePath: z
      .array(z.number().int().nonnegative())
      .describe('Zero-based child ordinals in source order. Empty selects the entire body.'),
    build: sourceBuildSchema.describe('Exact source build that yielded the selector.'),
  })
  .describe('Exact source path and its source generation.');

export const exactSelectorSchema = z
  .union([
    z.string().min(1).describe('A printed citation or source locator spelling.'),
    partLocatorSchema.describe('A legal citation locator.'),
    sourcePartLocatorSchema.describe('An exact source path bound to one build and recordId.'),
  ])
  .describe('One printed or build-bound source locator.');

export const commencementSchema = z.strictObject({
  raw: z.string().optional().describe('Original text from the source.'),
  dates: z.array(z.string()).describe('Observed commencement dates.'),
  flags: z.array(z.string()).describe('Recognized pending commencement evidence.'),
  qualifiers: z.array(z.string()).describe('Preserved effective date qualifications.'),
  ranges: z
    .array(
      z
        .strictObject({
          from: z.string().describe('Observed start date.'),
          to: z.string().describe('Observed end date.'),
        })
        .describe('One observed date range.'),
    )
    .describe('Observed date ranges.'),
});

export const linkSchema = z
  .strictObject({
    text: z.string().describe('Link label in the source.'),
    raw: z.string().describe('Authored link value.'),
    url: z.string().describe('Source-resolved URL.'),
    refId: z.string().optional().describe('Normalized linked Norwegian instrument.'),
    section: z.string().optional().describe('Linked section on that instrument.'),
    celex: z.string().optional().describe('Linked EU law CELEX identifier.'),
  })
  .describe('One authored link and its resolved destination.');

export const partCitationSchema = z
  .strictObject({
    locator: sourcePartLocatorSchema.describe('Exact build-bound selector for this node.'),
    label: z.string().optional().describe('Authored legal label, when present.'),
    chapterPath: z.array(z.string()).describe('Ordered normalized enclosing group labels.'),
    elementId: z.string().optional().describe('Published element ID.'),
    absoluteAddress: z.string().optional().describe('Published source absolute address.'),
    heading: z.string().optional().describe('Source heading.'),
    language: z.string().optional().describe('Part language as published.'),
    url: z.string().describe('Published part URL or document source URL.'),
    state: z.enum(['current', 'future', 'repealed']).describe('Source state of this part.'),
  })
  .describe('Published source address and exact read path.');

export const partTextSchema = partCitationSchema
  .extend({
    markdown: z.string().describe('Complete legislation Markdown for this source node.'),
    repealDate: z.string().optional().describe('Published repeal date.'),
    commencement: commencementSchema
      .optional()
      .describe('Published effective-date evidence for this variant.'),
    links: z.array(linkSchema).describe('Source links in the selected text.'),
    changeNotes: z
      .array(
        z
          .strictObject({
            affectedRefId: z.string().describe('Instrument affected by this change.'),
            amendingRefId: z.string().describe('Source-linked amending instrument.'),
            modifiesAmendmentRefId: z
              .string()
              .optional()
              .describe(
                'Earlier amendment identified by the authored note as the modified instrument.',
              ),
            section: z.string().optional().describe('Section affected by this change.'),
            partPath: z.string().optional().describe('Published amendment target path.'),
            sourcePath: z
              .array(z.number().int().nonnegative())
              .optional()
              .describe('Exact provenance path within the returned document build.'),
            action: z
              .enum(['change', 'add', 'repeal', 'move'])
              .optional()
              .describe('Observed amendment action.'),
            type: z
              .enum(['note', 'announcement_header', 'structured_target'])
              .describe('Source evidence type.'),
            raw: z
              .string()
              .describe(
                'Change-note clause for this amending act, or the full authored note when unsplit.',
              ),
            effectDates: z
              .array(z.string())
              .optional()
              .describe('Observed effective dates extracted from the change note.'),
          })
          .describe('One authored note identifying a legislative change.'),
      )
      .describe('Applicable authored change notes from the returned document.'),
    footnotes: z
      .array(z.string())
      .describe('Standalone footnote Markdown from the selected source node.'),
  })
  .describe('Complete source text, exact address, and change evidence.');
