// Approvals: the security-critical surface. Shared pieces (decision hook, detail block, countdown,
// buttons) are used by the inline timeline prompt and by the global sheet. The sheet handles any
// approval that cannot be shown inline (no activity row, or a chat that is not on screen).
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, CheckCheck, FilePenLine, Monitor, ShieldExclamationPoint, SquareTerminal, X } from 'lucide-react';
import type { Approval, ApprovalDecision } from '@core/types';
import { act, getState, openChat, pushToast, useNow, useStore, type State } from '../lib/store';
import { inTextField } from '../lib/format';
import { fadeFast, spring } from '../lib/motion';
import { Button } from '../ui/kit';
import { Dialog } from '../ui/overlay';
import { Diff, parseDiff } from '../ui/Diff';
import { KillSwitch } from './Shell';

const ARM_MS = 600;
export const KIND = {
  exec: { icon: SquareTerminal, label: 'Run a command' },
  write: { icon: FilePenLine, label: 'Change a file' },
  desktop: { icon: Monitor, label: 'Desktop action' },
} as const;

/** True when this approval renders inside its timeline row on the current screen. */
export function isInline(a: Approval, s: Pick<State, 'activity' | 'ui'>): boolean {
  if (!a.activityId || s.ui.view !== 'chat' || !s.ui.chatId) return false;
  const row = s.activity.find((e) => e.id === a.activityId);
  return !!row && row.sessionId === s.ui.chatId;
}

const keyDecision = (k: string): ApprovalDecision | null =>
  k === 'y' ? 'allow' : k === 'n' ? 'deny' : k === 'a' ? 'allow-chat' : null;

/** Arming delay, busy state, local expiry and the guarded decide() for one approval. */
export function useDecision(a: Approval) {
  const now = useNow();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState<ApprovalDecision | null>(null);
  const expired = now >= a.expiresAt;
  const live = armed && !busy && !expired && a.state === 'pending';
  useEffect(() => {
    setArmed(false);
    setBusy(null);
    const t = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(t);
  }, [a.id]);
  const decide = async (d: ApprovalDecision) => {
    if (!live) return;
    // API-worker requests have no chat to trust; the button is disabled, so is the key.
    if (d === 'allow-chat' && !a.sessionId) return;
    setBusy(d);
    const ok = await act((api) => api.decideApproval(a.id, d).then(() => true));
    if (!ok) setBusy(null);
  };
  return { now, armed, busy, expired, live, decide, onKey: (e: KeyboardEvent | React.KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || inTextField(e as KeyboardEvent)) return;
    const d = keyDecision(e.key.toLowerCase());
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    void decide(d);
  } };
}

export function ApprovalDetail({ a, compact }: { a: Approval; compact?: boolean }) {
  const stats = a.diff ? parseDiff(a.diff) : null;
  return (
    <>
      {a.command !== undefined && (
        <div className="ap-block">
          {!compact && <div className="ap-block-label">{a.kind === 'exec' ? 'Command' : 'Action'}</div>}
          <pre className="ap-command mono">
            {a.kind === 'exec' && <span className="ap-prompt" aria-hidden>$ </span>}
            {a.command}
          </pre>
          {a.cwd && <div className="ap-cwd"><span className="ap-meta-k">in</span> <span className="mono">{a.cwd}</span></div>}
        </div>
      )}
      {a.path !== undefined && (
        <div className="ap-block">
          <div className="ap-block-label">
            <span className="mono ap-path">{a.path}</span>
            {stats && (
              <span className="ap-stats mono num">
                <span className="add">+{stats.added}</span> <span className="del">−{stats.removed}</span>
              </span>
            )}
          </div>
          {a.diff ? <div className="ap-diff"><Diff text={a.diff} /></div> : <div className="ap-nodiff">No preview available for this change.</div>}
        </div>
      )}
    </>
  );
}

export function DecisionButtons({ a, d, size = 'lg', namedChat }: { a: Approval; d: ReturnType<typeof useDecision>; size?: 'md' | 'lg'; namedChat?: boolean }) {
  return (
    <div className="ap-actions">
      <Button variant="secondary" size={size} icon={X} kbd="N" disabled={!d.live} loading={d.busy === 'deny'} onClick={() => d.decide('deny')}>
        Deny
      </Button>
      <Button
        variant="secondary"
        size={size}
        icon={CheckCheck}
        kbd="A"
        disabled={!d.live || !a.sessionId}
        loading={d.busy === 'allow-chat'}
        onClick={() => d.decide('allow-chat')}
        title={a.sessionId ? `Approve this and every later request from ${a.sessionLabel}. You can turn this off from the chat list.` : 'Not available for API workers: approve each request.'}
      >
        {namedChat && a.sessionId ? `Allow all in ${a.sessionLabel}` : 'Allow for this chat'}
      </Button>
      <Button variant="primary" size={size} icon={Check} kbd="Y" disabled={!d.live} loading={d.busy === 'allow'} onClick={() => d.decide('allow')}>
        Allow
      </Button>
    </div>
  );
}

export function Countdown({ a, now, size = 36 }: { a: Approval; now: number; size?: number }) {
  const total = Math.max(1, a.expiresAt - a.createdAt);
  const secs = Math.ceil(Math.max(0, a.expiresAt - now) / 1000);
  const [elapsed] = useState(() => Math.min(total, Date.now() - a.createdAt));
  const R = size / 2 - 3;
  const C = 2 * Math.PI * R;
  return (
    <span
      className="ap-ring"
      data-urgent={secs <= 10 || undefined}
      role="timer"
      aria-label={`${secs} seconds left before this is denied`}
      style={{ '--total': `${total}ms`, '--elapsed': `${elapsed}ms`, '--c': C, width: size, height: size } as React.CSSProperties}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={R} className="ap-ring-track" />
        <circle cx={size / 2} cy={size / 2} r={R} className="ap-ring-bar" strokeDasharray={C} />
      </svg>
      <span className="ap-ring-num num">{secs}</span>
    </span>
  );
}

// ---- Global sheet -------------------------------------------------------------------
export function ApprovalSheet() {
  const approvals = useStore((s) => s.approvals);
  const activity = useStore((s) => s.activity);
  const ui = useStore((s) => s.ui);
  const now = useNow();
  // Drop requests a few seconds past expiry even if core's 'expired' event never lands,
  // so a lost event can't leave the app stuck behind a sheet nobody can act on.
  const queue = useMemo(
    () =>
      approvals
        .filter((a) => a.state === 'pending' && now < a.expiresAt + 3000 && !isInline(a, { activity, ui }))
        .sort((a, b) => a.createdAt - b.createdAt),
    [approvals, activity, ui, now],
  );

  // Offer a jump to the chat whose request is showing here, once per approval.
  const offered = useRef(new Set<string>());
  useEffect(() => {
    for (const a of queue) {
      if (offered.current.has(a.id) || !a.sessionId || !a.activityId) continue;
      offered.current.add(a.id);
      const sid = a.sessionId;
      pushToast({ level: 'warn', message: `${a.sessionLabel} is asking permission`, action: { label: 'Go to chat', run: () => openChat(sid) } });
    }
  }, [queue]);

  const current = queue[0];
  return (
    <Dialog open={!!current} onClose={() => {}} dismissible={false} size="lg" className="approval" labelledBy="approval-title">
      {current && <SheetBody a={current} queue={queue} />}
    </Dialog>
  );
}

function SheetBody({ a, queue }: { a: Approval; queue: Approval[] }) {
  const d = useDecision(a);
  const onKey = useRef(d.onKey);
  onKey.current = d.onKey;
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);
  const KindIcon = KIND[a.kind].icon;
  const next = queue[1];
  const project = getState().settings.projects.find((p) => p.name === a.projectName);
  return (
    <div className="ap">
      <div className="ap-band">
        <span className="ap-alert">
          <ShieldExclamationPoint size={15} strokeWidth={2.25} aria-hidden />
          Claude is asking permission
        </span>
        {queue.length > 1 && (
          <span className="ap-queue" aria-label={`Request 1 of ${queue.length}`}>
            <span className="ap-queue-dots" aria-hidden>
              {queue.slice(0, 5).map((q, i) => <span key={q.id} data-on={i === 0 || undefined} />)}
            </span>
            <span className="num">1 of {queue.length}</span>
          </span>
        )}
        <KillSwitch />
        <Countdown key={a.id} a={a} now={d.now} />
      </div>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={a.id}
          className="ap-main"
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -24, transition: fadeFast }}
          transition={spring}
        >
          <div className="ap-head">
            <span className="ap-kind" data-kind={a.kind}><KindIcon size={20} strokeWidth={2} aria-hidden /></span>
            <div className="ap-headings">
              <h2 id="approval-title" className="ap-title">{a.title}</h2>
              <div className="ap-meta">
                <span><span className="ap-meta-k">Chat</span> <strong>{a.sessionLabel}</strong></span>
                <span title={project?.root}><span className="ap-meta-k">Project</span> <strong>{a.projectName}</strong></span>
                <span><span className="ap-meta-k">Tool</span> <code className="mono">{a.tool}</code></span>
              </div>
            </div>
          </div>
          <ApprovalDetail a={a} />
        </motion.div>
      </AnimatePresence>
      <footer className="ap-foot" data-arming={!d.armed || undefined}>
        <div className="ap-foot-info">
          {d.expired ? (
            <span className="ap-expired">Timed out. Treated as denied.</span>
          ) : next ? (
            <span>Next: <strong>{next.sessionLabel}</strong> · <code className="mono">{next.tool}</code></span>
          ) : (
            <span>Reads never ask. Only writes and commands do.</span>
          )}
        </div>
        <DecisionButtons a={a} d={d} namedChat />
      </footer>
    </div>
  );
}
