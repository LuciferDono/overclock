// App chrome: drag top bar, left sidebar (project, chats, nav, connection, kill switch),
// the Processes page and the shared process-output view.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown, ChevronsUpDown, Command, FolderGit2, PanelRightClose, PanelRightOpen, Power, Settings, Square,
  SquareTerminal, Users, type LucideIcon,
} from 'lucide-react';
import type { ChatSession, ProcInfo } from '@core/types';
import { act, getState, openChat, setUi, useNow, useProcessOutput, useStore, type View } from '../lib/store';
import { connection } from '../lib/derive';
import { duration, modKey, relTime, stripAnsi } from '../lib/format';
import { fadeFast, spring } from '../lib/motion';
import { Badge, Button, EmptyState, IconButton, Kbd, StatusDot, Tooltip } from '../ui/kit';
import { ConfirmDialog } from '../ui/overlay';

// ---- Top bar ---------------------------------------------------------------------
const TITLES: Record<View, string> = { home: 'Connection', chat: '', agents: 'Agents', processes: 'Processes', projects: 'Projects', settings: 'Settings' };

export function TopBar({ panelShown, onTogglePanel }: { panelShown: boolean; onTogglePanel: () => void }) {
  const view = useStore((s) => s.ui.view);
  const chatId = useStore((s) => s.ui.chatId);
  const sessions = useStore((s) => s.sessions);
  const multi = useStore((s) => s.settings.accounts.length > 1);
  const chat = sessions.find((c) => c.id === chatId);
  return (
    <header className="topbar">
      <div className="brand">
        <BrandMark />
        <span className="brand-name">Overclock</span>
      </div>
      <div className="topbar-row">
        <div className="topbar-title">
          {view === 'chat' && chat ? (
            <>
              <span className="topbar-chat">{chat.label}</span>
              {multi && !chat.label.startsWith(chat.accountLabel) && <span className="acct-chip">{chat.accountLabel}</span>}
              <span className="topbar-sub num">{chat.calls} calls</span>
            </>
          ) : (
            <span className="topbar-chat">{TITLES[view]}</span>
          )}
        </div>
        <div className="topbar-spacer" />
        <button type="button" className="palette-trigger no-drag" onClick={() => setUi({ paletteOpen: true })} aria-label="Open command palette">
          <Command size={13} strokeWidth={2} aria-hidden />
          <span>Commands</span>
          <Kbd>{modKey}</Kbd>
          <Kbd>K</Kbd>
        </button>
        {view === 'chat' && chat && (
          <IconButton icon={panelShown ? PanelRightClose : PanelRightOpen} label={`${panelShown ? 'Hide' : 'Show'} details (${modKey}+\\)`} onClick={onTogglePanel} className="no-drag" />
        )}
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
  const activity = useStore((s) => s.activity);
  const approvals = useStore((s) => s.approvals);
  const tasks = useStore((s) => s.tasks);
  const processes = useStore((s) => s.processes);
  const multi = useStore((s) => s.settings.accounts.length > 1);

  const chats = useMemo(() => [...sessions].sort((a, b) => b.createdAt - a.createdAt), [sessions]);
  const running = useMemo(() => new Set(activity.filter((e) => e.state === 'running' && e.sessionId).map((e) => e.sessionId!)), [activity]);
  const waiting = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of approvals) if (a.state === 'pending' && a.sessionId) m.set(a.sessionId, (m.get(a.sessionId) ?? 0) + 1);
    return m;
  }, [approvals]);
  const counts: Partial<Record<View, number>> = {
    agents: tasks.filter((t) => t.state === 'running').length,
    processes: processes.filter((p) => p.state === 'running').length,
  };

  return (
    <nav className="sidebar" aria-label="Main">
      <ProjectSwitcher />

      <div className="side-sec">
        <div className="side-head">
          <span>Chats</span>
          {chats.length > 0 && <span className="side-head-n num">{chats.length}</span>}
        </div>
        {chats.length === 0 ? (
          <button type="button" className="side-empty" onClick={() => setUi({ view: 'home' })}>
            No chats yet. Add the connector in claude.ai to start one.
          </button>
        ) : (
          <ul className="chat-list" role="list">
            <AnimatePresence initial={false}>
              {chats.map((c) => (
                <motion.li key={c.id} layout="position" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
                  <ChatRow c={c} on={ui.view === 'chat' && ui.chatId === c.id} busy={running.has(c.id)} waiting={waiting.get(c.id) ?? 0} multi={multi} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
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

function ChatRow({ c, on, busy, waiting, multi }: { c: ChatSession; on: boolean; busy: boolean; waiting: number; multi: boolean }) {
  const now = useNow();
  return (
    <button type="button" className="chat-row" data-on={on || undefined} aria-current={on ? 'page' : undefined} onClick={() => openChat(c.id)}>
      {on && <motion.span layoutId="side-hl" className="nav-active" transition={spring} />}
      <span className="chat-dot" data-busy={busy || undefined} data-fresh={now - c.lastSeenAt < 5 * 60_000 || undefined} aria-label={busy ? 'Working' : undefined} />
      <span className="chat-main">
        <span className="chat-label">{c.label}</span>
        {multi && !c.label.startsWith(c.accountLabel) && <span className="acct-chip">{c.accountLabel}</span>}
      </span>
      {waiting > 0 ? (
        <span className="chat-wait num" aria-label={`${waiting} waiting for approval`}>{waiting}</span>
      ) : (
        <span className="chat-time num">{relTime(c.lastSeenAt, now).replace(' ago', '')}</span>
      )}
    </button>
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
  const chats = [...s.sessions].sort((a, b) => b.createdAt - a.createdAt);
  if (!chats.length) return;
  const i = chats.findIndex((c) => c.id === s.ui.chatId);
  const n = chats[(i + dir + chats.length) % chats.length];
  openChat(n.id);
}
