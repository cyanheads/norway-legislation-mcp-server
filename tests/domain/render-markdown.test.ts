/**
 * @fileoverview Lovdata body Markdown: inline escapes, line-start block openings, list markers,
 * and linear-time escaping over source-sized text.
 * @module tests/domain/render-markdown
 */
import { type DefaultTreeAdapterTypes, parseFragment } from 'parse5';
import { describe, expect, it } from 'vitest';
import { markdownRenderer } from '@/domain/render-markdown.js';
import { sourceText } from '@/domain/source-html.js';

const documentUrl = 'https://lovdata.no/dokument/NL/lov/1999-05-21-30';
const render = (html: string) => markdownRenderer(documentUrl)(parseFragment(html).childNodes);

/** An image without a source renders its escaped alt text, keeping authored line breaks. */
function altText(alt: string): DefaultTreeAdapterTypes.ChildNode[] {
  const nodes = parseFragment('<img>').childNodes;
  const image = nodes[0];
  if (!image || !('attrs' in image)) throw new Error('Expected an image element');
  image.attrs = [{ name: 'alt', value: alt }];
  return nodes;
}

describe('inline and existing line-start escapes', () => {
  it('decodes HTML once and keeps ordinary ampersands and incomplete references', () => {
    expect(render('<p>&Delta; &#183; &#xB7; AT&amp;T A &amp; B &amp;Delta &amp;#x;</p>')).toBe(
      'Δ · · AT&T A & B &Delta &#x;',
    );
    expect(render('<table><tr><td>&amp;#183;</td></tr></table>')).toBe(
      '<table><tbody><tr><td>&amp;#183;</td></tr></tbody></table>',
    );
  });

  it('keeps plain search text independent of Markdown escapes', () => {
    const html =
      '<p><span class="latexInline">\\(f=\\frac{100\\%}{A}\\)</span> &amp;Delta;r<sub>FI,opp</sub></p>';
    expect(sourceText(parseFragment(html))).toBe('\\(f=\\frac{100\\%}{A}\\) &Delta;rFI,opp');
  });

  it.each([
    [
      'inline syntax characters anywhere in a text node',
      '<p>Se *dette*, _det_, [her], &lt;tag&gt;, \\ og `x`.</p>',
      'Se \\*dette\\*, \\_det\\_, \\[her\\], \\<tag\\>, \\\\ og \\`x\\`.',
    ],
    ['a leading #', '<p># Overskrift</p>', '\\# Overskrift'],
    ['a leading bullet -', '<p>- strek</p>', '\\- strek'],
    ['a leading bullet +', '<p>+ pluss</p>', '\\+ pluss'],
    ['a leading ". " after a hard break', '<p>Tekst<br>. punktum</p>', 'Tekst  \n\\. punktum'],
    ['an ordinal date inside a text node', '<p>Fra 1. januar 2024.</p>', 'Fra 1. januar 2024.'],
    ['a horizontal rule', '<p>Før</p><hr><p>Etter</p>', 'Før\n\n---\n\nEtter'],
  ])('keeps %s', (_label, html, markdown) => {
    expect(render(html)).toBe(markdown);
  });
});

describe('literal formulas and entity references', () => {
  it.each([
    [
      '<span class="latexInline">\\(f=\\frac{100\\%}{A}\\)</span>',
      '\\\\(f=\\\\frac{100\\\\%}{A}\\\\)',
    ],
    [
      'Før<div class="latexBlock">$$a\\\\b*x*y_z$$</div>Etter',
      'Før\n\n$$a\\\\\\\\b\\*x\\*y\\_z$$\n\nEtter',
    ],
    ['Før<div class="latexBlock">\\(x\\)</div>Etter', 'Før\n\n\\\\(x\\\\)\n\nEtter'],
    ['Før <span class="latexInline">$$x$$</span> etter', 'Før $$x$$ etter'],
    ['<span class="latexInline">x<sub>i</sub>&amp;Delta;</span>', 'xi\\&Delta;'],
    [
      '<p>&amp;Delta;r<sub>FI,opp</sub> &amp;#183;&amp;#1118; &amp;#xB7; &amp;#Xb7;</p>',
      '\\&Delta;r<sub>FI,opp</sub> \\&#183;\\&#1118; \\&#xB7; \\&#Xb7;',
    ],
    [
      '<p>&amp;#1234567; &amp;#12345678; &amp;#x123456; &amp;#x1234567;</p>',
      '\\&#1234567; &#12345678; \\&#x123456; &#x1234567;',
    ],
    [
      '<table><tr><th>Verdi</th></tr><tr><td>&amp;Delta;</td></tr></table>',
      '| Verdi |\n| --- |\n| \\&Delta; |',
    ],
  ])('escapes %s once for CommonMark', (html, expected) => {
    expect(render(html)).toBe(expected);
  });
});

describe('block openings at the start of a text node', () => {
  it.each([
    [
      'a numbered paragraph',
      '<article class="numberedLegalP">1. Everyone has the right</article><article class="numberedLegalP">2. There shall be</article>',
      '1\\. Everyone has the right\n\n2\\. There shall be',
    ],
    [
      'a multi-digit marker',
      '<article class="legalP">1958. Loven gjelder</article>',
      '1958\\. Loven gjelder',
    ],
    [
      'a parenthesis marker',
      '<article class="legalP">1) Loven gjelder fri utveksling</article>',
      '1\\) Loven gjelder fri utveksling',
    ],
    [
      'a marker that ends its text node',
      '<article class="numberedLegalP">2.<ol><li data-name="a.">All reports</li></ol></article>',
      '2\\.\n\na\\. All reports',
    ],
    [
      'a marker after leading whitespace',
      '<article class="defaultP" lang="en"> 1. Exporter (name, address)</article>',
      '1\\. Exporter (name, address)',
    ],
    [
      'a marker after a hard break',
      '<p>Første linje<br> 1) andre linje</p>',
      'Første linje  \n 1\\) andre linje',
    ],
    ['a dash run filling a paragraph', '<article class="legalP">-----</article>', '\\-----'],
    [
      'a dash run after a hard break',
      '<article class="legalP">formel:<br>2 x produktets totalvekt<br>-----<br>metallplatens</article>',
      'formel:  \n2 x produktets totalvekt  \n\\-----  \nmetallplatens',
    ],
    ['an equals run after a hard break', '<p>Sum<br>=====</p>', 'Sum  \n\\====='],
    ['a tilde fence after a hard break', '<p>Tabell<br>~~~</p>', 'Tabell  \n\\~~~'],
    ['a heading opening', '<h3>1. Ikrafttredelse</h3>', '### 1\\. Ikrafttredelse'],
    ['an emphasis opening', '<p><em>1. Vin</em></p>', '*1\\. Vin*'],
    [
      'link text',
      '<p>Endra ved lov <a href="/lov/2024-06-14-38">14. juni 2024 nr. 38</a>.</p>',
      'Endra ved lov [14\\. juni 2024 nr. 38](<https://lovdata.no/lov/2024-06-14-38>).',
    ],
  ])('escapes the delimiter of %s', (_label, html, markdown) => {
    const output = render(html);
    expect(output).toBe(markdown);
    expect(output).not.toMatch(/\\\d/u);
  });

  it('leaves a ten-digit run unescaped, since CommonMark markers have at most nine digits', () => {
    expect(render('<p>1234567890. Loven</p>')).toBe('1234567890. Loven');
  });

  it('escapes block openings after every line break inside authored attribute text', () => {
    expect(markdownRenderer(documentUrl)(altText('Figur\n1. del\n  2) del\n# del\n-'))).toBe(
      'Figur\n1\\. del\n  2\\) del\n\\# del\n\\-',
    );
  });
});

describe('list item markers', () => {
  it('escapes each authored marker once and keeps dash and unmarked items as bullets', () => {
    expect(
      render(
        '<ol><li data-name="1.">Første</li><li data-name="a.">Bokstav</li><li data-name="-">Strek</li><li>Umerket</li><li data-name="1)">Parentes</li></ol>',
      ),
    ).toBe('1\\. Første\n\na\\. Bokstav\n\n- Strek\n\n- Umerket\n\n1\\) Parentes');
  });
});

/** Thread CPU microseconds per call, least of `trials`, running `reps` calls per trial. */
function cpu(run: () => void, reps: number, trials = 3): number {
  let best = Number.POSITIVE_INFINITY;
  for (let trial = 0; trial < trials; trial++) {
    const start = process.threadCpuUsage();
    for (let i = 0; i < reps; i++) run();
    const used = process.threadCpuUsage(start);
    best = Math.min(best, (used.user + used.system) / reps);
  }
  return best;
}

/**
 * Asserts linear growth over doubling sizes spanning 64×. Each size stays under 250,000 CPU
 * microseconds per call before the next is built; then one call at the largest size, over the
 * per-call CPU of a batch of smallest-size calls timed just before it on the same core, grows less
 * than 256× (the least of three such pairs).
 */
function expectLinearCpu<T>(run: (input: T) => string, build: (size: number) => T) {
  const sizes = [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 320_000];
  const smallest = sizes[0] ?? 0;
  const largest = sizes.at(-1) ?? 0;
  const base = build(smallest);
  cpu(() => run(base), 20);
  let input = base;
  for (const size of sizes) {
    input = build(size);
    expect(
      cpu(() => run(input), 1),
      `size ${size}`,
    ).toBeLessThan(250_000);
  }
  const reps = largest / smallest;
  let growth = Number.POSITIVE_INFINITY;
  for (let trial = 0; trial < 3; trial++) {
    const small = Math.max(
      cpu(() => run(base), reps, 1),
      1 / reps,
    );
    growth = Math.min(growth, cpu(() => run(input), 1, 1) / small);
  }
  expect(growth, `growth from ${smallest} to ${largest}`).toBeLessThan(256);
}

describe('linear-time escaping', { timeout: 0 }, () => {
  type Nodes = DefaultTreeAdapterTypes.ChildNode[];
  const fill = (unit: string, length: number) =>
    unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
  const paragraph = (text: string) => parseFragment(`<p>${text}</p>`).childNodes;
  const renderNodes = (nodes: Nodes) => markdownRenderer(documentUrl)(nodes);

  it.each<[string, (size: number) => string, (text: string) => Nodes, (text: string) => string]>([
    ['one long line ending in a break', (n) => `${fill('§1 x', n - 2)}\ny`, altText, (t) => t],
    ['line breaks throughout', (n) => fill('  \r\n', n), altText, (t) => t.trim()],
    [
      'a whitespace run before an unclosed marker',
      (n) => `${' '.repeat(n - 2)}1x`,
      altText,
      () => '1x',
    ],
    ['a digit run', (n) => '1'.repeat(n), altText, (t) => t],
    ['an unclosed entity', (n) => `&${'a'.repeat(n - 1)}`, altText, (t) => t],
    ['overlapping entity prefixes', (n) => fill('&&#xA', n), altText, (t) => t],
    [
      'adjacent entity references',
      (n) => fill('&#1234567;', n),
      altText,
      (t) => t.replaceAll('&', '\\&'),
    ],
    [
      'a marker at every line start',
      (n) => fill('\n12. ', n),
      altText,
      (t) => t.trim().replaceAll('12.', '12\\.'),
    ],
    [
      'one long paragraph text node',
      (n) => fill('1. x ', n),
      paragraph,
      (t) => `1\\.${t.slice(2)}`.trim(),
    ],
  ])('stays linear on %s', (_label, text, nodes, expected) => {
    const sample = text(5_000);
    expect(renderNodes(nodes(sample))).toBe(expected(sample));
    expectLinearCpu(renderNodes, (size) => nodes(text(size)));
  });
});
