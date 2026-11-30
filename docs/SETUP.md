# Setting up Overclock

About five minutes, once. At the end, your claude.ai chats can work in a folder on your computer.

You need:
- Windows 10 or 11
- a claude.ai account (any plan; Free allows one custom connector, and Overclock is one)
- a free ngrok account, recommended so the connector address never changes

---

## 1. Install and open Overclock

Run `Overclock-Setup-<version>-x64.exe` and open Overclock from the Start menu.

The installer isn't signed yet, so Windows SmartScreen may say *"Windows protected your PC"*.
Click **More info → Run anyway**. You can check the download against the SHA-256 published with the release.

The setup guide opens by itself.

![Setup guide: welcome](images/setup/01-welcome.png)

## 2. Pick a project folder

Choose the folder Claude may work in. It can read and change files only inside this folder.
You can add more projects later under **Projects**.

![Pick a project folder](images/setup/02-folder.png)

## 3. Choose how careful it should be

| Mode | What happens |
|---|---|
| **Ask before edits and commands** (recommended) | Every file change and command waits for you to approve it in Overclock |
| Auto-approve edits, ask for commands | File changes go through, commands still wait |
| Approve everything | Nothing waits. Use only in a throwaway folder. |

Writes inside a `.git` folder always ask, whatever you pick.

![Permission mode](images/setup/03-permissions.png)

## 4. Get an ngrok authtoken (free, 2 minutes)

ngrok gives your computer a fixed public address. You add it to claude.ai once and it keeps working
across restarts. You can skip this and use **Quick** mode, but then the address changes every time
Overclock restarts and you have to paste the new one into claude.ai.

1. Go to **https://dashboard.ngrok.com/signup** and create an account. Email, Google or GitHub sign-in all work.
   Confirm your email if ngrok asks.
2. Open **https://dashboard.ngrok.com/get-started/your-authtoken**. In the dashboard, this is
   **Getting Started → Your Authtoken** in the left menu.
3. Click **Copy** next to the token. It's a long string of letters and digits.
4. Optional: **https://dashboard.ngrok.com/domains** shows your free dev domain, something like
   `your-name.ngrok-free.dev`. Overclock uses it automatically, so you don't need to type it anywhere.

Treat the authtoken like a password. Paste it only into Overclock, where it's encrypted with your
Windows account. If it ever leaks, reset it on the same ngrok page.

## 5. Start the connection

In the guide's **Start connection** step:

1. Choose **ngrok**.
2. Paste the authtoken.
3. Press **Start**.

![ngrok selected in the guide](images/setup/04-ngrok.png)

In a few seconds the status turns green and Overclock shows your **connector URL**:

```
https://your-name.ngrok-free.dev/mcp/<long secret>
```

Press **Copy**. Treat this URL like a password: anyone who has it can ask to use your tools.
You can rotate it any time under **Settings → Connection → Accounts**.

![Connection started, connector URL shown](images/setup/05-connection.png)

## 6. Add Overclock to claude.ai

1. Open **https://claude.ai** and sign in.
2. Click your name or initials at the bottom left, then **Settings**.
3. Open **Connectors**.
4. Click **Add custom connector**.
5. Name it `Overclock`, paste the connector URL, then click **Add**.
   Leave the advanced or OAuth fields empty, because the secret is already inside the URL.
6. In any chat, open the tools menu (the **+** / sliders button by the message box) and switch **Overclock** on.

![The same steps inside Overclock's guide](images/setup/06-claude-steps.png)

Using several claude.ai accounts, for example personal and work? Create one Overclock account per
claude.ai account under **Settings → Connection → Accounts**. Each gets its own URL, and you can revoke
each one separately.

## 7. Say hello

Send this in the chat:

> Use Overclock: call get_context and tell me what project you see.

Overclock's chat list lights up, and Claude answers with your project folder. You're set.

![Claude connected](images/setup/07-connected.png)

---

## Keep it running

- Closing the window keeps Overclock running in the tray, so Claude can still reach it.
  Quit it from the tray icon.
- Turn on **Settings → Connection → Start Overclock when I log in** and it comes back by itself after a restart.
- With ngrok, the connector URL never changes, so you never touch the claude.ai side again.

## When something needs you

- **Permission prompts** appear inline in the chat's timeline. Press **Y** to allow, **A** to allow this
  kind of action for the rest of that chat, or **N** to deny.
- **Steps for you** are things only you can do, like signing in or plugging in a key. Mark them done when finished.
- **Phone alerts**: Settings → Notifications. Use the free ntfy app, or link your own Telegram bot.
  From Telegram, `/status`, `/deny` and `/stop` work. Nothing can be *approved* from the phone.
- **Kill switch**: hold the red button for one second, or use the tray menu or Telegram `/stop`.
  It stops the tunnel, every command and every worker at once.

## Troubleshooting

| Symptom | Fix |
|---|---|
| ngrok says the authtoken is invalid | Copy it again from dashboard.ngrok.com/get-started/your-authtoken, with no spaces |
| claude.ai can't connect | Check that the status is green in Overclock and the URL in claude.ai matches the current one exactly |
| It worked, then stopped after a restart (Quick mode) | Quick mode gets a new URL on every restart. Paste the new one into claude.ai, or switch to ngrok |
| Claude says "Denied: the user did not respond" | The approval timed out (85s by default). Ask Claude to try again, then approve it |
| Approvals pile up while you're away | Use "Auto-approve edits", or deny everything from your phone with Telegram `/deny` |
