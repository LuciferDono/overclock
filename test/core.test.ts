import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { rgPath } from '@vscode/ripgrep';
import { Overclock } from '../src/core/app';
import { LocalBackend, PathError } from '../src/core/backend';
import { ipAllowed, ipInCidr, secretEquals } from '../src/core/net';
import type { Approval, CoreEvent } from '../src/core/types';

describe('net', () => {
  it('matches CIDRs', () => {
    expect(ipInCidr('160.79.105.7', '160.79.104.0/21')).toBe(true);
    expect(ipInCidr('160.79.112.1', '160.79.104.0/21')).toBe(false);
    expect(ipInCidr('::ffff:153.61.210.4', '153.61.208.0/20')).toBe(true);
    expect(ipInCidr('2607:6bc0::10', '2607:6bc0::/48')).toBe(true);
    expect(ipInCidr('2607:6bc1::10', '2607:6bc0::/48')).toBe(false);
    expect(ipAllowed('8.8.8.8', ['160.79.104.0/21', '153.61.208.0/20'])).toBe(false);
    expect(ipAllowed(undefined, ['0.0.0.0/0'])).toBe(false);
  });
  it('compares secrets', () => {
    expect(secretEquals('abc', 'abc')).toBe(true);
    expect(secretEquals('abc', 'abd')).toBe(false);
    expect(secretEquals('', '')).toBe(false);
  });
});

describe('path guard', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'oc-guard-'));
  const related = mkdtempSync(path.join(os.tmpdir(), 'oc-rel-'));
  const b = new LocalBackend(root, [related], null);
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(related, { recursive: true, force: true });
  });
  it('allows paths inside the root, including new ones', async () => {
    expect(await b.resolve('src/new/file.ts', 'write')).toContain('file.ts');
  });
  it('refuses escapes', async () => {
    await expect(b.resolve('../outside.txt', 'write')).rejects.toBeInstanceOf(PathError);
    await expect(b.resolve(path.join(os.tmpdir(), 'x.txt'), 'read')).rejects.toBeInstanceOf(PathError);
  });
  it('allows related folders for reads only', async () => {
    const f = path.join(related, 'notes.md');
    expect(await b.resolve(f, 'read')).toBeTruthy();
    await expect(b.resolve(f, 'write')).rejects.toBeInstanceOf(PathError);
  });
});

describe('MCP end to end', () => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'oc-data-'));
  const proj = mkdtempSync(path.join(os.tmpdir(), 'oc-proj-'));
  const events: CoreEvent[] = [];
  let app: Overclock;
  let base: string;

  const connect = async (url = base, headers: Record<string, string> = {}) => {
    const c = new Client({ name: 'test-client', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
    return c;
  };
  const textOf = (r: unknown) => ((r as { content: { type: string; text?: string }[] }).content.find((x) => x.type === 'text')?.text ?? '');
  const nextApproval = () =>
    new Promise<Approval>((resolve) => {
      const off = app.onEvent((e) => {
        if (e.type === 'approval' && e.approval.state === 'pending') {
          off();
          resolve(e.approval);
        }
      });
    });

  beforeAll(async () => {
    mkdirSync(path.join(proj, 'src'));
    writeFileSync(path.join(proj, 'src', 'hello.ts'), 'export const greet = (n: string) => `hi ${n}`;\n');
    app = new Overclock({
      dataDir: data,
      version: 'test',
      rgPath,
      cloudflaredPath: null,
      codec: { encrypt: (s) => s, decrypt: (s) => s },
      platform: {
        screenshot: async () => null,
        clipboardRead: async () => 'clip',
        clipboardWrite: async () => {},
        openExternal: () => {},
        desktopNotify: () => {},
      },
    });
    app.onEvent((e) => events.push(e));
    await app.updateSettings({ port: 47900, tunnel: { mode: 'external', externalUrl: 'https://example.test' } });
    app.addProject({ name: 'demo', kind: 'local', root: proj, mode: 'ask' });
    await app.startServices();
    const st = app.status();
    expect(st.server.state).toBe('on');
    expect(st.connectorUrl).toMatch(/^https:\/\/example\.test\/mcp\/.+/);
    base = `http://127.0.0.1:${st.server.port}/mcp/${app.settings().accounts[0]!.secret}`;
  });

  afterAll(async () => {
    await app.dispose();
    rmSync(data, { recursive: true, force: true });
    rmSync(proj, { recursive: true, force: true });
  });

  it('rejects a wrong secret and non-allowlisted tunnel traffic', async () => {
    const wrong = await fetch(`http://127.0.0.1:${app.status().server.port}/mcp/nope`, { method: 'POST', body: '{}' });
    expect(wrong.status).toBe(404);
    // Tests run in "external" mode: the proxy-appended (right-most) X-Forwarded-For entry counts.
    const blocked = await fetch(base, { method: 'POST', headers: { 'x-forwarded-for': '8.8.8.8', 'content-type': 'application/json' }, body: '{}' });
    expect(blocked.status).toBe(403);
    // Spoofing: a forged CF-Connecting-IP or a forged first XFF entry must not help.
    const spoofed = await fetch(base, {
      method: 'POST',
      headers: { 'cf-connecting-ip': '160.79.104.9', 'x-forwarded-for': '160.79.104.9, 8.8.8.8', 'content-type': 'application/json' },
      body: '{}',
    });
    expect(spoofed.status).toBe(403);
    const c = await connect(base, { 'x-forwarded-for': '1.2.3.4, 160.79.104.9' });
    expect((await c.listTools()).tools.length).toBeGreaterThan(20);
    await c.close();
  });

  it('accepts the bearer header form', async () => {
    const c = await connect(`http://127.0.0.1:${app.status().server.port}/mcp`, { authorization: `Bearer ${app.settings().accounts[0]!.secret}` });
    expect(textOf(await c.callTool({ name: 'get_context', arguments: {} }))).toContain('Project: demo');
    await c.close();
  });

  it('reads, searches and lists without approval', async () => {
    const c = await connect();
    expect(textOf(await c.callTool({ name: 'read_file', arguments: { path: 'src/hello.ts' } }))).toContain('greet');
    expect(textOf(await c.callTool({ name: 'search', arguments: { pattern: 'greet' } }))).toContain('hello.ts');
    expect(textOf(await c.callTool({ name: 'find_files', arguments: { pattern: '**/*.ts' } }))).toContain('src/hello.ts');
    expect(textOf(await c.callTool({ name: 'list_dir', arguments: { depth: 2 } }))).toContain('hello.ts');
    const esc = await c.callTool({ name: 'read_file', arguments: { path: '../../etc/passwd' } });
    expect(esc.isError).toBe(true);
    await c.close();
  });

  it('asks before editing, applies on allow, refuses on deny', async () => {
    const c = await connect();
    const pending = nextApproval();
    const call = c.callTool({ name: 'edit_file', arguments: { path: 'src/hello.ts', edits: [{ old_string: 'hi ${n}', new_string: 'hello ${n}' }] } });
    const a = await pending;
    expect(a.diff).toContain('+export const greet = (n: string) => `hello ${n}`;');
    app.decideApproval(a.id, 'allow');
    expect(textOf(await call)).toContain('Edited');
    expect(readFileSync(path.join(proj, 'src', 'hello.ts'), 'utf8')).toContain('hello ${n}');

    const pending2 = nextApproval();
    const call2 = c.callTool({ name: 'write_file', arguments: { path: 'evil.txt', content: 'x' } });
    app.decideApproval((await pending2).id, 'deny');
    const r2 = await call2;
    expect(r2.isError).toBe(true);
    expect(textOf(r2)).toMatch(/^Denied/);
    await c.close();
  });

  it('runs commands after approval and moves slow ones to the background', async () => {
    const c = await connect();
    const p = nextApproval();
    const call = c.callTool({ name: 'run_command', arguments: { command: 'echo overclock-ok' } });
    app.decideApproval((await p).id, 'allow-chat'); // later calls in this chat skip approval
    expect(textOf(await call)).toContain('overclock-ok');

    const slow = process.platform === 'win32' ? 'Start-Sleep -Seconds 3; echo done-late' : 'sleep 3; echo done-late';
    const r = textOf(await c.callTool({ name: 'run_command', arguments: { command: slow, timeout_sec: 1 } }));
    expect(r).toMatch(/background as P\d+/);
    const id = r.match(/P\d+/)![0];
    let out = '';
    for (let i = 0; i < 10 && !out.includes('done-late'); i++) out = textOf(await c.callTool({ name: 'process_output', arguments: { id, wait_sec: 2 } }));
    expect(out).toContain('done-late');
    await c.close();
  }, 30_000);

  it('never runs an action whose request was abandoned while waiting for approval', async () => {
    const c = await connect();
    const marker = path.join(proj, 'abandoned.txt');
    const p = nextApproval();
    const call = c.callTool({ name: 'write_file', arguments: { path: 'abandoned.txt', content: 'should not exist' } }, undefined, { timeout: 800 });
    const a = await p;
    await expect(call).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 300));
    app.decideApproval(a.id, 'allow'); // too late: must be a no-op
    await new Promise((r) => setTimeout(r, 300));
    expect(() => readFileSync(marker)).toThrow();
    await c.close();
  });

  it('treats a dropped HTTP connection as abandoned', async () => {
    const c = await connect();
    const sid = (c as unknown as { _transport: { sessionId: string } })._transport.sessionId;
    const p = nextApproval();
    const ac = new AbortController();
    const req = fetch(base, {
      method: 'POST',
      signal: ac.signal,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': sid, 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: 'write_file', arguments: { path: 'dropped.txt', content: 'x' } } }),
    }).catch(() => null);
    const a = await p;
    ac.abort();
    await req;
    await new Promise((r) => setTimeout(r, 300));
    app.decideApproval(a.id, 'allow');
    await new Promise((r) => setTimeout(r, 300));
    expect(() => readFileSync(path.join(proj, 'dropped.txt'))).toThrow();
    await c.close();
  });

  it('runs the chat worker board end to end', async () => {
    const lead = await connect();
    const worker = await connect();
    const d = textOf(await lead.callTool({ name: 'delegate_task', arguments: { title: 'Count files', brief: 'Count the .ts files.', runner: 'chat' } }));
    const short = d.match(/T\d+/)![0];
    const claimed = textOf(await worker.callTool({ name: 'claim_task', arguments: { id: short } }));
    expect(claimed).toContain('Count the .ts files.');
    await worker.callTool({ name: 'report_progress', arguments: { id: short, note: 'looking' } });
    const waiting = lead.callTool({ name: 'await_results', arguments: { ids: [short], wait_sec: 10 } });
    await worker.callTool({ name: 'submit_result', arguments: { id: short, result: 'There is 1 .ts file.' } });
    const res = textOf(await waiting);
    expect(res).toContain('[done]');
    expect(res).toContain('There is 1 .ts file.');
    const sessions = events.filter((e) => e.type === 'session');
    expect(sessions.length).toBeGreaterThan(0);
    await lead.close();
    await worker.close();
  });

  it('keeps a plan and a handoff', async () => {
    const c = await connect();
    await c.callTool({ name: 'set_plan', arguments: { goal: 'Ship it', steps: ['Build', 'Test'] } });
    await c.callTool({ name: 'update_plan', arguments: { step_id: '1', state: 'done' } });
    expect(app.journal.plan?.steps.map((s) => s.state)).toEqual(['done', 'doing']);
    await c.callTool({ name: 'write_handoff', arguments: { summary: 'Halfway', next: ['Run tests'] } });
    expect(textOf(await c.callTool({ name: 'read_handoff', arguments: {} }))).toContain('Run tests');
    await c.close();
  });

  it('gives every account its own URL and keeps sessions per account', async () => {
    const work = app.addAccount('Work');
    const st = app.status();
    expect(st.connectors).toHaveLength(2);
    const workSecret = app.settings().accounts.find((a) => a.id === work.id)!.secret;
    const port = st.server.port;
    const workUrl = `http://127.0.0.1:${port}/mcp/${workSecret}`;
    const c = await connect(workUrl);
    expect(textOf(await c.callTool({ name: 'get_context', arguments: {} }))).toContain('Work · Chat');
    // The session id is bound to its account: presenting another account's secret with it is refused.
    const sid = (c as unknown as { _transport: { sessionId: string } })._transport.sessionId;
    const cross = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': sid },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list' }),
    });
    expect(cross.status).toBe(404);
    // Revoking the account kills its URL.
    await app.removeAccount(work.id);
    const after = await fetch(workUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(after.status).toBe(404);
    await expect(app.removeAccount(app.settings().accounts[0]!.id)).rejects.toThrow(/at least one/);
  });

  it('records the conversation and keeps it after the chat disconnects', async () => {
    const c = await connect();
    const sid = (c as unknown as { _transport: { sessionId: string } })._transport.sessionId;
    await c.callTool({ name: 'record_turn', arguments: { role: 'user', text: 'Fix the greeting', title: 'Greeting fix' } });
    await c.callTool({ name: 'get_context', arguments: {} });
    await c.callTool({ name: 'record_turn', arguments: { role: 'assistant', text: 'Done: greeting now says hello.' } });
    const snap = app.snapshot();
    const chat = snap.sessions.find((s) => s.id === sid)!;
    expect(chat.title).toBe('Greeting fix');
    expect(chat.messageCount).toBe(2);
    expect(snap.messages.filter((m) => m.sessionId === sid).map((m) => m.role)).toEqual(['user', 'assistant']);
    // record_turn is not a timeline row; real tool calls are kept with the chat
    expect(app.chats.activity(sid).some((a) => a.tool === 'record_turn')).toBe(false);
    expect(app.chats.activity(sid).some((a) => a.tool === 'get_context')).toBe(true);
    await (c as unknown as { _transport: { terminateSession(): Promise<void> } })._transport.terminateSession();
    await c.close();
    await new Promise((r) => setTimeout(r, 100));
    const saved = app.snapshot().sessions.find((s) => s.id === sid)!;
    expect(saved.live).toBe(false);
    expect(app.chats.toMarkdown(sid)).toContain('Done: greeting now says hello.');
    app.chats.flush();
    // A fresh store over the same data dir sees the saved chat.
    const { ChatStore } = await import('../src/core/chats');
    const { Bus } = await import('../src/core/util');
    const again = new ChatStore(new Bus(), data);
    expect(again.messages().filter((m) => m.sessionId === sid)).toHaveLength(2);
    app.deleteChat(sid);
    expect(app.snapshot().sessions.some((s) => s.id === sid)).toBe(false);
  });

  it('tells Claude to log compact recaps by default, and fills chats from the claude.ai export', async () => {
    const c = await connect();
    expect(c.getInstructions()).toMatch(/recap/);
    const desc = (await c.listTools()).tools.find((t) => t.name === 'record_turn')!.description!;
    expect(desc).toMatch(/Do not copy the full reply/);
    const sid = (c as unknown as { _transport: { sessionId: string } })._transport.sessionId;
    await c.callTool({ name: 'record_turn', arguments: { role: 'user', text: 'List the files' } });
    await c.callTool({ name: 'list_dir', arguments: {} });
    await c.callTool({ name: 'record_turn', arguments: { role: 'assistant', text: 'Listed the project root.', recap: true } });
    const at = (dt: number) => new Date(Date.now() + dt).toISOString();
    const exportJson = [
      { uuid: 'other', name: 'Unrelated', created_at: at(-86_400_000), chat_messages: [{ sender: 'human', created_at: at(-86_400_000), content: [{ type: 'text', text: 'hi' }] }] },
      {
        uuid: 'conv-1',
        name: 'Files in demo',
        created_at: at(-5000),
        chat_messages: [
          { sender: 'human', created_at: at(-4000), content: [{ type: 'text', text: 'List the files' }] },
          { sender: 'assistant', created_at: at(-3000), content: [{ type: 'tool_use', name: 'list_dir' }, { type: 'text', text: 'Here is the full listing:\n\n- src/\n- abandoned.txt' }] },
        ],
      },
    ];
    const r = app.importClaudeExport(exportJson);
    expect(r).toMatchObject({ conversations: 2, matched: 1 });
    const msgs = app.snapshot().messages.filter((m) => m.sessionId === sid);
    expect(msgs.map((m) => m.kind)).toEqual(['exact', 'exact']);
    expect(msgs[1]!.text).toContain('Here is the full listing');
    await c.close();
  });

  it('kill switch stops everything', async () => {
    await app.killSwitch();
    expect(app.status().server.state).toBe('off');
    expect(app.status().killed).toBe(true);
  });
});
