import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Overclock } from '../src/core/app';
import { LocalBackend, PathError } from '../src/core/backend';
import { TOOLS, type ToolCtx } from '../src/core/tools';

// Regression tests for the security review findings.

describe('path guard: network and device paths', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'oc-unc-'));
  const b = new LocalBackend(root, [], null);
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  it.each(['\\\\attacker.example\\share\\x', '//attacker.example/share/x', '\\\\?\\C:\\Windows\\win.ini', '\\\\.\\pipe\\x'])('refuses %s before touching the filesystem', async (p) => {
    const t0 = Date.now();
    await expect(b.resolve(p, 'read')).rejects.toBeInstanceOf(PathError);
    expect(Date.now() - t0).toBeLessThan(500);
  });
});

describe('tools under attack', () => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'oc-sec-data-'));
  const proj = mkdtempSync(path.join(os.tmpdir(), 'oc-sec-proj-'));
  const marker = path.join(os.tmpdir(), `oc-pwned-${process.pid}.txt`);
  let app: Overclock;
  const ctx: ToolCtx = { sessionId: 's1', sessionLabel: 'Chat 1' };
  const tool = (n: string) => TOOLS.find((t) => t.name === n)!;
  const run = (n: string, args: Record<string, unknown>, c = ctx) => app.callTool(tool(n), args, c);
  const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? '').join('');

  beforeAll(() => {
    execFileSync('git', ['init', '-q'], { cwd: proj });
    writeFileSync(path.join(proj, 'a.txt'), 'one\n');
    app = new Overclock({
      dataDir: data,
      version: 't',
      rgPath: null,
      cloudflaredPath: null,
      codec: { encrypt: (s) => s, decrypt: (s) => s },
      platform: { screenshot: async () => null, clipboardRead: async () => '', clipboardWrite: async () => {}, openExternal: () => {}, desktopNotify: () => {} },
    });
    app.addProject({ name: 'p', kind: 'local', root: proj, mode: 'auto-edits' });
  });
  afterAll(async () => {
    await app.dispose();
    rmSync(data, { recursive: true, force: true });
    try {
      rmSync(proj, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      /* git object files are read-only on Windows; temp dir cleanup is best effort */
    }
    rmSync(marker, { force: true });
  });

  it('git_diff cannot be turned into command execution through quote tricks', async () => {
    const payload = process.platform === 'win32' ? `x’; New-Item -Path '${marker}' -ItemType File; ’` : `x'; touch '${marker}'; '`;
    await run('git_diff', { path: payload });
    expect(() => readFileSync(marker)).toThrow();
  });

  it('git ignores core.fsmonitor from the repo config', async () => {
    const cmd = process.platform === 'win32' ? `cmd /c type nul > "${marker}"` : `touch '${marker}'`;
    execFileSync('git', ['config', 'core.fsmonitor', cmd], { cwd: proj });
    const r = await run('git_status', {});
    expect(r.isError).toBeFalsy();
    expect(() => readFileSync(marker)).toThrow();
    execFileSync('git', ['config', '--unset', 'core.fsmonitor'], { cwd: proj });
  });

  it('writes into .git always ask, even in auto-edits mode', async () => {
    let asked = false;
    const off = app.onEvent((e) => {
      if (e.type === 'approval' && e.approval.state === 'pending') {
        asked = true;
        app.decideApproval(e.approval.id, 'deny');
      }
    });
    const r = await run('write_file', { path: '.git/config', content: '[core]\n' });
    off();
    expect(asked).toBe(true);
    expect(r.isError).toBe(true);
  });

  it('refuses to edit non-UTF-8 files instead of corrupting them', async () => {
    writeFileSync(path.join(proj, 'latin1.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a])); // "café" in Latin-1
    const r = await run('edit_file', { path: 'latin1.txt', edits: [{ old_string: 'caf', new_string: 'CAF' }] });
    expect(r.isError).toBe(true);
    expect(readFileSync(path.join(proj, 'latin1.txt'))).toEqual(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  });

  it('keeps mixed line endings untouched outside the edit', async () => {
    writeFileSync(path.join(proj, 'mixed.txt'), 'a\r\nb\nc\r\n');
    await run('edit_file', { path: 'mixed.txt', edits: [{ old_string: 'b', new_string: 'B' }] });
    expect(readFileSync(path.join(proj, 'mixed.txt'), 'utf8')).toBe('a\r\nB\nc\r\n');
  });

  it('a large rewrite builds its approval diff quickly', async () => {
    const big = Array.from({ length: 20000 }, (_, i) => `line ${i} ${Math.random()}`).join('\n');
    writeFileSync(path.join(proj, 'big.txt'), big);
    const t0 = Date.now();
    await run('write_file', { path: 'big.txt', content: big.split('').reverse().join('') });
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('a worker cannot finish or annotate a task it did not claim', async () => {
    const t = app.createTask({ title: 'x', brief: 'y', runner: 'chat' });
    await run('claim_task', { id: t.shortId }, { sessionId: 'worker-A', sessionLabel: 'Chat A' });
    const evil = await run('submit_result', { id: t.shortId, result: 'forged' }, { sessionId: 'worker-B', sessionLabel: 'Chat B' });
    expect(evil.isError).toBe(true);
    const good = await run('submit_result', { id: t.shortId, result: 'real' }, { sessionId: 'worker-A', sessionLabel: 'Chat A' });
    expect(textOf(good)).toContain('done');
    const again = await run('submit_result', { id: t.shortId, result: 'overwrite' }, { sessionId: 'worker-A', sessionLabel: 'Chat A' });
    expect(again.isError).toBe(true);
    expect(app.board.find(t.shortId)?.result).toBe('real');
  });

  it('propagates native exit codes from run_command', async () => {
    app.updateProject(app.project()!.id, { mode: 'auto-all' });
    const r = await run('run_command', { command: process.platform === 'win32' ? 'cmd /c exit 3' : 'exit 3' });
    expect(textOf(r)).toContain('Exit code 3');
  });
});

describe('client address per tunnel mode', async () => {
  const { clientIp } = await import('../src/core/server');
  const req = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '127.0.0.1' } }) as never;
  it('trusts CF-Connecting-IP only behind Cloudflare', () => {
    expect(clientIp(req({ 'cf-connecting-ip': '160.79.104.9' }), 'quick').ip).toBe('160.79.104.9');
    expect(clientIp(req({ 'cf-connecting-ip': '160.79.104.9', 'x-forwarded-for': '8.8.8.8' }), 'ngrok').ip).toBe('8.8.8.8');
  });
  it('uses the right-most X-Forwarded-For entry for ngrok and own proxies', () => {
    expect(clientIp(req({ 'x-forwarded-for': '160.79.104.9, 8.8.8.8' }), 'ngrok').ip).toBe('8.8.8.8');
    expect(clientIp(req({ 'x-forwarded-for': '160.79.104.9, 8.8.8.8' }), 'external').ip).toBe('8.8.8.8');
  });
  it('falls back to the socket for direct local connections', () => {
    expect(clientIp(req({}), 'ngrok')).toEqual({ ip: '127.0.0.1', proxied: false });
  });
});
