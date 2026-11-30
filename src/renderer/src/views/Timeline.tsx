// The selected chat's live timeline: tool-call rows grouped into turns, event cards for plan /
// notify / steps / delegation, and permission prompts inline in the row that is waiting.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown, Ban, Bell, Check, ChevronRight, CircleAlert, CloudCheck, ExternalLink, Hand, History, ListChecks,
  MessageSquareDashed, ShieldCheck, ShieldExclamationPoint, Split, Unplug, X,
} from 'lucide-react';
import type { ActivityEntry, Approval, ChatMessage, ChatSession, Task, UserStep } from '@core/types';
import { act, chatName, decidedAt, pushToast, setUi, useNow, useStore } from '../lib/store';
import { clock, cx, duration, relTime } from '../lib/format';
import { ease, fadeFast, listItem, spring, springSnap } from '../lib/motion';
import { eventKind, isCommandTool, isPathTool, toolIcon, type EventKind } from '../lib/tools';
import { Badge, Button, CopyButton, IconButton, Input, MidTruncate, Spinner } from '../ui/kit';
import { ChatHeader, Message } from './Conversation';
import { Diff } from '../ui/Diff';
import { ApprovalDetail, Countdown, DecisionButtons, KIND, useDecision } from './Approval';
import { RunnerBadge } from './Workers';

const TURN_GAP_MS = 20_000;
const WORKING_TAIL_MS = 3_000;
/** After a user message, keep "working" up this long past the last call while no reply exists. */
const REPLY_WAIT_MS = 20_000;
const HINT_AFTER_MS = 60_000;

type Item =
  | { k: 'row'; e: ActivityEntry }
  | { k: 'event'; e: ActivityEntry; kind: EventKind; step?: UserStep; task?: Task }
  | { k: 'step'; s: UserStep; at: number }
  | { k: 'msg'; m: ChatMessage };

interface Turn { items: Item[]; start: number; end: number; running: boolean; calls: number; edits: number; asked: boolean; replied: boolean; exact: boolean }

const itemTime = (i: Item) => (i.k === 'step' ? i.at : i.k === 'msg' ? i.m.at : i.e.startedAt);
const itemEnd = (i: Item) => (i.k === 'step' ? i.at : i.k === 'msg' ? i.m.at : i.e.endedAt ?? Date.now());
const itemKey = (i: Item) => (i.k === 'step' ? i.s.id : i.k === 'msg' ? i.m.id : i.e.id);

/** Pair a call with the record it created (closest createdAt to the call, within 15s). */
function closest<T extends { createdAt: number }>(list: T[], at: number, used: Set<T>): T | undefined {
  let best: T | undefined;
  for (const x of list) {
    if (used.has(x) || Math.abs(x.createdAt - at) > 15_000) continue;
    if (!best || Math.abs(x.createdAt - at) < Math.abs(best.createdAt - at)) best = x;
  }
  if (best) used.add(best);
  return best;
}

function buildTurns(entries: ActivityEntry[], steps: UserStep[], tasks: Task[], messages: ChatMessage[]): Turn[] {
  const usedSteps = new Set<UserStep>();
  const usedTasks = new Set<Task>();
  const items: Item[] = entries.map((e) => {
    const kind = eventKind(e.tool);
    if (!kind) return { k: 'row', e };
    if (kind === 'step') return { k: 'event', e, kind, step: closest(steps, e.startedAt, usedSteps) };
    if (kind === 'delegate') {
      const short = /^(T\d+)\b/.exec(e.summary)?.[1];
      const t = tasks.find((x) => x.shortId === short && !usedTasks.has(x)) ?? closest(tasks, e.startedAt, usedTasks);
      if (t) usedTasks.add(t);
      return { k: 'event', e, kind, task: t };
    }
    return { k: 'event', e, kind };
  });
  for (const s of steps) if (!usedSteps.has(s)) items.push({ k: 'step', s, at: s.createdAt });
  for (const m of messages) items.push({ k: 'msg', m });
  // Stable order: on equal times a user message leads and an assistant reply trails.
  const rank = (i: Item) => (i.k === 'msg' ? (i.m.role === 'user' ? 0 : 2) : 1);
  items.sort((a, b) => itemTime(a) - itemTime(b) || rank(a) - rank(b));

  const turns: Turn[] = [];
  let cur: Turn | null = null;
  for (const it of items) {
    const t = itemTime(it);
    const isUser = it.k === 'msg' && it.m.role === 'user';
    // A user message always opens a turn. Without one, a long gap does (transcript off or older
    // chats), unless the turn began with a question that is still waiting for its reply.
    const gapSplit = !!cur && t - cur.end > TURN_GAP_MS && (!cur.asked || cur.replied);
    if (!cur || isUser || gapSplit) {
      cur = { items: [], start: t, end: t, running: false, calls: 0, edits: 0, asked: false, replied: false, exact: false };
      turns.push(cur);
    }
    cur.items.push(it);
    cur.end = Math.max(cur.end, itemEnd(it));
    if (it.k === 'msg') {
      if (it.m.role === 'user') cur.asked = true;
      else cur.replied = true;
      if (it.m.kind === 'exact') cur.exact = true;
    } else if (it.k !== 'step') {
      cur.calls++;
      if (it.e.state === 'running') cur.running = true;
      if (it.e.stat || ((it.e.tool === 'edit_file' || it.e.tool === 'write_file') && it.e.state === 'ok')) cur.edits++;
    }
  }
  return turns;
}

const dismissedHints = new Set<string>();

export function Timeline({ chat }: { chat: ChatSession }) {
  const activity = useStore((s) => s.activity);
  const allMessages = useStore((s) => s.messages);
  const allSteps = useStore((s) => s.steps);
  const allTasks = useStore((s) => s.tasks);
  const approvals = useStore((s) => s.approvals);
  const transcript = useStore((s) => s.settings.transcript);
  const now = useNow();

  // record_turn is how messages arrive; it is never shown as a tool.
  const entries = useMemo(() => activity.filter((e) => e.sessionId === chat.id && e.tool !== 'record_turn').sort((a, b) => a.startedAt - b.startedAt), [activity, chat.id]);
  const messages = useMemo(() => allMessages.filter((m) => m.sessionId === chat.id), [allMessages, chat.id]);
  // Steps and tasks are joined by label, and saved chats from earlier runs reuse labels: live only.
  const steps = useMemo(() => (chat.live ? allSteps.filter((s) => s.sessionLabel === chat.label) : []), [allSteps, chat.label, chat.live]);
  const tasks = useMemo(() => (chat.live ? allTasks.filter((t) => t.createdBy === chat.label) : []), [allTasks, chat.label, chat.live]);
  const turns = useMemo(() => buildTurns(entries, steps, tasks, messages), [entries, steps, tasks, messages]);
  const byActivity = useMemo(() => {
    const m = new Map<string, Approval>();
    for (const a of approvals) if (a.activityId && (a.state === 'pending' || !m.has(a.activityId) || m.get(a.activityId)!.createdAt < a.createdAt)) m.set(a.activityId, a);
    return m;
  }, [approvals]);

  // ---- sticky follow -----------------------------------------------------------
  const scroller = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const followRef = useRef(true);
  followRef.current = follow;
  const lastSig = `${entries.length}:${entries[entries.length - 1]?.state}:${messages.length}:${steps.length}:${approvals.filter((a) => a.state === 'pending').length}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [lastSig, chat.id]);
  useEffect(() => setFollow(true), [chat.id]);
  // Keep pinned while rows animate their height.
  useEffect(() => {
    const el = scroller.current?.firstElementChild;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (followRef.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [chat.id]);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
    if (atBottom !== followRef.current) setFollow(atBottom);
  };
  const jump = () => {
    setFollow(true);
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: document.documentElement.dataset.reduceMotion === 'true' ? 'auto' : 'smooth' });
  };

  // ---- Up/Down roving focus over row heads ------------------------------------------
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    if ((e.target as HTMLElement).closest('input,textarea')) return;
    const heads = [...(scroller.current?.querySelectorAll<HTMLElement>('[data-tl-focus]') ?? [])];
    if (!heads.length) return;
    const i = heads.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? heads.length - 1 : i === -1 ? heads.length - 1 : Math.max(0, Math.min(heads.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    e.preventDefault();
    heads[next].focus();
    heads[next].scrollIntoView({ block: 'nearest' });
  };

  const last = turns[turns.length - 1];
  const awaitingReply = !!last && last.asked && !last.replied;
  const working = chat.live && !!last && (last.running || now - last.end < (awaitingReply ? REPLY_WAIT_MS : WORKING_TAIL_MS));

  const [, rerender] = useState(0);
  const firstCall = entries[0]?.startedAt;
  const showHint = chat.live && transcript !== 'off' && messages.length === 0 && !!firstCall && now - firstCall > HINT_AFTER_MS && !dismissedHints.has(chat.id);

  return (
    <div className="tl-wrap">
      <ChatHeader chat={chat} />
      <div className="tl-scroll" ref={scroller} onScroll={onScroll} onKeyDown={onKeyDown}>
        <div className="tl">
          {!chat.live && (
            <div className="saved-banner" role="note">
              <Unplug size={14} aria-hidden />
              <span>This chat is not connected. Open it in claude.ai to continue.</span>
            </div>
          )}
          <AnimatePresence initial={false}>
            {showHint && (
              <motion.div key="hint" className="rec-hint" role="note" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={spring}>
                <div className="rec-hint-inner">
                  <MessageSquareDashed size={15} aria-hidden />
                  <span>Claude isn’t recording this conversation. Ask it to “use record_turn” or start a new chat.</span>
                  <IconButton icon={X} label="Dismiss" size="sm" tooltip={false} onClick={() => { dismissedHints.add(chat.id); rerender((n) => n + 1); }} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {turns.length === 0 ? (
            <div className="tl-empty">
              <span className="tl-empty-dot" data-live={chat.live || undefined} aria-hidden />
              <div>
                <div className="tl-empty-title">{chat.live ? `${chatName(chat)} is connected` : 'Nothing was recorded in this chat'}</div>
                <div className="tl-empty-body">{chat.live ? 'Messages and tool calls from this chat stream in here as Claude works.' : 'Its tool history may have been cleared.'}</div>
              </div>
            </div>
          ) : (
            turns.map((t, ti) => {
              const finished = (t.calls > 0 || t.replied) && (t.asked ? t.replied && !t.running : ti < turns.length - 1 || (!t.running && now - t.end > TURN_GAP_MS));
              return (
                <section className="turn" key={t.start} aria-label={`Turn started ${clock(t.start)}`}>
                  <div className="turn-head">
                    <span className="num">{clock(t.start)}</span>
                    {ti > 0 && <span>· {relTime(t.start, now)}</span>}
                    {t.exact && <span className="synced" title="This turn’s text was imported from your claude.ai export."><CloudCheck size={11} aria-hidden /> synced from claude.ai</span>}
                  </div>
                  <ol className="turn-items">
                    <AnimatePresence initial={false}>
                      {t.items.map((it) => (
                        <motion.li key={itemKey(it)} className="tl-li" data-k={it.k === 'msg' ? it.m.role : undefined} {...listItem} layout="position">
                          {it.k === 'msg' ? (
                            <Message m={it.m} />
                          ) : it.k === 'row' ? (
                            <Row e={it.e} approval={byActivity.get(it.e.id)} />
                          ) : it.k === 'event' ? (
                            <EventCard item={it} />
                          ) : (
                            <StepCard s={it.s} />
                          )}
                        </motion.li>
                      ))}
                    </AnimatePresence>
                  </ol>
                  <AnimatePresence initial={false}>
                    {finished && (
                      <motion.div className="turn-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.26, ease }}>
                        <span className="turn-end-line" aria-hidden />
                        <span className="turn-end-text num">
                          <Check size={12} strokeWidth={2.5} aria-hidden /> Turn complete · {t.calls} call{t.calls === 1 ? '' : 's'}
                          {t.edits > 0 && <> · {t.edits} edit{t.edits === 1 ? '' : 's'}</>} · {duration(t.end - t.start)}
                        </span>
                        <span className="turn-end-line" aria-hidden />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>
              );
            })
          )}
          <AnimatePresence>
            {working && (
              <motion.div className="working" role="status" aria-label="Claude is working" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fadeFast}>
                <span className="working-line" aria-hidden />
                <span className="working-text">{awaitingReply ? 'Claude is working…' : 'Working'}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <AnimatePresence>
        {!follow && (
          <motion.button
            type="button"
            className="jump"
            onClick={jump}
            initial={{ opacity: 0, y: 8, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: 8, x: '-50%' }}
            transition={spring}
          >
            <ArrowDown size={14} strokeWidth={2.25} aria-hidden /> Jump to latest
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---- Row -----------------------------------------------------------------------
function Row({ e, approval }: { e: ActivityEntry; approval?: Approval }) {
  const pending = approval?.state === 'pending' ? approval : undefined;
  const [open, setOpen] = useState(false);
  const expandable = !!(e.diff || e.output || e.error || e.input || e.tool === 'start_process');
  const Icon = toolIcon(e.tool);
  const mono = isPathTool(e.tool) || isCommandTool(e.tool);
  return (
    <div className="tl-row" data-state={pending ? 'waiting' : e.state} data-open={open || undefined}>
      <button
        type="button"
        className="row-head"
        data-tl-focus
        aria-expanded={expandable ? open : undefined}
        aria-disabled={!expandable || undefined}
        data-static={!expandable || undefined}
        onClick={() => expandable && setOpen(!open)}
      >
        <span className="row-time num">{clock(e.startedAt)}</span>
        <span className="row-icon" data-state={e.state}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={e.state === 'running' ? 'run' : 'idle'} style={{ display: 'grid' }} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={springSnap}>
              <Icon size={14} strokeWidth={e.state === 'running' ? 2.25 : 2} aria-hidden />
            </motion.span>
          </AnimatePresence>
        </span>
        <span className="row-tool mono">{e.tool}</span>
        <span className={cx('row-summary', mono && 'mono')}>
          {mono ? <MidTruncate text={e.summary} /> : <span className="row-summary-text">{e.summary}</span>}
        </span>
        <span className="row-right">
          {e.stat && <StatChip added={e.stat.added} removed={e.stat.removed} />}
          <RowStatus e={e} waiting={!!pending} />
          {expandable ? (
            <motion.span className="row-chev" animate={{ rotate: open ? 90 : 0 }} transition={springSnap} aria-hidden>
              <ChevronRight size={14} />
            </motion.span>
          ) : <span className="row-chev" aria-hidden />}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {pending && <InlinePrompt key={pending.id} a={pending} />}
      </AnimatePresence>
      {approval && approval.state !== 'pending' && <Receipt a={approval} />}

      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="row-body-wrap" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring}>
            <RowBody e={e} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function StatChip({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="stat-chip mono num" aria-label={`${added} lines added, ${removed} removed`}>
      <span className="add">+{added}</span>
      <span className="del">−{removed}</span>
    </span>
  );
}

function RowStatus({ e, waiting }: { e: ActivityEntry; waiting: boolean }) {
  if (waiting) return <span className="row-status st-wait"><ShieldExclamationPoint size={13} strokeWidth={2.25} aria-hidden />Needs you</span>;
  if (e.state === 'running') return <span className="row-status st-run"><Spinner size={12} /><LiveElapsed since={e.startedAt} /></span>;
  const dur = e.endedAt ? duration(e.endedAt - e.startedAt) : '';
  if (e.state === 'ok')
    return (
      <span className="row-status st-ok">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
          <motion.path d="M2.5 6.2l2.2 2.2 4.8-4.9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.26, ease }} />
        </svg>
        <span className="num">{dur}</span>
      </span>
    );
  if (e.state === 'error') return <span className="row-status st-err"><span className="err-dot" aria-hidden />Failed <span className="num">{dur}</span></span>;
  return <span className="row-status st-denied">Denied</span>;
}

function LiveElapsed({ since }: { since: number }) {
  const now = useNow();
  return <span className="num">{duration(now - since)}</span>;
}

function RowBody({ e }: { e: ActivityEntry }) {
  const processes = useStore((s) => s.processes);
  const [showInput, setShowInput] = useState(false);
  const proc = e.tool === 'start_process'
    ? processes.filter((p) => p.sessionLabel === e.sessionLabel && p.command === e.summary).sort((a, b) => Math.abs(a.startedAt - e.startedAt) - Math.abs(b.startedAt - e.startedAt))[0]
    : undefined;
  return (
    <div className="row-body">
      {e.error && <pre className="row-error mono">{e.error}</pre>}
      {e.diff ? (
        <div className="row-diff"><Diff text={e.diff} /></div>
      ) : e.output && !e.error ? (
        <pre className="row-output mono">{e.output}</pre>
      ) : null}
      {proc && (
        <button type="button" className="row-link" onClick={() => setUi({ panelOpen: true, panelPeek: true, panelTab: 'output', procId: proc.id })}>
          <ExternalLink size={13} aria-hidden />
          {proc.state === 'running' ? 'Live output in the Output tab' : `Process ${proc.state}: view its output`}
        </button>
      )}
      {e.input && (
        <div className="row-input">
          <button type="button" className="row-input-btn" aria-expanded={showInput} onClick={() => setShowInput(!showInput)}>
            <motion.span animate={{ rotate: showInput ? 90 : 0 }} transition={springSnap} style={{ display: 'grid' }}><ChevronRight size={12} aria-hidden /></motion.span>
            Input
          </button>
          <AnimatePresence initial={false}>
            {showInput && (
              <motion.pre className="row-input-pre mono" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring}>
                {prettyJson(e.input)}
              </motion.pre>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

function prettyJson(s: string) {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

// ---- Inline permission prompt ---------------------------------------------------
function InlinePrompt({ a }: { a: Approval }) {
  const d = useDecision(a);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Take focus unless the user is typing somewhere or another dialog owns focus.
    const active = document.activeElement as HTMLElement | null;
    const typing = !!active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
    if (!typing && !active?.closest('[role=dialog]')) el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest' });
    // The narrow-window overlay panel would cover the decision buttons.
    setUi({ panelPeek: false });
  }, [a.id]);
  const K = KIND[a.kind];
  return (
    <motion.div
      ref={ref}
      className="prompt"
      tabIndex={-1}
      role="group"
      aria-label={`Permission needed: ${a.title}. Y to allow, A to allow for this chat, N to deny.`}
      onKeyDown={d.onKey}
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0, transition: fadeFast }}
      transition={spring}
    >
      <div className="prompt-inner">
        <div className="prompt-head">
          <span className="prompt-badge"><ShieldExclamationPoint size={13} strokeWidth={2.25} aria-hidden /> Permission needed</span>
          <span className="prompt-kind"><K.icon size={13} aria-hidden /> {K.label}</span>
          <span className="prompt-spacer" />
          <Countdown a={a} now={d.now} size={30} />
        </div>
        <h3 className="prompt-title">{a.title}</h3>
        <ApprovalDetail a={a} compact />
        <div className="prompt-foot" data-arming={!d.armed || undefined}>
          <span className="prompt-hint">{d.expired ? <span className="ap-expired">Timed out. Treated as denied.</span> : <>Focus here and press <kbd className="kbd">Y</kbd> <kbd className="kbd">A</kbd> or <kbd className="kbd">N</kbd></>}</span>
          <DecisionButtons a={a} d={d} size="md" />
        </div>
      </div>
    </motion.div>
  );
}

const BY: Record<string, string> = { user: 'by you', phone: 'from your phone', auto: 'automatically', kill: 'by the kill switch' };
function Receipt({ a }: { a: Approval }) {
  const at = decidedAt.get(a.id);
  const secs = at ? Math.max(1, Math.round((at - a.createdAt) / 1000)) : null;
  const allowed = a.state === 'allowed';
  return (
    <motion.div className="receipt" data-allowed={allowed || undefined} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={fadeFast}>
      {allowed ? <ShieldCheck size={12} strokeWidth={2.25} aria-hidden /> : <Ban size={12} strokeWidth={2.25} aria-hidden />}
      <span>
        {a.state === 'expired' || a.decidedBy === 'timeout'
          ? 'Timed out · denied'
          : a.decidedBy === 'kill'
            ? 'Denied by the kill switch'
            : `${allowed ? 'Allowed' : 'Denied'}${a.decidedBy ? ` ${BY[a.decidedBy]}` : ''}`}
        {secs !== null && a.decidedBy === 'user' && <span className="num"> · {secs}s</span>}
      </span>
    </motion.div>
  );
}

// ---- Event cards -----------------------------------------------------------------
function EventCard({ item }: { item: Extract<Item, { k: 'event' }> }) {
  const { e, kind } = item;
  if (kind === 'step') return item.step ? <StepCard s={item.step} /> : <PlainEvent e={e} icon={Hand} title="Asked you to do something" />;
  if (kind === 'plan') return <PlanEvent e={e} />;
  if (kind === 'delegate') return <DelegateEvent e={e} task={item.task} />;
  if (kind === 'handoff') return <HandoffEvent e={e} />;
  return <PlainEvent e={e} icon={Bell} title="Notification" body={e.summary} tone="info" />;
}

function EventShell({ icon: Icon, title, meta, children, tone, e }: { icon: typeof Bell; title: React.ReactNode; meta?: React.ReactNode; children?: React.ReactNode; tone?: string; e?: ActivityEntry }) {
  return (
    <div className="ev" data-tone={tone} tabIndex={0} data-tl-focus>
      <span className="ev-icon"><Icon size={14} strokeWidth={2} aria-hidden /></span>
      <div className="ev-main">
        <div className="ev-head">
          <span className="ev-title">{title}</span>
          {e?.state === 'running' && <Spinner size={12} />}
          {meta}
          {e && <span className="ev-time num">{clock(e.startedAt)}</span>}
        </div>
        {children}
      </div>
    </div>
  );
}

function PlainEvent({ e, icon, title, body, tone }: { e: ActivityEntry; icon: typeof Bell; title: string; body?: string; tone?: string }) {
  return <EventShell e={e} icon={icon} title={title} tone={tone}>{body && <p className="ev-body">{body}</p>}</EventShell>;
}

function PlanEvent({ e }: { e: ActivityEntry }) {
  const plan = useStore((s) => s.plan);
  const mine = plan && plan.sessionLabel === e.sessionLabel;
  const done = mine ? plan.steps.filter((s) => s.state === 'done').length : 0;
  const title = e.tool === 'set_plan' ? 'Plan set' : e.tool === 'add_plan_steps' ? 'Plan steps added' : 'Plan updated';
  return (
    <EventShell
      e={e}
      icon={ListChecks}
      title={title}
      tone="accent"
      meta={mine && <span className="ev-meta num">{done}/{plan.steps.length} done</span>}
    >
      <p className="ev-body">{e.summary}</p>
      {mine && (
        <button type="button" className="ev-link" onClick={() => setUi({ panelOpen: true, panelPeek: true, panelTab: 'plan' })}>
          Open plan <ChevronRight size={12} aria-hidden />
        </button>
      )}
    </EventShell>
  );
}

function DelegateEvent({ e, task }: { e: ActivityEntry; task?: Task }) {
  const [busy, setBusy] = useState(false);
  return (
    <EventShell e={e} icon={Split} title="Delegated a task" tone="info">
      {task ? (
        <div className="ev-task">
          <button type="button" className="ev-task-title" onClick={() => setUi({ taskId: task.id })}>
            <span className="mono ev-task-id">{task.shortId}</span>
            <span>{task.title}</span>
          </button>
          <div className="ev-task-meta">
            <RunnerBadge runner={task.runner} />
            <Badge tone={task.state === 'done' ? 'ok' : task.state === 'failed' ? 'danger' : task.state === 'running' ? 'accent' : 'neutral'}>{task.state}</Badge>
            {task.claimedBy && <span className="ev-meta">claimed by {task.claimedBy}</span>}
            {task.state === 'queued' && task.runner === 'chat' && (
              <Button size="sm" variant="secondary" icon={ExternalLink} loading={busy} onClick={async () => { setBusy(true); await act((x) => x.startTaskInChat(task.id)); setBusy(false); }}>
                Start in new chat
              </Button>
            )}
          </div>
        </div>
      ) : (
        <p className="ev-body">{e.summary}</p>
      )}
    </EventShell>
  );
}

function HandoffEvent({ e }: { e: ActivityEntry }) {
  return (
    <EventShell e={e} icon={History} title="Handoff written">
      <p className="ev-body">A fresh chat can pick up from here.</p>
      <button type="button" className="ev-link" onClick={() => act((x) => x.copyResumePrompt()).then(() => pushToast({ level: 'success', message: 'Resume prompt copied' }))}>
        Copy resume prompt <ChevronRight size={12} aria-hidden />
      </button>
    </EventShell>
  );
}

export function StepCard({ s }: { s: UserStep }) {
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'done' | 'declined' | null>(null);
  const resolve = async (o: 'done' | 'declined') => {
    setBusy(o);
    await act((a) => a.resolveStep(s.id, o, o === 'declined' ? note.trim() || undefined : undefined));
    setBusy(null);
  };
  const pending = s.state === 'pending';
  return (
    <div className="ev step" data-tone={pending ? 'warn' : undefined} data-state={s.state} tabIndex={0} data-tl-focus>
      <span className="ev-icon"><Hand size={14} strokeWidth={2} aria-hidden /></span>
      <div className="ev-main">
        <div className="ev-head">
          <span className="ev-title">{pending ? 'Claude needs you' : s.state === 'done' ? 'You did a step' : 'You couldn’t do a step'}</span>
          <span className="ev-time num">{clock(s.createdAt)}</span>
        </div>
        <h3 className="step-title">{s.title}</h3>
        {pending && <p className="ev-body">{s.instructions}</p>}
        {pending && s.command && (
          <div className="cmd-block">
            <pre className="mono"><span className="cmd-prompt" aria-hidden>$ </span>{s.command}</pre>
            <CopyButton text={s.command} label="Copy command" toast="Command copied" />
          </div>
        )}
        {pending && (s.cwd || s.expect) && (
          <div className="step-sub">
            {s.cwd && <span>Run in <span className="mono">{s.cwd}</span></span>}
            {s.expect && <span>Expect: {s.expect}</span>}
          </div>
        )}
        {pending ? (
          <AnimatePresence mode="popLayout" initial={false}>
            {declining ? (
              <motion.div key="d" className="step-actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={springSnap}>
                <Input autoFocus placeholder="Why not? (optional, Claude sees this)" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && resolve('declined')} />
                <Button size="sm" variant="ghost" onClick={() => setDeclining(false)}>Back</Button>
                <Button size="sm" variant="danger-soft" icon={Ban} loading={busy === 'declined'} onClick={() => resolve('declined')}>Tell Claude</Button>
              </motion.div>
            ) : (
              <motion.div key="a" className="step-actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={springSnap}>
                <Button size="sm" variant="primary" icon={Check} loading={busy === 'done'} onClick={() => resolve('done')}>Mark done</Button>
                <Button size="sm" variant="ghost" icon={X} onClick={() => setDeclining(true)}>Can’t do it</Button>
              </motion.div>
            )}
          </AnimatePresence>
        ) : (
          s.note && <p className="ev-body"><CircleAlert size={12} aria-hidden /> {s.note}</p>
        )}
      </div>
    </div>
  );
}

