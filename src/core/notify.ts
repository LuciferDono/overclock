import { randomBytes } from 'node:crypto';
import type { Settings } from './types';
import { sleep } from './util';

export type NotifyLevel = 'info' | 'success' | 'warn' | 'error';

export interface PhoneHandlers {
  status(): string;
  stop(): void;
  denyAll(): number;
  onLinked(chatId: string): void;
}

export class Notifier {
  linkCode: string | null = null;
  private polling = false;
  private offset = 0;
  private pollAbort: AbortController | null = null;

  constructor(
    private cfg: () => Settings['notify'],
    private handlers: PhoneHandlers,
    private desktop: (title: string, body: string) => void,
  ) {}

  /** Fan out to every enabled channel. Failures are swallowed: alerts must never break tools. */
  async send(title: string, body: string, level: NotifyLevel = 'info') {
    const c = this.cfg();
    const jobs: Promise<unknown>[] = [];
    if (c.desktop) {
      try {
        this.desktop(title, body);
      } catch {
        /* ignore */
      }
    }
    if (c.ntfy.enabled && c.ntfy.topic) {
      const server = (c.ntfy.server || 'https://ntfy.sh').replace(/\/+$/, '');
      jobs.push(
        fetch(`${server}/${encodeURIComponent(c.ntfy.topic)}`, {
          method: 'POST',
          body: body || title,
          headers: {
            Title: encodeHeader(title),
            Priority: level === 'error' || level === 'warn' ? '4' : '3',
            Tags: { info: 'robot', success: 'white_check_mark', warn: 'warning', error: 'rotating_light' }[level],
          },
          signal: AbortSignal.timeout(10_000),
        }),
      );
    }
    if (c.telegram.enabled && c.telegram.token && c.telegram.chatId) {
      jobs.push(this.tg('sendMessage', { chat_id: c.telegram.chatId, text: body ? `${title}\n\n${body}` : title }));
    }
    await Promise.allSettled(jobs);
  }

  private async tg(method: string, payload: Record<string, unknown>, signal?: AbortSignal) {
    const token = this.cfg().telegram.token;
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: signal ?? AbortSignal.timeout(15_000),
    });
    const j = (await r.json()) as { ok: boolean; result?: unknown; description?: string };
    if (!j.ok) throw new Error(j.description || `Telegram ${method} failed`);
    return j.result;
  }

  startLink(): string {
    this.linkCode = randomBytes(4).toString('hex').toUpperCase();
    this.refresh();
    return this.linkCode;
  }

  /** (Re)start or stop the Telegram poller according to settings. */
  refresh() {
    const t = this.cfg().telegram;
    const want = !!t.token && (t.enabled || !!this.linkCode);
    if (want && !this.polling) void this.poll();
    if (!want && this.polling) this.stopPolling();
  }

  stopPolling() {
    this.polling = false;
    this.pollAbort?.abort();
  }

  private async poll() {
    this.polling = true;
    let backoff = 1000;
    while (this.polling) {
      try {
        this.pollAbort = new AbortController();
        const timer = setTimeout(() => this.pollAbort?.abort(), 35_000);
        const updates = (await this.tg('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message'] }, this.pollAbort.signal)) as TgUpdate[];
        clearTimeout(timer);
        backoff = 1000;
        for (const u of updates) {
          this.offset = u.update_id + 1;
          if (u.message?.text) await this.onMessage(String(u.message.chat.id), u.message.text.trim());
        }
      } catch {
        if (!this.polling) break;
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  private async onMessage(chatId: string, text: string) {
    const c = this.cfg().telegram;
    if (this.linkCode && text === `/start ${this.linkCode}`) {
      this.linkCode = null;
      this.handlers.onLinked(chatId);
      await this.tg('sendMessage', { chat_id: chatId, text: 'Linked to Overclock. Commands: /status, /deny, /stop, /help' }).catch(() => {});
      return;
    }
    // Only the linked chat may issue commands.
    if (!c.chatId || chatId !== c.chatId) return;
    const cmd = text.split(/\s+/)[0]?.toLowerCase();
    let reply: string;
    if (cmd === '/status') reply = this.handlers.status();
    else if (cmd === '/deny') reply = `Denied ${this.handlers.denyAll()} pending approval(s).`;
    else if (cmd === '/stop') {
      this.handlers.stop();
      reply = 'Kill switch pressed: tunnel, server and running commands stopped. Restart from the desktop app.';
    } else reply = 'Commands:\n/status – what is happening\n/deny – deny every pending approval\n/stop – kill switch\n\nApprovals can only be granted at the computer.';
    await this.tg('sendMessage', { chat_id: chatId, text: reply }).catch(() => {});
  }
}

interface TgUpdate {
  update_id: number;
  message?: { chat: { id: number }; text?: string };
}

/** HTTP header values must be Latin-1; ntfy accepts RFC 2047 for anything else. */
function encodeHeader(s: string) {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
}
