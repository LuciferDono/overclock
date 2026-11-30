// Shared types between core (Node), main (Electron) and renderer (React).
// Renderer imports these as types only.

export type PermissionMode = 'ask' | 'auto-edits' | 'auto-all';

export interface SshTarget {
  host: string;
  user?: string;
  port?: number;
  identityFile?: string;
}

export interface Project {
  id: string;
  name: string;
  kind: 'local' | 'ssh';
  /** Absolute folder. Local: OS path. SSH: POSIX path on the remote host. */
  root: string;
  ssh?: SshTarget;
  /** Extra folders Claude may read (never write, never run in). Local projects only. */
  related: string[];
  mode: PermissionMode;
  createdAt: number;
}

export type TunnelMode = 'quick' | 'ngrok' | 'named' | 'external';

/** One claude.ai account (or anything else) that may connect. Each has its own connector URL. */
export interface Account {
  id: string;
  label: string;
  /** Persisted encrypted by the shell. */
  secret: string;
  createdAt: number;
}

export interface PublicAccount {
  id: string;
  label: string;
  createdAt: number;
  lastSeenAt: number | null;
}

export interface Settings {
  port: number;
  /** Every account gets its own secret and connector URL. Always at least one. */
  accounts: Account[];
  /** Start Overclock (in the tray) when the user logs in. */
  launchAtLogin: boolean;
  ipAllowlist: { enabled: boolean; cidrs: string[] };
  tunnel: {
    mode: TunnelMode;
    autoStart: boolean;
    namedToken: string;
    namedHostname: string;
    externalUrl: string;
    /** ngrok authtoken. Free ngrok accounts get one fixed dev domain that survives restarts. */
    ngrokToken: string;
    /** Optional: a reserved ngrok domain (paid plans). Empty = the account's assigned dev domain. */
    ngrokDomain: string;
  };
  activeProjectId: string | null;
  projects: Project[];
  approvalTimeoutSec: number;
  notify: {
    desktop: boolean;
    includeContent: boolean;
    on: { taskDone: boolean; needsYou: boolean; failed: boolean; claudeNotify: boolean };
    ntfy: { enabled: boolean; server: string; topic: string };
    telegram: { enabled: boolean; token: string; chatId: string };
  };
  apiWorkers: {
    enabled: boolean;
    apiKey: string;
    model: string;
    maxConcurrent: number;
    /** Stop starting new API work once this many USD were spent in total. 0 = no cap. */
    budgetUsd: number;
    spentUsd: number;
  };
  appearance: { theme: 'system' | 'light' | 'dark'; reduceMotion: 'system' | 'on' | 'off' };
  transcript: TranscriptMode;
  onboarded: boolean;
}

/** Settings as the renderer sees them: secrets replaced by presence flags. */
export interface PublicSettings extends Omit<Settings, 'accounts' | 'apiWorkers' | 'notify' | 'tunnel'> {
  accounts: PublicAccount[];
  tunnel: Omit<Settings['tunnel'], 'namedToken' | 'ngrokToken'> & { hasNamedToken: boolean; hasNgrokToken: boolean };
  notify: Omit<Settings['notify'], 'telegram'> & {
    telegram: { enabled: boolean; hasToken: boolean; chatId: string; linkCode: string | null };
  };
  apiWorkers: Omit<Settings['apiWorkers'], 'apiKey'> & { hasApiKey: boolean };
}

export type ServiceState = 'off' | 'starting' | 'on' | 'error';

export interface Status {
  server: { state: ServiceState; port: number; error?: string };
  tunnel: { state: ServiceState; url: string | null; mode: TunnelMode; error?: string; binaryFound: boolean };
  /** Connector URL of the first account (includes secret path). null until the tunnel is up. */
  connectorUrl: string | null;
  /** One connector URL per account. url is null until the tunnel is up. */
  connectors: { accountId: string; label: string; url: string | null }[];
  /** Last time any authenticated MCP request arrived. */
  lastSeenAt: number | null;
  killed: boolean;
}

export interface ChatSession {
  id: string;
  label: string; // "Chat 1", or "Work · Chat 1" when there are several accounts
  accountId: string;
  accountLabel: string;
  clientName: string;
  createdAt: number;
  lastSeenAt: number;
  calls: number;
  /** Session-wide approval override ("allow everything in this chat"). */
  autoApprove: boolean;
  /** Conversation title Claude set with record_turn (shown instead of the label when present). */
  title?: string;
  /** Connected right now. Saved chats from earlier runs are false. */
  live: boolean;
  /** Messages recorded in this chat. */
  messageCount: number;
}

/** One message of the conversation, recorded by Claude through record_turn. */
export interface ChatMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  /**
   * verbatim: Claude copied it in full. recap: Claude's short recap (compact mode).
   * exact: the real text, imported from the user's official claude.ai data export.
   */
  kind: 'verbatim' | 'recap' | 'exact';
}

/**
 * How Claude logs the conversation into Overclock.
 * compact: your message verbatim when short, a 1-3 sentence recap of each reply (cheap).
 * full: both verbatim (Claude writes every reply twice: costs usage).
 * off: nothing is logged; import the claude.ai export to fill chats in.
 */
export type TranscriptMode = 'compact' | 'full' | 'off';

export interface ImportResult {
  conversations: number;
  matched: number;
  messages: number;
}

export type ActivityState = 'running' | 'ok' | 'error' | 'denied';

export interface ActivityEntry {
  id: string;
  sessionId: string | null; // null = API worker
  sessionLabel: string;
  tool: string;
  summary: string; // one line, e.g. "src/app.ts" or "npm test"
  state: ActivityState;
  startedAt: number;
  endedAt?: number;
  error?: string;
  taskId?: string;
  /** Tool input as compact JSON (truncated), for the expanded row. */
  input?: string;
  /** First part of the tool's text result (truncated), for the expanded row. */
  output?: string;
  /** Unified diff for file writes and edits that were applied. */
  diff?: string;
  /** Lines added/removed by an applied edit. */
  stat?: { added: number; removed: number };
}

export type ApprovalKind = 'exec' | 'write' | 'desktop';
export type ApprovalDecision = 'allow' | 'deny' | 'allow-chat';

export interface Approval {
  id: string;
  kind: ApprovalKind;
  tool: string;
  title: string;
  sessionId: string | null;
  sessionLabel: string;
  projectName: string;
  command?: string;
  cwd?: string;
  path?: string;
  /** Unified diff for edits/writes. */
  diff?: string;
  createdAt: number;
  expiresAt: number;
  /** The activity row this approval belongs to (the tool call that is waiting). */
  activityId?: string;
  state: 'pending' | 'allowed' | 'denied' | 'expired';
  decidedBy?: 'user' | 'phone' | 'timeout' | 'auto' | 'kill';
}

export interface UserStep {
  id: string;
  title: string;
  instructions: string;
  command?: string;
  cwd?: string;
  expect?: string;
  sessionLabel: string;
  createdAt: number;
  state: 'pending' | 'done' | 'declined';
  note?: string;
}

export type TaskState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
export type TaskRunner = 'chat' | 'api';

export interface Task {
  id: string;
  shortId: string; // "T4"
  title: string;
  brief: string;
  runner: TaskRunner;
  state: TaskState;
  createdBy: string; // session label
  claimedBy?: string;
  /** Internal: session id of the claiming worker. */
  claimKey?: string;
  progress: { at: number; note: string }[];
  result?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
  costUsd?: number;
  tokens?: { input: number; output: number };
}

export interface PlanStep {
  id: string;
  text: string;
  state: 'todo' | 'doing' | 'done' | 'blocked';
  note?: string;
}

export interface Plan {
  goal: string;
  steps: PlanStep[];
  sessionLabel: string;
  updatedAt: number;
}

export interface Handoff {
  id: string;
  summary: string;
  done: string[];
  next: string[];
  files: string[];
  sessionLabel: string;
  createdAt: number;
}

export interface ProcInfo {
  id: string;
  command: string;
  cwd: string;
  sessionLabel: string;
  background: boolean;
  state: 'running' | 'exited' | 'killed';
  exitCode?: number | null;
  startedAt: number;
  endedAt?: number;
}

export interface Snapshot {
  status: Status;
  settings: PublicSettings;
  /** Live chats first, then saved chats, newest first. */
  sessions: ChatSession[];
  /** Recorded messages of all chats in `sessions` (each chat capped). */
  messages: ChatMessage[];
  activity: ActivityEntry[];
  approvals: Approval[];
  steps: UserStep[];
  tasks: Task[];
  plan: Plan | null;
  handoff: Handoff | null;
  processes: ProcInfo[];
  version: string;
}

export type Toast = { id: string; level: 'info' | 'success' | 'warn' | 'error'; message: string };

export type CoreEvent =
  | { type: 'status'; status: Status }
  | { type: 'settings'; settings: PublicSettings }
  | { type: 'session'; session: ChatSession }
  | { type: 'session-removed'; id: string }
  | { type: 'message'; message: ChatMessage }
  /** All messages of one chat replaced (after importing the claude.ai export). */
  | { type: 'chat-messages'; sessionId: string; messages: ChatMessage[] }
  | { type: 'activity'; entry: ActivityEntry }
  | { type: 'approval'; approval: Approval }
  | { type: 'step'; step: UserStep }
  | { type: 'task'; task: Task }
  | { type: 'plan'; plan: Plan | null }
  | { type: 'handoff'; handoff: Handoff | null }
  | { type: 'process'; proc: ProcInfo }
  | { type: 'process-output'; id: string; chunk: string }
  | { type: 'toast'; toast: Toast };

/** Patch accepted from the renderer. Secret fields are write-only strings. */
export interface SettingsPatch {
  port?: number;
  launchAtLogin?: boolean;
  ipAllowlist?: Partial<Settings['ipAllowlist']>;
  tunnel?: Partial<Settings['tunnel']>;
  approvalTimeoutSec?: number;
  notify?: {
    desktop?: boolean;
    includeContent?: boolean;
    on?: Partial<Settings['notify']['on']>;
    ntfy?: Partial<Settings['notify']['ntfy']>;
    telegram?: { enabled?: boolean; token?: string };
  };
  apiWorkers?: Partial<Omit<Settings['apiWorkers'], 'spentUsd'>>;
  appearance?: Partial<Settings['appearance']>;
  transcript?: TranscriptMode;
  onboarded?: boolean;
}

export interface ProjectInput {
  name: string;
  kind: 'local' | 'ssh';
  root: string;
  ssh?: SshTarget;
  related?: string[];
  mode?: PermissionMode;
}

/** The API exposed on window.overclock by the preload script. */
export interface OverclockApi {
  snapshot(): Promise<Snapshot>;
  onEvent(cb: (e: CoreEvent) => void): () => void;

  startServices(): Promise<void>;
  stopServices(): Promise<void>;
  killSwitch(): Promise<void>;
  /** Rotates the first account's secret. Prefer rotateAccount. */
  rotateSecret(): Promise<void>;
  addAccount(label: string): Promise<PublicAccount>;
  renameAccount(id: string, label: string): Promise<void>;
  /** New secret for one account; its chats must re-add the connector. */
  rotateAccount(id: string): Promise<void>;
  /** Revokes the account's URL immediately and closes its chats. The last account cannot be removed. */
  removeAccount(id: string): Promise<void>;
  updateSettings(patch: SettingsPatch): Promise<PublicSettings>;

  addProject(input: ProjectInput): Promise<Project>;
  updateProject(id: string, patch: Partial<ProjectInput>): Promise<Project>;
  removeProject(id: string): Promise<void>;
  setActiveProject(id: string): Promise<void>;
  pickFolder(): Promise<string | null>;

  decideApproval(id: string, decision: ApprovalDecision): Promise<void>;
  resolveStep(id: string, outcome: 'done' | 'declined', note?: string): Promise<void>;
  setSessionAutoApprove(sessionId: string, on: boolean): Promise<void>;

  createTask(input: { title: string; brief: string; runner: TaskRunner }): Promise<Task>;
  cancelTask(id: string): Promise<void>;
  retryTask(id: string): Promise<void>;
  /** Copies the worker prompt and opens claude.ai in the browser. */
  startTaskInChat(id: string): Promise<void>;

  clearPlan(): Promise<void>;
  copyResumePrompt(): Promise<void>;
  stopProcess(id: string): Promise<void>;
  processOutput(id: string): Promise<string>;
  clearActivity(): Promise<void>;

  renameChat(id: string, title: string): Promise<void>;
  /** Deletes a saved chat with its messages and tool history. Live chats cannot be deleted. */
  deleteChat(id: string): Promise<void>;
  /** Saves the chat (messages and tool calls) as Markdown via a save dialog. Returns the path or null. */
  exportChat(id: string): Promise<string | null>;
  /** Tool-call history of a saved chat (live chats stream through events). */
  chatActivity(id: string): Promise<ActivityEntry[]>;
  /**
   * Pick the zip (or conversations.json) from claude.ai Settings → Privacy → Export data.
   * Chats that used Overclock get their real messages; nothing else is imported. null if cancelled.
   */
  importClaudeExport(): Promise<ImportResult | null>;

  telegramStartLink(): Promise<string>;
  testNotification(): Promise<void>;

  copyText(text: string): Promise<void>;
  openExternal(url: string): Promise<void>;
}
