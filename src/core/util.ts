import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CoreEvent } from './types';

export const uid = () => randomUUID().replaceAll('-', '').slice(0, 12);

export class Bus extends EventEmitter {
  emitEvent(e: CoreEvent) {
    this.emit('event', e);
  }
  onEvent(cb: (e: CoreEvent) => void) {
    this.on('event', cb);
    return () => this.off('event', cb);
  }
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Atomic write: temp file then rename, so a crash never leaves half a file. */
export function writeJson(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Resolves when `check()` returns non-undefined, or with undefined on timeout/abort. */
export function waitFor<T>(
  subscribe: (fire: () => void) => () => void,
  check: () => T | undefined,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T | undefined> {
  return new Promise((resolve) => {
    const first = check();
    if (first !== undefined) return resolve(first);
    let done = false;
    const finish = (v: T | undefined) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsub();
      signal?.removeEventListener('abort', onAbort);
      resolve(v);
    };
    const onAbort = () => finish(undefined);
    const timer = setTimeout(() => finish(undefined), timeoutMs);
    const unsub = subscribe(() => {
      const v = check();
      if (v !== undefined) finish(v);
    });
    signal?.addEventListener('abort', onAbort);
  });
}

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = Math.floor(max * 0.7);
  const tail = max - head;
  return `${s.slice(0, head)}\n… [${s.length - max} characters truncated] …\n${s.slice(-tail)}`;
}

export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '');
}
