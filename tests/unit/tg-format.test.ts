import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlToText, mdToHtml } from '../../server/tgFormat.ts';

test('Markdown from the agents becomes Telegram HTML', () => {
  assert.equal(mdToHtml('## Durum\n**3 görev** bitti, `pnpm test` geçti.'), '<b>Durum</b>\n<b>3 görev</b> bitti, <code>pnpm test</code> geçti.');
  assert.equal(mdToHtml('- bir\n  - iki\n- [x] tamam\n- [ ] açık'), '• bir\n  • iki\n☑ tamam\n☐ açık');
  assert.equal(mdToHtml('a < b && c > d'), 'a &lt; b &amp;&amp; c &gt; d');
  assert.equal(mdToHtml('```ts\nconst a = 1 < 2;\n```'), '<pre><code class="language-ts">const a = 1 &lt; 2;</code></pre>');
  assert.equal(mdToHtml('[site](https://example.com/a?b=1&c=2)'), '<a href="https://example.com/a?b=1&amp;c=2">site</a>');
  assert.equal(mdToHtml('[x](javascript:alert(1))'), '[x](javascript:alert(1))', 'only http(s) links become links');
  // snake_case and paths stay as they are; *emphasis* becomes italic
  assert.equal(mdToHtml('kanban_list ve server/telegram_bot.ts, *önemli*'), 'kanban_list ve server/telegram_bot.ts, <i>önemli</i>');
  assert.equal(mdToHtml('`**not bold**`'), '<code>**not bold**</code>');
  assert.equal(mdToHtml('| Görev | Durum |\n|---|---|\n| #12 | **bitti** |'), '<pre>Görev  Durum\n#12    bitti</pre>');
  assert.equal(mdToHtml('> alıntı\n> devam'), '<blockquote>alıntı\ndevam</blockquote>');
  assert.equal(mdToHtml('üst\n\n---\n\nalt'), 'üst\n\nalt');
  assert.equal(htmlToText('<b>a &lt; b</b> &amp; c'), 'a < b & c');
});

test('compacts extra blank lines between paragraphs', () => {
  assert.equal(mdToHtml('Before\n\n\nAfter'), 'Before\n\nAfter');
});

test('preserves consecutive blank lines in fenced code', () => {
  const code = 'message = """first\n\n\nlast < end"""';
  const html = mdToHtml(`Before\n\n\n\`\`\`python\n${code}\n\`\`\`\n\n\nAfter`);
  assert.equal(html, 'Before\n\n<pre><code class="language-python">message = """first\n\n\nlast &lt; end"""</code></pre>\n\nAfter');
});
