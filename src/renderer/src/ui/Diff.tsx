// Unified diff renderer. Text nodes only: diff content is attacker-influenced.
import { useMemo } from 'react';

type Row =
  | { t: 'file'; text: string }
  | { t: 'hunk'; text: string }
  | { t: 'add' | 'del' | 'ctx'; text: string; a?: number; b?: number }
  | { t: 'meta'; text: string };

export function parseDiff(src: string): { rows: Row[]; added: number; removed: number } {
  const rows: Row[] = [];
  let a = 0;
  let b = 0;
  let added = 0;
  let removed = 0;
  for (const line of src.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) rows.push({ t: 'file', text: line });
    else if (line.startsWith('@@')) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
      if (m) { a = +m[1]; b = +m[2]; }
      rows.push({ t: 'hunk', text: line });
    } else if (line.startsWith('+')) { rows.push({ t: 'add', text: line.slice(1), b: b++ }); added++; }
    else if (line.startsWith('-')) { rows.push({ t: 'del', text: line.slice(1), a: a++ }); removed++; }
    else if (line.startsWith('\\') || /^(diff |index |new file|deleted file)/.test(line)) rows.push({ t: 'meta', text: line });
    else rows.push({ t: 'ctx', text: line.startsWith(' ') ? line.slice(1) : line, a: a++, b: b++ });
  }
  while (rows.length && rows[rows.length - 1].t === 'ctx' && !rows[rows.length - 1].text) rows.pop();
  return { rows, added, removed };
}

export function Diff({ text }: { text: string }) {
  const { rows } = useMemo(() => parseDiff(text), [text]);
  return (
    <div className="diff mono" role="table" aria-label="Proposed changes">
      {rows.map((r, i) =>
        r.t === 'file' || r.t === 'hunk' || r.t === 'meta' ? (
          <div key={i} className={`diff-row diff-${r.t}`} role="row">
            <span className="diff-text" role="cell">{r.text}</span>
          </div>
        ) : (
          <div key={i} className={`diff-row diff-${r.t}`} role="row">
            <span className="diff-ln" role="cell">{r.a ?? ''}</span>
            <span className="diff-ln" role="cell">{r.t === 'del' ? '' : r.b}</span>
            <span className="diff-sign" role="cell" aria-label={r.t === 'add' ? 'added' : r.t === 'del' ? 'removed' : undefined}>
              {r.t === 'add' ? '+' : r.t === 'del' ? '−' : ''}
            </span>
            <span className="diff-text" role="cell">{r.text || ' '}</span>
          </div>
        ),
      )}
    </div>
  );
}
