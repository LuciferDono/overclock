import { spawn, type ChildProcess } from 'node:child_process';
import type { Backend } from './backend';
import type { ProcInfo } from './types';
import { Bus, stripAnsi } from './util';

const BUF_MAX = 256 * 1024;
const KEEP = 40;

interface Proc {
  info: ProcInfo;
  child: ChildProcess;
  buf: string;
  dropped: number; // characters dropped from the front of buf
  done: Promise<void>;
}

export interface RunResult {
  id: string;
  exitCode: number | null;
  output: string;
  movedToBackground: boolean;
}

function killTree(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill());
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
    setTimeout(() => {
      try {
        if (child.exitCode === null) process.kill(-child.pid!, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }, 2000).unref();
  }
}

export class ProcessManager {
  private procs = new Map<string, Proc>();
  private seq = 0;

  constructor(private bus: Bus) {}

  list(): ProcInfo[] {
    return [...this.procs.values()].map((p) => p.info);
  }

  private emit(p: Proc) {
    this.bus.emitEvent({ type: 'process', proc: { ...p.info } });
  }

  private launch(backend: Backend, command: string, cwd: string, sessionLabel: string, background: boolean): Proc {
    const id = `P${++this.seq}`;
    const child = backend.spawnShell(command, cwd);
    const info: ProcInfo = { id, command, cwd: backend.display(cwd) || '.', sessionLabel, background, state: 'running', startedAt: Date.now() };
    const p: Proc = { info, child, buf: '', dropped: 0, done: Promise.resolve() };
    const onData = (d: Buffer) => {
      const chunk = stripAnsi(d.toString());
      p.buf += chunk;
      if (p.buf.length > BUF_MAX) {
        const cut = p.buf.length - BUF_MAX;
        p.buf = p.buf.slice(cut);
        p.dropped += cut;
      }
      this.bus.emitEvent({ type: 'process-output', id, chunk });
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.stdin?.end();
    p.done = new Promise((resolve) => {
      child.on('error', (e) => {
        onData(Buffer.from(`\n[failed to start: ${e.message}]\n`));
        if (info.state === 'running') info.state = 'exited';
        info.exitCode = -1;
        info.endedAt = Date.now();
        this.emit(p);
        resolve();
      });
      child.on('close', (code) => {
        if (info.state === 'running') info.state = 'exited';
        info.exitCode = code;
        info.endedAt = Date.now();
        this.emit(p);
        resolve();
      });
    });
    this.procs.set(id, p);
    this.prune();
    this.emit(p);
    return p;
  }

  private prune() {
    const finished = [...this.procs.values()].filter((p) => p.info.state !== 'running');
    for (const p of finished.slice(0, Math.max(0, this.procs.size - KEEP))) this.procs.delete(p.info.id);
  }

  /** Foreground run. If it outlives `timeoutMs` it keeps running in the background. */
  async run(backend: Backend, command: string, cwd: string, sessionLabel: string, timeoutMs: number, signal?: AbortSignal): Promise<RunResult> {
    const p = this.launch(backend, command, cwd, sessionLabel, false);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      p.done.then(() => false),
      new Promise<boolean>((r) => (timer = setTimeout(() => r(true), timeoutMs))),
      new Promise<boolean>((r) => signal?.addEventListener('abort', () => r(true), { once: true })),
    ]);
    clearTimeout(timer);
    if (timedOut) {
      p.info.background = true;
      this.emit(p);
    }
    return { id: p.info.id, exitCode: p.info.exitCode ?? null, output: p.buf, movedToBackground: timedOut };
  }

  start(backend: Backend, command: string, cwd: string, sessionLabel: string): ProcInfo {
    return { ...this.launch(backend, command, cwd, sessionLabel, true).info };
  }

  get(id: string) {
    return this.procs.get(id);
  }

  /** Output after `offset` (absolute character offset). Returns the new offset for the next call. */
  output(id: string, offset = 0): { text: string; next: number; info: ProcInfo } | null {
    const p = this.procs.get(id);
    if (!p) return null;
    const start = Math.max(0, offset - p.dropped);
    return { text: p.buf.slice(start), next: p.dropped + p.buf.length, info: { ...p.info } };
  }

  async waitExit(id: string, ms: number) {
    const p = this.procs.get(id);
    if (!p) return;
    await Promise.race([p.done, new Promise((r) => setTimeout(r, ms))]);
  }

  stop(id: string): boolean {
    const p = this.procs.get(id);
    if (!p || p.info.state !== 'running') return false;
    p.info.state = 'killed';
    killTree(p.child);
    this.emit(p);
    return true;
  }

  stopAll() {
    for (const p of this.procs.values()) if (p.info.state === 'running') this.stop(p.info.id);
  }
}
