# Overclock

Desktop app (Electron + React) that exposes local tools to claude.ai through one custom MCP connector
over a Cloudflare tunnel. Design and security model: `docs/DESIGN.md`. Read it before changing tools,
auth, approvals or the tunnel.

## Layout
- `src/core/` — all logic, Electron-free (tested under plain Node). `app.ts` composes everything;
  `tools.ts` holds every MCP tool; `server.ts` is HTTP + auth + sessions; `tunnel.ts` runs cloudflared.
- `src/main/` — Electron shell (window, tray, IPC, safeStorage, screenshots).
- `src/preload/` — `window.overclock` bridge (method list must match `OverclockApi` in `src/core/types.ts`).
- `src/renderer/` — React UI. `src/core/types.ts` is the contract between UI and core.

## Commands
- `npm run dev` — run the app with hot reload
- `npm test` — core + MCP end-to-end tests (no network)
- `SMOKE=1 npx vitest run test/tunnel.smoke.test.ts` — real Cloudflare quick tunnel test (network)
- `npm run typecheck`
- `npm run dist` — build, fetch pinned cloudflared (sha256-verified), package the Windows installer into `dist/`

## Rules
- Never weaken the security model: 127.0.0.1 bind, secret on every request, IP allowlist,
  path guard, approvals for write/exec/desktop, kill switch, phone can deny but never allow.
- Never automate or scrape the claude.ai web page. Only the connector path.
- Electron 45: clipboard is async; the Electron binary is fetched with `npx install-electron`.

## Project-local dependencies (not in the global ledger)
- npm deps in `package.json` / `node_modules` (~280 MB incl. Electron 45.5.0 binary via `npx install-electron`).
- `resources/bin/cloudflared.exe` — official cloudflared 2026.11.2, downloaded by `scripts/fetch-cloudflared.mjs`,
  sha256 555b46c8…2113 (gitignored). Remove with the folder.
