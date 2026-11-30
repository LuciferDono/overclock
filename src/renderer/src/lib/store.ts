// Single app store: snapshot + CoreEvent stream + local UI state.
// useSyncExternalStore keeps it tiny; process output lives in a side buffer so
// streaming chunks never re-render the whole tree.
import { useSyncExternalStore } from 'react';
import type {
  ActivityEntry, Approval, ChatMessage, ChatSession, CoreEvent, Handoff, OverclockApi, Plan, ProcInfo,
  PublicSettings, Snapshot, Status, Task, Toast, UserStep,
} from '@core/types';

export type View = 'home' | 'chat' | 'agents' | 'processes' | 'projects' | 'settings';
export const VIEWS: View[] = ['home', 'chat', 'agents', 'processes', 'projects', 'settings'];
export type PanelTab = 'plan' | 'agents' | 'changes' | 'output';

export interface UiState {
  view: View;
  /** Selected chat (ChatSession id). */
  chatId: string | null;
  /** Right panel preference on wide windows. */
  panelOpen: boolean;
  /** Right panel shown as an overlay on narrow windows (< 1180px). */
  panelPeek: boolean;
  panelTab: PanelTab;
  /** Selected process in the Processes page / Output tab. */
  procId: string | null;
  paletteOpen: boolean;
  newTaskOpen: boolean;
  killConfirmOpen: boolean;
  taskId: string | null;
  chatSearch: string;
}

/** Local toasts may carry one action (core toasts never do). */
export type UiToast = Toast & { action?: { label: string; run: () => void } };

export interface State {
  ready: boolean;
  bootError: string | null;
  status: Status;
  settings: PublicSettings;
  sessions: ChatSession[];
  messages: ChatMessage[];
  activity: ActivityEntry[];
  approvals: Approval[];
  steps: UserStep[];
  tasks: Task[];
  plan: Plan | null;
  handoff: Handoff | null;
  processes: ProcInfo[];
  version: string;
  toasts: UiToast[];
  ui: UiState;
}

// ponytail: one flat cap; saved-chat histories loaded on open count toward it. Per-chat caps if it bites.
const ACTIVITY_CAP = 2000;
const OUTPUT_CAP = 200_000;

export const api = (): OverclockApi => window.overclock as OverclockApi;

let state = {
  ready: false,
  bootError: null,
  toasts: [],
  ui: { view: 'home', chatId: null, panelOpen: true, panelPeek: false, panelTab: 'plan', procId: null, paletteOpen: false, newTaskOpen: false, killConfirmOpen: false, taskId: null, chatSearch: '' },
} as unknown as State;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  emit();
}

export const getState = () => state;
/** Selectors must return stable references (a slice of state), not freshly built objects. */
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

export function setUi(patch: Partial<UiState>) {
  set({ ui: { ...state.ui, ...patch } });
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

// ---- toasts --------------------------------------------------------------
const TOAST_MS = { info: 4000, success: 2600, warn: 6000, error: 8000 } as const;
export function pushToast(t: Omit<UiToast, 'id'> & { id?: string }) {
  const toast: UiToast = { id: t.id ?? Math.random().toString(36).slice(2), level: t.level, message: t.message, action: t.action };
  set({ toasts: [...state.toasts.filter((x) => x.id !== toast.id), toast].slice(-4) });
  setTimeout(() => dismissToast(toast.id), TOAST_MS[toast.level] + (toast.action ? 4000 : 0));
}
export function dismissToast(id: string) {
  if (state.toasts.some((t) => t.id === id)) set({ toasts: state.toasts.filter((t) => t.id !== id) });
}

/** Run an API call; surface failures as an error toast instead of an unhandled rejection. */
export async function act<T>(fn: (a: OverclockApi) => Promise<T>, okMessage?: string): Promise<T | undefined> {
  try {
    const r = await fn(api());
    if (okMessage) pushToast({ level: 'success', message: okMessage });
    return r;
  } catch (e) {
    pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) });
    return undefined;
  }
}

// ---- process output side buffer -------------------------------------------
const output = new Map<string, string>();
const outListeners = new Map<string, Set<() => void>>();
const dirty = new Set<string>();
let rafPending = false;

function flushOutput() {
  rafPending = false;
  for (const id of dirty) outListeners.get(id)?.forEach((l) => l());
  dirty.clear();
}
function appendOutput(id: string, chunk: string) {
  const next = (output.get(id) ?? '') + chunk;
  output.set(id, next.length > OUTPUT_CAP ? next.slice(-OUTPUT_CAP) : next);
  dirty.add(id);
  if (!rafPending) {
    rafPending = true;
    requestAnimationFrame(flushOutput);
  }
}
const backfilled = new Set<string>();
/** Backfill once per process. IPC is ordered, so the backfill already holds every chunk emitted
 *  before main produced it, and later chunks arrive after it: replacing the buffer is lossless. */
async function backfill(id: string) {
  if (backfilled.has(id)) return;
  backfilled.add(id);
  const full = await act((a) => a.processOutput(id));
  if (typeof full === 'string') {
    output.set(id, full.slice(-OUTPUT_CAP));
    outListeners.get(id)?.forEach((l) => l());
  }
}
export function useProcessOutput(id: string | null): string {
  return useSyncExternalStore(
    (l) => {
      if (!id) return () => {};
      let ls = outListeners.get(id);
      if (!ls) outListeners.set(id, (ls = new Set()));
      ls.add(l);
      void backfill(id);
      return () => void ls!.delete(l);
    },
    () => (id ? output.get(id) ?? '' : ''),
  );
}

// ---- event reducer --------------------------------------------------------
/** When this window saw each approval leave 'pending' (core sends no decision timestamp). */
export const decidedAt = new Map<string, number>();

function apply(e: CoreEvent) {
  switch (e.type) {
    case 'status': return set({ status: e.status });
    case 'settings': return set({ settings: e.settings });
    case 'session': return set({ sessions: upsert(state.sessions, e.session) });
    case 'session-removed': {
      const ui = state.ui.chatId === e.id ? { ...state.ui, chatId: null, view: state.ui.view === 'chat' ? ('home' as View) : state.ui.view } : state.ui;
      return set({
        sessions: state.sessions.filter((s) => s.id !== e.id),
        messages: state.messages.filter((m) => m.sessionId !== e.id),
        activity: state.activity.filter((a) => a.sessionId !== e.id),
        ui,
      });
    }
    case 'message': return set({ messages: upsert(state.messages, e.message) });
    case 'chat-messages':
      return set({ messages: [...state.messages.filter((m) => m.sessionId !== e.sessionId), ...e.messages] });
    case 'activity': {
      const list = upsert(state.activity, e.entry);
      return set({ activity: list.length > ACTIVITY_CAP ? list.slice(-ACTIVITY_CAP) : list });
    }
    case 'approval':
      if (e.approval.state !== 'pending' && !decidedAt.has(e.approval.id)) decidedAt.set(e.approval.id, Date.now());
      return set({ approvals: upsert(state.approvals, e.approval) });
    case 'step': return set({ steps: upsert(state.steps, e.step) });
    case 'task': return set({ tasks: upsert(state.tasks, e.task) });
    case 'plan': return set({ plan: e.plan });
    case 'handoff': return set({ handoff: e.handoff });
    case 'process': return set({ processes: upsert(state.processes, e.proc) });
    case 'process-output': return appendOutput(e.id, e.chunk);
    case 'toast': return pushToast(e.toast);
  }
}

/** Open a chat's timeline; saved chats load their tool history from disk on first open. */
const historyLoaded = new Set<string>();
export function openChat(chatId: string) {
  setUi({ view: 'chat', chatId });
  void loadHistory(chatId);
}
async function loadHistory(chatId: string) {
  if (historyLoaded.has(chatId) || state.activity.some((a) => a.sessionId === chatId)) return;
  historyLoaded.add(chatId);
  const rows = await act((a) => a.chatActivity(chatId));
  if (!rows?.length) return;
  const have = new Set(state.activity.map((a) => a.id));
  const merged = [...state.activity, ...rows.filter((r) => !have.has(r.id))].sort((a, b) => a.startedAt - b.startedAt);
  set({ activity: merged.length > ACTIVITY_CAP ? merged.slice(-ACTIVITY_CAP) : merged });
}

/** Display name of a chat: Claude's title when set, otherwise the label. */
export const chatName = (c: ChatSession) => c.title?.trim() || c.label;

function initialUi(snap: Snapshot, view?: View): UiState {
  const recent = [...snap.sessions].sort((a, b) => Number(b.live) - Number(a.live) || b.lastSeenAt - a.lastSeenAt)[0];
  const v = view ?? (recent ? 'chat' : 'home');
  return { ...state.ui, view: v === 'chat' && !recent ? 'home' : v, chatId: recent?.id ?? null };
}

let early: CoreEvent[] = [];
let live = false;
let subscribed = false;
export async function connect(initialView?: View) {
  const a = api();
  // Subscribe first and buffer until the snapshot lands, then replay so nothing is lost.
  if (!subscribed) {
    subscribed = true;
    a.onEvent((e) => (live ? apply(e) : early.push(e)));
  }
  let snap: Snapshot;
  try {
    snap = await a.snapshot();
  } catch (e) {
    set({ bootError: e instanceof Error ? e.message : String(e) });
    return;
  }
  set({
    ...snap,
    activity: snap.activity.slice(-ACTIVITY_CAP),
    ready: true,
    bootError: null,
    ui: initialUi(snap, initialView),
  });
  live = true;
  early.forEach(apply);
  early = [];
  if (state.ui.chatId) void loadHistory(state.ui.chatId);
}

// ---- shared clock ---------------------------------------------------------
// One interval for every relative time / elapsed timer / countdown in the app.
let now = Date.now();
const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | null = null;
function subscribeClock(l: () => void) {
  clockListeners.add(l);
  if (!clockTimer) {
    clockTimer = setInterval(() => {
      now = Date.now();
      clockListeners.forEach((f) => f());
    }, 1000);
  }
  return () => {
    clockListeners.delete(l);
    if (!clockListeners.size && clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}
export const useNow = () => useSyncExternalStore(subscribeClock, () => now);
