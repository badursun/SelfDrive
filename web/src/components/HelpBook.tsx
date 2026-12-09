import { useMemo, useState, type ReactNode } from 'react';
import { BookOpen } from 'lucide-react';
import { Modal } from './bits.tsx';
import { lang, t } from '../i18n.tsx';

// The guide lives in docs/help (Turkish, the source) and docs/help/<lang>/ (translations, same file names); readable on
// GitHub too. The app bundles them all and shows the interface language's version of each page, else the Turkish one.
const PAGES = import.meta.glob('../../../docs/help/**/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const IMAGES = import.meta.glob('../../../docs/help/img/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

interface Page {
  file: string;
  title: string;
  text: string;
}

const BASE = '../../../docs/help/';
const pages: Page[] = Object.entries(PAGES)
  .filter(([path]) => !path.slice(BASE.length).includes('/'))
  .map(([path, source]) => {
    const file = path.split('/').pop()!;
    const text = (lang !== 'tr' && PAGES[`${BASE}${lang}/${file}`]) || source;
    return { file, title: text.match(/^#\s+(.+)$/m)?.[1] ?? file, text };
  })
  .sort((a, b) => a.file.localeCompare(b.file));
// translations point at ../img/…, the Turkish pages at img/…: the file name is what matters
const imageUrl = (src: string) => IMAGES[`${BASE}img/${src.split('/').pop()}`] ?? src;

/** Inline: `code`, **bold**, [links](…) — links to other help pages switch the page. */
function inline(text: string, go: (file: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('`')) out.push(<code key={m.index}>{t.slice(1, -1)}</code>);
    else if (t.startsWith('**')) out.push(<b key={m.index}>{t.slice(2, -2)}</b>);
    else {
      const [, label, href] = t.match(/\[([^\]]+)\]\(([^)]+)\)/)!;
      out.push(
        /^[\w-]+\.md$/.test(href) ? (
          <a key={m.index} href="#" onClick={(e) => (e.preventDefault(), go(href))}>
            {label}
          </a>
        ) : (
          <a key={m.index} href={href} target="_blank" rel="noreferrer">
            {label}
          </a>
        ),
      );
    }
    last = m.index! + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** The small Markdown the guide uses: headings, paragraphs, lists, tables, images, code blocks. */
function render(md: string, go: (file: string) => void, zoom: (src: string) => void): ReactNode[] {
  const lines = md.split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  const k = () => out.length;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) {
      i++;
      continue;
    }
    if (l.startsWith('```')) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) body.push(lines[i]);
      i++;
      out.push(<pre key={k()}>{body.join('\n')}</pre>);
      continue;
    }
    const h = l.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const Tag = (['h1', 'h2', 'h3'] as const)[h[1].length - 1];
      out.push(<Tag key={k()}>{inline(h[2], go)}</Tag>);
      i++;
      continue;
    }
    const img = l.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/);
    if (img) {
      out.push(
        <figure key={k()}>
          <img src={imageUrl(img[2])} alt={img[1]} loading="lazy" title={t('Büyütmek için tıkla')} onClick={() => zoom(imageUrl(img[2]))} />
          {img[1] && <figcaption>{img[1]}</figcaption>}
        </figure>,
      );
      i++;
      continue;
    }
    if (l.startsWith('|')) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].startsWith('|'); i++)
        if (!/^\|[\s:|-]+\|$/.test(lines[i]))
          rows.push(
            lines[i]
              .slice(1, -1)
              .split('|')
              .map((c) => c.trim()),
          );
      const [head, ...body] = rows;
      out.push(
        <table key={k()}>
          <thead>
            <tr>
              {head.map((c, j) => (
                <th key={j}>{inline(c, go)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, j) => (
              <tr key={j}>
                {r.map((c, x) => (
                  <td key={x}>{inline(c, go)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }
    const li = l.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
        if (m) items.push(m[3]);
        else if (/^\s{2,}\S/.test(lines[i]) && items.length) items[items.length - 1] += ' ' + lines[i].trim();
        else break;
      }
      const Tag = ordered ? 'ol' : 'ul';
      out.push(
        <Tag key={k()}>
          {items.map((t, j) => (
            <li key={j}>{inline(t, go)}</li>
          ))}
        </Tag>,
      );
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i].trim() && !/^(#|```|\||!\[|\s*([-*]|\d+\.)\s)/.test(lines[i]); i++) para.push(lines[i]);
    out.push(<p key={k()}>{inline(para.join(' '), go)}</p>);
  }
  return out;
}

/** Help: topics on the left, the page on the right. */
export function HelpBook({ onClose, start }: { onClose: () => void; start?: string }) {
  const [file, setFile] = useState(start ?? pages[0]?.file);
  const page = pages.find((p) => p.file === file) ?? pages[0];
  const [big, setBig] = useState<string | null>(null);
  const body = useMemo(() => (page ? render(page.text, setFile, setBig) : null), [page]);
  return (
    <Modal title={t('Kullanım kılavuzu')} icon={<BookOpen />} size="xl" fill flush onClose={onClose}>
      <div className="help">
        {/* phone: one dropdown instead of the topic list, so the page is visible at once */}
        <div className="help-pick">
          <select value={page?.file} onChange={(e) => setFile(e.target.value)} aria-label={t('Konu')}>
            {pages.map((p, i) => (
              <option key={p.file} value={p.file}>
                {i + 1}. {p.title}
              </option>
            ))}
          </select>
          {(() => {
            const i = pages.findIndex((p) => p.file === page?.file);
            return (
              <>
                <button disabled={i <= 0} onClick={() => setFile(pages[i - 1].file)} aria-label={t('Önceki konu')}>‹</button>
                <button disabled={i >= pages.length - 1} onClick={() => setFile(pages[i + 1].file)} aria-label={t('Sonraki konu')}>›</button>
              </>
            );
          })()}
        </div>
        <nav className="help-nav">
          {pages.map((p, i) => (
            <button key={p.file} className={p.file === page?.file ? 'on' : ''} onClick={() => setFile(p.file)}>
              <span className="help-num">{i + 1}</span>
              {p.title}
            </button>
          ))}
        </nav>
        {/* a new key per page = a fresh element scrolled to the top; live updates elsewhere no longer reset the scroll */}
        <article className="help-page" key={page?.file}>
          {body}
        </article>
      </div>
      {big && (
        <div className="help-zoom" onClick={() => setBig(null)} title={t('Kapatmak için tıkla')}>
          <img src={big} alt="" />
        </div>
      )}
    </Modal>
  );
}

export const HelpIcon = BookOpen;
