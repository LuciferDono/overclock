import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { ActivityEntry, ChatMessage, ChatSession } from './types';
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

  addMessage(sessionId: string, role: ChatMessage['role'], text: string): ChatMessage | null {
    const c = this.chats.get(sessionId);
    if (!c) return null;
    const m: ChatMessage = { id: uid(), sessionId, role, text, at: Date.now() };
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
