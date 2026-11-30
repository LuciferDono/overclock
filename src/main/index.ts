import { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, safeStorage, screen, session, shell, Tray } from 'electron';
import { existsSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Overclock } from '../core/app';
import type { OverclockApi } from '../core/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;
const exe = process.platform === 'win32' ? '.exe' : '';

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('app.overclock.desktop');

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let core: Overclock;
let quitting = false;
let trayHintShown = false;

const rendererIndex = path.join(here, '../renderer/index.html');
/** The one page our window may show; IPC is only accepted from it. */
function isOurPage(url: string | undefined) {
  if (!url) return false;
  const dev = isDev ? process.env.ELECTRON_RENDERER_URL : undefined;
  if (dev) return url === dev || url.startsWith(dev.endsWith('/') ? dev : `${dev}/`);
  try {
    return path.normalize(fileURLToPath(url.split('#')[0]!.split('?')[0]!)) === path.normalize(rendererIndex);
  } catch {
    return false;
  }
}

function resourcePath(...p: string[]) {
  return isDev ? path.join(here, '../../resources', ...p) : path.join(process.resourcesPath, ...p);
}

async function findRg(): Promise<string | null> {
  try {
    const { rgPath } = await import('@vscode/ripgrep');
    const p = rgPath.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    return existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

/** conversations.json from the claude.ai export zip (or the JSON itself). */
async function readExport(file: string): Promise<unknown> {
  if ((await stat(file)).size > 1024 * 1024 * 1024) throw new Error('That file is larger than 1 GB.');
  const buf = await readFile(file);
  if (file.toLowerCase().endsWith('.json')) return JSON.parse(buf.toString('utf8'));
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => /(^|\/)conversations\.json$/i.test(f.name) });
  const key = Object.keys(files)[0];
  if (!key) throw new Error('No conversations.json in that zip. Choose the export zip from claude.ai.');
  return JSON.parse(strFromU8(files[key]!));
}

const codec = {
  encrypt(plain: string) {
    return safeStorage.isEncryptionAvailable() ? `enc:${safeStorage.encryptString(plain).toString('base64')}` : `b64:${Buffer.from(plain).toString('base64')}`;
  },
  decrypt(stored: string) {
    if (stored.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    if (stored.startsWith('b64:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8');
    return stored;
  },
};

const overlayColors = () =>
  nativeTheme.shouldUseDarkColors ? { color: '#00000000', symbolColor: '#e6e8ec', height: 40 } : { color: '#00000000', symbolColor: '#1b1e24', height: 40 };

function applyTheme() {
  nativeTheme.themeSource = core.settings().appearance.theme;
  if (win && process.platform !== 'darwin') win.setTitleBarOverlay(overlayColors());
}

/** Start at login, hidden in the tray, so the connector is back without anyone opening the app. */
function applyLoginItem() {
  if (isDev) return;
  app.setLoginItemSettings({ openAtLogin: core.settings().launchAtLogin, args: ['--hidden'] });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Overclock',
    icon: resourcePath('icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e1013' : '#f6f7f9',
    titleBarStyle: 'hidden',
    ...(process.platform !== 'darwin' ? { titleBarOverlay: overlayColors() } : { trafficLightPosition: { x: 14, y: 13 } }),
    webPreferences: {
      preload: path.join(here, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win?.show();
  });

  // The UI never navigates; links open in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!isOurPage(url)) e.preventDefault();
  });
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());

  win.on('close', (e) => {
    if (quitting) return;
    // Keep the connector alive in the tray.
    e.preventDefault();
    win?.hide();
    if (!trayHintShown) {
      trayHintShown = true;
      new Notification({ title: 'Overclock is still running', body: 'Claude can keep using it. Quit from the tray icon.' }).show();
    }
  });

  if (isDev && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(rendererIndex);
}

function showWindow() {
  if (!win) createWindow();
  else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

function buildTray() {
  const icon = nativeImage.createFromPath(resourcePath('icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Overclock');
  const refresh = () => {
    const st = core.status();
    const on = st.server.state === 'on';
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: `Overclock — ${on ? (st.tunnel.state === 'on' ? 'connected' : `tunnel ${st.tunnel.state}`) : 'stopped'}`, enabled: false },
        { type: 'separator' },
        { label: 'Open', click: showWindow },
        on ? { label: 'Stop', click: () => void core.stopServices() } : { label: 'Start', click: () => void core.startServices() },
        { label: 'Kill switch', click: () => void core.killSwitch() },
        { type: 'separator' },
        { label: 'Quit Overclock', click: () => ((quitting = true), app.quit()) },
      ]),
    );
  };
  refresh();
  core.onEvent((e) => e.type === 'status' && refresh());
  tray.on('click', showWindow);
}

function registerIpc() {
  const handlers: { [K in keyof Omit<OverclockApi, 'onEvent'>]: (...a: Parameters<OverclockApi[K]>) => unknown } = {
    snapshot: () => core.snapshot(),
    startServices: () => core.startServices(),
    stopServices: () => core.stopServices(),
    killSwitch: () => core.killSwitch(),
    rotateSecret: () => core.rotateSecret(),
    addAccount: (label) => core.addAccount(label),
    renameAccount: (id, label) => core.renameAccount(id, label),
    rotateAccount: (id) => core.rotateAccount(id),
    removeAccount: (id) => core.removeAccount(id),
    updateSettings: async (patch) => {
      const s = await core.updateSettings(patch);
      if (patch.appearance?.theme) applyTheme();
      if (patch.launchAtLogin !== undefined) applyLoginItem();
      return s;
    },
    addProject: (input) => core.addProject(input),
    updateProject: (id, patch) => core.updateProject(id, patch),
    removeProject: (id) => core.removeProject(id),
    setActiveProject: (id) => core.setActiveProject(id),
    pickFolder: async () => {
      const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], title: 'Choose a project folder' });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    decideApproval: (id, d) => core.decideApproval(id, d),
    resolveStep: (id, outcome, note) => core.steps.resolve(id, outcome, note),
    setSessionAutoApprove: (id, on) => core.setSessionAutoApprove(id, on),
    createTask: (input) => core.createTask(input),
    cancelTask: (id) => core.cancelTask(id),
    retryTask: (id) => core.retryTask(id),
    startTaskInChat: async (id) => {
      const t = core.board.find(id);
      if (!t) throw new Error('Unknown task.');
      const prompt = core.workerPrompt(t);
      await clipboard.writeText(prompt);
      await shell.openExternal(`https://claude.ai/new?q=${encodeURIComponent(prompt)}`);
      core.toast('info', `Prompt for ${t.shortId} copied. Paste it in the new chat if it isn't filled in, then send.`);
    },
    clearPlan: () => core.journal.clearPlan(),
    copyResumePrompt: async () => {
      await clipboard.writeText(core.resumePrompt());
      core.toast('success', 'Resume prompt copied. Paste it into a new claude.ai chat.');
    },
    stopProcess: (id) => core.processes.stop(id),
    processOutput: (id) => core.processes.output(id)?.text ?? '',
    clearActivity: () => core.clearActivity(),
    renameChat: (id, title) => core.renameChat(id, title),
    deleteChat: (id) => core.deleteChat(id),
    chatActivity: (id) => core.chats.activity(id),
    importClaudeExport: async () => {
      const r = await dialog.showOpenDialog(win!, {
        title: 'Choose your claude.ai data export',
        properties: ['openFile'],
        filters: [{ name: 'claude.ai export', extensions: ['zip', 'json'] }],
      });
      const file = r.filePaths[0];
      if (r.canceled || !file) return null;
      const res = core.importClaudeExport(await readExport(file));
      core.toast(res.matched ? 'success' : 'info', res.matched ? `Updated ${res.matched} chat(s) with their real messages.` : `No chats matched (${res.conversations} conversations scanned).`);
      return res;
    },
    exportChat: async (id) => {
      const s = core.chats.get(id);
      if (!s) throw new Error('Unknown chat.');
      const safe = (s.title ?? s.label).replace(/[^a-zA-Z0-9 _.-]/g, '').trim() || 'chat';
      const r = await dialog.showSaveDialog(win!, { title: 'Export chat', defaultPath: `${safe}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] });
      if (r.canceled || !r.filePath) return null;
      await writeFile(r.filePath, core.chats.toMarkdown(id), 'utf8');
      return r.filePath;
    },
    telegramStartLink: () => {
      const code = core.notifier.startLink();
      core.updateSettings({});
      return code;
    },
    testNotification: () => core.testNotification(),
    copyText: (text) => clipboard.writeText(String(text)),
    openExternal: async (url) => {
      if (/^https?:\/\//.test(String(url))) await shell.openExternal(String(url));
    },
  };
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(`oc:${name}`, async (e, ...args) => {
      // Only our own window may call in.
      if (e.sender !== win?.webContents || !isOurPage(e.senderFrame?.url)) throw new Error('Unauthorized sender');
      return (fn as (...a: unknown[]) => unknown)(...args);
    });
  }
  core.onEvent((e) => win?.webContents.send('oc:event', e));
}

function lockDownSession() {
  if (isDev) return;
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': ["default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; script-src 'self'; connect-src 'self'"],
      },
    });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
}

app.on('second-instance', showWindow);

app.whenReady().then(async () => {
  lockDownSession();
  core = new Overclock({
    dataDir: app.getPath('userData'),
    version: app.getVersion(),
    rgPath: await findRg(),
    cloudflaredPath: resourcePath('bin', `cloudflared${exe}`),
    codec,
    platform: {
      async screenshot() {
        const d = screen.getPrimaryDisplay();
        const scale = Math.min(1, 1600 / (d.size.width * d.scaleFactor));
        const size = { width: Math.round(d.size.width * d.scaleFactor * scale), height: Math.round(d.size.height * d.scaleFactor * scale) };
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
        const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
        if (!src) return null;
        return { png: src.thumbnail.toPNG(), ...src.thumbnail.getSize() };
      },
      clipboardRead: () => clipboard.readText(),
      clipboardWrite: (t) => clipboard.writeText(t),
      openExternal: (url) => void shell.openExternal(url),
      desktopNotify: (title, body) => {
        if (Notification.isSupported()) {
          const n = new Notification({ title, body: body.slice(0, 300), icon: resourcePath('icon.png') });
          n.on('click', showWindow);
          n.show();
        }
      },
    },
  });
  nativeTheme.themeSource = core.settings().appearance.theme;
  nativeTheme.on('updated', applyTheme);
  registerIpc();
  applyLoginItem();
  createWindow();
  buildTray();

  const s = core.settings();
  if (s.onboarded && s.tunnel.autoStart && s.projects.length) void core.startServices();
});

app.on('before-quit', () => {
  quitting = true;
});

app.on('will-quit', (e) => {
  if (!core) return;
  e.preventDefault();
  core.dispose().finally(() => app.exit(0));
});

app.on('window-all-closed', () => {
  /* stay in the tray */
});
