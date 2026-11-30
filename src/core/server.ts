import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { ipAllowed } from './net';

const BODY_MAX = 12 * 1024 * 1024;
// Chats stay connected through long pauses; claude.ai re-initializes after a 404 anyway.
const IDLE_MS = 7 * 24 * 60 * 60 * 1000;

export interface Entry {
  id: string;
  accountId: string;
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastSeen: number;
}

export interface HttpHooks {
  /** Account id owning this secret, or null. Must compare in constant time. */
  resolveAccount(secret: string): string | null;
  allowlist(): { enabled: boolean; cidrs: string[] };
  /** Decides which forwarding header can be trusted for the caller's address. */
  tunnelMode(): 'quick' | 'named' | 'ngrok' | 'external';
  /** Build the MCP server for a new chat session. `id` resolves once the session id is known. */
  createServer(getId: () => string | undefined, accountId: string): McpServer;
  onSessionStart(id: string, server: McpServer, accountId: string): void;
  onSessionEnd(id: string): void;
  onAuthorizedRequest(sessionId: string | undefined): void;
  log(msg: string): void;
}

/**
 * The caller's address, read only from the header the active tunnel itself sets.
 * - Cloudflare (quick/named): CF-Connecting-IP. The edge overwrites any client-supplied value.
 * - ngrok / your own proxy: the right-most X-Forwarded-For entry, which the proxy appends.
 *   Earlier entries and CF-Connecting-IP are client-controlled there and ignored.
 * No trusted header means a direct local connection.
 */
export function clientIp(req: http.IncomingMessage, mode: ReturnType<HttpHooks['tunnelMode']>) {
  if (mode === 'quick' || mode === 'named') {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.trim()) return { ip: cf.trim(), proxied: true };
  } else {
    const xff = req.headers['x-forwarded-for'];
    const last = (Array.isArray(xff) ? xff.join(',') : xff ?? '').split(',').map((s) => s.trim()).filter(Boolean).at(-1);
    if (last) return { ip: last, proxied: true };
  }
  return { ip: req.socket.remoteAddress ?? '', proxied: false };
}

const isLoopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

function send(res: http.ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

/** MCP over Streamable HTTP, bound to 127.0.0.1, one session per claude.ai chat. */
export class McpHttp {
  private server: http.Server | null = null;
  readonly sessions = new Map<string, Entry>();
  private fails = new Map<string, { n: number; since: number }>();
  /** Tool calls in flight, keyed by session + JSON-RPC id, aborted if the HTTP request drops. */
  private inflight = new Map<string, AbortController>();
  private gc: NodeJS.Timeout | null = null;

  constructor(private hooks: HttpHooks) {}

  /** Aborts when the HTTP request carrying this tool call is dropped (claude.ai gave up waiting). */
  signalFor(sessionId: string | undefined, requestId: string | number): AbortSignal | undefined {
    return sessionId ? this.inflight.get(`${sessionId}:${requestId}`)?.signal : undefined;
  }

  private trackCalls(sessionId: string, body: unknown, res: http.ServerResponse) {
    const msgs = Array.isArray(body) ? body : [body];
    for (const m of msgs as { method?: string; id?: string | number }[]) {
      if (m?.method !== 'tools/call' || m.id === undefined) continue;
      const key = `${sessionId}:${m.id}`;
      const ac = new AbortController();
      this.inflight.set(key, ac);
      res.on('close', () => {
        if (!res.writableFinished) ac.abort();
        if (this.inflight.get(key) === ac) this.inflight.delete(key);
      });
    }
  }

  /** Drop every session of one account (rotated or revoked). */
  async closeAccount(accountId: string) {
    for (const e of [...this.sessions.values()]) if (e.accountId === accountId) await e.transport.close().catch(() => {});
  }

  get listening() {
    return !!this.server?.listening;
  }

  start(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        this.handle(req, res).catch((e: Error) => {
          this.hooks.log(`request failed: ${e.message}`);
          send(res, 500, rpcError(-32603, 'Internal error'));
        });
      });
      srv.requestTimeout = 0; // tool calls may legitimately wait for approvals
      srv.on('error', reject);
      srv.listen(port, '127.0.0.1', () => {
        this.server = srv;
        srv.off('error', reject);
        this.gc = setInterval(() => this.collect(), 10 * 60 * 1000);
        this.gc.unref();
        resolve((srv.address() as { port: number }).port);
      });
    });
  }

  async stop() {
    if (this.gc) clearInterval(this.gc);
    for (const e of [...this.sessions.values()]) await e.transport.close().catch(() => {});
    this.sessions.clear();
    const srv = this.server;
    this.server = null;
    if (srv) await new Promise<void>((r) => (srv.closeAllConnections(), srv.close(() => r())));
  }

  private collect() {
    const cutoff = Date.now() - IDLE_MS;
    for (const e of [...this.sessions.values()]) if (e.lastSeen < cutoff) void e.transport.close();
  }

  private tooManyFailures(ip: string) {
    const f = this.fails.get(ip);
    if (!f) return false;
    if (Date.now() - f.since > 10 * 60 * 1000) {
      this.fails.delete(ip);
      return false;
    }
    return f.n >= 20;
  }

  private recordFailure(ip: string) {
    const f = this.fails.get(ip);
    if (!f || Date.now() - f.since > 10 * 60 * 1000) {
      if (this.fails.size > 10_000) this.fails.clear(); // bounded
      this.fails.set(ip, { n: 1, since: Date.now() });
    } else f.n++;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/healthz') return send(res, 200, { ok: true, app: 'overclock' });

    const { ip, proxied } = clientIp(req, this.hooks.tunnelMode());

    // Network gate: requests through the tunnel must come from an allowlisted address.
    const allow = this.hooks.allowlist();
    if (allow.enabled && !(isLoopback(ip) && !proxied) && !ipAllowed(ip, allow.cidrs)) {
      this.hooks.log(`blocked request from ${ip} (not in allowlist)`);
      return send(res, 403, rpcError(-32000, 'Forbidden'));
    }

    // Secret gate: /mcp/<secret>, or /mcp with Authorization: Bearer <secret>. Each secret belongs to one account.
    const m = url.pathname.match(/^\/mcp(?:\/([^/]+))?\/?$/);
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const accountId = m ? (m[1] ? this.hooks.resolveAccount(m[1]) : null) ?? (bearer ? this.hooks.resolveAccount(bearer) : null) : null;
    if (!accountId) {
      // Throttle only failing requests: a correct secret is never locked out by someone else's noise
      // (all claude.ai traffic shares Anthropic's address range).
      if (this.tooManyFailures(ip)) return send(res, 429, rpcError(-32000, 'Too many failed attempts'));
      this.recordFailure(ip);
      return send(res, 404, rpcError(-32000, 'Not found'));
    }

    const sid = req.headers['mcp-session-id'];
    const sessionId = typeof sid === 'string' ? sid : undefined;

    if (req.method === 'GET') {
      // No standalone SSE stream: quick tunnels do not carry SSE reliably. Allowed by the spec.
      res.writeHead(405, { allow: 'POST, DELETE' }).end();
      return;
    }

    if (req.method === 'DELETE') {
      const e = sessionId && this.sessions.get(sessionId);
      if (!e || e.accountId !== accountId) return send(res, 404, rpcError(-32001, 'Session not found'));
      await e.transport.handleRequest(req, res);
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST, DELETE' }).end();
      return;
    }

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (e) {
      return send(res, 400, rpcError(-32700, (e as Error).message));
    }

    if (sessionId) {
      const e = this.sessions.get(sessionId);
      // A session only answers to the account that opened it.
      if (!e || e.accountId !== accountId) return send(res, 404, rpcError(-32001, 'Session not found'));
      e.lastSeen = Date.now();
      this.hooks.onAuthorizedRequest(sessionId);
      this.trackCalls(sessionId, body, res);
      await e.transport.handleRequest(req, res, body);
      return;
    }

    if (!isInitializeRequest(body)) return send(res, 400, rpcError(-32000, 'Missing session; send initialize first'));

    let id: string | undefined;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (newId) => {
        id = newId;
        this.sessions.set(newId, entry);
        this.hooks.onSessionStart(newId, server, accountId);
      },
    });
    const server = this.hooks.createServer(() => id, accountId);
    const entry: Entry = { id: '', accountId, transport, server, lastSeen: Date.now() };
    transport.onclose = () => {
      if (id && this.sessions.delete(id)) this.hooks.onSessionEnd(id);
    };
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
    if (id) entry.id = id;
    this.hooks.onAuthorizedRequest(id);
  }
}

function readJson(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > BODY_MAX) {
        reject(new Error('Request too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}
