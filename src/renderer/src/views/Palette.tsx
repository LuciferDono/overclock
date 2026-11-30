import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ClipboardCopy, CornerDownLeft, FolderGit2, MessageSquare, PanelRight, Play, Plug, Plus, Power, Search, Settings,
  ShieldCheck, Square, SquareTerminal, SunMoon, Users, type LucideIcon,
} from 'lucide-react';
import { act, getState, openChat, pushToast, setUi, useStore, type View } from '../lib/store';
import { isUp } from '../lib/derive';
import { springSnap } from '../lib/motion';
import { Kbd } from '../ui/kit';
import { Dialog } from '../ui/overlay';
import { modKey } from '../lib/format';

interface Cmd { id: string; label: string; group: string; icon: LucideIcon; hint?: string; danger?: boolean; run: () => void }

export function CommandPalette() {
  const open = useStore((s) => s.ui.paletteOpen);
  const close = () => setUi({ paletteOpen: false });
  return (
    <Dialog open={open} onClose={close} variant="palette" size="md" className="palette" labelledBy="palette-input">
      <PaletteBody close={close} />
    </Dialog>
  );
}

function PaletteBody({ close }: { close: () => void }) {
  const status = useStore((s) => s.status);
  const theme = useStore((s) => s.settings.appearance.theme);
  const processes = useStore((s) => s.processes);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const sessions = useStore((s) => s.sessions);
  const cmds = useMemo<Cmd[]>(() => {
    const go = (view: View, label: string, icon: LucideIcon, n?: number): Cmd => ({ id: `go-${view}`, group: 'Go to', label, icon, hint: n ? `${modKey} ${n}` : undefined, run: () => setUi({ view }) });
    const up = isUp(status);
    const chats = [...sessions].sort((a, b) => b.createdAt - a.createdAt);
    const out: Cmd[] = [
      ...chats.slice(0, 8).map((c): Cmd => ({ id: `chat-${c.id}`, group: 'Chats', label: c.label, icon: MessageSquare, run: () => openChat(c.id) })),
      go('home', 'Connection', Plug),
      go('agents', 'Agents', Users, 2),
      go('processes', 'Processes', SquareTerminal, 3),
      go('projects', 'Projects', FolderGit2, 4),
      go('settings', 'Settings', Settings, 5),
      up
        ? { id: 'stop', group: 'Connection', label: 'Stop connection', icon: Square, run: () => act((a) => a.stopServices()) }
        : { id: 'start', group: 'Connection', label: 'Start connection', icon: Play, run: () => act((a) => a.startServices()) },
    ];
    const urls = status.connectors.filter((c) => c.url);
    for (const c of urls) {
      const url = c.url!;
      out.push({ id: `copy-${c.accountId}`, group: 'Connection', label: urls.length > 1 ? `Copy connector URL: ${c.label}` : 'Copy connector URL', icon: ClipboardCopy, run: () => act((a) => a.copyText(url)).then(() => pushToast({ level: 'success', message: 'Connector URL copied' })) });
    }
    for (const c of chats.filter((c) => c.autoApprove)) {
      out.push({ id: `ask-${c.id}`, group: 'Approvals', label: `Ask again in ${c.label} (turn off auto-approve)`, icon: ShieldCheck, run: () => act((a) => a.setSessionAutoApprove(c.id, false)) });
    }
    out.push(
      { id: 'new-task', group: 'Agents', label: 'New task…', icon: Plus, run: () => setUi({ view: 'agents', newTaskOpen: true }) },
      { id: 'panel', group: 'View', label: 'Toggle chat details panel', icon: PanelRight, hint: `${modKey} \\`, run: () => setUi({ panelOpen: !getState().ui.panelOpen, panelPeek: !getState().ui.panelPeek }) },
      { id: 'theme', group: 'View', label: `Theme: switch to ${theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark'}`, icon: SunMoon, run: () => act((a) => a.updateSettings({ appearance: { theme: theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark' } })) },
    );
    for (const p of processes.filter((p) => p.state === 'running')) {
      out.push({ id: `stop-${p.id}`, group: 'Processes', label: `Stop ${p.command}`, icon: Square, run: () => act((a) => a.stopProcess(p.id)) });
    }
    if (!status.killed) out.push({ id: 'kill', group: 'Danger', label: 'Kill switch…', icon: Power, danger: true, run: () => setUi({ killConfirmOpen: true }) });
    return out;
  }, [status, theme, processes, sessions]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return cmds;
    return cmds
      .map((c) => ({ c, score: fuzzy(`${c.group} ${c.label}`.toLowerCase(), t) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.c);
  }, [cmds, q]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    list.current?.querySelector('[data-sel]')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const run = (c: Cmd | undefined) => {
    if (!c) return;
    close();
    c.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(shown.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[sel]); }
  };

  let lastGroup = '';
  return (
    <div className="pal">
      <div className="pal-search">
        <Search size={16} strokeWidth={2} aria-hidden />
        <input
          id="palette-input"
          data-autofocus
          className="pal-input"
          placeholder="Type a command or search…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={shown[sel] ? `pal-${shown[sel].id}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <Kbd>Esc</Kbd>
      </div>
      <div className="pal-list" id="palette-list" role="listbox" ref={list}>
        {shown.length === 0 && <div className="pal-empty">No command matches “{q}”.</div>}
        {shown.map((c, i) => {
          const head = c.group !== lastGroup && !q ? (lastGroup = c.group) : null;
          return (
            <div key={c.id}>
              {head && <div className="pal-group">{head}</div>}
              <div
                id={`pal-${c.id}`}
                role="option"
                aria-selected={i === sel}
                data-sel={i === sel || undefined}
                data-danger={c.danger || undefined}
                className="pal-item"
                onMouseMove={() => i !== sel && setSel(i)}
                onClick={() => run(c)}
              >
                {i === sel && <motion.span layoutId="pal-hl" className="pal-hl" transition={springSnap} />}
                <c.icon size={16} strokeWidth={2} className="pal-icon" aria-hidden />
                <span className="pal-label">{c.label}</span>
                {c.hint && <span className="pal-hint">{c.hint}</span>}
                {i === sel && <CornerDownLeft size={14} className="pal-enter" aria-hidden />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Subsequence match; rewards contiguous runs and word starts. 0 = no match. */
function fuzzy(text: string, q: string): number {
  if (text.includes(q)) return 100 + (text.startsWith(q) ? 20 : 0) - text.indexOf(q);
  let score = 0;
  let ti = 0;
  let run = 0;
  for (const ch of q) {
    const i = text.indexOf(ch, ti);
    if (i === -1) return 0;
    run = i === ti ? run + 1 : 0;
    score += 1 + run * 2 + (i === 0 || text[i - 1] === ' ' ? 3 : 0);
    ti = i + 1;
  }
  return score;
}
