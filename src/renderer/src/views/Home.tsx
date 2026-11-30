// Connection home: what the main column shows with no chat selected, and the first-run
// state when no chat has connected yet.
import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Hand, MessageSquare, Play, Square } from 'lucide-react';
import type { ChatSession } from '@core/types';
import { act, openChat, useNow, useStore } from '../lib/store';
import { connection, isUp, CLAUDE_FRESH_MS } from '../lib/derive';
import { relTime } from '../lib/format';
import { listItem, spring } from '../lib/motion';
import { Button, Card, EmptyState, StatusDot, Switch } from '../ui/kit';
import { AccountsList, AddToClaude, ACCOUNTS_HINT } from './Accounts';
import { StepCard } from './Timeline';

export function Home() {
  const sessions = useStore((s) => s.sessions);
  const steps = useStore((s) => s.steps);
  const pending = useMemo(() => steps.filter((s) => s.state === 'pending').sort((a, b) => a.createdAt - b.createdAt), [steps]);
  if (!sessions.length) {
    return (
      <div className="page page-narrow">
        <div className="home-first">
          <ConnectionHero />
          <ConnectorCard first />
        </div>
      </div>
    );
  }
  return (
    <div className="page page-wide">
      <div className="home">
        <div className="home-col">
          <ConnectionHero />
          <ConnectorCard />
        </div>
        <div className="home-col">
          <Sessions />
          <AnimatePresence initial={false}>
            {pending.length > 0 && (
              <motion.section key="steps" className="home-steps" {...listItem} aria-label="Steps for you">
                <h2 className="section-title"><Hand size={15} strokeWidth={2} aria-hidden /> Waiting on you</h2>
                <ul className="home-step-list">
                  {pending.map((s) => <li key={s.id}><StepCard s={s} /></li>)}
                </ul>
              </motion.section>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function ConnectorCard({ first }: { first?: boolean }) {
  const n = useStore((s) => s.settings.accounts.length);
  return (
    <Card title={first ? 'Connect claude.ai' : n > 1 ? 'Connector URLs' : 'Connector URL'} icon={ArrowRight} count={n > 1 ? n : undefined}>
      <p className="acct-hint">
        {first ? 'Add this URL as a custom connector in claude.ai, then switch it on in a chat. Each chat that uses it appears in the sidebar. ' : ''}
        Treat these like passwords: anyone holding a URL can ask to use your tools. {ACCOUNTS_HINT}
      </p>
      <AccountsList />
      <AddToClaude defaultOpen={first} />
    </Card>
  );
}

// ---- Connection hero ---------------------------------------------------------------
function ConnectionHero() {
  const status = useStore((s) => s.status);
  const now = useNow();
  const c = connection(status, now);
  const up = isUp(status);
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    await act((a) => (up ? a.stopServices() : a.startServices()));
    setBusy(false);
  };
  const tunnelHost = status.tunnel.url ? status.tunnel.url.replace(/^https?:\/\//, '') : null;
  const starting = status.server.state === 'starting' || status.tunnel.state === 'starting';

  return (
    <section className="hero" data-tone={c.tone} aria-labelledby="hero-title">
      <div className="hero-top">
        <div className="hero-signal" data-state={c.dot} aria-hidden>
          <span className="hero-signal-ring" />
          <span className="hero-signal-ring" />
          <span className="hero-signal-core" />
        </div>
        <div className="hero-text">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.h1 key={c.title} id="hero-title" className="hero-title" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring}>
              {c.title}
            </motion.h1>
          </AnimatePresence>
          <p className="hero-detail" data-tone={c.tone} data-raw={c.raw || undefined}>{c.detail}</p>
        </div>
        <Button
          size="lg"
          variant={up ? 'secondary' : 'primary'}
          icon={up ? Square : Play}
          loading={busy || (starting && !up)}
          onClick={toggle}
        >
          {up ? 'Stop' : status.killed ? 'Start again' : 'Start'}
        </Button>
      </div>

      <dl className="hero-facts">
        <div className="fact">
          <dt><StatusDot state={dot(status.server.state)} size={7} />Server</dt>
          <dd className="mono">{status.server.state === 'on' ? `127.0.0.1:${status.server.port}` : label(status.server.state)}</dd>
        </div>
        <div className="fact">
          <dt><StatusDot state={dot(status.tunnel.state)} size={7} />Tunnel <span className="fact-mode">{status.tunnel.mode}</span></dt>
          <dd className="mono" title={tunnelHost ?? undefined}>{tunnelHost ?? label(status.tunnel.state)}</dd>
        </div>
        <div className="fact">
          <dt><StatusDot state={status.lastSeenAt && now - status.lastSeenAt < CLAUDE_FRESH_MS ? 'on' : 'off'} size={7} />Claude</dt>
          <dd>{status.lastSeenAt ? `seen ${relTime(status.lastSeenAt, now)}` : 'not yet'}</dd>
        </div>
      </dl>

    </section>
  );
}
const dot = (s: string) => (s === 'on' ? 'on' : s === 'starting' ? 'starting' : s === 'error' ? 'error' : 'off') as 'on' | 'starting' | 'error' | 'off';
const label = (s: string) => ({ off: 'off', starting: 'starting…', error: 'error', on: 'on' })[s] ?? s;

// ---- Sessions ----------------------------------------------------------------------
function Sessions() {
  const sessions = useStore((s) => s.sessions);
  const sorted = useMemo(() => [...sessions].sort((a, b) => b.lastSeenAt - a.lastSeenAt), [sessions]);
  return (
    <Card title="Chats" icon={MessageSquare} count={sessions.length} pad={false}>
      {sorted.length === 0 ? (
        <div className="card-body"><EmptyState compact icon={MessageSquare} title="No chats yet" body="Each claude.ai chat that uses Overclock appears here." /></div>
      ) : (
        <ul className="sess-list">
          <AnimatePresence initial={false}>{sorted.map((s) => <SessionRow key={s.id} s={s} />)}</AnimatePresence>
        </ul>
      )}
    </Card>
  );
}

function SessionRow({ s }: { s: ChatSession }) {
  const now = useNow();
  const multi = useStore((st) => st.settings.accounts.length > 1);
  const fresh = now - s.lastSeenAt < CLAUDE_FRESH_MS;
  return (
    <motion.li className="sess" layout="position" {...listItem}>
      <StatusDot state={fresh ? 'on' : 'off'} size={7} />
      <div className="sess-main">
        <button type="button" className="sess-name" onClick={() => openChat(s.id)}>{multi && !s.label.startsWith(s.accountLabel) && <span className="sess-acct">{s.accountLabel}</span>}{s.label}</button>
        <div className="sess-meta"><span className="num">{relTime(s.lastSeenAt, now)}</span> · <span className="num">{s.calls}</span> calls</div>
      </div>
      <label className="sess-auto" data-on={s.autoApprove || undefined}>
        <span>{s.autoApprove ? 'Auto-approve' : 'Ask'}</span>
        <Switch checked={s.autoApprove} label={`Auto-approve everything from ${s.label}`} onChange={(v) => act((a) => a.setSessionAutoApprove(s.id, v))} />
      </label>
    </motion.li>
  );
}

