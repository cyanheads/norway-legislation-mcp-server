/** @fileoverview Printed Norwegian citation and part spellings decoded without a mirror. @module tests/lookup/citation-forms.test */

import { describe, expect, it } from 'vitest';
import { extractDate, monthNumber } from '@/domain/commencement.js';
import type { PartStep } from '@/domain/document.js';
import { parseDocumentCitation } from '@/lookup/parse-document-citation.js';
import { parsePartLocator } from '@/lookup/parse-part-locator.js';

describe('monthNumber', () => {
  it('maps full names and the abbreviations Lovdata prints, in any case, with an optional period', () => {
    for (const [token, month] of [
      ['januar', 1],
      ['februar', 2],
      ['mars', 3],
      ['april', 4],
      ['mai', 5],
      ['juni', 6],
      ['juli', 7],
      ['august', 8],
      ['september', 9],
      ['oktober', 10],
      ['november', 11],
      ['desember', 12],
      ['jan', 1],
      ['feb', 2],
      ['apr', 4],
      ['aug', 8],
      ['sep', 9],
      ['sept', 9],
      ['okt', 10],
      ['nov', 11],
      ['des', 12],
      ['DES.', 12],
      ['Sept.', 9],
      ['Juni', 6],
      ['mai.', 5],
    ] as const) {
      expect(monthNumber(token), token).toBe(month);
    }
  });

  it('matches whole tokens only, never a prefix or an unprinted abbreviation', () => {
    for (const token of [
      'ma',
      'ju',
      'jun',
      'jul',
      'mar',
      'janu',
      'desemb',
      'de',
      '',
      '.',
      'des..',
      'sept.x',
    ])
      expect(monthNumber(token), token).toBeUndefined();
  });
});

describe('extractDate', () => {
  it('reads every printed month spelling it read before', () => {
    for (const [raw, iso] of [
      ['1. januar 2024', '2024-01-01'],
      ['i kraft 21 des 2005', '2005-12-21'],
      ['1 sept. 2023', '2023-09-01'],
      ['1. SEP 2023', '2023-09-01'],
      ['30 aug. 2002', '2002-08-30'],
      ['2024-05-01', '2024-05-01'],
      ['31 sep 2023, 1 okt 2023', '2023-10-01'],
    ] as const) {
      expect(extractDate(raw), raw).toBe(iso);
    }
    for (const raw of ['31 sep 2023', '1 ju 2023', '1 mar 2023', '1 jun 2023', ''])
      expect(extractDate(raw), raw).toBeUndefined();
  });
});

describe('parseDocumentCitation dated forms', () => {
  const ref = (key: string, label?: string) => ({
    type: 'ref',
    key,
    ...(label && { provision: { label } }),
  });

  it('keeps the spellings it already resolved', () => {
    for (const [citation, expected] of [
      ['lov 17. juni 2005 nr. 62', ref('lov/2005-06-17-62')],
      ['lov 17. juni 2005 nr.62', ref('lov/2005-06-17-62')],
      ['lov 17. Juni 2005 nr. 62', ref('lov/2005-06-17-62')],
      ['forskrift 22. desember 1999 nr.1559', ref('forskrift/1999-12-22-1559')],
      ['lov 2023-03-17-3', ref('lov/2023-03-17-3')],
      ['lov 17. juni 2005', ref('lov/2005-06-17')],
      ['Lov 15. januar 2020 nr. 1 om prøvearkiv', ref('lov/2020-01-15-1')],
      ['lov 17. juni 2005 nr. 62 jf. § 14-9', ref('lov/2005-06-17-62', '§14-9')],
      ['lov 17. juni 2005 nr. 62 (arbeidsmiljøloven) § 14-9', ref('lov/2005-06-17-62', '§14-9')],
    ] as const) {
      expect(parseDocumentCitation(citation), citation).toEqual(expected);
    }
    for (const citation of [
      'lov 31. september 2023 nr. 1',
      'lov 1. ma 2020 nr. 1',
      'lov 1. ju 2020 nr. 1',
      'lov 17. juni 2005 nr',
      'lov 17. juni 2005 nr. x',
    ]) {
      expect(parseDocumentCitation(citation), citation).toEqual({ type: 'invalid' });
    }
  });

  it('accepts av, abbreviated months and nr with or without a period or space', () => {
    for (const [citation, expected] of [
      ['lov av 17. juni 2005 nr. 62 § 14-9', ref('lov/2005-06-17-62', '§14-9')],
      ['Lov av 17. juni 2005 nr. 62', ref('lov/2005-06-17-62')],
      ['LOV AV 17. JUNI 2005 NR. 62', ref('lov/2005-06-17-62')],
      ['forskrift av 1. juni 2004 nr. 931', ref('forskrift/2004-06-01-931')],
      ['Forskrift av 20. april 2001 nr. 415', ref('forskrift/2001-04-20-415')],
      ['lov 21. des. 2005 nr. 121', ref('lov/2005-12-21-121')],
      ['lov 21 des 2005 nr. 121', ref('lov/2005-12-21-121')],
      ['lov 21. des 2005 nr. 121', ref('lov/2005-12-21-121')],
      ['lov 21 des 2005 nr. 121 (i kraft 1 jan 2006)', ref('lov/2005-12-21-121')],
      ['lov 8 apr 1905 nr. 1 § 47', ref('lov/1905-04-08-1', '§47')],
      ['lov 17. juni 2005 nr 62', ref('lov/2005-06-17-62')],
      ['lov 17. juni 2005 Nr. 62', ref('lov/2005-06-17-62')],
      ['lov 17. juni 2005 nr62', ref('lov/2005-06-17-62')],
      ['lov av 4. juli 1952 nr 3', ref('lov/1952-07-04-3')],
      ['lov 12. mai 1972 nr 28 om atomenergivirksomhet', ref('lov/1972-05-12-28')],
      // A comma between the number and the part, as Lovdata prints it in change notes.
      ['lov av 17. juni 2005 nr. 62, § 14-9', ref('lov/2005-06-17-62', '§14-9')],
      ['forskrift 22. desember 1999 nr. 1559, § 3', ref('forskrift/1999-12-22-1559', '§3')],
      ['lov 17. juni 2005 nr. 62,', ref('lov/2005-06-17-62')],
    ] as const) {
      expect(parseDocumentCitation(citation), citation).toEqual(expected);
    }
    // A comma that continues a list of numbers is not a terminator: the citation stays unresolved.
    expect(parseDocumentCitation('lov 17. juni 2005 nr. 62, 63 og 64').type).not.toBe('ref');
    for (const [abbreviation, month] of [
      ['jan', '01'],
      ['feb', '02'],
      ['apr', '04'],
      ['aug', '08'],
      ['sep', '09'],
      ['sept', '09'],
      ['okt', '10'],
      ['nov', '11'],
      ['des', '12'],
    ] as const) {
      for (const spelling of [abbreviation, `${abbreviation}.`, abbreviation.toUpperCase()]) {
        const citation = `lov 1. ${spelling} 2020 nr. 7`;
        expect(parseDocumentCitation(citation), citation).toEqual(ref(`lov/2020-${month}-01-7`));
      }
    }
  });

  it('reads a royal resolution as the regulation it made', () => {
    for (const citation of [
      'res. 16 juni 2023 nr. 898',
      'res 16 juni 2023 nr. 898',
      'res. av 16. juni 2023 nr. 898',
      'kgl.res. 16 juni 2023 nr. 898',
      'Kgl.res. av 16. juni 2023 nr. 898',
      'kgl.res 16 juni 2023 nr 898',
      'kgl. res. 16. juni 2023 nr. 898',
      'kgl. res 16 juni 2023 nr. 898',
      'kongelig resolusjon 16. juni 2023 nr. 898',
      'Kgl. resolusjon av 16. juni 2023 nr. 898',
      'resolusjon 16. juni 2023 nr. 898',
    ]) {
      expect(parseDocumentCitation(citation), citation).toEqual(ref('forskrift/2023-06-16-898'));
    }
  });

  it('rejects impossible dates, prefix months and a dangling nr instead of widening the match', () => {
    for (const citation of [
      'lov 31. sep. 2023 nr. 1',
      'res. 30 feb 2023 nr. 1',
      'lov 1. mar 2020 nr. 1',
      'lov 1. jun. 2020 nr. 1',
      'lov 17. juni 2005 nr62abc',
      'lov 17. juni 2005 nr.',
    ]) {
      expect(parseDocumentCitation(citation), citation).toEqual({ type: 'invalid' });
    }
  });
});

describe('parsePartLocator separators', () => {
  const part = (label: string, ...tail: PartStep[]) => ({ label, ...(tail.length && { tail }) });
  const ledd = (value: number) => ({ kind: 'ledd' as const, value });
  const bokstav = (value: string) => ({ kind: 'bokstav' as const, value });

  it('keeps the spellings it already parsed and the lists it left unparsed', () => {
    expect(parsePartLocator('§ 14-9 annet ledd bokstav a')).toEqual(
      part('§14-9', ledd(2), bokstav('a')),
    );
    expect(parsePartLocator('§ 14-9 (2) a')).toEqual(part('§14-9', ledd(2), bokstav('a')));
    expect(parsePartLocator('§ 1 nr. 2 bokstav b første punktum')).toEqual(
      part('§1', { kind: 'nr', value: 2 }, bokstav('b'), { kind: 'setning', value: 1 }),
    );
    for (const list of [
      '§ 14-9, 14-10',
      '§ 14-9, § 14-10',
      '§§ 14-9, 14-10 og 14-11',
      '§ 14-9 første, annet og tredje ledd',
      '§ 14-9 bokstav a) og b)',
      '§ 14-9 annet ledd)',
      '§ 14-9 nr. 1)',
    ]) {
      expect(parsePartLocator(list), list).toBeUndefined();
    }
  });

  it('accepts a comma before and between steps and a parenthesis after a bokstav letter', () => {
    const expected = part('§14-9', ledd(2), bokstav('a'));
    for (const spelling of [
      '§ 14-9, annet ledd, bokstav a',
      '§ 14-9 annet ledd, bokstav a',
      '§ 14-9 annet ledd bokstav a)',
      '§ 14-9, annet ledd, bokstav a)',
      '§ 14-9 (2) a)',
      '§ 14-9 (2), bokstav a',
      '§ 14-9 , annet ledd , bokstav a',
    ]) {
      expect(parsePartLocator(spelling), spelling).toEqual(expected);
    }
    for (const [spelling, locator] of [
      ['§ 14-9, annet ledd', part('§14-9', ledd(2))],
      ['§ 14-9,annet ledd', part('§14-9', ledd(2))],
      ['§ 14-9, (2)', part('§14-9', ledd(2))],
      ['§ 14-9, nr. 1', part('§14-9', { kind: 'nr', value: 1 })],
      ['lovens § 6, 3. ledd'.slice(7), part('§6', ledd(3))],
      ['§ 1, første ledd, bokstav b', part('§1', ledd(1), bokstav('b'))],
      ['§ 14-9 annet ledd, første punktum', part('§14-9', ledd(2), { kind: 'setning', value: 1 })],
      ['artikkel 10 nr. 1 bokstav d)', part('a10', { kind: 'nr', value: 1 }, bokstav('d'))],
      ['§ 20-22 femte ledd bokstav c)', part('§20-22', ledd(5), bokstav('c'))],
    ] as const) {
      expect(parsePartLocator(spelling), spelling).toEqual(locator);
    }
  });

  it('leaves a comma-joined list of same-kind steps unparsed', () => {
    for (const list of [
      '§ 239 andre ledd, tredje ledd',
      '§ 3 første ledd, annet ledd, tredje ledd bokstav a',
      '§ 13-26 annet ledd nr. 1, nr. 4 og nr. 6',
      '§ 52 nr. 1, nr. 2',
      'artikkel 10 bokstav a), bokstav b)',
      '§ 14-9 bokstav a), b)',
      '§ 2 andre ledd, første punktum og tredje ledd',
      '§ 1, , annet ledd',
      '§ 1 annet ledd,, bokstav a',
    ]) {
      expect(parsePartLocator(list), list).toBeUndefined();
    }
  });

  it('keeps a trailing comma and repeated kinds on a path without a comma', () => {
    expect(parsePartLocator('§ 14-9,')).toEqual(part('§14-9'));
    expect(parsePartLocator('§ 14-9 (2) a (3)')).toEqual(
      part('§14-9', ledd(2), bokstav('a'), ledd(3)),
    );
  });

  it.each([
    '§ 14-9 første ledd bokstav a, annet ledd',
    '§ 10 nr. 1 bokstav a, nr. 2',
    '§ 14-9 (2) a, (3)',
    '§ 14-9 annet ledd første punktum, tredje ledd',
    '§ 14-9 bokstav a nr. 1, (3) b',
    '§ 14-9 første punktum bokstav a, andre pkt.',
    '§ 14-9/nummer/1/bokstav/a , _n2',
    '§ 14-9 (2) a nr. 1, bokstav b',
  ])('recognizes a list even across intervening subdivision kinds (%s)', (list) => {
    expect(parsePartLocator(list)).toBeUndefined();
  });
});
