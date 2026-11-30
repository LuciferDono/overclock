// Safe Markdown: marked only tokenizes; we render tokens to React elements ourselves.
// No HTML string is ever injected, so there is nothing to sanitize: raw HTML in the source is
// shown as text, links go through openExternal (http/https only), images render as links.
import { memo, useMemo, type ReactNode } from 'react';
import { Lexer, type Token, type Tokens } from 'marked';
import { ExternalLink } from 'lucide-react';
import { act } from '../lib/store';
import { CopyButton } from './kit';

// A Lexer instance accumulates tokens across calls, so every parse gets a fresh one.
const LEX_OPTS = { gfm: true, breaks: false };

function safeHref(href: string): string | null {
  try {
    const u = new URL(href);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  const url = safeHref(href);
  if (!url) return <span className="md-badlink" title="Link not opened: only http and https are allowed">{children}</span>;
  return (
    <a
      href={url}
      className="md-link"
      title={url}
      onClick={(e) => {
        e.preventDefault();
        void act((a) => a.openExternal(url));
      }}
    >
      {children}
    </a>
  );
}

function inline(tokens: Token[] | undefined, k = ''): ReactNode[] {
  if (!tokens) return [];
  return tokens.map((t, i) => {
    const key = `${k}${i}`;
    switch (t.type) {
      case 'text': {
        const tt = t as Tokens.Text;
        return tt.tokens ? <span key={key}>{inline(tt.tokens, key + '.')}</span> : tt.text;
      }
      case 'escape': return (t as Tokens.Escape).text;
      case 'strong': return <strong key={key}>{inline((t as Tokens.Strong).tokens, key + '.')}</strong>;
      case 'em': return <em key={key}>{inline((t as Tokens.Em).tokens, key + '.')}</em>;
      case 'del': return <del key={key}>{inline((t as Tokens.Del).tokens, key + '.')}</del>;
      case 'codespan': return <code key={key} className="md-code">{(t as Tokens.Codespan).text}</code>;
      case 'br': return <br key={key} />;
      case 'link': {
        const l = t as Tokens.Link;
        return <Link key={key} href={l.href}>{inline(l.tokens, key + '.')}</Link>;
      }
      case 'image': {
        const im = t as Tokens.Image;
        return <Link key={key} href={im.href}><ExternalLink size={12} aria-hidden /> {im.text || 'image'}</Link>;
      }
      default: return t.raw; // html and anything unknown: literal text
    }
  });
}

function block(tokens: Token[], k = ''): ReactNode[] {
  return tokens.map((t, i) => {
    const key = `${k}${i}`;
    switch (t.type) {
      case 'space': return null;
      case 'paragraph': return <p key={key}>{inline((t as Tokens.Paragraph).tokens, key + '.')}</p>;
      case 'heading': {
        const h = t as Tokens.Heading;
        const Tag = (`h${Math.min(6, Math.max(3, h.depth + 2))}`) as 'h3';
        return <Tag key={key} className="md-h">{inline(h.tokens, key + '.')}</Tag>;
      }
      case 'code': {
        const c = t as Tokens.Code;
        return (
          <div key={key} className="md-pre">
            <div className="md-pre-head">
              <span className="md-lang mono">{c.lang || 'text'}</span>
              <CopyButton text={c.text} label="Copy code" toast="Code copied" />
            </div>
            <pre className="mono"><code>{c.text}</code></pre>
          </div>
        );
      }
      case 'blockquote': return <blockquote key={key}>{block((t as Tokens.Blockquote).tokens, key + '.')}</blockquote>;
      case 'list': {
        const l = t as Tokens.List;
        const items = l.items.map((it, j) => (
          <li key={j} data-task={it.task || undefined}>
            {it.task && <input type="checkbox" checked={!!it.checked} readOnly tabIndex={-1} aria-label={it.checked ? 'done' : 'not done'} />}
            {it.loose ? block(it.tokens, `${key}.${j}.`) : tight(it.tokens, `${key}.${j}.`)}
          </li>
        ));
        return l.ordered ? <ol key={key} start={l.start === '' ? undefined : l.start}>{items}</ol> : <ul key={key}>{items}</ul>;
      }
      case 'table': {
        const tb = t as Tokens.Table;
        return (
          <div key={key} className="md-table-wrap">
            <table className="md-table">
              <thead><tr>{tb.header.map((c, j) => <th key={j} style={{ textAlign: c.align ?? undefined }}>{inline(c.tokens)}</th>)}</tr></thead>
              <tbody>{tb.rows.map((r, j) => <tr key={j}>{r.map((c, n) => <td key={n} style={{ textAlign: c.align ?? undefined }}>{inline(c.tokens)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
      }
      case 'hr': return <hr key={key} />;
      case 'html': return <p key={key} className="md-raw">{t.raw}</p>;
      default: return 'tokens' in t && t.tokens ? <p key={key}>{inline(t.tokens, key + '.')}</p> : <p key={key}>{t.raw}</p>;
    }
  });
}

/** Tight list items: text runs render inline, nested lists and code render as blocks. */
function tight(tokens: Token[], k: string): ReactNode[] {
  return tokens.map((t, i) =>
    (t.type === 'text' || t.type === 'paragraph') && t.tokens ? <span key={k + i}>{inline(t.tokens, `${k}${i}.`)}</span> : block([t], `${k}${i}.`),
  );
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const nodes = useMemo(() => {
    const toks = Lexer.lex(text, LEX_OPTS);
    return block(toks);
  }, [text]);
  return <div className="md">{nodes}</div>;
});
