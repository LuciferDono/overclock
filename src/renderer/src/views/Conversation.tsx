// Conversation pieces of the timeline: the chat header and message rendering.
import { useState } from 'react';
import { ArrowUpRight, Ellipsis, PanelRightClose, PanelRightOpen } from 'lucide-react';
import type { ChatMessage, ChatSession } from '@core/types';
import { act, chatName, setUi, useNow, useStore } from '../lib/store';
import { modKey, relTime } from '../lib/format';
import { CopyButton, IconButton, Tooltip } from '../ui/kit';
import { Markdown } from '../ui/Markdown';
import { ChatMenu, RenameInput } from './ChatActions';

export const fmtDate = (ts: number) => new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });

export function ChatHeader({ chat }: { chat: ChatSession }) {
  const now = useNow();
  const multi = useStore((s) => s.settings.accounts.length > 1);
  const panelOpen = useStore((s) => s.ui.panelOpen);
  const panelPeek = useStore((s) => s.ui.panelPeek);
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const wide = typeof window !== 'undefined' && innerWidth >= 1180;
  const shown = wide ? panelOpen : panelPeek;
  return (
    <header className="chat-head">
      <div className="chat-head-main">
        {renaming ? (
          <RenameInput chat={chat} onDone={() => setRenaming(false)} className="chat-head-rename" />
        ) : (
          <h1 className="chat-head-title" onDoubleClick={() => setRenaming(true)} title="Double-click to rename">
            {chatName(chat)}
          </h1>
        )}
        {chat.live ? (
          <span className="live-chip"><span className="live-dot" aria-hidden />Live</span>
        ) : (
          <span className="saved-chip">Saved · {fmtDate(chat.lastSeenAt)}</span>
        )}
        {multi && !chat.label.startsWith(chat.accountLabel) && <span className="acct-chip">{chat.accountLabel}</span>}
      </div>
      <span className="chat-head-meta num">
        {chat.title && <span className="chat-head-label">{chat.label} · </span>}
        {chat.messageCount} message{chat.messageCount === 1 ? '' : 's'} · {chat.calls} calls · {chat.live ? `active ${relTime(chat.lastSeenAt, now)}` : `last active ${relTime(chat.lastSeenAt, now)}`}
      </span>
      <div className="chat-head-actions">
        <IconButton
          icon={Ellipsis}
          label="Chat actions"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 200, y: r.bottom + 4 });
          }}
        />
        <IconButton
          icon={shown ? PanelRightClose : PanelRightOpen}
          label={`${shown ? 'Hide' : 'Show'} details (${modKey}+\\)`}
          onClick={() => setUi(wide ? { panelOpen: !panelOpen } : { panelPeek: !panelPeek })}
        />
      </div>
      <ChatMenu chat={chat} at={menu} onClose={() => setMenu(null)} onRename={() => setRenaming(true)} />
    </header>
  );
}

export function Message({ m }: { m: ChatMessage }) {
  if (m.role === 'user') {
    return (
      <div className="msg msg-user">
        <div className="msg-bubble">
          <div className="msg-text">{m.text}</div>
        </div>
        <span className="msg-copy"><CopyButton text={m.text} label="Copy message" toast="Message copied" /></span>
      </div>
    );
  }
  if (m.kind === 'recap') {
    return (
      <div className="msg msg-recap">
        <div className="recap">
          <div className="recap-head">
            <span className="recap-title">Claude</span>
            <Tooltip label="Short summary logged by Claude. The full reply is in claude.ai." side="top">
              <span className="recap-chip" tabIndex={0}>recap</span>
            </Tooltip>
            <button type="button" className="recap-open" onClick={() => act((a) => a.openExternal('https://claude.ai/recents'))}>
              Open in claude.ai <ArrowUpRight size={12} aria-hidden />
            </button>
          </div>
          <p className="recap-text">{m.text}</p>
        </div>
        <span className="msg-copy"><CopyButton text={m.text} label="Copy recap" toast="Recap copied" /></span>
      </div>
    );
  }
  return (
    <div className="msg msg-assistant">
      <div className="msg-prose">
        <Markdown text={m.text} />
      </div>
      <span className="msg-copy"><CopyButton text={m.text} label="Copy reply" toast="Reply copied" /></span>
    </div>
  );
}
