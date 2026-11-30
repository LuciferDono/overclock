// Right panel, scoped to the selected chat: Plan / Agents / Changes / Output.
import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronRight, ClipboardCopy, ExternalLink, FileDiff, ListChecks, SquareTerminal, Users, X } from 'lucide-react';
import type { ActivityEntry, ChatSession, PlanStep, Task } from '@core/types';
import { act, pushToast, setUi, useNow, useStore, type PanelTab } from '../lib/store';
import { duration, relTime, usd } from '../lib/format';
import { listItem, spring, springSnap } from '../lib/motion';
import { Badge, Button, IconButton, MidTruncate, StatusDot } from '../ui/kit';
import { Diff } from '../ui/Diff';
import { RunnerBadge } from './Workers';
import { StatChip } from './Timeline';
import { ProcOutput } from './Shell';

const TABS: { id: PanelTab; label: string; icon: typeof ListChecks }[] = [
  { id: 'plan', label: 'Plan', icon: ListChecks },
  { id: 'agents', label: 'Agents', icon: Users },
  { id: 'changes', label: 'Changes', icon: FileDiff },
  { id: 'output', label: 'Output', icon: SquareTerminal },
];

export function ChatPanel({ chat, onClose }: { chat: ChatSession; onClose: () => void }) {
  const tab = useStore((s) => s.ui.panelTab);
  const plan = useStore((s) => s.plan);
  const allTasks = useStore((s) => s.tasks);
  const activity = useStore((s) => s.activity);
  const allProcs = useStore((s) => s.processes);

  // Label joins only hold for live chats (saved chats from earlier runs reuse labels).
  const myPlan = chat.live && plan && plan.sessionLabel === chat.label ? plan : null;
  const tasks = useMemo(() => (chat.live ? allTasks.filter((t) => t.createdBy === chat.label).sort((a, b) => b.updatedAt - a.updatedAt) : []), [allTasks, chat.label, chat.live]);
  const edits = useMemo(() => activity.filter((e) => e.sessionId === chat.id && e.diff && e.state === 'ok').sort((a, b) => a.startedAt - b.startedAt), [activity, chat.id]);
  const procs = useMemo(() => (chat.live ? allProcs.filter((p) => p.sessionLabel === chat.label).sort((a, b) => b.startedAt - a.startedAt) : []), [allProcs, chat.label, chat.live]);
  const files = useMemo(() => new Set(edits.map((e) => e.summary)).size, [edits]);

  const counts: Record<PanelTab, number | null> = {
    plan: myPlan ? myPlan.steps.filter((s) => s.state !== 'done').length || null : null,
    agents: tasks.length || null,
    changes: files || null,
    output: procs.filter((p) => p.state === 'running').length || procs.length || null,
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.findIndex((t) => t.id === tab);
    const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length];
    setUi({ panelTab: n.id });
    (e.currentTarget.querySelector(`[data-tab="${n.id}"]`) as HTMLElement | null)?.focus();
  };

  return (
    <aside className="panel-r" aria-label={`${chat.label} details`}>
      <div className="tabs" role="tablist" aria-label="Chat details" onKeyDown={onKey}>
        {TABS.map((t) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              data-tab={t.id}
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              className="tab"
              data-on={on || undefined}
              onClick={() => setUi({ panelTab: t.id })}
            >
              {t.label}
              {counts[t.id] !== null && <span className="tab-count num">{counts[t.id]}</span>}
              {on && <motion.span layoutId="tab-ink" className="tab-ink" transition={spring} />}
            </button>
          );
        })}
        <span className="tabs-spacer" />
        <IconButton icon={X} label="Close panel" size="sm" onClick={onClose} />
      </div>
      <div className="panel-r-body" role="tabpanel">
        {/* Enter-only keyed remount: a wait-mode exit can stall while live data re-renders the page. */}
        <motion.div key={tab} className="panel-r-page" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={springSnap}>
            {tab === 'plan' && <PlanTab chat={chat} />}
            {tab === 'agents' && <AgentsTab tasks={tasks} />}
            {tab === 'changes' && <ChangesTab edits={edits} />}
            {tab === 'output' && <OutputTab procs={procs} />}
        </motion.div>
      </div>
    </aside>
  );
}

function Empty({ icon: Icon, text }: { icon: typeof ListChecks; text: string }) {
  return (
    <div className="pr-empty">
      <Icon size={16} strokeWidth={1.75} aria-hidden />
      <span>{text}</span>
    </div>
  );
}

// ---- Plan --------------------------------------------------------------------------
function PlanTab({ chat }: { chat: ChatSession }) {
  const plan = useStore((s) => s.plan);
  const handoff = useStore((s) => s.handoff);
  const now = useNow();
  const mine = chat.live && plan && plan.sessionLabel === chat.label ? plan : null;
  const ho = chat.live && handoff && handoff.sessionLabel === chat.label ? handoff : null;
  const done = mine ? mine.steps.filter((s) => s.state === 'done').length : 0;
  return (
    <div className="pr-plan">
      {!mine ? (
        <Empty icon={ListChecks} text="When Claude sets a plan in this chat, its steps tick off here live." />
      ) : (
        <>
          <div className="pr-goal">{mine.goal}</div>
          <div className="plan-progress" role="progressbar" aria-valuemin={0} aria-valuemax={mine.steps.length} aria-valuenow={done} aria-label="Plan progress">
            <div className="plan-bar"><motion.div className="plan-bar-fill" initial={false} animate={{ scaleX: mine.steps.length ? done / mine.steps.length : 0 }} transition={spring} /></div>
            <span className="num plan-count">{done}/{mine.steps.length}</span>
          </div>
          <ol className="plan-steps">
            <AnimatePresence initial={false}>
              {mine.steps.map((s) => <PlanRow key={s.id} s={s} />)}
            </AnimatePresence>
          </ol>
          <div className="pr-meta">Updated {relTime(mine.updatedAt, now)}</div>
        </>
      )}
      <div className="pr-foot">
        <div className="pr-foot-text">
          <div className="pr-foot-title">Resume in a fresh chat</div>
          <div className="pr-foot-sub">{ho ? `Handoff written ${relTime(ho.createdAt, now)}` : 'Ask Claude to write a handoff when the chat gets long.'}</div>
        </div>
        <Button
          size="sm"
          variant="secondary"
          icon={ClipboardCopy}
          disabled={!ho}
          onClick={() => act((a) => a.copyResumePrompt()).then(() => pushToast({ level: 'success', message: 'Resume prompt copied. Paste it into a new chat.' }))}
        >
          Copy resume prompt
        </Button>
      </div>
    </div>
  );
}

function PlanRow({ s }: { s: PlanStep }) {
  return (
    <motion.li className="plan-step" data-state={s.state} layout="position" {...listItem}>
      <PlanGlyph state={s.state} />
      <div className="plan-step-text">
        <span>{s.text}</span>
        {s.note && <span className="plan-note">{s.note}</span>}
      </div>
    </motion.li>
  );
}

/** Animated status glyph: the check draws itself when a step flips to done. */
export function PlanGlyph({ state }: { state: PlanStep['state'] }) {
  return (
    <span className="plan-glyph" data-state={state} aria-label={state}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <motion.circle cx="9" cy="9" r="7.25" className="pg-ring" initial={false} animate={{ strokeDasharray: state === 'todo' ? '2.6 2.6' : '46 0' }} transition={springSnap} />
        <AnimatePresence initial={false}>
          {state === 'done' && <motion.path key="c" d="M5.6 9.3l2.3 2.3 4.6-4.9" className="pg-check" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.26, ease: [0.2, 0.8, 0.2, 1] }} />}
          {state === 'doing' && <motion.circle key="d" cx="9" cy="9" r="3" className="pg-doing" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={springSnap} />}
          {state === 'blocked' && <motion.path key="b" d="M6.2 11.8l5.6-5.6" className="pg-blocked" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />}
        </AnimatePresence>
      </svg>
    </span>
  );
}

// ---- Agents ------------------------------------------------------------------------
const TONE = { queued: 'neutral', running: 'accent', done: 'ok', failed: 'danger', cancelled: 'neutral' } as const;
function AgentsTab({ tasks }: { tasks: Task[] }) {
  if (!tasks.length) return <Empty icon={Users} text="Tasks this chat delegates show up here with their progress and cost." />;
  return (
    <ul className="pr-tasks">
      <AnimatePresence initial={false}>
        {tasks.map((t) => <AgentRow key={t.id} t={t} />)}
      </AnimatePresence>
    </ul>
  );
}
function AgentRow({ t }: { t: Task }) {
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const last = t.progress[t.progress.length - 1];
  return (
    <motion.li className="pr-task" data-state={t.state} layout {...listItem}>
      <button type="button" className="pr-task-main" onClick={() => setUi({ taskId: t.id })}>
        <span className="pr-task-top">
          <span className="mono pr-task-id">{t.shortId}</span>
          <RunnerBadge runner={t.runner} />
          <Badge tone={TONE[t.state]}>{t.state}</Badge>
          <span className="pr-task-r num">{t.costUsd !== undefined && usd(t.costUsd)}</span>
        </span>
        <span className="pr-task-title">{t.title}</span>
        {(t.error || last) && <span className="pr-task-note" data-err={t.error ? true : undefined}>{t.error ?? last?.note}</span>}
        <span className="pr-task-foot num">{t.claimedBy ?? 'unclaimed'} · {relTime(t.updatedAt, now)}</span>
      </button>
      {t.state === 'queued' && t.runner === 'chat' && (
        <div className="pr-task-start">
          <Button size="sm" variant="secondary" icon={ExternalLink} loading={busy} onClick={async () => { setBusy(true); await act((a) => a.startTaskInChat(t.id)); setBusy(false); }}>
            Start in new chat
          </Button>
          <span className="task-start-hint">Copies a prompt and opens claude.ai. Paste it and send.</span>
        </div>
      )}
    </motion.li>
  );
}

// ---- Changes -----------------------------------------------------------------------
function ChangesTab({ edits }: { edits: ActivityEntry[] }) {
  const groups = useMemo(() => {
    const m = new Map<string, ActivityEntry[]>();
    for (const e of edits) m.set(e.summary, [...(m.get(e.summary) ?? []), e]);
    return [...m.entries()].map(([path, list]) => ({
      path,
      list,
      added: list.reduce((n, e) => n + (e.stat?.added ?? 0), 0),
      removed: list.reduce((n, e) => n + (e.stat?.removed ?? 0), 0),
    }));
  }, [edits]);
  if (!groups.length) return <Empty icon={FileDiff} text="Every file this chat changes is collected here, with its diff." />;
  const added = groups.reduce((n, g) => n + g.added, 0);
  const removed = groups.reduce((n, g) => n + g.removed, 0);
  return (
    <div className="pr-changes">
      <div className="pr-total">
        <span><strong className="num">{groups.length}</strong> file{groups.length === 1 ? '' : 's'} changed · <span className="num">{edits.length}</span> edit{edits.length === 1 ? '' : 's'}</span>
        <StatChip added={added} removed={removed} />
      </div>
      <ul className="pr-files">
        {groups.map((g) => <FileGroup key={g.path} {...g} defaultOpen={groups.length <= 3} />)}
      </ul>
    </div>
  );
}
function FileGroup({ path, list, added, removed, defaultOpen }: { path: string; list: ActivityEntry[]; added: number; removed: number; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <li className="pr-file" data-open={open || undefined}>
      <button type="button" className="pr-file-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <motion.span animate={{ rotate: open ? 90 : 0 }} transition={springSnap} style={{ display: 'grid' }}><ChevronRight size={13} aria-hidden /></motion.span>
        <span className="pr-file-path mono"><MidTruncate text={path} /></span>
        {list.length > 1 && <span className="pr-file-n num">{list.length}×</span>}
        <StatChip added={added} removed={removed} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="pr-file-body" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring}>
            {list.map((e) => (
              <div key={e.id} className="pr-diff">
                {list.length > 1 && <div className="pr-diff-at num">{new Date(e.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>}
                <Diff text={e.diff!} />
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

// ---- Output ------------------------------------------------------------------------
function OutputTab({ procs }: { procs: import('@core/types').ProcInfo[] }) {
  const sel = useStore((s) => s.ui.procId);
  const now = useNow();
  if (!procs.length) return <Empty icon={SquareTerminal} text="Commands this chat starts stream their output here, live." />;
  const current = procs.find((p) => p.id === sel) ?? procs[0];
  return (
    <div className="pr-output">
      <div className="pr-procs" role="listbox" aria-label="Processes">
        {procs.map((p) => (
          <button key={p.id} type="button" role="option" aria-selected={p.id === current.id} className="pr-proc" data-on={p.id === current.id || undefined} onClick={() => setUi({ procId: p.id })}>
            <StatusDot state={p.state === 'running' ? 'on' : p.state === 'killed' || (p.exitCode ?? 0) !== 0 ? 'error' : 'off'} size={7} />
            <span className="mono pr-proc-cmd">{p.command}</span>
            <span className="num pr-proc-t">{duration((p.endedAt ?? now) - p.startedAt)}</span>
          </button>
        ))}
      </div>
      <ProcOutput key={current.id} p={current} />
    </div>
  );
}
