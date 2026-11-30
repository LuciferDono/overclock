// App chrome: drag top bar, left sidebar (project, chats, nav, connection, kill switch),
// the Processes page and the shared process-output view.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown, ChevronsUpDown, Command, Ellipsis, FolderGit2, Power, Search, Settings, Square,
  SquareTerminal, Users, X, type LucideIcon,
} from 'lucide-react';
import type { ChatMessage, ChatSession, ProcInfo } from '@core/types';
import { act, chatName, getState, openChat, setUi, useNow, useProcessOutput, useStore, type View } from '../lib/store';
import { ChatMenu, RenameInput } from './ChatActions';
import { connection } from '../lib/derive';
import { duration, modKey, relTime, stripAnsi } from '../lib/format';
import { fadeFast, spring } from '../lib/motion';
import { Badge, Button, EmptyState, Kbd, StatusDot, Tooltip } from '../ui/kit';
import { ConfirmDialog } from '../ui/overlay';

// ---- Top bar ---------------------------------------------------------------------
const TITLES: Record<View, string> = { home: 'Connection', chat: '', agents: 'Agents', processes: 'Processes', projects: 'Projects', settings: 'Settings' };

export function TopBar() {
  const view = useStore((s) => s.ui.view);
  const project = useStore((s) => s.settings.projects.find((p) => p.id === s.settings.activeProjectId));
  return (
    <header className="topbar">
      <div className="brand">
        <BrandMark />
        <span className="brand-name">Overclock</span>
      </div>
      <div className="topbar-row">
        <div className="topbar-title">
          <span className="topbar-chat">{view === 'chat' ? project?.name ?? '' : TITLES[view]}</span>
          {view === 'chat' && project && <span className="topbar-sub mono">{project.root}</span>}
        </div>
        <div className="topbar-spacer" />
        <button type="button" className="palette-trigger no-drag" onClick={() => setUi({ paletteOpen: true })} aria-label="Open command palette">
          <Command size={13} strokeWidth={2} aria-hidden />
          <span>Commands</span>
          <Kbd>{modKey}</Kbd>
          <Kbd>K</Kbd>
        </button>
      </div>
      <div className="titlebar-controls-space" aria-hidden />
    </header>
  );
}

export function BrandMark({ size = 20 }: { size?: number }) {
  // A dial pushed past its redline.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="brand-mark" aria-hidden>
      <rect x="1" y="1" width="22" height="22" rx="7" className="brand-mark-bg" />
      <path d="M6.6 15.8a6 6 0 1 1 10.8 0" fill="none" className="brand-mark-arc" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 12.6 16.6 8" fill="none" className="brand-mark-needle" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="12.6" r="1.6" className="brand-mark-hub" />
    </svg>
  );
}

// ---- Sidebar -------------------------------------------------------------------------
const NAV: { view: View; label: string; icon: LucideIcon }[] = [
  { view: 'agents', label: 'Agents', icon: Users },
  { view: 'processes', label: 'Processes', icon: SquareTerminal },
  { view: 'projects', label: 'Projects', icon: FolderGit2 },
  { view: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar() {
  const ui = useStore((s) => s.ui);
  const sessions = useStore((s) => s.sessions);
  const messages = useStore((s) => s.messages);
  const activity = useStore((s) => s.activity);
  const approvals = useStore((s) => s.approvals);
  const tasks = useStore((s) => s.tasks);
  const processes = useStore((s) => s.processes);
  const multi = useStore((s) => s.settings.accounts.length > 1);
  const now = useNow();
  const q = ui.chatSearch.trim().toLowerCase();

  const running = useMemo(() => new Set(activity.filter((e) => e.state === 'running' && e.sessionId).map((e) => e.sessionId!)), [activity]);
  const waiting = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of approvals) if (a.state === 'pending' && a.sessionId) m.set(a.sessionId, (m.get(a.sessionId) ?? 0) + 1);
    return m;
  }, [approvals]);
  const lastMsg = useMemo(() => {
    const m = new Map<string, ChatMessage>();
    for (const x of messages) if (!m.has(x.sessionId) || m.get(x.sessionId)!.at < x.at) m.set(x.sessionId, x);
    return m;
  }, [messages]);
  const groups = useMemo(() => {
    const hit = (c: ChatSession) => {
      if (!q) return true;
      if (chatName(c).toLowerCase().includes(q) || c.label.toLowerCase().includes(q)) return true;
      return messages.some((m) => m.sessionId === c.id && m.text.toLowerCase().includes(q));
    };
    const list = sessions.filter(hit);
    const liveChats = list.filter((c) => c.live).sort((a, b) => b.createdAt - a.createdAt);
    const saved = list.filter((c) => !c.live).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    const today = day.getTime();
    const yesterday = today - 86_400_000;
    return {
      live: liveChats,
      earlier: [
        { label: 'Today', items: saved.filter((c) => c.lastSeenAt >= today) },
        { label: 'Yesterday', items: saved.filter((c) => c.lastSeenAt >= yesterday && c.lastSeenAt < today) },
        { label: 'Older', items: saved.filter((c) => c.lastSeenAt < yesterday) },
      ].filter((g) => g.items.length),
      total: list.length,
    };
  }, [sessions, messages, q, Math.floor(now / 60_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts: Partial<Record<View, number>> = {
    agents: tasks.filter((t) => t.state === 'running').length,
    processes: processes.filter((p) => p.state === 'running').length,
  };
  const row = (c: ChatSession) => (
    <motion.li key={c.id} layout="position" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
      <ChatRow c={c} on={ui.view === 'chat' && ui.chatId === c.id} busy={running.has(c.id)} waiting={waiting.get(c.id) ?? 0} multi={multi} last={lastMsg.get(c.id)} />
    </motion.li>
  );

  return (
    <nav className="sidebar" aria-label="Main">
      <ProjectSwitcher />

      <div className="side-sec">
        <div className="side-head">
          <span>Chats</span>
          <span className="side-head-r">
            {sessions.length > 0 && <span className="side-head-n num">{sessions.length}</span>}
          </span>
        </div>
        {sessions.length > 0 && <ChatSearch />}
        {sessions.length === 0 ? (
          <button type="button" className="side-empty" onClick={() => setUi({ view: 'home' })}>
            No chats yet. Add the connector in claude.ai to start one.
          </button>
        ) : groups.total === 0 ? (
          <div className="side-none">No chats match “{ui.chatSearch.trim()}”.</div>
        ) : (
          <div className="chat-scroll">
            <ul className="chat-list" role="list">
              <AnimatePresence initial={false}>{groups.live.map(row)}</AnimatePresence>
            </ul>
            {groups.earlier.length > 0 && (
              <div className="side-earlier">
                <div className="side-sub">Earlier</div>
                {groups.earlier.map((g) => (
                  <div key={g.label}>
                    <div className="side-sub2">{g.label}</div>
                    <ul className="chat-list" role="list">
                      <AnimatePresence initial={false}>{g.items.map(row)}</AnimatePresence>
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <ul className="nav">
        {NAV.map(({ view, label, icon: Icon }) => {
          const on = ui.view === view;
          const n = counts[view] ?? 0;
          return (
            <li key={view}>
              <button type="button" className="nav-item" data-on={on || undefined} aria-current={on ? 'page' : undefined} onClick={() => setUi({ view })}>
                {on && <motion.span layoutId="side-hl" className="nav-active" transition={spring} />}
                <Icon size={16} strokeWidth={on ? 2.25 : 1.9} className="nav-icon" aria-hidden />
                <span className="nav-label">{label}</span>
                <AnimatePresence>
                  {n > 0 && (
                    <motion.span key="n" className="nav-count num" data-tone="accent" aria-label={`${n} running`} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={spring}>
                      {n}
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="side-foot">
        <ConnectionPill />
        <KillSwitch block />
      </div>
    </nav>
  );
}

function ChatSearch() {
  const v = useStore((s) => s.ui.chatSearch);
  return (
    <div className="chat-search">
      <Search size={13} className="chat-search-icon" aria-hidden />
      <input
        id="chat-search"
        className="chat-search-input"
        placeholder="Search chats"
        value={v}
        aria-label="Search chats by title or message"
        onChange={(e) => setUi({ chatSearch: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setUi({ chatSearch: '' });
            e.currentTarget.blur();
          }
        }}
      />
      {v ? (
        <button type="button" className="chat-search-x" aria-label="Clear search" onClick={() => setUi({ chatSearch: '' })}><X size={12} /></button>
      ) : (
        <span className="chat-search-kbd"><Kbd>{modKey}</Kbd><Kbd>F</Kbd></span>
      )}
    </div>
  );
}

function ChatRow({ c, on, busy, waiting, multi, last }: { c: ChatSession; on: boolean; busy: boolean; waiting: number; multi: boolean; last?: ChatMessage }) {
  const now = useNow();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const preview = last ? `${last.role === 'user' ? 'You: ' : ''}${last.text.split('\n').find((l) => l.trim())?.replace(/^[#>*\-\s`]+/, '') ?? ''}` : c.live ? 'No messages yet' : `${c.calls} tool calls`;
  return (
    <div className="chat-row-wrap" data-on={on || undefined} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
      <button type="button" className="chat-row" data-on={on || undefined} data-live={c.live || undefined} aria-current={on ? 'page' : undefined} onClick={() => openChat(c.id)}>
        {on && <motion.span layoutId="side-hl" className="nav-active" transition={spring} />}
        <span className="chat-dot" data-busy={busy || undefined} data-fresh={(c.live && now - c.lastSeenAt < 5 * 60_000) || undefined} data-saved={!c.live || undefined} aria-label={busy ? 'Working' : c.live ? 'Live' : 'Saved'} />
        <span className="chat-main">
          <span className="chat-line1">
            {renaming ? (
              <RenameInput chat={c} onDone={() => setRenaming(false)} className="chat-rename" />
            ) : (
              <span className="chat-label">{chatName(c)}</span>
            )}
          </span>
          <span className="chat-preview">
            {multi && !c.label.startsWith(c.accountLabel) && <span className="chat-acct">{c.accountLabel} · </span>}
            {preview}
          </span>
        </span>
        <span className="chat-side">
          {waiting > 0 ? (
            <span className="chat-wait num" aria-label={`${waiting} waiting for approval`}>{waiting}</span>
          ) : (
            <span className="chat-time num">{c.live ? relTime(c.lastSeenAt, now).replace(' ago', '') : new Date(c.lastSeenAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          )}
        </span>
      </button>
      <button
        type="button"
        className="chat-kebab"
        aria-label={`Actions for ${chatName(c)}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.left, y: r.bottom + 4 });
        }}
      >
        <Ellipsis size={14} />
      </button>
      <ChatMenu chat={c} at={menu} onClose={() => setMenu(null)} onRename={() => setRenaming(true)} />
    </div>
  );
}

function ProjectSwitcher() {
  const settings = useStore((s) => s.settings);
  const active = settings.projects.find((p) => p.id === settings.activeProjectId);
  if (!settings.projects.length) {
    return (
      <button type="button" className="proj-switch proj-switch-empty" onClick={() => setUi({ view: 'projects' })}>
        <FolderGit2 size={15} aria-hidden /> Add a project
      </button>
    );
  }
  return (
    <label className="proj-switch">
      <span className="sr-only">Active project</span>
      <span className="proj-switch-icon" aria-hidden><FolderGit2 size={14} /></span>
      <span className="proj-switch-text">
        <span className="proj-switch-name">{active?.name ?? 'No active project'}</span>
        <span className="proj-switch-sub">{active ? (active.kind === 'ssh' ? `SSH · ${active.ssh?.host}` : 'Local') : 'Choose one'}</span>
      </span>
      <ChevronsUpDown size={14} className="proj-switch-chev" aria-hidden />
      <select value={active?.id ?? ''} onChange={(e) => act((a) => a.setActiveProject(e.target.value))} className="proj-switch-select">
        {!active && <option value="">No active project</option>}
        {settings.projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.kind === 'ssh' ? ' (SSH)' : ''}</option>)}
      </select>
    </label>
  );
}

function ConnectionPill() {
  const status = useStore((s) => s.status);
  const view = useStore((s) => s.ui.view);
  const now = useNow();
  const c = connection(status, now);
  return (
    <Tooltip label={c.detail} side="top">
      <button type="button" className="conn-pill" data-tone={c.tone} data-on={view === 'home' || undefined} onClick={() => setUi({ view: 'home' })} aria-label={`${c.title}. ${c.detail} Open connection.`}>
        <StatusDot state={c.dot} />
        <span className="conn-pill-text">
          <span className="conn-pill-title">{c.title}</span>
          <span className="conn-pill-sub">{status.tunnel.state === 'on' ? `${status.tunnel.mode} tunnel` : c.tone === 'danger' ? 'Open for details' : 'Open connection'}</span>
        </span>
      </button>
    </Tooltip>
  );
}

// ---- Kill switch: press and hold (pointer or Space/Enter) ---------------------------
const HOLD_MS = 900;
export function KillSwitch({ block }: { block?: boolean }) {
  const killed = useStore((s) => s.status.killed);
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const started = useRef(0);
  const hintTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const start = () => {
    if (killed || holding) return;
    started.current = Date.now();
    setHolding(true);
    setHint(false);
    timer.current = setTimeout(async () => {
      setHolding(false);
      await act((a) => a.killSwitch());
    }, HOLD_MS);
  };
  const cancel = () => {
    if (!holding) return;
    clearTimeout(timer.current);
    setHolding(false);
    if (Date.now() - started.current < HOLD_MS) {
      setHint(true);
      clearTimeout(hintTimer.current);
      hintTimer.current = setTimeout(() => setHint(false), 1800);
    }
  };
  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(hintTimer.current); }, []);

  return (
    <div className="kill-wrap no-drag" data-block={block || undefined}>
      <button
        type="button"
        className="kill"
        data-holding={holding || undefined}
        disabled={killed}
        aria-label="Kill switch. Press and hold to stop the tunnel, server and every process."
        onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); start(); } }}
        onPointerUp={cancel}
        onPointerCancel={cancel}
        onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); } }}
        onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') cancel(); }}
        onBlur={cancel}
        style={{ '--hold': `${HOLD_MS}ms` } as React.CSSProperties}
      >
        <span className="kill-fill" aria-hidden />
        <span className="kill-label">
          <Power size={14} strokeWidth={2.5} aria-hidden />
          {killed ? 'Stopped' : holding ? 'Keep holding…' : block ? 'Hold to stop everything' : 'Kill switch'}
        </span>
      </button>
      <AnimatePresence>
        {hint && (
          <motion.span className="kill-hint" role="status" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={fadeFast}>
            Hold for a second to stop everything
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

export function KillConfirm() {
  const open = useStore((s) => s.ui.killConfirmOpen);
  return (
    <ConfirmDialog
      open={open}
      onClose={() => setUi({ killConfirmOpen: false })}
      title="Stop everything?"
      body="This stops the tunnel, the local server and every running process, and denies all pending approvals. claude.ai loses access until you start the connection again."
      confirmLabel="Stop everything"
      onConfirm={() => act((a) => a.killSwitch())}
    />
  );
}

// ---- Processes page ------------------------------------------------------------------
export function ProcessesView() {
  const processes = useStore((s) => s.processes);
  const sel = useStore((s) => s.ui.procId);
  const sorted = useMemo(
    () => [...processes].sort((a, b) => (a.state === 'running' ? 0 : 1) - (b.state === 'running' ? 0 : 1) || b.startedAt - a.startedAt),
    [processes],
  );
  const current = sorted.find((p) => p.id === sel) ?? sorted[0] ?? null;
  return (
    <div className="page page-fill">
      <header className="page-head">
        <div>
          <h1 className="page-title">Processes</h1>
          <p className="page-sub">Commands Claude runs, from every chat. Background ones keep streaming here until they exit or you stop them.</p>
        </div>
      </header>
      {sorted.length === 0 ? (
        <div className="card"><EmptyState icon={SquareTerminal} title="No processes yet" body="Dev servers, test runs and builds Claude starts appear here with live output." /></div>
      ) : (
        <div className="procs card">
          <ul className="proc-list" role="listbox" aria-label="Processes">
            {sorted.map((p) => <li key={p.id}><ProcRow p={p} on={p.id === current?.id} /></li>)}
          </ul>
          {current && <ProcOutput key={current.id} p={current} />}
        </div>
      )}
    </div>
  );
}

function ProcRow({ p, on }: { p: ProcInfo; on: boolean }) {
  const now = useNow();
  return (
    <button type="button" role="option" aria-selected={on} className="proc-row" data-on={on || undefined} onClick={() => setUi({ procId: p.id })}>
      <StatusDot state={p.state === 'running' ? 'on' : p.state === 'killed' || (p.exitCode ?? 0) !== 0 ? 'error' : 'off'} size={7} />
      <span className="proc-cmd mono">{p.command}</span>
      <span className="proc-meta">
        {p.sessionLabel} · <span className="num">{duration((p.endedAt ?? now) - p.startedAt)}</span>
        {p.background && ' · background'}
        {p.state !== 'running' && <> · {p.state === 'killed' ? 'stopped' : `exit ${p.exitCode ?? '?'}`}</>}
      </span>
    </button>
  );
}

export function ProcOutput({ p }: { p: ProcInfo }) {
  const raw = useProcessOutput(p.id);
  const text = useMemo(() => stripAnsi(raw), [raw]);
  const box = useRef<HTMLPreElement>(null);
  const [follow, setFollow] = useState(true);
  const [stopping, setStopping] = useState(false);
  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text, follow]);
  const onScroll = () => {
    const el = box.current;
    if (el) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };
  return (
    <div className="proc-out">
      <div className="proc-out-head">
        <div className="proc-out-title">
          <span className="mono proc-out-cmd" title={p.command}>{p.command}</span>
          <span className="proc-out-cwd mono" title={p.cwd}>{p.cwd}</span>
        </div>
        {p.state === 'running' ? (
          <Button size="sm" variant="danger-soft" icon={Square} loading={stopping} onClick={async () => { setStopping(true); await act((a) => a.stopProcess(p.id)); setStopping(false); }}>
            Stop
          </Button>
        ) : (
          <Badge tone={p.state === 'killed' || (p.exitCode ?? 0) !== 0 ? 'danger' : 'neutral'}>{p.state === 'killed' ? 'Stopped' : `Exited ${p.exitCode ?? ''}`}</Badge>
        )}
      </div>
      <pre ref={box} className="proc-pre mono" onScroll={onScroll} tabIndex={0} aria-label={`Output of ${p.command}`}>
        {text || <span className="proc-wait">Waiting for output…</span>}
      </pre>
      <AnimatePresence>
        {!follow && (
          <motion.div className="proc-follow" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={spring}>
            <Button size="sm" variant="secondary" icon={ArrowDown} onClick={() => setFollow(true)}>Jump to latest</Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** J/K chat switching helper for the global key handler. */
export function stepChat(dir: 1 | -1) {
  const s = getState();
  // Same order as the sidebar: live chats first (newest), then saved (most recent).
  const chats = [...s.sessions].sort((a, b) => Number(b.live) - Number(a.live) || (a.live ? b.createdAt - a.createdAt : b.lastSeenAt - a.lastSeenAt));
  if (!chats.length) return;
  const i = chats.findIndex((c) => c.id === s.ui.chatId);
  const n = chats[(i + dir + chats.length) % chats.length];
  openChat(n.id);
}
