/**
 * @fileoverview Renders Lovdata's authored body as Markdown, retaining complex tables as safe HTML.
 * @module domain/render-markdown
 */

import {
  attr,
  type Element,
  elements,
  excluded,
  hasClass,
  linkOf,
  type Node,
  safeUrl,
  sourceText,
} from './source-html.js';

const tableTags = /^(?:table|caption|colgroup|col|thead|tbody|tfoot|tr|th|td)$/u;
const safeTags =
  /^(?:b|strong|i|em|sup|sub|u|s|small|pre|code|p|div|span|ol|ul|li|dl|dt|dd|br|hr|h[1-6])$/u;
const blockTags = /^(?:article|section|p|div|ol|ul|dl|dt|dd|blockquote|footer|figure|figcaption)$/u;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Escape CommonMark character references alongside inline syntax so text already decoded by
 * parse5 survives a second parse. Then escape whatever would open a block at the start of a
 * line, after any indentation: the delimiter of a list number (`1\.`, `1\)`), a leading `#`, `-`,
 * `+`, `=` or `~`, and a `.` before whitespace. Escaping the start of every text node covers each
 * line start the renderer emits from source text: block starts, hard breaks and list items.
 */
function escapeMarkdown(value: string): string {
  return value
    .replace(
      /[\\`*_[\]<>]|&(?:[A-Za-z][A-Za-z0-9]{1,31}|#\d{1,7}|#[xX][A-Fa-f0-9]{1,6});/gu,
      '\\$&',
    )
    .replace(/^([ \t]*)(?:(\d{1,9})([.)])(?=[ \t]|$)|([#+=~-]|\.(?=\s)))/gmu, '$1$2\\$3$4');
}

function destination(url: string): string {
  return `<${url.replaceAll('<', '%3C').replaceAll('>', '%3E')}>`;
}

/** Creates a renderer that caches each node for repeated subtree reads. */
export function markdownRenderer(documentUrl: string): (nodes: Node[]) => string {
  const cache = new WeakMap<Node, string>();

  function html(node: Node): string {
    if ('value' in node) return escapeHtml(node.value);
    if (!('tagName' in node) || excluded(node)) return '';
    const tag = node.tagName;
    const children = node.childNodes.map(html).join('');
    if (tag === 'a') {
      const link = linkOf(node, documentUrl);
      return link ? `<a href="${escapeHtml(link.url)}">${children}</a>` : children;
    }
    if (tag === 'img') {
      const raw = attr(node, 'src');
      const url = raw && safeUrl(raw);
      const alt = escapeHtml(attr(node, 'alt') ?? '');
      return url && /^https?:/u.test(url) ? `<img src="${escapeHtml(url)}" alt="${alt}">` : alt;
    }
    if (!tableTags.test(tag) && !safeTags.test(tag) && tag !== 'article') return children;
    if (tag === 'article') return `<div>${children}</div>`;
    if (/^(?:br|hr|col)$/u.test(tag)) return `<${tag}>`;
    const attributes = ['colspan', 'rowspan', 'span', 'start', 'value']
      .map((name) => [name, attr(node, name)] as const)
      .filter(([, value]) => value && /^\d+$/u.test(value))
      .map(([name, value]) => ` ${name}="${value}"`)
      .join('');
    const listType = attr(node, 'type');
    const type =
      tag === 'ol' && listType && /^[1aAiI]$/u.test(listType) ? ` type="${listType}"` : '';
    return `<${tag}${attributes}${type}>${children}</${tag}>`;
  }

  function table(node: Element): string {
    const rows = [...elements(node)]
      .filter((child) => child.tagName === 'tr')
      .map((row) =>
        row.childNodes.filter(
          (cell): cell is Element => 'tagName' in cell && /^(?:td|th)$/u.test(cell.tagName),
        ),
      );
    const first = rows[0];
    if (
      !first?.length ||
      !first.every((cell) => cell.tagName === 'th') ||
      rows.some(
        (row) =>
          row.length !== first.length ||
          row.some((cell) => attr(cell, 'colspan') || attr(cell, 'rowspan')),
      ) ||
      [...elements(node)].some((entry) =>
        /^(?:table|caption|br|p|ol|ul|article|div)$/u.test(entry.tagName),
      )
    ) {
      return html(node);
    }
    const pipes = (row: Element[]) =>
      `| ${row.map((cell) => cell.childNodes.map(render).join('').trim().replaceAll('|', '\\|')).join(' | ')} |`;
    return [
      pipes(first),
      `| ${first.map(() => '---').join(' | ')} |`,
      ...rows.slice(1).map(pipes),
    ].join('\n');
  }

  function render(node: Node): string {
    const cached = cache.get(node);
    if (cached !== undefined) return cached;
    const value = renderNode(node);
    cache.set(node, value);
    return value;
  }

  function renderNode(node: Node): string {
    if ('value' in node) return escapeMarkdown(node.value.replace(/[\t\n\r\f ]+/gu, ' '));
    if (!('tagName' in node) || excluded(node)) return '';
    const blockFormula = hasClass(node, 'latexBlock');
    if (blockFormula || hasClass(node, 'latexInline')) {
      // Lovdata uses both delimiter pairs in either layout.
      const formula = escapeMarkdown(sourceText(node));
      return blockFormula ? `\n\n${formula}\n\n` : formula;
    }
    if (node.tagName === 'table') return `\n\n${table(node)}\n\n`;
    const content = node.childNodes.map(render).join('');
    const tag = node.tagName;
    if (tag === 'a') {
      const link = linkOf(node, documentUrl);
      return link
        ? `[${content.trim() || escapeMarkdown(link.raw)}](${destination(link.url)})`
        : content;
    }
    if (tag === 'img') {
      const raw = attr(node, 'src');
      const url = raw && safeUrl(raw);
      const alt = escapeMarkdown(attr(node, 'alt') ?? '');
      return url && /^https?:/u.test(url) ? `![${alt}](${destination(url)})` : alt;
    }
    if (tag === 'br') return '  \n';
    if (tag === 'hr') return '\n\n---\n\n';
    if (/^h[1-6]$/u.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${content.trim()}\n\n`;
    if (tag === 'li') {
      const marker = attr(node, 'data-name');
      const printed =
        !marker || marker === '-' ? '-' : escapeMarkdown(marker).replace(/(?<!\\)\.$/u, '\\.');
      return `\n\n${printed} ${content.trim()}\n\n`;
    }
    if (tag === 'strong' || tag === 'b') return content.trim() ? `**${content.trim()}**` : content;
    if (tag === 'em' || tag === 'i') return content.trim() ? `*${content.trim()}*` : content;
    if (tag === 'sup' || tag === 'sub' || tag === 'pre' || tag === 'code') return html(node);
    if (hasClass(node, 'footnoteLabel')) return `[${content}]`;
    if (hasClass(node, 'futureLegalArticleHeader')) return `\n\n**${content.trim()}**\n\n`;
    return blockTags.test(tag) ? `\n\n${content.trim()}\n\n` : content;
  }

  return (nodes) =>
    nodes
      .map(render)
      .join('')
      .trim()
      .replace(/\n[ \t]*\n(?:[ \t]*\n)+/gu, '\n\n');
}
