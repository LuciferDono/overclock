import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Overclock } from '../src/core/app';

const data = mkdtempSync(path.join(os.tmpdir(), 'oc-smoke-'));
const app = new Overclock({
  dataDir: data,
  version: 'smoke',
  rgPath: null,
  cloudflaredPath: path.resolve('resources/bin/cloudflared.exe'),
  codec: { encrypt: (s) => s, decrypt: (s) => s },
  platform: { screenshot: async () => null, clipboardRead: async () => '', clipboardWrite: async () => {}, openExternal: () => {}, desktopNotify: () => {} },
});
afterAll(async () => {
  await app.dispose();
  rmSync(data, { recursive: true, force: true });
});

it('serves MCP through a real quick tunnel, and the allowlist blocks non-Anthropic callers', async () => {
  app.addProject({ name: 'smoke', kind: 'local', root: data, mode: 'ask' });
  await app.startServices();
  for (let i = 0; i < 90 && !app.status().connectorUrl; i++) await new Promise((r) => setTimeout(r, 1000));
  const url = app.status().connectorUrl;
  expect(url).toMatch(/trycloudflare\.com\/mcp\//);
  // A fresh quick-tunnel hostname needs a few seconds before DNS answers; an early miss gets cached as NXDOMAIN.
  await new Promise((r) => setTimeout(r, 15_000));
  let blocked = 0;
  for (let i = 0; i < 30; i++) {
    blocked = (await fetch(url!, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }).catch(() => ({ status: 0 }))).status;
    if (blocked && blocked !== 530 && blocked !== 502) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  expect(blocked).toBe(403); // we are not an Anthropic address

  await app.updateSettings({ ipAllowlist: { enabled: false } });
  const c = new Client({ name: 'smoke', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(url!)));
  const tools = await c.listTools();
  expect(tools.tools.some((t) => t.name === 'run_command')).toBe(true);
  const r = await c.callTool({ name: 'get_context', arguments: {} });
  expect(JSON.stringify(r)).toContain('Project: smoke');
  await c.close();
}, 240_000);
