# Overclock — design

Overclock gives claude.ai (including the Free plan) local hands: files, shell, git, search,
screenshots, workers, phone alerts. It is built
only on the officially supported path: a **custom connector** (remote MCP server). It never
scripts or scrapes the claude.ai web page (Anthropic Consumer Terms §3.7 forbid automated
access except via API key or explicit permission).

## Users

End users on any claude.ai plan, typically Free. Free allows exactly **one** custom connector,
so everything ships as a single MCP server. They may have Claude Code installed but cannot log
in to it on Free, so nothing depends on Claude Code.

## Pieces

```
claude.ai chat ──HTTPS──► Cloudflare tunnel ──► 127.0.0.1:<port>/mcp/<secret>  (Electron main)
                                                   │
                         ┌─────────────────────────┼─────────────────────────┐
                    tool registry            approvals / steps          event bus ──► renderer UI
                    (local or ssh backend)   task board / plan          notifier (ntfy, Telegram)
                                             handoff store              API workers (optional key)
```

- `src/core/` — all logic, no Electron imports, runs under plain Node (tests drive it directly).
- `src/main/` — Electron shell: window, tray, IPC, secret storage (safeStorage), kill switch.
- `src/preload/` — typed `window.overclock` bridge.
- `src/renderer/` — React UI.

## Security model (non-negotiable)

1. Server binds 127.0.0.1 only. Public reach is only via the tunnel.
2. Every request must carry the secret: path `/mcp/<secret>` (works on every plan) or
   `Authorization: Bearer <secret>`. Constant-time compare. Rotatable from the UI.
3. Source-IP allowlist (default on) using `CF-Connecting-IP`, seeded with Anthropic's published
   outbound ranges `160.79.104.0/21`, `153.61.208.0/20`. Editable.
4. Path guard: lexical containment first (UNC and device paths refused before any filesystem call),
   then realpath containment inside the project folder, or a related folder for read-only tools.
   Symlink escapes refused. SSH projects get lexical containment only (remote symlinks are not resolved).
   Writes into any `.git` folder always ask, whatever the mode, because git config can name programs.
   Git runs without a shell and with fsmonitor, hooks, external diff and textconv disabled.
5. Approvals: write, exec and desktop tools (including clipboard writes) ask in the app by default (permission mode per project:
   `ask` | `auto-edits` | `auto-all`). Reads never ask. Pending approval times out to "denied".
6. Kill switch (UI button, tray, Telegram `/stop`): stops tunnel, server and all child processes.
7. Telegram/phone can deny and stop, never allow.
8. Prompt-injection note: anything Claude reads (web pages, files) can steer tool calls; the
   approval prompt is the defence, so it always shows the exact command / diff.

## Feature map

| Capability | How Overclock does it |
|---|---|
| Core MCP tools (files, shell, search) | `read_file`, `write_file`, `edit_file`, `list_dir`, `find_files`, `search`, `run_command`, `start_process`, `process_output`, `stop_process` |
| Git changes (read-only) | `git_status`, `git_diff`, `git_log` |
| Desktop | `screenshot`, `clipboard_read`, `clipboard_write`, `open_external` |
| Step for you | `request_user_step` + `wait_for_step` |
| Folders + access | projects with folder, related folders (read-only), permission mode |
| SSH projects | ssh backend (OpenSSH client) for files + commands |
| Command dock | live output drawer with stop |
| Workers | task board: `delegate_task`, `claim_task`, `report_progress`, `submit_result`, `await_results`, `list_tasks`. User opens worker chats (one click copies brief + opens claude.ai). Optional API workers run unattended with the user's Anthropic API key (allowed path), with cost shown. |
| Goal/Loop | `set_plan` / `update_plan` drive a live plan panel |
| Compact & Resume | `write_handoff` / `read_handoff`; app copies a resume prompt |
| ntfy / Telegram | `notify` tool + app events; Telegram `/status`, `/stop`, `/deny` |
| Turn signals, auto-send | dropped (needs page automation) — activity feed shows last tool call instead |

Deferred: localisation (13 languages), pets, mouse/keyboard desktop control.

## UI principles

One token set (`styles/tokens.css`): 4px spacing grid, 3 radii, 2 easing curves
(`--ease-out: cubic-bezier(.2,.8,.2,1)`, `--ease-spring` via Motion springs), durations 120/180/260ms.
Every interactive element defines rest, hover, press, focus-visible, disabled, loading.
Lists animate with layout transitions; nothing animates longer than 300ms; `prefers-reduced-motion`
drops transforms to opacity. Light and dark. Keyboard first: ⌘/Ctrl+K palette, Y/N on approvals.
