import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { ActivityEntry, ChatMessage, ChatSession, ImportResult } from './types';
import { Bus, readJson, uid, writeJson } from './util';

const KEEP_CHATS = 200;
const MSG_MAX = 400; // per chat
const ACT_MAX = 400; // per chat

interface ChatFile {
  session: ChatSession;
  messages: ChatMessage[];
  activity: ActivityEntry[];
}

/**
 * Saved conversations: one JSON file per chat under <dataDir>/chats.
 * Writes are debounced per chat so a busy tool loop does not hammer the disk.
 */
export class ChatStore {
  private dir: string;
  private chats = new Map<string, ChatFile>();
  private timers = new Map<string, NodeJS.Timeout>();
  seq = 0;

  constructor(
    private bus: Bus,
    dataDir: string,
  ) {
    this.dir = path.join(dataDir, 'chats');
    let files: string[] = [];
    try {
      files = readdirSync(this.dir).filter((f) => f.endsWith('.json'));
    } catch {
      /* first run */
    }
    for (const f of files) {
      const c = readJson<ChatFile | null>(path.join(this.dir, f), null);
      if (!c?.session?.id) continue;
      // Anything that was mid-flight when the app closed is over now.
      c.session.live = false;
      for (const a of c.activity) if (a.state === 'running') Object.assign(a, { state: 'error', error: 'Overclock closed during this call.', endedAt: a.startedAt });
      this.chats.set(c.session.id, c);
      const n = Number(/Chat (\d+)$/.exec(c.session.label)?.[1] ?? 0);
      if (n > this.seq) this.seq = n;
    }
  }

  sessions(): ChatSession[] {
    return [...this.chats.values()]
      .map((c) => c.session)
      .sort((a, b) => Number(b.live) - Number(a.live) || b.lastSeenAt - a.lastSeenAt)
      .map((s) => ({ ...s }));
  }

  get(id: string) {
    return this.chats.get(id)?.session;
  }

  messages(): ChatMessage[] {
    return [...this.chats.values()].flatMap((c) => c.messages);
  }

  activity(id: string): ActivityEntry[] {
    return (this.chats.get(id)?.activity ?? []).map((a) => ({ ...a }));
  }

  file(id: string) {
    return this.chats.get(id);
  }

  upsertSession(s: ChatSession) {
    const c = this.chats.get(s.id);
    if (c) c.session = s;
    else {
      this.chats.set(s.id, { session: s, messages: [], activity: [] });
      this.prune();
    }
    this.save(s.id);
    this.bus.emitEvent({ type: 'session', session: { ...s } });
  }

  addMessage(sessionId: string, role: ChatMessage['role'], text: string, kind: ChatMessage['kind'] = 'verbatim'): ChatMessage | null {
    const c = this.chats.get(sessionId);
    if (!c) return null;
    const m: ChatMessage = { id: uid(), sessionId, role, text, at: Date.now(), kind };
    c.messages.push(m);
    if (c.messages.length > MSG_MAX) c.messages.splice(0, c.messages.length - MSG_MAX);
    c.session.messageCount = c.messages.length;
    this.save(sessionId);
    this.bus.emitEvent({ type: 'message', message: { ...m } });
    this.bus.emitEvent({ type: 'session', session: { ...c.session } });
    return m;
  }

  /** Keep the chat's tool history alongside its messages (upsert by id). */
  recordActivity(e: ActivityEntry) {
    if (!e.sessionId) return;
    const c = this.chats.get(e.sessionId);
    if (!c) return;
    const i = c.activity.findIndex((x) => x.id === e.id);
    if (i >= 0) c.activity[i] = { ...e };
    else {
      c.activity.push({ ...e });
      if (c.activity.length > ACT_MAX) c.activity.splice(0, c.activity.length - ACT_MAX);
    }
    if (e.state !== 'running') this.save(e.sessionId);
  }

  rename(id: string, title: string) {
    const c = this.chats.get(id);
    if (!c) throw new Error('Unknown chat.');
    c.session.title = title.trim().slice(0, 80) || undefined;
    this.save(id);
    this.bus.emitEvent({ type: 'session', session: { ...c.session } });
  }

  delete(id: string) {
    const c = this.chats.get(id);
    if (!c) return;
    if (c.session.live) throw new Error('This chat is connected right now. Close it in claude.ai first.');
    this.chats.delete(id);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    rmSync(this.path(id), { force: true });
    this.bus.emitEvent({ type: 'session-removed', id });
  }

  markAllOffline() {
    for (const c of this.chats.values()) {
      if (!c.session.live) continue;
      c.session.live = false;
      this.save(c.session.id);
      this.bus.emitEvent({ type: 'session', session: { ...c.session } });
    }
  }

  /** Write everything now (app quitting). */
  flush() {
    for (const [id, t] of this.timers) {
      clearTimeout(t);
      this.write(id);
    }
    this.timers.clear();
  }

  /**
   * Fill chats with the real conversation from claude.ai's official data export.
   * A chat matches the export conversation whose tool calls line up with the chat's own tool
   * history (same tool names at the same times). Only matched chats change.
   */
  importExport(conversations: unknown, toolNames: Set<string>): ImportResult {
    const list = Array.isArray(conversations) ? (conversations as ExportConversation[]) : [];
    const result: ImportResult = { conversations: list.length, matched: 0, messages: 0 };
    const parsed = list.map((c) => parseConversation(c, toolNames)).filter((c): c is ParsedConversation => !!c && c.messages.length > 0);
    // Best pairs first, so a busy older chat cannot steal a newer chat's conversation.
    const pairs: { chat: ChatFile; conv: ParsedConversation; score: number }[] = [];
    for (const chat of this.chats.values()) {
      if (!chat.activity.length && !chat.messages.length) continue;
      for (const conv of parsed) {
        const score = matchScore(chat, conv);
        if (score >= 2) pairs.push({ chat, conv, score });
      }
    }
    pairs.sort((a, b) => b.score - a.score);
    const used = new Set<string>();
    const done = new Set<string>();
    for (const { chat, conv: best } of pairs) {
      if (used.has(best.uuid) || done.has(chat.session.id)) continue;
      done.add(chat.session.id);
      used.add(best.uuid);
      const sid = chat.session.id;
      chat.messages = best.messages.map((m) => ({ id: uid(), sessionId: sid, role: m.role, text: m.text, at: m.at, kind: 'exact' as const }));
      chat.session.messageCount = chat.messages.length;
      if (best.name && !chat.session.title) chat.session.title = best.name.slice(0, 80);
      this.save(sid);
      this.bus.emitEvent({ type: 'session', session: { ...chat.session } });
      this.bus.emitEvent({ type: 'chat-messages', sessionId: sid, messages: chat.messages.map((m) => ({ ...m })) });
      result.matched++;
      result.messages += chat.messages.length;
    }
    this.flush();
    return result;
  }

  toMarkdown(id: string): string {
    const c = this.chats.get(id);
    if (!c) throw new Error('Unknown chat.');
    const s = c.session;
    const lines = [`# ${s.title ?? s.label}`, '', `${s.accountLabel} · ${new Date(s.createdAt).toLocaleString()}`, ''];
    // Interleave messages and tool calls by time.
    const items = [
      ...c.messages.map((m) => ({ at: m.at, md: `## ${m.role === 'user' ? 'You' : 'Claude'}\n\n${m.text}\n` })),
      ...c.activity.map((a) => ({ at: a.startedAt, md: `> \`${a.tool}\` ${a.summary.replaceAll('\n', ' ')} — ${a.state}${a.error ? `: ${a.error.split('\n')[0]}` : ''}\n` })),
    ].sort((x, y) => x.at - y.at);
    return [...lines, ...items.map((i) => i.md)].join('\n');
  }

  private path(id: string) {
    return path.join(this.dir, `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.json`);
  }

  private save(id: string) {
    if (this.timers.has(id)) return;
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        this.write(id);
      }, 400),
    );
  }

  private write(id: string) {
    const c = this.chats.get(id);
    if (c) writeJson(this.path(id), c);
  }

  private prune() {
    const saved = [...this.chats.values()].filter((c) => !c.session.live).sort((a, b) => a.session.lastSeenAt - b.session.lastSeenAt);
    while (this.chats.size > KEEP_CHATS && saved.length) {
      const old = saved.shift()!;
      this.chats.delete(old.session.id);
      rmSync(this.path(old.session.id), { force: true });
      this.bus.emitEvent({ type: 'session-removed', id: old.session.id });
    }
  }
}

// ───────────────────────────── claude.ai export parsing ─────────────────────────────

interface ExportBlock {
  type?: string;
  text?: string;
  name?: string;
}
interface ExportMessage {
  sender?: string;
  text?: string;
  created_at?: string;
  content?: ExportBlock[];
}
interface ExportConversation {
  uuid?: string;
  name?: string;
  created_at?: string;
  chat_messages?: ExportMessage[];
}
interface ParsedConversation {
  uuid: string;
  name: string;
  messages: { role: 'user' | 'assistant'; text: string; at: number }[];
  /** Times of Overclock tool calls found in the conversation. */
  toolTimes: number[];
  start: number;
  end: number;
}

/** Connector tools show up with their plain name or with a server prefix (e.g. "overclock:edit_file"). */
function isOurTool(name: string | undefined, ours: Set<string>) {
  if (!name) return false;
  const bare = name.split(/[:./]/).pop() ?? name;
  return ours.has(bare);
}

function parseConversation(c: ExportConversation, ours: Set<string>): ParsedConversation | null {
  if (!c || typeof c !== 'object' || !Array.isArray(c.chat_messages)) return null;
  const convAt = Date.parse(c.created_at ?? '') || 0;
  const messages: ParsedConversation['messages'] = [];
  const toolTimes: number[] = [];
  for (const m of c.chat_messages) {
    const at = Date.parse(m.created_at ?? '') || convAt;
    const blocks = Array.isArray(m.content) ? m.content : [];
    for (const b of blocks) if (b?.type === 'tool_use' && isOurTool(b.name, ours)) toolTimes.push(at);
    const text = (blocks.length ? blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n\n') : (m.text ?? '')).trim();
    if (!text) continue;
    messages.push({ role: m.sender === 'assistant' ? 'assistant' : 'user', text, at });
  }
  const times = messages.map((m) => m.at).filter(Boolean);
  return {
    uuid: c.uuid ?? uid(),
    name: (c.name ?? '').trim(),
    messages,
    toolTimes,
    start: times.length ? Math.min(...times) : convAt,
    end: times.length ? Math.max(...times) : convAt,
  };
}

/** Higher is better. Tool calls landing within the chat's lifetime count most. */
function matchScore(chat: ChatFile, conv: ParsedConversation): number {
  const slack = 10 * 60 * 1000;
  const from = chat.session.createdAt - slack;
  const to = chat.session.lastSeenAt + slack;
  if (conv.end < from || conv.start > to) return 0;
  let score = 1; // time overlap
  // Each of our tool calls in the export that has a recorded call within 2 minutes.
  for (const t of conv.toolTimes) if (t >= from && t <= to && chat.activity.some((a) => Math.abs(a.startedAt - t) < 120_000)) score += 2;
  // Short user messages Claude logged verbatim.
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200);
  const logged = new Set(chat.messages.filter((m) => m.role === 'user' && m.kind === 'verbatim').map((m) => norm(m.text)));
  for (const m of conv.messages) if (m.role === 'user' && logged.has(norm(m.text))) score += 3;
  return score;
}
