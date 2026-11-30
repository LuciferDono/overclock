import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Bot, CircleCheck, CircleX, ExternalLink, MessageSquare, Plus, RotateCw, Ban, Users } from 'lucide-react';
import type { Task, TaskState } from '@core/types';
import { act, setUi, useNow, useStore } from '../lib/store';
import { relTime, usd } from '../lib/format';
import { fadeFast, spring } from '../lib/motion';
import { Badge, Button, EmptyState, Field, Input, SegmentedControl, Textarea } from '../ui/kit';
import { Dialog } from '../ui/overlay';

const COLS: { key: 'queued' | 'running' | 'done'; label: string; states: TaskState[]; empty: string }[] = [
  { key: 'queued', label: 'Queued', states: ['queued'], empty: 'Nothing waiting.' },
  { key: 'running', label: 'Running', states: ['running'], empty: 'No worker is busy.' },
  { key: 'done', label: 'Done', states: ['done', 'failed', 'cancelled'], empty: 'Finished work lands here.' },
];

export function Workers() {
  const tasks = useStore((s) => s.tasks);
  const api = useStore((s) => s.settings.apiWorkers);
  const cols = useMemo(
    () => COLS.map((c) => ({ ...c, items: tasks.filter((t) => c.states.includes(t.state)).sort((a, b) => (c.key === 'done' ? b.updatedAt - a.updatedAt : a.createdAt - b.createdAt)) })),
    [tasks],
  );
  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <h1 className="page-title">Agents</h1>
          <p className="page-sub">Every delegated task across all chats. Other claude.ai chats or API workers pick them up.</p>
        </div>
        <div className="page-actions">
          {api.enabled && <Spend spent={api.spentUsd} budget={api.budgetUsd} />}
          <Button variant="primary" icon={Plus} onClick={() => setUi({ newTaskOpen: true })}>New task</Button>
        </div>
      </header>

      {tasks.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Users}
            title="No tasks yet"
            body={<>Ask Claude to <em>delegate</em> part of a job, or create a task yourself. Each one can run in another claude.ai chat or, with an API key, unattended.</>}
            action={<Button variant="primary" icon={Plus} onClick={() => setUi({ newTaskOpen: true })}>New task</Button>}
          />
        </div>
      ) : (
        <LayoutGroup>
          <div className="board">
            {cols.map((c) => (
              <section key={c.key} className="col" data-col={c.key} aria-label={c.label}>
                <header className="col-head">
                  <span className="col-title">{c.label}</span>
                  <span className="col-count num">{c.items.length}</span>
                </header>
                <ul className="col-list">
                  <AnimatePresence initial={false} mode="popLayout">
                    {c.items.map((t) => <TaskCard key={t.id} t={t} />)}
                  </AnimatePresence>
                  {c.items.length === 0 && <li className="col-empty">{c.empty}</li>}
                </ul>
              </section>
            ))}
          </div>
        </LayoutGroup>
      )}
    </div>
  );
}

function Spend({ spent, budget }: { spent: number; budget: number }) {
  const frac = budget > 0 ? Math.min(1, spent / budget) : 0;
  const tone = frac >= 0.9 ? 'danger' : frac >= 0.7 ? 'warn' : 'ok';
  return (
    <div className="spend" data-tone={tone} title="Anthropic API spend by API workers. Billed separately from your claude.ai plan.">
      <div className="spend-text">
        <span className="spend-k">API spend</span>
        <span className="num"><strong>{usd(spent)}</strong>{budget > 0 && <> of {usd(budget)}</>}</span>
      </div>
      {budget > 0 && <div className="spend-bar"><motion.div className="spend-fill" initial={false} animate={{ scaleX: frac }} transition={spring} /></div>}
    </div>
  );
}

export function RunnerBadge({ runner }: { runner: Task['runner'] }) {
  return runner === 'api' ? <Badge tone="info" icon={Bot}>API</Badge> : <Badge icon={MessageSquare}>Chat</Badge>;
}

function TaskCard({ t }: { t: Task }) {
  const now = useNow();
  const last = t.progress[t.progress.length - 1];
  const [starting, setStarting] = useState(false);
  return (
    <motion.li
      layout
      layoutId={t.id}
      className="task"
      data-state={t.state}
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97, transition: fadeFast }}
      transition={spring}
    >
      <div className="task-top">
        <span className="task-id mono">{t.shortId}</span>
        <RunnerBadge runner={t.runner} />
        <span className="task-spacer" />
        {t.state === 'done' && <CircleCheck size={15} className="task-glyph ok" aria-label="Done" />}
        {t.state === 'failed' && <CircleX size={15} className="task-glyph danger" aria-label="Failed" />}
        {t.state === 'cancelled' && <Ban size={14} className="task-glyph muted" aria-label="Cancelled" />}
        {t.state === 'running' && <span className="task-live" aria-label="Running" />}
      </div>
      <button type="button" className="task-title" onClick={() => setUi({ taskId: t.id })}>{t.title}</button>
      {t.state === 'failed' && t.error ? (
        <p className="task-note task-err">{t.error}</p>
      ) : last ? (
        <p className="task-note">{last.note}</p>
      ) : null}
      <div className="task-foot">
        <span>{t.claimedBy ?? `from ${t.createdBy}`}</span>
        <span className="task-foot-r">
          {t.costUsd !== undefined && <span className="num">{usd(t.costUsd)}</span>}
          <span className="num">{relTime(t.updatedAt, now)}</span>
        </span>
      </div>
      {t.state === 'queued' && t.runner === 'chat' && (
        <div className="task-start">
          <Button
            size="sm"
            variant="secondary"
            icon={ExternalLink}
            loading={starting}
            onClick={async () => {
              setStarting(true);
              await act((a) => a.startTaskInChat(t.id));
              setStarting(false);
            }}
          >
            Start in new chat
          </Button>
          <span className="task-start-hint">Copies a prompt and opens claude.ai. Paste it there and send.</span>
        </div>
      )}
    </motion.li>
  );
}

// ---- Task detail sheet -----------------------------------------------------------
const STATE_TONE = { queued: 'neutral', running: 'accent', done: 'ok', failed: 'danger', cancelled: 'neutral' } as const;

export function TaskSheet() {
  const id = useStore((s) => s.ui.taskId);
  const tasks = useStore((s) => s.tasks);
  const t = tasks.find((x) => x.id === id);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (k: string, fn: Parameters<typeof act>[0]) => {
    setBusy(k);
    await act(fn);
    setBusy(null);
  };
  return (
    <Dialog
      open={!!t}
      onClose={() => setUi({ taskId: null })}
      variant="sheet"
      title={t ? <span className="sheet-title"><span className="mono task-id">{t.shortId}</span>{t.title}</span> : ''}
      footer={
        t && t.state !== 'done' && (
          <>
            {(t.state === 'queued' || t.state === 'running') && (
              <Button variant="danger-soft" icon={Ban} loading={busy === 'cancel'} onClick={() => run('cancel', (a) => a.cancelTask(t.id))}>Cancel task</Button>
            )}
            {(t.state === 'failed' || t.state === 'cancelled') && (
              <Button variant="secondary" icon={RotateCw} loading={busy === 'retry'} onClick={() => run('retry', (a) => a.retryTask(t.id))}>Retry</Button>
            )}
            {t.state === 'queued' && t.runner === 'chat' && (
              <Button variant="primary" icon={ExternalLink} loading={busy === 'start'} onClick={() => run('start', (a) => a.startTaskInChat(t.id))}>Start in new chat</Button>
            )}
          </>
        )
      }
    >
      {t && <TaskDetail t={t} />}
    </Dialog>
  );
}

function TaskDetail({ t }: { t: Task }) {
  const now = useNow();
  return (
    <div className="td">
      <div className="td-meta">
        <Badge tone={STATE_TONE[t.state]}>{t.state}</Badge>
        <RunnerBadge runner={t.runner} />
        <span>from {t.createdBy}</span>
        {t.claimedBy && <span>· claimed by {t.claimedBy}</span>}
        {t.costUsd !== undefined && <span className="num">· {usd(t.costUsd)}</span>}
        {t.tokens && <span className="num">· {(t.tokens.input / 1000).toFixed(1)}k in / {(t.tokens.output / 1000).toFixed(1)}k out</span>}
      </div>
      <section className="td-sec">
        <h3 className="td-k">Brief</h3>
        <p className="td-brief">{t.brief}</p>
      </section>
      {t.state === 'queued' && t.runner === 'chat' && (
        <p className="td-hint">This task waits for a chat to claim it. <strong>Start in new chat</strong> copies a ready-made prompt and opens claude.ai; paste it there and send.</p>
      )}
      {t.progress.length > 0 && (
        <section className="td-sec">
          <h3 className="td-k">Progress</h3>
          <ol className="timeline">
            <AnimatePresence initial={false}>
              {t.progress.map((p, i) => (
                <motion.li key={`${p.at}-${i}`} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={spring} data-last={i === t.progress.length - 1 || undefined}>
                  <span className="tl-dot" aria-hidden />
                  <span className="tl-note">{p.note}</span>
                  <span className="tl-time num">{relTime(p.at, now)}</span>
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        </section>
      )}
      {t.error && (
        <section className="td-sec">
          <h3 className="td-k">Error</h3>
          <pre className="td-error mono">{t.error}</pre>
        </section>
      )}
      {t.result && (
        <section className="td-sec">
          <h3 className="td-k">Result</h3>
          <RichText text={t.result} />
        </section>
      )}
    </div>
  );
}

/** Whitespace-preserving text; ``` fenced blocks render as code. Text nodes only. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/```[a-zA-Z0-9-]*\n?/);
  return (
    <div className="rich">
      {parts.map((p, i) => (i % 2 ? <pre key={i} className="rich-code mono">{p.replace(/\n$/, '')}</pre> : p.trim() && <p key={i} className="rich-text">{p.replace(/^\n+|\n+$/g, '')}</p>))}
    </div>
  );
}

// ---- New task --------------------------------------------------------------------
export function NewTaskDialog() {
  const open = useStore((s) => s.ui.newTaskOpen);
  const api = useStore((s) => s.settings.apiWorkers);
  const apiReady = api.enabled && api.hasApiKey;
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [runner, setRunner] = useState<'chat' | 'api'>('chat');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const close = () => {
    setUi({ newTaskOpen: false });
    setTried(false);
  };
  const create = async () => {
    setTried(true);
    if (!title.trim() || !brief.trim()) return;
    setBusy(true);
    const t = await act((a) => a.createTask({ title: title.trim(), brief: brief.trim(), runner: apiReady ? runner : 'chat' }), 'Task queued');
    setBusy(false);
    if (t) {
      setTitle('');
      setBrief('');
      close();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title="New task"
      description="A self-contained job another chat or an API worker can pick up."
      initialFocus={titleRef}
      footer={
        <>
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={create}>Queue task</Button>
        </>
      }
    >
      <form className="form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Field label="Title" htmlFor="nt-title" error={tried && !title.trim() ? 'Give the task a short title.' : undefined}>
          <Input ref={titleRef} id="nt-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add skeleton states to the orders page" invalid={tried && !title.trim()} />
        </Field>
        <Field label="Brief" htmlFor="nt-brief" hint="Everything the worker needs: goal, files, constraints, what done looks like." error={tried && !brief.trim() ? 'The worker needs a brief.' : undefined}>
          <Textarea id="nt-brief" rows={6} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="The orders page flashes empty before data loads…" />
        </Field>
        <Field
          label="Runs in"
          hint={apiReady ? 'API workers run unattended and bill your Anthropic API key.' : 'API workers are off. Turn them on and add a key in Settings → API workers.'}
        >
          <SegmentedControl
            label="Runner"
            value={apiReady ? runner : 'chat'}
            onChange={setRunner}
            options={[
              { value: 'chat', label: 'A claude.ai chat', icon: MessageSquare },
              { value: 'api', label: 'API worker', icon: Bot, disabled: !apiReady },
            ]}
          />
        </Field>
      </form>
    </Dialog>
  );
}

