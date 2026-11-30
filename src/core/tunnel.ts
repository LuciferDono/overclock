import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { ServiceState, Settings } from './types';

export interface TunnelStatus {
  state: ServiceState;
  url: string | null;
  error?: string;
}

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

/** Runs cloudflared (quick or named tunnel), or just reports an external URL. */
export class Tunnel {
  status: TunnelStatus = { state: 'off', url: null };
  private child: ChildProcess | null = null;
  private wanted = false;
  private restarts = 0;
  private log = '';
  private ngrokListener: { close(): Promise<void>; url(): string | null } | null = null;
  private gen = 0;

  constructor(
    private binary: string | null,
    private onChange: (s: TunnelStatus) => void,
  ) {}

  get binaryFound() {
    return !!this.binary && existsSync(this.binary);
  }

  private set(s: TunnelStatus) {
    this.status = s;
    this.onChange(s);
  }

  start(cfg: Settings['tunnel'], port: number) {
    this.stop();
    this.wanted = true;
    this.restarts = 0;
    if (cfg.mode === 'ngrok') return void this.startNgrok(cfg, port);
    if (cfg.mode === 'external') {
      const url = cfg.externalUrl.trim().replace(/\/+$/, '');
      if (!/^https:\/\//.test(url)) return this.set({ state: 'error', url: null, error: 'External URL must start with https://' });
      return this.set({ state: 'on', url });
    }
    if (!this.binaryFound) return this.set({ state: 'error', url: null, error: 'cloudflared was not found. Reinstall Overclock or choose "Your own URL".' });
    if (cfg.mode === 'named' && (!cfg.namedToken || !cfg.namedHostname)) {
      return this.set({ state: 'error', url: null, error: 'A named tunnel needs both a token and its public hostname.' });
    }
    this.spawn(cfg, port);
  }

  /** ngrok runs in-process through the official SDK; free accounts get a fixed dev domain. */
  private async startNgrok(cfg: Settings['tunnel'], port: number) {
    if (!cfg.ngrokToken) return this.set({ state: 'error', url: null, error: 'Paste your ngrok authtoken in Settings → Connection.' });
    const gen = ++this.gen;
    this.set({ state: 'starting', url: null });
    try {
      const ngrok = await import('@ngrok/ngrok');
      const listener = await ngrok.forward({
        addr: `127.0.0.1:${port}`,
        authtoken: cfg.ngrokToken,
        ...(cfg.ngrokDomain.trim() ? { domain: cfg.ngrokDomain.trim().replace(/^https?:\/\//, '') } : {}),
        onStatusChange: (st: string) => {
          if (gen !== this.gen) return;
          if (st === 'closed') this.set({ state: 'starting', url: null, error: 'ngrok reconnecting…' });
          else if (st === 'connected' && this.ngrokListener?.url()) this.set({ state: 'on', url: this.ngrokListener.url() });
        },
      });
      if (gen !== this.gen || !this.wanted) return void listener.close();
      this.ngrokListener = listener;
      this.set({ state: 'on', url: listener.url() });
    } catch (e) {
      if (gen !== this.gen) return;
      const msg = (e as Error).message || String(e);
      this.set({ state: 'error', url: null, error: /authtoken|ERR_NGROK_10[57]/i.test(msg) ? 'ngrok rejected the authtoken. Copy it again from dashboard.ngrok.com.' : `ngrok: ${msg}`.slice(0, 300) });
    }
  }

  private spawn(cfg: Settings['tunnel'], port: number) {
    this.set({ state: 'starting', url: null });
    this.log = '';
    const args =
      cfg.mode === 'quick'
        ? ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`]
        : ['tunnel', '--no-autoupdate', 'run'];
    // Token via environment, not argv, so other local processes cannot read it from the process list.
    const env = cfg.mode === 'named' ? { ...process.env, TUNNEL_TOKEN: cfg.namedToken } : process.env;
    const child = spawn(this.binary!, args, { windowsHide: true, env });
    this.child = child;
    const namedUrl = `https://${cfg.namedHostname.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;

    const onData = (d: Buffer) => {
      const s = d.toString();
      this.log = (this.log + s).slice(-8000);
      if (this.status.state !== 'starting') return;
      const m = cfg.mode === 'quick' ? s.match(QUICK_URL) : /Registered tunnel connection/i.test(s) ? [namedUrl] : null;
      if (m) {
        this.restarts = 0;
        this.set({ state: 'on', url: m[0] });
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (e) => this.set({ state: 'error', url: null, error: e.message }));
    child.on('close', (code) => {
      if (this.child !== child) return;
      this.child = null;
      if (!this.wanted) return this.set({ state: 'off', url: null });
      // Unexpected exit: back off and retry a few times, then surface the error.
      if (this.restarts < 5) {
        const delay = 1000 * 2 ** this.restarts++;
        this.set({ state: 'starting', url: null, error: `cloudflared exited (${code}); retrying in ${delay / 1000}s` });
        setTimeout(() => this.wanted && !this.child && this.spawn(cfg, port), delay).unref();
      } else {
        const last = this.log.trim().split(/\r?\n/).slice(-3).join(' ');
        this.set({ state: 'error', url: null, error: `cloudflared keeps exiting. ${last}`.slice(0, 400) });
      }
    });
  }

  stop() {
    this.wanted = false;
    this.gen++;
    const l = this.ngrokListener;
    this.ngrokListener = null;
    if (l) void l.close().catch(() => {});
    const c = this.child;
    this.child = null;
    if (c && c.exitCode === null) c.kill();
    if (this.status.state !== 'off') this.set({ state: 'off', url: null });
  }
}
