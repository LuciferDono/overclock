// Chat-level actions shared by the sidebar rows and the conversation header:
// context menu (rename / export / delete) and inline rename. The export importer lives in Settings.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Download, FileArchive, Pencil, Trash } from 'lucide-react';
import type { ChatSession, ImportResult } from '@core/types';
import { act, chatName, pushToast } from '../lib/store';
import { spring } from '../lib/motion';
import { Button, Input, Menu, type MenuItem } from '../ui/kit';
import { ConfirmDialog } from '../ui/overlay';

export function ChatMenu({ chat, at, onClose, onRename }: { chat: ChatSession; at: { x: number; y: number } | null; onClose: () => void; onRename: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const items: MenuItem[] = [
    { label: 'Rename', icon: Pencil, run: onRename },
    {
      label: 'Export…',
      icon: Download,
      run: async () => {
        const path = await act((a) => a.exportChat(chat.id));
        if (path) pushToast({ level: 'success', message: `Exported to ${path}` });
      },
    },
    {
      label: 'Delete',
      icon: Trash,
      danger: true,
      disabled: chat.live,
      hint: chat.live ? 'Live chats can’t be deleted. Close the chat in claude.ai first.' : undefined,
      run: () => setConfirm(true),
    },
  ];
  return (
    <>
      <Menu at={at} items={items} onClose={onClose} label={`${chatName(chat)} actions`} />
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete “${chatName(chat)}”?`}
        body="Removes this saved chat, its messages and its tool history from this computer. The chat in claude.ai is not affected."
        confirmLabel="Delete chat"
        onConfirm={() => act((a) => a.deleteChat(chat.id))}
      />
    </>
  );
}

/** Inline title editor. Enter or blur saves, Esc cancels. */
export function RenameInput({ chat, onDone, className }: { chat: ChatSession; onDone: () => void; className?: string }) {
  const [v, setV] = useState(chatName(chat));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);
  const save = async () => {
    onDone();
    const t = v.trim();
    if (t && t !== chatName(chat)) await act((a) => a.renameChat(chat.id, t));
  };
  return (
    <Input
      ref={ref}
      className={className}
      value={v}
      aria-label="Chat title"
      onChange={(e) => setV(e.target.value)}
      onBlur={save}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') void save();
        if (e.key === 'Escape') onDone();
      }}
    />
  );
}

// ---- Import claude.ai export (Settings only) -------------------------------------------
export function ExportImport() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const choose = async () => {
    setBusy(true);
    const r = await act((a) => a.importClaudeExport());
    setBusy(false);
    if (r) setResult(r);
  };
  return (
    <div className="import">
      <div className="import-row">
        <div className="import-text">
          <div className="import-title">Have the full text? Import your claude.ai export</div>
          <p className="import-steps">
            claude.ai → Settings → Privacy → Export data. Download the zip from the email, then choose it here. Only chats that used Overclock are updated; nothing else is imported.
          </p>
        </div>
        <Button size="sm" variant="secondary" icon={FileArchive} loading={busy} onClick={choose}>Choose export…</Button>
      </div>
      <AnimatePresence initial={false}>
        {result && (
          <motion.div className="import-result" role="status" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
            {result.matched > 0 ? (
              <>Updated <strong className="num">{result.matched}</strong> chat{result.matched === 1 ? '' : 's'} with <strong className="num">{result.messages}</strong> messages.</>
            ) : (
              <>No Overclock chats found among <span className="num">{result.conversations}</span> conversations in that export.</>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
