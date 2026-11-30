import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, ArrowRight, Check, ExternalLink, FolderOpen, HardDrive, PartyPopper, Play, ShieldCheck } from 'lucide-react';
import type { PermissionMode } from '@core/types';
import { act, useStore } from '../lib/store';
import { connection } from '../lib/derive';
import { useNow } from '../lib/store';
import { spring, springSnap } from '../lib/motion';
import { Button, CopyButton, CopyField, SecretInput, SegmentedControl, StatusDot, Switch } from '../ui/kit';
import { BrandMark } from './Shell';
import { ModePicker } from './Projects';
import { CONNECTOR_STEPS } from './Accounts';

const STEPS = ['Welcome', 'Project folder', 'Permissions', 'Start connection', 'Add to claude.ai', 'Say hello'];
const FIRST_MESSAGE = 'Use Overclock: call get_context and tell me what project you see.';

export function Wizard() {
  const [i, setI] = useState(0);
  const [dir, setDir] = useState(1);
  const go = (n: number) => {
    setDir(n > i ? 1 : -1);
    setI(n);
  };
  const finish = () => act((a) => a.updateSettings({ onboarded: true }));

  return (
    <div className="wizard">
      <header className="wiz-bar">
        <div className="brand"><BrandMark /><span className="brand-name">Overclock</span></div>
        <div className="topbar-spacer" />
        <Button size="sm" variant="ghost" className="no-drag" onClick={finish}>Skip setup</Button>
        <div className="titlebar-controls-space" aria-hidden />
      </header>
      <div className="wiz-body">
        <ol className="wiz-rail" aria-label="Setup progress">
          <motion.span className="wiz-rail-line" aria-hidden initial={false} animate={{ scaleY: i / (STEPS.length - 1) }} transition={spring} />
          {STEPS.map((s, n) => (
            <li key={s} className="wiz-rail-item" data-state={n < i ? 'done' : n === i ? 'now' : 'todo'} aria-current={n === i ? 'step' : undefined}>
              <span className="wiz-rail-dot">
                <AnimatePresence mode="popLayout" initial={false}>
                  {n < i ? (
                    <motion.span key="c" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} transition={springSnap} style={{ display: 'grid' }}>
                      <Check size={12} strokeWidth={3} />
                    </motion.span>
                  ) : (
                    <motion.span key="n" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="num">{n + 1}</motion.span>
                  )}
                </AnimatePresence>
              </span>
              <span className="wiz-rail-label">{s}</span>
            </li>
          ))}
        </ol>
        <main className="wiz-main">
          {/* Enter-only keyed remount; direction tells the user which way they moved. */}
          <motion.div
              key={i}
              className="wiz-step"
              initial={{ opacity: 0, x: 20 * dir }}
              animate={{ opacity: 1, x: 0 }}
              transition={spring}
            >
              {i === 0 && <Welcome next={() => go(1)} />}
              {i === 1 && <PickFolder next={() => go(2)} back={() => go(0)} />}
              {i === 2 && <Permissions next={() => go(3)} back={() => go(1)} />}
              {i === 3 && <StartConn next={() => go(4)} back={() => go(2)} />}
              {i === 4 && <AddConnector next={() => go(5)} back={() => go(3)} />}
              {i === 5 && <Hello back={() => go(4)} finish={finish} />}
            </motion.div>
        </main>
      </div>
    </div>
  );
}

function StepFrame({ title, lead, children, back, next, nextLabel = 'Continue', nextDisabled, nextLoading }: {
  title: string; lead: ReactNode; children?: ReactNode; back?: () => void; next?: () => void; nextLabel?: string; nextDisabled?: boolean; nextLoading?: boolean;
}) {
  return (
    <>
      <h1 className="wiz-title">{title}</h1>
      <p className="wiz-lead">{lead}</p>
      {children && <div className="wiz-content">{children}</div>}
      <div className="wiz-nav">
        {back ? <Button variant="ghost" icon={ArrowLeft} onClick={back}>Back</Button> : <span />}
        {next && <Button variant="primary" size="lg" iconRight={ArrowRight} disabled={nextDisabled} loading={nextLoading} onClick={next} data-autofocus>{nextLabel}</Button>}
      </div>
    </>
  );
}

function Welcome({ next }: { next: () => void }) {
  return (
    <StepFrame title="Give Claude hands on this computer" lead="Overclock lets claude.ai work with files, run commands and hand jobs to other chats, all from your normal claude.ai chat. Setup takes about two minutes." next={next} nextLabel="Get started">
      <div className="safety">
        <ShieldCheck size={18} strokeWidth={2} className="safety-icon" aria-hidden />
        <div>
          <div className="safety-title">What Claude will be able to do</div>
          <p>Read and change files <strong>inside the folder you pick</strong>, and run commands <strong>you approve</strong>. It can’t reach anything outside that folder. You see the exact command or change before it happens, and the kill switch stops everything at once.</p>
        </div>
      </div>
    </StepFrame>
  );
}

function PickFolder({ next, back }: { next: () => void; back: () => void }) {
  const projects = useStore((s) => s.settings.projects);
  const activeId = useStore((s) => s.settings.activeProjectId);
  const active = projects.find((p) => p.id === activeId) ?? projects[0];
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    setBusy(true);
    const root = await act((a) => a.pickFolder());
    if (root) {
      const name = root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'project';
      const p = await act((a) => a.addProject({ name, kind: 'local', root, mode: 'ask' }));
      if (p) await act((a) => a.setActiveProject(p.id));
    }
    setBusy(false);
  };
  return (
    <StepFrame title="Pick a project folder" lead="Claude works inside this folder. Choose the project you want help with; you can add more, including folders over SSH, later." back={back} next={next} nextDisabled={!active}>
      <AnimatePresence mode="popLayout" initial={false}>
        {active ? (
          <motion.div key={active.id} className="picked" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={spring}>
            <span className="picked-icon"><HardDrive size={18} /></span>
            <div className="picked-text">
              <div className="picked-name">{active.name}</div>
              <div className="picked-root mono" title={active.root}>{active.root}</div>
            </div>
            <Button size="sm" variant="ghost" icon={FolderOpen} loading={busy} onClick={pick}>Change</Button>
          </motion.div>
        ) : (
          <motion.button key="pick" type="button" className="drop" onClick={pick} disabled={busy} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={spring}>
            <FolderOpen size={22} strokeWidth={1.75} aria-hidden />
            <span className="drop-title">{busy ? 'Waiting for the folder picker…' : 'Choose a folder'}</span>
            <span className="drop-sub">Opens your system’s folder picker</span>
          </motion.button>
        )}
      </AnimatePresence>
    </StepFrame>
  );
}

function Permissions({ next, back }: { next: () => void; back: () => void }) {
  const projects = useStore((s) => s.settings.projects);
  const activeId = useStore((s) => s.settings.activeProjectId);
  const p = projects.find((x) => x.id === activeId) ?? projects[0];
  const [mode, setMode] = useState<PermissionMode>(p?.mode ?? 'ask');
  const set = (m: PermissionMode) => {
    setMode(m);
    if (p) void act((a) => a.updateProject(p.id, { mode: m }));
  };
  return (
    <StepFrame title="How much should Claude ask?" lead="Reading files never asks. Choose what needs your OK. You can change this per project at any time." back={back} next={next}>
      <ModePicker value={mode} onChange={set} full />
      <p className="wiz-note">Start with <strong>Ask first</strong> if you’re unsure. Approvals pop up here with the exact command or diff, and you answer with Y or N.</p>
    </StepFrame>
  );
}

const NGROK_STEPS = [
  { text: <>Create a free account at <span className="mono">dashboard.ngrok.com/signup</span>.</>, url: 'https://dashboard.ngrok.com/signup' },
  { text: <>Open <strong>Your Authtoken</strong> (<span className="mono">dashboard.ngrok.com/get-started/your-authtoken</span>).</>, url: 'https://dashboard.ngrok.com/get-started/your-authtoken' },
  { text: <>Click <strong>Copy</strong> and paste it here.</>, url: null },
];

function StartConn({ next, back }: { next: () => void; back: () => void }) {
  const status = useStore((s) => s.status);
  const hasToken = useStore((s) => s.settings.tunnel.hasNgrokToken);
  const now = useNow();
  const c = connection(status, now);
  const [mode, setMode] = useState<'ngrok' | 'quick'>('ngrok');
  const [busy, setBusy] = useState(false);
  const ready = status.tunnel.state === 'on' && !!status.connectorUrl;
  const idle = status.server.state === 'off' && status.tunnel.state === 'off';
  const start = async () => {
    setBusy(true);
    await act((a) => a.updateSettings({ tunnel: { mode } }));
    await act((a) => a.startServices());
    setBusy(false);
  };
  const line = (label: string, st: string, detail: string) => (
    <li className="boot-line" data-state={st}>
      <StatusDot state={st === 'on' ? 'on' : st === 'starting' ? 'starting' : st === 'error' ? 'error' : 'off'} />
      <span className="boot-line-k">{label}</span>
      <span className="boot-line-v">{detail}</span>
    </li>
  );
  const canStart = mode === 'quick' || hasToken;
  return (
    <StepFrame title="Start the connection" lead="Overclock runs a small server on this computer and opens a secure tunnel so claude.ai can reach it. Nothing else on your network is exposed." back={back} next={next} nextDisabled={!ready}>
      {!ready && (
        <>
          <SegmentedControl
            label="Tunnel"
            full
            value={mode}
            onChange={setMode}
            options={[
              { value: 'ngrok', label: <>ngrok <span className="seg-sub">fixed URL · recommended</span></> },
              { value: 'quick', label: <>Quick <span className="seg-sub">try it now</span></> },
            ]}
          />
          <AnimatePresence mode="popLayout" initial={false}>
            {mode === 'ngrok' ? (
              <motion.div key="ngrok" className="ngrok" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
                <ol className="steps-ol">
                  {NGROK_STEPS.map((s, i) => (
                    <li key={i}>
                      <span className="ngrok-step">
                        <span>{s.text}</span>
                        {s.url && <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => act((a) => a.openExternal(s.url!))}>Open</Button>}
                      </span>
                    </li>
                  ))}
                </ol>
                <SecretInput label="ngrok authtoken" saved={hasToken} placeholder="Paste your ngrok authtoken" onSave={(v) => act((a) => a.updateSettings({ tunnel: { mode: 'ngrok', ngrokToken: v } }))} />
                <p className="wiz-note">Your free dev domain is used automatically. Treat the token like a password; it’s stored encrypted.</p>
              </motion.div>
            ) : (
              <motion.p key="quick" className="set-explain" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
                Try it now, no account needed. The URL changes every time Overclock restarts, so you re-add the connector in claude.ai after a restart.
              </motion.p>
            )}
          </AnimatePresence>
        </>
      )}
      <ul className="boot-lines">
        {line('Local server', status.server.state, status.server.state === 'on' ? `127.0.0.1:${status.server.port}` : status.server.state === 'starting' ? 'starting…' : status.server.error ?? 'off')}
        {line('Tunnel', status.tunnel.state, status.tunnel.state === 'on' ? `${status.tunnel.mode} · open` : status.tunnel.state === 'starting' ? 'opening…' : status.tunnel.error ?? 'off')}
      </ul>
      {c.tone === 'danger' && <p className="wiz-error" role="alert">{c.detail}</p>}
      <AnimatePresence mode="popLayout" initial={false}>
        {ready ? (
          <motion.div key="url" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="wiz-url">
            <div className="wiz-k">Your connector URL</div>
            <CopyField value={status.connectorUrl} large />
          </motion.div>
        ) : (
          (idle || c.tone === 'danger') && (
            <motion.div key="btn" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <Button variant="primary" size="lg" icon={Play} loading={busy} disabled={!canStart} onClick={start} title={canStart ? undefined : 'Paste your ngrok authtoken first'}>
                {c.tone === 'danger' ? 'Try again' : 'Start connection'}
              </Button>
            </motion.div>
          )
        )}
      </AnimatePresence>
    </StepFrame>
  );
}

function AddConnector({ next, back }: { next: () => void; back: () => void }) {
  const url = useStore((s) => s.status.connectorUrl);
  return (
    <StepFrame title="Add Overclock to claude.ai" lead="This connects your claude.ai account to this computer. You only do it once (with a quick tunnel, again after Overclock restarts)." back={back} next={next} nextLabel="I’ve added it">
      <CopyField value={url} large placeholder="Start the connection first" />
      <ol className="steps-ol steps-ol-lg">
        {CONNECTOR_STEPS.map((s, i) => <li key={i}><span>{s}</span></li>)}
      </ol>
      <div className="row">
        <Button icon={ExternalLink} onClick={() => act((a) => a.openExternal('https://claude.ai/settings/connectors'))}>Open claude.ai connectors</Button>
      </div>
      <p className="wiz-note">The Free plan allows one custom connector. Overclock is built to be that one.</p>
    </StepFrame>
  );
}

function LaunchAtLogin() {
  const on = useStore((s) => s.settings.launchAtLogin);
  return (
    <label className="wiz-toggle">
      <Switch checked={on} label="Start Overclock when I log in" onChange={(v) => act((a) => a.updateSettings({ launchAtLogin: v }))} />
      <span>
        <strong>Start Overclock when I log in</strong>
        <span className="wiz-toggle-sub">Runs in the tray and keeps the connector alive.</span>
      </span>
    </label>
  );
}

function Hello({ back, finish }: { back: () => void; finish: () => void }) {
  const lastSeen = useStore((s) => s.status.lastSeenAt);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (lastSeen) setDone(true);
  }, [lastSeen]);
  // Keyed remount (no exit phase): the swap happens while the parent step is itself animating.
  return done ? (
    <motion.div key="ok" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={spring}>
      <div className="success-badge"><PartyPopper size={22} strokeWidth={1.75} aria-hidden /></div>
      <StepFrame title="Claude is connected" lead="It just called in from claude.ai. You’re set: keep this window around to approve requests, watch activity and run agents." next={finish} nextLabel="Open Overclock">
        <LaunchAtLogin />
      </StepFrame>
    </motion.div>
  ) : (
    <motion.div key="wait">
      <StepFrame title="Say hello from claude.ai" lead="Open a new chat, make sure Overclock is switched on in the tools menu, and send this:" back={back}>
        <div className="first-msg">
          <p>{FIRST_MESSAGE}</p>
          <CopyButton text={FIRST_MESSAGE} label="Copy message" withLabel toast="Message copied" />
        </div>
        <div className="waiting" role="status">
          <span className="waiting-pulse" aria-hidden><StatusDot state="starting" size={9} /></span>
          Waiting for Claude to connect…
        </div>
      </StepFrame>
    </motion.div>
  );
}
