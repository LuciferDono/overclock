import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { backendFor, type Backend } from './backend';
import { ChatStore } from './chats';
import { describeApiError, DEFAULT_WORKER_MODEL, runApiTask } from './apiworker';
import { ANTHROPIC_OUTBOUND_CIDRS, isValidCidr, newSecret, secretEquals } from './net';
import { Notifier, type NotifyLevel } from './notify';
import { ProcessManager } from './processes';
import { McpHttp } from './server';
import { Approvals, Board, Journal, Steps } from './state';
import { fail, guardProject, SERVER_INSTRUCTIONS, TOOLS, transcriptGuide, type ApprovalRequest, type Platform, type ToolCtx, type ToolDef, type ToolHost, type ToolResult } from './tools';
import { Tunnel } from './tunnel';
import type {
  Account,
  ActivityEntry,
  ApprovalDecision,
  ChatSession,
  CoreEvent,
  Project,
  ProjectInput,
  PublicAccount,
  PublicSettings,
  Settings,
  SettingsPatch,
  Snapshot,
  Status,
  Task,
  TaskRunner,
} from './types';
import { Bus, readJson, uid, writeJson } from './util';

export interface SecretCodec {
  encrypt(plain: string): string;
  decrypt(stored: string): string;
}

export interface AppOptions {
  dataDir: string;
  version: string;
  rgPath: string | null;
  cloudflaredPath: string | null;
  codec: SecretCodec;
  platform: Platform & { desktopNotify(title: string, body: string): void };
}

const DEFAULT_PORT = 47821;
const ACTIVITY_MAX = 500;
const SECRET_FIELDS = ['tunnel.namedToken', 'tunnel.ngrokToken', 'notify.telegram.token', 'apiWorkers.apiKey'] as const;

const newAccount = (label: string): Account => ({ id: uid(), label, secret: newSecret(), createdAt: Date.now() });

function defaults(): Settings {
  return {
    port: DEFAULT_PORT,
    accounts: [newAccount('My account')],
    launchAtLogin: false,
    ipAllowlist: { enabled: true, cidrs: [...ANTHROPIC_OUTBOUND_CIDRS] },
    tunnel: { mode: 'quick', autoStart: true, namedToken: '', namedHostname: '', externalUrl: '', ngrokToken: '', ngrokDomain: '' },
    activeProjectId: null,
    projects: [],
    approvalTimeoutSec: 85,
    notify: {
      desktop: true,
      includeContent: false,
      on: { taskDone: true, needsYou: true, failed: true, claudeNotify: true },
      ntfy: { enabled: false, server: 'https://ntfy.sh', topic: `overclock-${uid()}` },
      telegram: { enabled: false, token: '', chatId: '' },
    },
    apiWorkers: { enabled: false, apiKey: '', model: DEFAULT_WORKER_MODEL, maxConcurrent: 2, budgetUsd: 5, spentUsd: 0 },
    appearance: { theme: 'dark', reduceMotion: 'system' },
    transcript: 'compact',
    onboarded: false,
  };
}

function getPath(o: Record<string, unknown>, p: string): unknown {
  return p.split('.').reduce<unknown>((acc, k) => (acc as Record<string, unknown> | undefined)?.[k], o);
}
function setPath(o: Record<string, unknown>, p: string, v: unknown) {
  const keys = p.split('.');
  const last = keys.pop()!;
  const target = keys.reduce<Record<string, unknown>>((acc, k) => acc[k] as Record<string, unknown>, o);
  target[last] = v;
}
function deepMerge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return (patch === undefined ? base : patch) as T;
  const out = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(out[k] ?? {}, v) : v;
  }
  return out as T;
}

export class Overclock implements ToolHost {
  readonly bus = new Bus();
  readonly processes: ProcessManager;
  readonly approvalsQ: Approvals;
  readonly steps: Steps;
  readonly board: Board;
  readonly journal: Journal;
  readonly notifier: Notifier;
  readonly platform: Platform;
  readonly chats: ChatStore;

  private cfg: Settings;
  private http: McpHttp;
  private tunnel: Tunnel;
  /** Live MCP sessions (subset of the saved chats). */
  private sessions = new Map<string, ChatSession>();
  private activityLog: ActivityEntry[] = [];
  private serverState: Status['server'];
  private lastSeenAt: number | null = null;
  private accountSeen = new Map<string, number>();
  private killed = false;
  private backends = new Map<string, Backend>();
  /** Per chat: which approval kinds the user allowed for the rest of that chat. */
  private chatAllowed = new Map<string, Set<string>>();
  private apiRunning = new Map<string, AbortController>();
  private settingsFile: string;
  private logFile: string;

  constructor(private opts: AppOptions) {
    mkdirSync(opts.dataDir, { recursive: true });
    this.settingsFile = path.join(opts.dataDir, 'settings.json');
    this.logFile = path.join(opts.dataDir, 'activity.log');
    this.cfg = this.loadSettings();
    this.platform = opts.platform;
    this.serverState = { state: 'off', port: this.cfg.port };

    this.processes = new ProcessManager(this.bus);
    this.approvalsQ = new Approvals(this.bus);
    this.steps = new Steps(this.bus);
    this.board = new Board(this.bus, opts.dataDir);
    this.journal = new Journal(this.bus, opts.dataDir);
    this.chats = new ChatStore(this.bus, opts.dataDir);
    this.journal.load(this.cfg.activeProjectId);

    this.notifier = new Notifier(
      () => this.cfg.notify,
      {
        status: () => this.phoneStatus(),
        stop: () => void this.killSwitch(),
        denyAll: () => this.approvalsQ.denyAll('phone'),
        onLinked: (chatId) => {
          this.cfg.notify.telegram.chatId = chatId;
          this.cfg.notify.telegram.enabled = true;
          this.saveSettings();
          this.toast('success', 'Telegram linked.');
        },
      },
      (t, b) => opts.platform.desktopNotify(t, b),
    );
    this.notifier.refresh();

    this.tunnel = new Tunnel(opts.cloudflaredPath, () => this.emitStatus());
    this.http = new McpHttp({
      resolveAccount: (secret) => this.resolveAccount(secret),
      allowlist: () => this.cfg.ipAllowlist,
      tunnelMode: () => this.cfg.tunnel.mode,
      createServer: (getId) => this.createMcpServer(getId),
      onSessionStart: (id, server, accountId) => this.sessionStarted(id, server, accountId),
      onSessionEnd: (id) => {
        const s = this.sessions.get(id);
        this.sessions.delete(id);
        this.chatAllowed.delete(id);
        if (s) this.chats.upsertSession({ ...s, live: false, autoApprove: false });
      },
      onAuthorizedRequest: (id) => this.touch(id),
      log: (m) => this.log(m),
    });

    // Fire phone alerts for board outcomes.
    this.bus.onEvent((e) => {
      if (e.type !== 'task') return;
      const t = e.task;
      if (t.state === 'done' && this.cfg.notify.on.taskDone) void this.alert(`${t.shortId} done`, this.cfg.notify.includeContent ? (t.result ?? '').slice(0, 800) : t.title, 'success');
      if (t.state === 'failed' && this.cfg.notify.on.failed) void this.alert(`${t.shortId} failed`, this.cfg.notify.includeContent ? (t.error ?? '') : t.title, 'error');
    });
  }

  // ───────────────────────────── settings ─────────────────────────────

  private loadSettings(): Settings {
    const raw = readJson<(Partial<Settings> & { secret?: string }) | null>(this.settingsFile, null);
    // Settings from before multi-account kept a single top-level secret.
    if (raw?.secret && !raw.accounts?.length) raw.accounts = [{ ...newAccount('My account'), secret: raw.secret }];
    if (raw) delete raw.secret;
    const s = deepMerge(defaults(), raw ?? {});
    s.accounts = (s.accounts ?? []).map((a) => {
      try {
        return { ...a, secret: this.opts.codec.decrypt(a.secret) };
      } catch {
        return { ...a, secret: newSecret() }; // unreadable (keychain changed): issue a fresh one
      }
    });
    if (!s.accounts.length) s.accounts = [newAccount('My account')];
    for (const f of SECRET_FIELDS) {
      const v = getPath(s as unknown as Record<string, unknown>, f);
      if (typeof v === 'string' && v) {
        try {
          setPath(s as unknown as Record<string, unknown>, f, this.opts.codec.decrypt(v));
        } catch {
          setPath(s as unknown as Record<string, unknown>, f, '');
        }
      }
    }
    if (!raw) writeJson(this.settingsFile, this.encrypted(s));
    return s;
  }

  private encrypted(s: Settings) {
    const copy = structuredClone(s) as unknown as Record<string, unknown>;
    for (const f of SECRET_FIELDS) {
      const v = getPath(copy, f);
      if (typeof v === 'string' && v) setPath(copy, f, this.opts.codec.encrypt(v));
    }
    copy.accounts = s.accounts.map((a) => ({ ...a, secret: this.opts.codec.encrypt(a.secret) }));
    return copy;
  }

  private saveSettings() {
    writeJson(this.settingsFile, this.encrypted(this.cfg));
    this.bus.emitEvent({ type: 'settings', settings: this.publicSettings() });
  }

  settings(): Settings {
    return this.cfg;
  }

  publicSettings(): PublicSettings {
    const { accounts, tunnel, notify, apiWorkers, ...rest } = this.cfg;
    const { namedToken, ngrokToken, ...t } = tunnel;
    const { token, ...tg } = notify.telegram;
    const { apiKey, ...api } = apiWorkers;
    return {
      ...structuredClone(rest),
      accounts: accounts.map((a) => this.publicAccount(a)),
      tunnel: { ...t, hasNamedToken: !!namedToken, hasNgrokToken: !!ngrokToken },
      notify: { ...structuredClone(notify), telegram: { ...tg, hasToken: !!token, linkCode: this.notifier?.linkCode ?? null } },
      apiWorkers: { ...api, hasApiKey: !!apiKey },
    };
  }

  async updateSettings(patch: SettingsPatch): Promise<PublicSettings> {
    const before = this.cfg;
    if (patch.ipAllowlist?.cidrs) {
      const bad = patch.ipAllowlist.cidrs.filter((c) => !isValidCidr(c));
      if (bad.length) throw new Error(`Not a valid address range: ${bad.join(', ')}`);
    }
    if (patch.port !== undefined && (!Number.isInteger(patch.port) || patch.port < 1024 || patch.port > 65535)) throw new Error('Port must be between 1024 and 65535.');
    if (patch.approvalTimeoutSec !== undefined) patch.approvalTimeoutSec = Math.min(95, Math.max(10, Math.round(patch.approvalTimeoutSec)));
    const next = deepMerge(before, patch);
    if (patch.notify?.telegram?.token !== undefined && patch.notify.telegram.token !== before.notify.telegram.token) next.notify.telegram.chatId = '';
    this.cfg = next;
    this.saveSettings();
    this.notifier.refresh();

    const running = this.serverState.state === 'on';
    if (running && patch.port !== undefined && patch.port !== before.port) await this.startServices();
    else if (running && patch.tunnel && JSON.stringify(next.tunnel) !== JSON.stringify(before.tunnel)) this.tunnel.start(next.tunnel, this.serverState.port);
    this.emitStatus();
    this.pumpApiWorkers();
    return this.publicSettings();
  }

  private publicAccount(a: Account): PublicAccount {
    return { id: a.id, label: a.label, createdAt: a.createdAt, lastSeenAt: this.accountSeen.get(a.id) ?? null };
  }

  /** Constant-time lookup of the account that owns a connector secret. */
  resolveAccount(secret: string): string | null {
    let found: string | null = null;
    for (const a of this.cfg.accounts) if (secretEquals(secret, a.secret)) found = a.id; // no early exit
    return found;
  }

  addAccount(label: string): PublicAccount {
    const a = newAccount(label.trim().slice(0, 40) || `Account ${this.cfg.accounts.length + 1}`);
    this.cfg.accounts.push(a);
    this.saveSettings();
    this.emitStatus();
    return this.publicAccount(a);
  }

  renameAccount(id: string, label: string) {
    const a = this.cfg.accounts.find((x) => x.id === id);
    if (!a) throw new Error('Unknown account.');
    a.label = label.trim().slice(0, 40) || a.label;
    this.saveSettings();
    this.emitStatus();
  }

  async rotateAccount(id: string) {
    const a = this.cfg.accounts.find((x) => x.id === id);
    if (!a) throw new Error('Unknown account.');
    a.secret = newSecret();
    this.saveSettings();
    await this.http.closeAccount(id); // chats holding the old URL are cut off
    this.emitStatus();
    this.toast('info', `New URL for ${a.label}. Update the connector in that claude.ai account.`);
  }

  async removeAccount(id: string) {
    if (this.cfg.accounts.length <= 1) throw new Error('Keep at least one account.');
    const a = this.cfg.accounts.find((x) => x.id === id);
    if (!a) return;
    this.cfg.accounts = this.cfg.accounts.filter((x) => x.id !== id);
    this.saveSettings();
    await this.http.closeAccount(id);
    this.emitStatus();
    this.toast('info', `${a.label} removed. Its connector URL no longer works.`);
  }

  rotateSecret() {
    return this.rotateAccount(this.cfg.accounts[0]!.id);
  }

  // ───────────────────────────── projects ─────────────────────────────

  project(): Project | null {
    return this.cfg.projects.find((p) => p.id === this.cfg.activeProjectId) ?? null;
  }

  backend(): Backend {
    const p = this.project();
    if (!p) throw new Error('No project is active.');
    let b = this.backends.get(p.id);
    if (!b) {
      b = backendFor(p, this.opts.rgPath);
      this.backends.set(p.id, b);
    }
    return b;
  }

  addProject(input: ProjectInput): Project {
    if (!input.root.trim()) throw new Error('Choose a folder.');
    if (input.kind === 'ssh' && !input.ssh?.host) throw new Error('Enter the SSH host.');
    const p: Project = {
      id: uid(),
      name: input.name.trim() || path.basename(input.root) || input.root,
      kind: input.kind,
      root: input.kind === 'local' ? path.resolve(input.root) : input.root.trim(),
      ssh: input.kind === 'ssh' ? input.ssh : undefined,
      related: (input.related ?? []).map((r) => path.resolve(r)),
      mode: input.mode ?? 'ask',
      createdAt: Date.now(),
    };
    this.cfg.projects.push(p);
    if (!this.cfg.activeProjectId) this.setActiveProject(p.id);
    else this.saveSettings();
    return p;
  }

  updateProject(id: string, patch: Partial<ProjectInput>): Project {
    const p = this.cfg.projects.find((x) => x.id === id);
    if (!p) throw new Error('Unknown project.');
    Object.assign(p, {
      ...(patch.name !== undefined && { name: patch.name.trim() || p.name }),
      ...(patch.root !== undefined && { root: p.kind === 'local' ? path.resolve(patch.root) : patch.root }),
      ...(patch.ssh !== undefined && { ssh: patch.ssh }),
      ...(patch.related !== undefined && { related: patch.related.map((r) => path.resolve(r)) }),
      ...(patch.mode !== undefined && { mode: patch.mode }),
    });
    this.backends.delete(id);
    this.saveSettings();
    return p;
  }

  removeProject(id: string) {
    this.cfg.projects = this.cfg.projects.filter((p) => p.id !== id);
    this.backends.delete(id);
    if (this.cfg.activeProjectId === id) this.setActiveProject(this.cfg.projects[0]?.id ?? null);
    else this.saveSettings();
  }

  setActiveProject(id: string | null) {
    if (id && !this.cfg.projects.some((p) => p.id === id)) throw new Error('Unknown project.');
    this.cfg.activeProjectId = id;
    this.saveSettings();
    this.journal.load(id);
  }

  // ───────────────────────────── services ─────────────────────────────

  async startServices() {
    this.killed = false;
    await this.http.stop();
    this.serverState = { state: 'starting', port: this.cfg.port };
    this.emitStatus();
    let port = 0;
    let lastErr = '';
    for (let p = this.cfg.port; p < this.cfg.port + 10 && !port; p++) {
      try {
        port = await this.http.start(p);
      } catch (e) {
        lastErr = (e as Error).message;
      }
    }
    if (!port) {
      this.serverState = { state: 'error', port: this.cfg.port, error: `Could not open a local port: ${lastErr}` };
      return this.emitStatus();
    }
    this.serverState = { state: 'on', port };
    this.tunnel.start(this.cfg.tunnel, port);
    this.emitStatus();
  }

  async stopServices() {
    this.tunnel.stop();
    await this.http.stop();
    this.sessions.clear();
    this.chats.markAllOffline();
    this.serverState = { state: 'off', port: this.cfg.port };
    this.emitStatus();
  }

  /** Stops everything at once: tunnel, server, commands, API workers, pending approvals. */
  async killSwitch() {
    this.killed = true;
    this.approvalsQ.denyAll('kill');
    for (const c of this.apiRunning.values()) c.abort();
    this.processes.stopAll();
    await this.stopServices();
    this.killed = true;
    this.emitStatus();
    this.toast('warn', 'Kill switch: everything stopped.');
  }

  async dispose() {
    this.chats.flush();
    this.notifier.stopPolling();
    for (const c of this.apiRunning.values()) c.abort();
    this.processes.stopAll();
    await this.stopServices();
  }

  status(): Status {
    const t = this.tunnel.status;
    const base = t.state === 'on' && t.url && this.serverState.state === 'on' ? t.url : null;
    const connectors = this.cfg.accounts.map((a) => ({ accountId: a.id, label: a.label, url: base ? `${base}/mcp/${a.secret}` : null }));
    return {
      server: this.serverState,
      tunnel: { state: t.state, url: t.url, mode: this.cfg.tunnel.mode, error: t.error, binaryFound: this.tunnel.binaryFound },
      connectorUrl: connectors[0]?.url ?? null,
      connectors,
      lastSeenAt: this.lastSeenAt,
      killed: this.killed,
    };
  }

  private emitStatus() {
    this.bus.emitEvent({ type: 'status', status: this.status() });
  }

  // ───────────────────────────── MCP sessions ─────────────────────────────

  private createMcpServer(getId: () => string | undefined): McpServer {
    // Recording wording follows the transcript setting at the time the chat connects.
    const guide = transcriptGuide(this.cfg.transcript);
    const instructions = guide ? SERVER_INSTRUCTIONS.replace('\n\n', `\n\n${guide.instruction}\n`) : SERVER_INSTRUCTIONS;
    const server = new McpServer({ name: 'overclock', title: 'Overclock', version: this.opts.version }, { instructions });
    for (const def of TOOLS) {
      if (def.name === 'record_turn' && !guide) continue;
      server.registerTool(
        def.name,
        {
          title: def.title,
          description: def.name === 'record_turn' && guide ? guide.description : def.description,
          inputSchema: def.input,
          annotations: { title: def.title, readOnlyHint: !!def.readOnly, destructiveHint: !!def.destructive, openWorldHint: false },
        },
        async (args: Record<string, unknown>, extra: { signal: AbortSignal; requestId: string | number }) => {
          const id = getId();
          const s = id ? this.sessions.get(id) : undefined;
          const dropped = this.http.signalFor(id, extra.requestId);
          const signal = dropped ? AbortSignal.any([extra.signal, dropped]) : extra.signal;
          const ctx: ToolCtx = { sessionId: id ?? null, sessionLabel: s?.label ?? 'Chat', signal };
          if (s) s.calls++;
          return (await this.callTool(def, args, ctx)) as never;
        },
      );
    }
    return server;
  }

  private sessionStarted(id: string, server: McpServer, accountId: string) {
    const client = server.server.getClientVersion();
    const acc = this.cfg.accounts.find((a) => a.id === accountId);
    const accountLabel = acc?.label ?? 'Account';
    const n = ++this.chats.seq;
    const s: ChatSession = {
      id,
      label: this.cfg.accounts.length > 1 ? `${accountLabel} · Chat ${n}` : `Chat ${n}`,
      accountId,
      accountLabel,
      clientName: client?.name ?? 'unknown client',
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
      calls: 0,
      autoApprove: false,
      live: true,
      messageCount: 0,
    };
    this.sessions.set(id, s);
    this.chats.upsertSession(s);
  }

  private touch(id: string | undefined) {
    const first = this.lastSeenAt === null;
    this.lastSeenAt = Date.now();
    const s = id ? this.sessions.get(id) : undefined;
    if (s) {
      this.accountSeen.set(s.accountId, this.lastSeenAt);
      s.lastSeenAt = this.lastSeenAt;
      this.chats.upsertSession(s);
    }
    if (first) {
      this.toast('success', 'Claude connected.');
      this.emitStatus();
    } else this.emitStatus();
  }

  setSessionAutoApprove(id: string, on: boolean, kind?: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    const set = this.chatAllowed.get(id) ?? new Set<string>();
    if (!on) set.clear();
    else if (kind) set.add(kind);
    else ['write', 'exec', 'desktop'].forEach((k) => set.add(k));
    this.chatAllowed.set(id, set);
    s.autoApprove = set.size > 0;
    this.chats.upsertSession(s);
  }

  async callTool(def: ToolDef, args: Record<string, unknown>, ctx: ToolCtx): Promise<ToolResult> {
    if (this.killed) return fail('Overclock is stopped (kill switch).');
    if (def.quiet) {
      const parsed = z.object(def.input).safeParse(args);
      if (!parsed.success) return fail(`Invalid input: ${parsed.error.message}`);
      return def.run(parsed.data as never, ctx, this).catch((e: Error) => fail(e.message));
    }
    const blocked = guardProject(def.name, this);
    if (blocked) return fail(blocked);
    // Validate and apply defaults here too, so every entry point gets the same checked input.
    const parsed = z.object(def.input).safeParse(args);
    if (!parsed.success) return fail(`Invalid input: ${parsed.error.message}`);
    const input = parsed.data as Record<string, unknown>;
    return this.activity(ctx, def.name, safeSummary(def, input), () => def.run(input as never, ctx, this), input).catch((e: Error) => fail(e.message));
  }

  /** Wraps a tool run in an activity-feed entry. */
  async activity<T>(ctx: ToolCtx, tool: string, summary: string, fn: () => Promise<T>, input?: unknown): Promise<T> {
    const entry: ActivityEntry = {
      id: uid(),
      sessionId: ctx.sessionId,
      sessionLabel: ctx.sessionLabel,
      tool,
      summary: summary.slice(0, 300),
      state: 'running',
      startedAt: Date.now(),
      taskId: ctx.taskId,
      input: input === undefined ? undefined : compactInput(input),
    };
    ctx.activityId = entry.id;
    ctx.meta = {};
    this.pushActivity(entry);
    try {
      const r = await fn();
      const res = r as unknown as ToolResult;
      const first = res?.content?.[0];
      const errText = res?.isError && first?.type === 'text' ? first.text : undefined;
      entry.state = errText ? (errText.startsWith('Denied') ? 'denied' : 'error') : 'ok';
      if (errText) entry.error = errText.slice(0, 1000);
      const out = (res?.content ?? []).map((c) => (c.type === 'text' ? c.text : '[image]')).join('\n');
      if (out) entry.output = out.length > 6000 ? `${out.slice(0, 6000)}\n…` : out;
      if (ctx.meta.diff) {
        entry.diff = ctx.meta.diff.length > 60_000 ? `${ctx.meta.diff.slice(0, 60_000)}\n…` : ctx.meta.diff;
        entry.stat = diffStat(ctx.meta.diff);
      }
      return r;
    } catch (e) {
      entry.state = 'error';
      entry.error = (e as Error).message;
      throw e;
    } finally {
      entry.endedAt = Date.now();
      this.pushActivity(entry);
      this.writeLog(entry);
    }
  }

  recordMessage(ctx: ToolCtx, role: 'user' | 'assistant', text: string, title?: string, kind: 'verbatim' | 'recap' = 'verbatim') {
    if (!ctx.sessionId) return; // API workers have no conversation
    const s = this.sessions.get(ctx.sessionId);
    if (!s) return;
    if (title?.trim() && !s.title) s.title = title.trim().slice(0, 80);
    this.chats.addMessage(ctx.sessionId, role, text, kind);
    s.messageCount = this.chats.get(ctx.sessionId)?.messageCount ?? s.messageCount;
    if (role === 'assistant' && this.cfg.notify.on.taskDone && this.cfg.notify.includeContent) {
      void this.alert(`${s.title ?? s.label}`, text.slice(0, 600), 'success');
    }
  }

  renameChat(id: string, title: string) {
    const live = this.sessions.get(id);
    if (live) live.title = title.trim().slice(0, 80) || undefined;
    this.chats.rename(id, title);
  }

  deleteChat(id: string) {
    this.chats.delete(id);
  }

  importClaudeExport(conversations: unknown) {
    return this.chats.importExport(conversations, new Set(TOOLS.map((t) => t.name)));
  }

  private pushActivity(e: ActivityEntry) {
    const i = this.activityLog.findIndex((x) => x.id === e.id);
    if (i >= 0) this.activityLog[i] = e;
    else {
      this.activityLog.push(e);
      if (this.activityLog.length > ACTIVITY_MAX) this.activityLog.shift();
    }
    this.chats.recordActivity(e);
    this.bus.emitEvent({ type: 'activity', entry: { ...e } });
  }

  clearActivity() {
    this.activityLog = this.activityLog.filter((e) => e.state === 'running');
  }

  private writeLog(e: ActivityEntry) {
    try {
      if ((statSync(this.logFile, { throwIfNoEntry: false })?.size ?? 0) > 5 * 1024 * 1024) renameSync(this.logFile, `${this.logFile}.1`);
      appendFileSync(this.logFile, `${JSON.stringify(e)}\n`);
    } catch {
      /* logging must never break tools */
    }
  }

  private log(msg: string) {
    this.writeLog({ id: uid(), sessionId: null, sessionLabel: 'system', tool: 'log', summary: msg, state: 'ok', startedAt: Date.now() });
  }

  // ───────────────────────────── approvals ─────────────────────────────

  async approve(req: ApprovalRequest, ctx: ToolCtx): Promise<true | string> {
    if (this.killed) return 'Denied: Overclock is stopped.';
    const p = this.project();
    const mode = p?.mode ?? 'ask';
    const s = ctx.sessionId ? this.sessions.get(ctx.sessionId) : undefined;
    if (!req.sensitive) {
      if (mode === 'auto-all') return true;
      if (mode === 'auto-edits' && req.kind === 'write') return true;
      if (s && this.chatAllowed.get(s.id)?.has(req.kind)) return true;
    }

    const timeoutMs = this.cfg.approvalTimeoutSec * 1000;
    const pending = this.approvalsQ.request(
      { ...req, sessionId: ctx.sessionId, sessionLabel: ctx.sessionLabel, projectName: p?.name ?? '', activityId: ctx.activityId },
      timeoutMs,
      ctx.signal,
    );
    // Only ping the phone if nobody answers at the desk within a few seconds.
    const ping = setTimeout(() => {
      if (!this.cfg.notify.on.needsYou) return;
      const detail = this.cfg.notify.includeContent ? (req.command ? `\n${req.command.slice(0, 300)}` : req.path ? `\n${req.path}` : '') : '';
      void this.alert('Approval needed', `${ctx.sessionLabel}: ${req.title}${detail}`, 'warn');
    }, 8000);
    const d = await pending;
    clearTimeout(ping);
    if (d === 'allow') return true;
    if (d === 'allow-chat') {
      // Scoped to this kind of action only (allowing an edit does not allow commands).
      if (s && !req.sensitive) this.setSessionAutoApprove(s.id, true, req.kind);
      return true;
    }
    if (d === 'expired') return `Denied: the user did not respond within ${this.cfg.approvalTimeoutSec}s. Ask them in chat whether to try again.`;
    return 'Denied by the user. Do not retry the same action; ask the user what they want instead.';
  }

  decideApproval(id: string, d: ApprovalDecision) {
    this.approvalsQ.decide(id, d, 'user');
  }

  // ───────────────────────────── workers ─────────────────────────────

  onTaskQueued() {
    this.pumpApiWorkers();
  }

  createTask(input: { title: string; brief: string; runner: TaskRunner }): Task {
    if (!input.title.trim() || !input.brief.trim()) throw new Error('A task needs a title and a brief.');
    if (input.runner === 'api' && !(this.cfg.apiWorkers.enabled && this.cfg.apiWorkers.apiKey)) throw new Error('Turn on API workers and add a key first.');
    const t = this.board.create(input.title.trim(), input.brief.trim(), input.runner, 'You');
    this.pumpApiWorkers();
    return t;
  }

  cancelTask(id: string) {
    const t = this.board.find(id);
    if (!t) return;
    this.board.cancel(t.id);
    this.apiRunning.get(t.id)?.abort();
  }

  retryTask(id: string) {
    this.board.retry(id);
    this.pumpApiWorkers();
  }

  workerPrompt(t: Task): string {
    return `You are an Overclock worker. Use the Overclock connector: call claim_task with id "${t.shortId}", do the task it gives you with the Overclock tools, post report_progress at milestones, and finish with submit_result.`;
  }

  resumePrompt(): string {
    return this.journal.handoff
      ? 'Continue earlier work with Overclock: call get_context, then read_handoff, and pick up from the "Next" list. Check with me before anything risky.'
      : 'Use Overclock: call get_context and tell me what you can see.';
  }

  private pumpApiWorkers() {
    const api = this.cfg.apiWorkers;
    if (!api.enabled || !api.apiKey || this.killed) return;
    while (this.apiRunning.size < Math.max(1, api.maxConcurrent)) {
      const t = this.board.nextQueued('api');
      if (!t) return;
      if (this.overBudget()) {
        this.board.finish(t.id, false, 'API worker budget reached. Raise it in Overclock settings, then retry.');
        continue;
      }
      const ac = new AbortController();
      this.apiRunning.set(t.id, ac);
      this.board.claim(t.id, `API worker ${t.shortId}`);
      runApiTask(t, this, { activity: (c, n, s, f, i) => this.activity(c, n, s, f, i), spend: (usd) => this.spend(usd), overBudget: () => this.overBudget() }, ac.signal)
        .then((result) => this.board.finish(t.id, true, result))
        .catch((e) => this.board.finish(t.id, false, ac.signal.aborted ? 'Cancelled.' : describeApiError(e)))
        .finally(() => {
          this.apiRunning.delete(t.id);
          this.pumpApiWorkers();
        });
    }
  }

  private spend(usd: number) {
    this.cfg.apiWorkers.spentUsd = Math.round((this.cfg.apiWorkers.spentUsd + usd) * 1e6) / 1e6;
    this.saveSettings();
  }

  private overBudget() {
    const a = this.cfg.apiWorkers;
    return a.budgetUsd > 0 && a.spentUsd >= a.budgetUsd;
  }

  // ───────────────────────────── notifications ─────────────────────────────

  async claudeNotify(title: string, message: string, level: NotifyLevel) {
    if (!this.cfg.notify.on.claudeNotify) return;
    await this.alert(title, message, level);
  }

  private alert(title: string, body: string, level: NotifyLevel) {
    return this.notifier.send(title, body, level);
  }

  async testNotification() {
    await this.notifier.send('Overclock test', 'Notifications are working.', 'info');
  }

  private phoneStatus(): string {
    const st = this.status();
    const running = this.board.list().filter((t) => t.state === 'running');
    const queued = this.board.list().filter((t) => t.state === 'queued');
    const procs = this.processes.list().filter((p) => p.state === 'running');
    const ago = st.lastSeenAt ? `${Math.round((Date.now() - st.lastSeenAt) / 1000)}s ago` : 'never';
    return [
      `Connection: server ${st.server.state}, tunnel ${st.tunnel.state}${st.killed ? ' (kill switch on)' : ''}`,
      `Claude last seen: ${ago}`,
      `Project: ${this.project()?.name ?? 'none'}`,
      `Pending approvals: ${this.approvalsQ.pendingCount()}, steps for you: ${this.steps.pendingCount()}`,
      `Tasks: ${running.length} running, ${queued.length} queued`,
      running.length ? running.map((t) => `• ${t.shortId} ${t.title}`).join('\n') : '',
      procs.length ? `Commands running: ${procs.map((p) => p.command.slice(0, 40)).join('; ')}` : '',
      this.journal.plan ? `Plan: ${this.journal.plan.goal} (${this.journal.plan.steps.filter((s) => s.state === 'done').length}/${this.journal.plan.steps.length})` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  toast(level: 'info' | 'success' | 'warn' | 'error', message: string) {
    this.bus.emitEvent({ type: 'toast', toast: { id: uid(), level, message } });
  }

  // ───────────────────────────── snapshot ─────────────────────────────

  snapshot(): Snapshot {
    return {
      status: this.status(),
      settings: this.publicSettings(),
      sessions: this.chats.sessions(),
      messages: this.chats.messages(),
      activity: this.activityLog.map((e) => ({ ...e })),
      approvals: this.approvalsQ.list(),
      steps: this.steps.list(),
      tasks: this.board.list(),
      plan: this.journal.plan,
      handoff: this.journal.handoff,
      processes: this.processes.list(),
      version: this.opts.version,
    };
  }

  onEvent(cb: (e: CoreEvent) => void) {
    return this.bus.onEvent(cb);
  }
}

/** Tool input for display: long strings (file contents) are clipped. */
function compactInput(input: unknown): string {
  const s = JSON.stringify(input, (_k, v) => (typeof v === 'string' && v.length > 400 ? `${v.slice(0, 400)}… (${v.length} chars)` : v));
  return s.length > 3000 ? `${s.slice(0, 3000)}…` : s;
}

function diffStat(diff: string) {
  let added = 0;
  let removed = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+') && !l.startsWith('+++')) added++;
    else if (l.startsWith('-') && !l.startsWith('---')) removed++;
  }
  return { added, removed };
}

function safeSummary(def: ToolDef, args: Record<string, unknown>) {
  try {
    return def.summary(args as never) || def.name;
  } catch {
    return def.name;
  }
}
