import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell, Bot, Check, Info, KeyRound, Link2, MessagesSquare, Monitor, Moon, Palette, Plus, Send, ShieldCheck, Sparkles, Sun, Timer, Wifi, X,
} from 'lucide-react';
import type { SettingsPatch, TranscriptMode, TunnelMode } from '@core/types';
import { act, useStore } from '../lib/store';
import { usd } from '../lib/format';
import { listItem, spring } from '../lib/motion';
import { Badge, Button, CommitInput, CopyButton, Input, SecretInput, SegmentedControl, Switch } from '../ui/kit';
import { AccountsList, ACCOUNTS_HINT } from './Accounts';
import { ExportImport } from './ChatActions';

const up = (patch: SettingsPatch) => act((a) => a.updateSettings(patch));

const SECTIONS = [
  { id: 'connection', label: 'Connection', icon: Wifi },
  { id: 'conversations', label: 'Conversations', icon: MessagesSquare },
  { id: 'approvals', label: 'Approvals', icon: Timer },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'api', label: 'API workers', icon: Bot },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'about', label: 'About', icon: Info },
] as const;

export function SettingsView() {
  const [active, setActive] = useState<string>('connection');
  useEffect(() => {
    const root = document.getElementById('main');
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActive(vis[0].target.id.replace('set-', ''));
      },
      { root, rootMargin: '-10% 0px -70% 0px' },
    );
    SECTIONS.forEach((s) => {
      const el = document.getElementById(`set-${s.id}`);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, []);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">Changes save as you make them.</p>
        </div>
      </header>
      <div className="settings">
        <nav className="set-nav" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              className="set-nav-item"
              data-on={active === s.id || undefined}
              onClick={() => {
                setActive(s.id);
                document.getElementById(`set-${s.id}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
              }}
            >
              {active === s.id && <motion.span layoutId="set-nav-hl" className="set-nav-hl" transition={spring} />}
              <s.icon size={15} strokeWidth={2} aria-hidden />
              <span>{s.label}</span>
            </button>
          ))}
        </nav>
        <div className="set-body">
          <ConnectionSection />
          <ConversationsSection />
          <ApprovalsSection />
          <NotificationsSection />
          <ApiSection />
          <AppearanceSection />
          <AboutSection />
        </div>
      </div>
    </div>
  );
}

function Section({ id, title, desc, children }: { id: string; title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <section id={`set-${id}`} className="set-sec" aria-labelledby={`set-${id}-h`}>
      <h2 id={`set-${id}-h`} className="set-sec-title">{title}</h2>
      {desc && <p className="set-sec-desc">{desc}</p>}
      <div className="set-card">{children}</div>
    </section>
  );
}

function Row({ label, hint, children, stack, htmlFor }: { label: ReactNode; hint?: ReactNode; children: ReactNode; stack?: boolean; htmlFor?: string }) {
  return (
    <div className="set-row" data-stack={stack || undefined}>
      <div className="set-row-text">
        <label className="set-row-label" htmlFor={htmlFor}>{label}</label>
        {hint && <div className="set-row-hint">{hint}</div>}
      </div>
      <div className="set-row-ctl">{children}</div>
    </div>
  );
}

function NumberInput({ value, min, max, onCommit, suffix, id, step = 1 }: { value: number; min: number; max: number; onCommit: (n: number) => void; suffix?: string; id?: string; step?: number }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const n = Number(draft);
  const bad = draft.trim() === '' || !Number.isFinite(n) || n < min || n > max;
  const commit = () => {
    if (bad) return setDraft(String(value));
    if (n !== value) onCommit(n);
  };
  return (
    <span className="num-input">
      <Input id={id} mono inputMode="decimal" value={draft} invalid={bad} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} step={step} aria-describedby={id ? `${id}-range` : undefined} />
      {suffix && <span className="num-suffix">{suffix}</span>}
      {bad && <span id={id ? `${id}-range` : undefined} className="num-range">{min}–{max}</span>}
    </span>
  );
}

// ---- Connection ------------------------------------------------------------------
const TUNNEL_COPY: Record<TunnelMode, ReactNode> = {
  quick: <>Free and zero setup: good for <strong>trying it out</strong>. Cloudflare hands out a random URL that <strong>changes every time Overclock restarts</strong>, so you re-add the connector in claude.ai after each restart.</>,
  ngrok: <>ngrok (free account): a <strong>fixed address that survives restarts</strong>, so you add the connector once. Paste your authtoken from dashboard.ngrok.com. Recommended for set it and forget it.</>,
  named: <>Your own Cloudflare tunnel with a <strong>fixed hostname</strong>. Create one in the Cloudflare dashboard (Zero Trust → Networks → Tunnels) and paste its token. Also set it and forget it.</>,
  external: <>You run the tunnel or reverse proxy yourself. Overclock only listens on 127.0.0.1 and builds the connector URLs from the public address you enter.</>,
};

function ConnectionSection() {
  const s = useStore((st) => st.settings);
  return (
    <Section id="connection" title="Connection" desc="How claude.ai reaches this computer.">
      <Row label="Tunnel" stack>
        <SegmentedControl
          label="Tunnel mode"
          value={s.tunnel.mode}
          onChange={(mode) => up({ tunnel: { mode } })}
          options={[{ value: 'quick', label: 'Quick' }, { value: 'ngrok', label: 'ngrok' }, { value: 'named', label: 'Cloudflare named' }, { value: 'external', label: 'External' }]}
        />
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p key={s.tunnel.mode} className="set-explain" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
            {TUNNEL_COPY[s.tunnel.mode]}
          </motion.p>
        </AnimatePresence>
      </Row>
      {s.tunnel.mode === 'ngrok' && (
        <>
          <Row label="ngrok authtoken" hint="From dashboard.ngrok.com → Your Authtoken. Stored encrypted, never shown again.">
            <SecretInput label="ngrok authtoken" saved={s.tunnel.hasNgrokToken} placeholder="2abc…_xyz" onSave={(v) => up({ tunnel: { ngrokToken: v } })} />
          </Row>
          <Row label="Reserved domain (optional, paid plans)" hint="Leave empty to use the free dev domain ngrok assigns your account." htmlFor="ngrok-domain">
            <CommitInput id="ngrok-domain" mono value={s.tunnel.ngrokDomain} placeholder="tools.ngrok.app" onCommit={(v) => up({ tunnel: { ngrokDomain: v.trim() } })} />
          </Row>
        </>
      )}
      {s.tunnel.mode === 'named' && (
        <>
          <Row label="Tunnel token" hint="Stored encrypted. Never shown again.">
            <SecretInput label="Tunnel token" saved={s.tunnel.hasNamedToken} placeholder="eyJhIjoi…" onSave={(v) => up({ tunnel: { namedToken: v } })} />
          </Row>
          <Row label="Hostname" hint="The public hostname routed to this tunnel." htmlFor="named-host">
            <CommitInput id="named-host" mono value={s.tunnel.namedHostname} placeholder="overclock.example.com" onCommit={(v) => up({ tunnel: { namedHostname: v.trim() } })} />
          </Row>
        </>
      )}
      {s.tunnel.mode === 'external' && (
        <Row label="Public URL" hint="HTTPS address that forwards to this machine." htmlFor="ext-url">
          <CommitInput id="ext-url" mono value={s.tunnel.externalUrl} placeholder="https://tools.example.com" onCommit={(v) => up({ tunnel: { externalUrl: v.trim() } })} />
        </Row>
      )}
      <Row label="Accounts" hint={ACCOUNTS_HINT} stack>
        <AccountsList />
      </Row>
      <Row label="Start automatically" hint="Bring the connection up when Overclock opens.">
        <Switch label="Start automatically" checked={s.tunnel.autoStart} onChange={(v) => up({ tunnel: { autoStart: v } })} />
      </Row>
      <Row label="Launch at login" hint="Start Overclock when I log in (runs in the tray, keeps the connector alive).">
        <Switch label="Start Overclock when I log in" checked={s.launchAtLogin} onChange={(v) => up({ launchAtLogin: v })} />
      </Row>
      <Row label="Local port" hint="Takes effect the next time the connection starts." htmlFor="port">
        <NumberInput id="port" value={s.port} min={1024} max={65535} onCommit={(port) => up({ port })} />
      </Row>
      <Row label="IP allowlist" hint="Only accept requests coming from these ranges. Anthropic’s published ranges are included by default." stack>
        <div className="row-between">
          <span className="set-inline-label">{s.ipAllowlist.enabled ? 'On' : 'Off: any IP holding a URL can connect'}</span>
          <Switch label="IP allowlist" checked={s.ipAllowlist.enabled} onChange={(v) => up({ ipAllowlist: { enabled: v } })} />
        </div>
        <CidrEditor cidrs={s.ipAllowlist.cidrs} disabled={!s.ipAllowlist.enabled} />
      </Row>
    </Section>
  );
}

const CIDR = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$|^[0-9a-f:]+\/\d{1,3}$/i;
const validCidr = (c: string) => {
  const m = CIDR.exec(c);
  if (!m) return false;
  if (m[1] === undefined) return true; // IPv6, loosely
  return [m[1], m[2], m[3], m[4]].every((o) => +o <= 255) && +m[5] <= 32;
};

function CidrEditor({ cidrs, disabled }: { cidrs: string[]; disabled: boolean }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const add = () => {
    const c = v.trim();
    if (!c) return;
    if (!validCidr(c)) return setErr('Use CIDR notation, like 203.0.113.0/24.');
    if (cidrs.includes(c)) return setErr('Already in the list.');
    setErr(null);
    setV('');
    void up({ ipAllowlist: { cidrs: [...cidrs, c] } });
  };
  return (
    <div className="cidr" data-disabled={disabled || undefined}>
      <ul className="cidr-list">
        <AnimatePresence initial={false}>
          {cidrs.map((c) => (
            <motion.li key={c} className="chip chip-x mono" layout {...listItem}>
              <span className="chip-text">{c}</span>
              <button type="button" className="chip-remove" aria-label={`Remove ${c}`} disabled={disabled} onClick={() => up({ ipAllowlist: { cidrs: cidrs.filter((x) => x !== c) } })}>
                <X size={12} />
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <div className="row">
        <Input mono value={v} disabled={disabled} placeholder="203.0.113.0/24" aria-label="Add CIDR range" invalid={!!err} onChange={(e) => { setV(e.target.value); setErr(null); }} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <Button icon={Plus} disabled={disabled || !v.trim()} onClick={add}>Add</Button>
      </div>
      {err && <div className="field-error" role="alert">{err}</div>}
      {!disabled && cidrs.length === 0 && <div className="field-error">The list is empty, so every request will be refused.</div>}
    </div>
  );
}

// ---- Approvals ---------------------------------------------------------------------
const TRANSCRIPT_COPY: Record<TranscriptMode, string> = {
  compact: 'Your messages, plus a short recap of each reply. Costs a few dozen tokens a turn.',
  full: 'Claude copies every reply in full. Roughly doubles reply length, so you hit claude.ai limits sooner.',
  off: 'Nothing is logged. Tool calls still show up; the conversation stays in claude.ai.',
};

function ConversationsSection() {
  const t = useStore((s) => s.settings.transcript);
  return (
    <Section id="conversations" title="Conversations" desc="What Overclock keeps of each chat, next to its tool calls.">
      <Row label="Transcript" stack>
        <SegmentedControl
          label="Transcript"
          value={t}
          onChange={(transcript) => up({ transcript })}
          options={[{ value: 'compact', label: 'Compact (recommended)' }, { value: 'full', label: 'Full' }, { value: 'off', label: 'Off' }]}
        />
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p key={t} className="set-explain" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
            {TRANSCRIPT_COPY[t]}
          </motion.p>
        </AnimatePresence>
        <span className="set-inline-label">Applies to chats that connect after the change.</span>
      </Row>
      <ExportImport />
    </Section>
  );
}

function ApprovalsSection() {
  const t = useStore((s) => s.settings.approvalTimeoutSec);
  return (
    <Section id="approvals" title="Approvals" desc="Writes and commands wait for you. Reads never ask.">
      <Row
        label="Time to decide"
        htmlFor="ap-timeout"
        hint={<>If you don’t answer in time, the request is denied. The Cloudflare tunnel drops any request after 100 seconds, so the limit is 95.</>}
      >
        <NumberInput id="ap-timeout" value={t} min={10} max={95} suffix="seconds" onCommit={(n) => up({ approvalTimeoutSec: Math.round(n) })} />
      </Row>
    </Section>
  );
}

// ---- Notifications -----------------------------------------------------------------
function NotificationsSection() {
  const n = useStore((s) => s.settings.notify);
  const [linking, setLinking] = useState(false);
  const [testing, setTesting] = useState(false);
  const tg = n.telegram;
  const EVENTS: { k: keyof typeof n.on; label: string }[] = [
    { k: 'needsYou', label: 'Claude needs you (approvals, steps)' },
    { k: 'taskDone', label: 'A task finished' },
    { k: 'failed', label: 'Something failed' },
    { k: 'claudeNotify', label: 'Claude sends a notification' },
  ];
  return (
    <Section id="notifications" title="Notifications" desc="Get pinged when Claude needs you, even away from the desk.">
      <Row label="Desktop notifications">
        <Switch label="Desktop notifications" checked={n.desktop} onChange={(v) => up({ notify: { desktop: v } })} />
      </Row>
      <Row label="Include content" hint="Show the command or file name in the notification. Off keeps lock screens and phones vague.">
        <Switch label="Include content" checked={n.includeContent} onChange={(v) => up({ notify: { includeContent: v } })} />
      </Row>
      <Row label="Notify me when" stack>
        <div className="check-grid">
          {EVENTS.map((e) => (
            <label key={e.k} className="check-row">
              <Switch checked={n.on[e.k]} label={e.label} onChange={(v) => up({ notify: { on: { [e.k]: v } } })} />
              <span>{e.label}</span>
            </label>
          ))}
        </div>
      </Row>

      <div className="set-group-head">
        <span><Send size={14} aria-hidden /> ntfy</span>
        <Switch label="ntfy" checked={n.ntfy.enabled} onChange={(v) => up({ notify: { ntfy: { enabled: v } } })} />
      </div>
      {n.ntfy.enabled && (
        <>
          <Row label="Server" htmlFor="ntfy-server">
            <CommitInput id="ntfy-server" mono value={n.ntfy.server} placeholder="https://ntfy.sh" onCommit={(v) => up({ notify: { ntfy: { server: v.trim() } } })} />
          </Row>
          <Row label="Topic" htmlFor="ntfy-topic" hint="Pick something hard to guess. Anyone who knows it can read your alerts.">
            <CommitInput id="ntfy-topic" mono value={n.ntfy.topic} placeholder="overclock-7f3k2q" onCommit={(v) => up({ notify: { ntfy: { topic: v.trim() } } })} />
          </Row>
        </>
      )}

      <div className="set-group-head">
        <span><Send size={14} aria-hidden /> Telegram</span>
        <Switch label="Telegram" checked={tg.enabled} onChange={(v) => up({ notify: { telegram: { enabled: v } } })} />
      </div>
      {tg.enabled && (
        <>
          <Row label="Bot token" hint="Create a bot with @BotFather and paste its token. Stored encrypted.">
            <SecretInput label="Telegram bot token" saved={tg.hasToken} placeholder="123456:ABC-DEF…" onSave={(v) => up({ notify: { telegram: { token: v } } })} />
          </Row>
          <Row label="Your chat" hint="From your phone you can check status, deny requests and stop everything. Never approve.">
            {tg.chatId ? (
              <div className="row">
                <Badge tone="ok" icon={Check}>Linked</Badge>
                <Button size="sm" variant="ghost" icon={Link2} loading={linking} onClick={async () => { setLinking(true); await act((a) => a.telegramStartLink()); setLinking(false); }}>Relink</Button>
              </div>
            ) : tg.linkCode ? (
              <div className="link-code">
                <span>Send this to your bot:</span>
                <code className="mono link-code-val">/start {tg.linkCode}</code>
                <CopyButton text={`/start ${tg.linkCode}`} label="Copy" toast="Link command copied" />
              </div>
            ) : (
              <Button icon={Link2} disabled={!tg.hasToken} loading={linking} onClick={async () => { setLinking(true); await act((a) => a.telegramStartLink()); setLinking(false); }}>
                Link Telegram
              </Button>
            )}
          </Row>
        </>
      )}
      <Row label="Send a test" hint="Fires one notification on every channel that is on.">
        <Button icon={Bell} loading={testing} onClick={async () => { setTesting(true); await act((a) => a.testNotification()); setTesting(false); }}>Test notification</Button>
      </Row>
    </Section>
  );
}

// ---- API workers -------------------------------------------------------------------
function ApiSection() {
  const w = useStore((s) => s.settings.apiWorkers);
  return (
    <Section
      id="api"
      title="API workers"
      desc={<>Optional. Tasks marked <em>API</em> run unattended with your own Anthropic API key. <strong>This bills the Anthropic API separately from your claude.ai plan.</strong></>}
    >
      <Row label="Enable API workers">
        <Switch label="Enable API workers" checked={w.enabled} onChange={(v) => up({ apiWorkers: { enabled: v } })} />
      </Row>
      <Row label="API key" hint="From console.anthropic.com. Stored encrypted, never shown again.">
        <SecretInput label="Anthropic API key" saved={w.hasApiKey} placeholder="sk-ant-…" onSave={(v) => up({ apiWorkers: { apiKey: v } })} />
      </Row>
      <Row label="Model" htmlFor="api-model">
        <CommitInput id="api-model" mono value={w.model} onCommit={(v) => v.trim() && up({ apiWorkers: { model: v.trim() } })} />
      </Row>
      <Row label="Max at once" hint="How many API tasks may run in parallel." htmlFor="api-max">
        <NumberInput id="api-max" value={w.maxConcurrent} min={1} max={8} onCommit={(n) => up({ apiWorkers: { maxConcurrent: Math.round(n) } })} />
      </Row>
      <Row label="Budget" hint="Stop starting new API work once total spend reaches this. 0 means no cap." htmlFor="api-budget">
        <NumberInput id="api-budget" value={w.budgetUsd} min={0} max={10000} suffix="USD" step={0.5} onCommit={(n) => up({ apiWorkers: { budgetUsd: n } })} />
      </Row>
      <Row label="Spent so far">
        <span className="spent num">
          <strong>{usd(w.spentUsd)}</strong>
          {w.budgetUsd > 0 && <span className="muted"> of {usd(w.budgetUsd)}</span>}
          {w.budgetUsd > 0 && w.spentUsd >= w.budgetUsd && <Badge tone="danger">Budget reached</Badge>}
        </span>
      </Row>
    </Section>
  );
}

// ---- Appearance / About --------------------------------------------------------------
function AppearanceSection() {
  const a = useStore((s) => s.settings.appearance);
  return (
    <Section id="appearance" title="Appearance">
      <Row label="Theme">
        <SegmentedControl
          label="Theme"
          value={a.theme}
          onChange={(theme) => up({ appearance: { theme } })}
          options={[{ value: 'system', label: 'System', icon: Monitor }, { value: 'light', label: 'Light', icon: Sun }, { value: 'dark', label: 'Dark', icon: Moon }]}
        />
      </Row>
      <Row label="Motion" hint="Reduced keeps fades and drops movement.">
        <SegmentedControl
          label="Motion"
          value={a.reduceMotion}
          onChange={(reduceMotion) => up({ appearance: { reduceMotion } })}
          options={[{ value: 'system', label: 'System' }, { value: 'on', label: 'Reduced' }, { value: 'off', label: 'Full', icon: Sparkles }]}
        />
      </Row>
    </Section>
  );
}

function AboutSection() {
  const version = useStore((s) => s.version);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <Section id="about" title="About">
      <div className="about" ref={ref}>
        <div className="about-row"><span>Version</span><span className="mono">{version}</span></div>
        <p className="about-note">
          <ShieldCheck size={14} aria-hidden /> Overclock talks to claude.ai only through the official custom-connector path. It never scripts the claude.ai page.
          The server listens on 127.0.0.1, every request needs your secret, and writes and commands wait for your approval.
        </p>
        <div className="row">
          <Button size="sm" variant="ghost" icon={KeyRound} onClick={() => document.getElementById('set-connection')?.scrollIntoView({ block: 'start' })}>Connection security</Button>
        </div>
      </div>
    </Section>
  );
}
