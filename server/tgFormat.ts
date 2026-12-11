/**
 * The agents write Markdown; Telegram shows it raw (**bold**, `code`, | tables |). This turns the common parts into
 * Telegram's HTML subset (b, i, code, pre, a, blockquote). Anything it does not know stays as text, escaped.
 */

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Inline Markdown of one line (already free of code fences). */
function inline(line: string): string {
  const keep: string[] = [];
  const hold = (html: string) => `\u0000${keep.push(html) - 1}\u0000`;
  let s = line
    // code spans first: nothing inside them is Markdown
    .replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`))
    // links whose address is http(s)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, txt, url) => hold(`<a href="${esc(url).replace(/"/g, '&quot;')}">${esc(txt)}</a>`));
  s = esc(s)
    .replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+?)__/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*\n]*?)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
    .replace(/(^|[\s(])_([^_\s][^_\n]*?)_(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
    .replace(/~~([^~\n]+?)~~/g, '<s>$1</s>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]);
}

export function mdToHtml(md: string): string {
  const out: string[] = [];
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // ``` fenced code
    const fence = line.match(/^\s*```\s*([\w+-]*)\s*$/);
    if (fence) {
      const body: string[] = [];
      while (++i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i]);
      const lang = fence[1] ? ` class="language-${esc(fence[1])}"` : '';
      out.push(`<pre><code${lang}>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    // a table: kept aligned as preformatted text, without the |---| rule
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) {
        if (/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) continue;
        rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim().replace(/\*\*|`/g, '')));
      }
      i--;
      const widths = rows[0]?.map((_, c) => Math.min(28, Math.max(...rows.map((r) => (r[c] ?? '').length)))) ?? [];
      const text = rows.map((r) => r.map((c, k) => (c.length > 28 ? `${c.slice(0, 27)}…` : c).padEnd(widths[k] ?? 0)).join('  ').trimEnd()).join('\n');
      out.push(`<pre>${esc(text)}</pre>`);
      continue;
    }
    const h = line.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
    if (h) {
      out.push(`<b>${inline(h[1])}</b>`);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('');
      continue;
    }
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      const body = [quote[1]];
      while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1])) body.push(lines[++i].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${body.map(inline).join('\n')}</blockquote>`);
      continue;
    }
    const bullet = line.match(/^(\s*)[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    if (bullet) {
      const depth = Math.min(3, Math.floor(bullet[1].replace(/\t/g, '  ').length / 2));
      const mark = bullet[2] === undefined ? '•' : bullet[2] === ' ' ? '☐' : '☑';
      out.push(`${'  '.repeat(depth)}${mark} ${inline(bullet[3])}`);
      continue;
    }
    out.push(inline(line));
  }
  // Compact blank separators without rewriting newlines inside rendered blocks.
  return out.filter((part, i) => part !== '' || out[i - 1] !== '').join('\n').trim();
}

/** Back to plain text when Telegram refuses the HTML (an unbalanced tag after a split). */
export function htmlToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}
