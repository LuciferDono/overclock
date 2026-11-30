# Overclock

**Give claude.ai hands on your computer.** Overclock lets Claude, in your normal claude.ai chats, read and edit
files in a folder you choose, run commands you approve, use git, take screenshots, hand you steps only you can
do, split work across worker chats, and ping your phone when something finishes or needs you.

It works on every claude.ai plan, including Free (which allows one custom connector, and Overclock is one).

![Overclock: a chat's live timeline with an inline permission prompt](docs/images/app/timeline-approval.png)

## How it works

```
claude.ai chat ──► custom connector (HTTPS) ──► Cloudflare tunnel ──► Overclock on your PC ──► your project folder
```

Overclock runs a small MCP server on your computer and makes it reachable through a Cloudflare tunnel.
You add its URL to claude.ai once, as a **custom connector**. That is the officially supported way to give
Claude tools. Overclock never scripts or reads the claude.ai web page.

## Get started

Full walkthrough with screenshots, including getting a free ngrok authtoken: **[docs/SETUP.md](docs/SETUP.md)**.

1. Install and open Overclock. The setup guide walks you through everything.
2. Pick a project folder and choose how careful it should be:
   - **Ask** before every edit and command (default)
   - **Auto-approve edits**, still ask for commands
   - **Approve everything**
3. Press **Start**. Overclock opens a tunnel and shows your connector URL.
4. In claude.ai: **Settings → Connectors → Add custom connector**, paste the URL, then **Add**.
5. In a chat, turn on Overclock from the tools menu and say:
   *"Use Overclock: call get_context and tell me what project you see."*

## What Claude can do

| Area | Tools |
|---|---|
| Files | `read_file`, `write_file`, `edit_file` (exact replacements with a diff preview), `list_dir`, `find_files`, `search` (ripgrep) |
| Shell | `run_command`; `start_process`, `process_output` and `stop_process` for servers and watchers. Live output appears in the app's command dock. |
| Git | `git_status`, `git_diff`, `git_log` |
| Desktop | `screenshot`, `clipboard_read`, `clipboard_write`, `open_url` |
| Conversation | `record_turn`: Claude logs your message and a recap of its reply, so chats are saved in the app |
| You | `request_user_step`: a step only you can do, with the exact command, which you mark done |
| Planning | `set_plan` / `update_plan`: a live plan in the app. `write_handoff` / `read_handoff`: continue in a fresh chat with one paste. |
| Workers | `delegate_task`, `claim_task`, `report_progress`, `submit_result`, `await_results` |
| Alerts | `notify`: desktop, plus your phone through ntfy or your own Telegram bot |

### The app

Each claude.ai chat that uses Overclock shows up in the app as a saved conversation: your messages,
every tool call Claude makes (with diffs and output), and a short recap of each reply. Recording is
cheap: Claude logs a 1-3 sentence recap, not a second copy of its answer. Full replies stay in claude.ai.

![A conversation in Overclock](docs/images/app/conversation.png)

Every connected chat gets a live timeline of its tool calls. Permission prompts appear inline where
Claude is waiting: press **Y** to allow, **A** to allow that kind of action for the rest of the chat, **N** to deny.
The side panel shows the chat's plan, delegated agents, every file change, and live command output.

| Changes | Agents |
|---|---|
| ![Changes panel](docs/images/app/changes.png) | ![Agents board](docs/images/app/agents.png) |

### Workers

When Claude splits a job, each piece lands on the **worker board**. Press **Start in new chat** on a card.
Overclock copies a short prompt and opens claude.ai, and you paste and send it. That chat claims the task,
works with the same tools, and its result flows back to the chat that asked.

If you have an Anthropic API key, you can turn on **API workers** instead. They run unattended and in
parallel, with cost shown per task and a budget cap. This is billed by the Anthropic API, separately from
your claude.ai plan.

### Phone

Link **ntfy** or **your own Telegram bot** in Settings, and you get a message when a task finishes, fails, or
needs you. From Telegram you can send `/status`, `/deny` (deny everything pending) or `/stop` (kill switch).
Nothing can be *approved* from the phone.

## Safety

- The server listens only on `127.0.0.1`. The internet can reach it only through the tunnel.
- Every request must carry a long random secret in the URL path, or as a `Bearer` header. You can rotate it any time.
- By default only Anthropic's published outbound addresses (`160.79.104.0/21`, `153.61.208.0/20`) get through.
- Claude can only touch the project folder. It can also read, but never write, the related folders you add.
- Edits, commands and desktop actions wait for your approval unless you chose otherwise. The approval shows
  the exact command or diff.
- **Kill switch** (in the app, the tray and Telegram `/stop`) stops the tunnel, the server, every running
  command and every API worker at once.
- Web pages and files Claude reads can contain instructions meant to trick it. Approvals are your defence,
  so read them.

Secrets (connector secret, tunnel token, Telegram token, API key) are encrypted with your operating
system's keychain via Electron `safeStorage`.

## Tunnel options

| Mode | Setup | URL |
|---|---|---|
| Quick (default) | None | Changes on every restart, so re-add the connector after one |
| Named Cloudflare tunnel | Free Cloudflare account, a tunnel token and its hostname | Stable |
| Your own URL | Any HTTPS reverse proxy to `127.0.0.1:<port>` | Stable |

## Develop

```bash
npm install
npx install-electron              # Electron 45 fetches its binary on demand
node scripts/fetch-cloudflared.mjs
npm run dev
npm test                          # core + MCP end-to-end tests
SMOKE=1 npx vitest run test/tunnel.smoke.test.ts   # real Cloudflare tunnel
npm run dist                      # Windows installer in dist/
```

Overclock is independent and not affiliated with Anthropic. Claude and claude.ai are Anthropic trademarks.
