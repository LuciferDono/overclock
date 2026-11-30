import { useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { RotateCw, Unplug } from 'lucide-react';
import { useStore, setUi, getState, connect } from './lib/store';
import { inTextField } from './lib/format';
import { fade, spring } from './lib/motion';
import { Toasts } from './ui/overlay';
import { Button, EmptyState, Skeleton } from './ui/kit';
import { Sidebar, TopBar, KillConfirm, ProcessesView, stepChat } from './views/Shell';
import { ApprovalSheet } from './views/Approval';
import { CommandPalette } from './views/Palette';
import { Home } from './views/Home';
import { Timeline } from './views/Timeline';
import { ChatPanel } from './views/ChatPanel';
import { Workers, NewTaskDialog, TaskSheet } from './views/Workers';
import { Projects } from './views/Projects';
import { SettingsView } from './views/Settings';
import { Wizard } from './views/Wizard';

function useMedia(q: string) {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

/** Applies theme + motion preference to <html> and returns Motion's reducedMotion mode. */
function useAppearance() {
  const appearance = useStore((s) => s.settings?.appearance);
  const sysDark = useMedia('(prefers-color-scheme: dark)');
  const sysReduce = useMedia('(prefers-reduced-motion: reduce)');
  const theme = !appearance || appearance.theme === 'system' ? (sysDark ? 'dark' : 'light') : appearance.theme;
  const pref = appearance?.reduceMotion ?? 'system';
  const reduce = pref === 'on' || (pref === 'system' && sysReduce);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.reduceMotion = String(reduce);
  }, [theme, reduce]);
  return reduce ? 'always' : 'never';
}

const pendingApproval = () => getState().approvals.some((a) => a.state === 'pending');
const NAV_KEYS = ['chat', 'agents', 'processes', 'projects', 'settings'] as const;

function useGlobalKeys(wide: boolean) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = getState();
      if (!s.settings?.onboarded) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'f') {
        e.preventDefault();
        if (s.ui.view === 'settings' || s.ui.view === 'projects') setUi({ view: s.ui.chatId ? 'chat' : 'home' });
        requestAnimationFrame(() => document.getElementById('chat-search')?.focus());
      } else if (mod && k === 'k') {
        e.preventDefault();
        // The approval sheet owns the keyboard while it is open.
        if (!document.querySelector('.approval')) setUi({ paletteOpen: !s.ui.paletteOpen });
      } else if (mod && /^[1-5]$/.test(e.key)) {
        e.preventDefault();
        const v = NAV_KEYS[+e.key - 1];
        setUi({ view: v === 'chat' && !s.ui.chatId ? 'home' : v });
      } else if (mod && e.key === '\\') {
        e.preventDefault();
        setUi(wide ? { panelOpen: !s.ui.panelOpen } : { panelPeek: !s.ui.panelPeek });
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && s.ui.view === 'chat' && (document.activeElement === document.body || !document.activeElement)) {
        const heads = document.querySelectorAll<HTMLElement>('.tl-scroll [data-tl-focus]');
        if (heads.length) {
          e.preventDefault();
          heads[heads.length - 1].focus();
        }
      } else if (!mod && !e.altKey && (k === 'j' || k === 'k') && !inTextField(e) && !document.querySelector('[role=dialog]')) {
        // Y/A/N stay reserved for prompts; J/K never conflict with them.
        if (pendingApproval() && (e.target as HTMLElement)?.closest?.('.prompt')) return;
        e.preventDefault();
        stepChat(k === 'j' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wide]);
}

const PAGES = { home: Home, agents: Workers, processes: ProcessesView, projects: Projects, settings: SettingsView };

export function App() {
  const ready = useStore((s) => s.ready);
  const bootError = useStore((s) => s.bootError);
  const onboarded = useStore((s) => s.settings?.onboarded);
  const ui = useStore((s) => s.ui);
  const sessions = useStore((s) => s.sessions);
  const reduced = useAppearance();
  const wide = useMedia('(min-width: 1180px)');
  useGlobalKeys(wide);

  const chat = ui.view === 'chat' ? sessions.find((c) => c.id === ui.chatId) : undefined;
  const view = ui.view === 'chat' && !chat ? 'home' : ui.view;
  const panelShown = !!chat && (wide ? ui.panelOpen : ui.panelPeek);
  const togglePanel = () => setUi(wide ? { panelOpen: !ui.panelOpen } : { panelPeek: !ui.panelPeek });
  const Page = view === 'chat' ? null : PAGES[view];

  return (
    <MotionConfig reducedMotion={reduced}>
      {!ready ? (
        bootError ? <BootError message={bootError} /> : <Boot />
      ) : !onboarded ? (
        <Wizard />
      ) : (
        <div className="app" data-panel={panelShown && wide ? 'docked' : panelShown ? 'overlay' : undefined}>
          <TopBar />
          <Sidebar />
          <main className="main" id="main">
            <motion.div
              key={view === 'chat' ? `chat-${chat!.id}` : view}
              className="page-wrap"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={fade}
            >
              {chat ? <Timeline chat={chat} /> : Page && <Page />}
            </motion.div>
          </main>
          <AnimatePresence initial={false}>
            {panelShown && chat && (
              <motion.div
                key="panel"
                className="panel-slot"
                initial={wide ? { opacity: 0, width: 0 } : { opacity: 0, x: 24 }}
                animate={wide ? { opacity: 1, width: 'var(--panel-w)' } : { opacity: 1, x: 0 }}
                exit={wide ? { opacity: 0, width: 0 } : { opacity: 0, x: 24 }}
                transition={spring}
              >
                <ChatPanel chat={chat} onClose={togglePanel} />
              </motion.div>
            )}
          </AnimatePresence>
          <CommandPalette />
          <NewTaskDialog />
          <TaskSheet />
          <KillConfirm />
        </div>
      )}
      {ready && <ApprovalSheet />}
      <Toasts />
    </MotionConfig>
  );
}

function BootError({ message }: { message: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="boot-error">
      <div className="topbar" />
      <EmptyState
        icon={Unplug}
        title="Overclock couldn’t load its state"
        body={<span className="mono">{message}</span>}
        action={<Button variant="primary" icon={RotateCw} loading={busy} onClick={async () => { setBusy(true); await connect(); setBusy(false); }}>Try again</Button>}
      />
    </div>
  );
}

function Boot() {
  return (
    <div className="app boot" aria-busy="true" aria-label="Loading Overclock">
      <div className="topbar" />
      <aside className="sidebar">
        <div className="boot-stack">
          {[90, 60, 70, 64, 52].map((w, i) => <Skeleton key={i} w={`${w}%`} h={14} />)}
        </div>
      </aside>
      <main className="main">
        <div className="tl">
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} h={34} r={8} />)}
        </div>
      </main>
    </div>
  );
}
