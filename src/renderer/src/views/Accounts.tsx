// Accounts: one connector URL per claude.ai account. Used on the Overview and in Settings.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Check, ChevronDown, KeyRound, Pencil, Plus, RotateCw, Trash, X } from 'lucide-react';
import type { PublicAccount } from '@core/types';
import { act, useNow, useStore } from '../lib/store';
import { relTime } from '../lib/format';
import { listItem, spring, springSnap } from '../lib/motion';
import { Button, Card, CopyField, IconButton, Input } from '../ui/kit';
import { ConfirmDialog } from '../ui/overlay';

export const ACCOUNTS_HINT = 'Use one per claude.ai account (e.g. personal and work). Free plan: one custom connector per account.';

export function AccountsList() {
  const accounts = useStore((s) => s.settings.accounts);
  const connectors = useStore((s) => s.status.connectors);
  const tunnel = useStore((s) => s.status.tunnel.state);
  const up = useStore((s) => s.status.server.state !== 'off' || s.status.tunnel.state !== 'off');
  const [rotating, setRotating] = useState<PublicAccount | null>(null);
  const [removing, setRemoving] = useState<PublicAccount | null>(null);
  const urlOf = (id: string) => connectors.find((c) => c.accountId === id)?.url ?? null;
  const last = accounts.length <= 1;

  return (
    <div className="accts">
      <ul className="acct-list">
        <AnimatePresence initial={false}>
          {accounts.map((a) => (
            <AccountRow
              key={a.id}
              a={a}
              url={urlOf(a.id)}
              placeholder={tunnel === 'error' ? 'No URL: the tunnel failed' : up ? 'Waiting for the tunnel…' : 'Start the connection to get a URL'}
              onRotate={() => setRotating(a)}
              onRemove={() => setRemoving(a)}
              lastOne={last}
            />
          ))}
        </AnimatePresence>
      </ul>
      <AddAccount />
      <ConfirmDialog
        open={!!rotating}
        onClose={() => setRotating(null)}
        tone="danger"
        title={`New URL for ${rotating?.label ?? 'this account'}?`}
        body={<>The current URL stops working right away. Chats using this URL must <strong>re-add the connector</strong> in claude.ai with the new one.</>}
        confirmLabel="Rotate URL"
        onConfirm={async () => { if (rotating) await act((x) => x.rotateAccount(rotating.id)); }}
      />
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.label ?? 'account'}?`}
        body="This revokes its connector URL immediately and closes its chats. You can add the account again later, with a new URL."
        confirmLabel="Remove account"
        onConfirm={async () => { if (removing) await act((x) => x.removeAccount(removing.id)); }}
      />
    </div>
  );
}

function AccountRow({ a, url, placeholder, onRotate, onRemove, lastOne }: {
  a: PublicAccount; url: string | null; placeholder: string; onRotate: () => void; onRemove: () => void; lastOne: boolean;
}) {
  const now = useNow();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(a.label);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);
  const save = async () => {
    const v = draft.trim();
    setEditing(false);
    if (v && v !== a.label) await act((x) => x.renameAccount(a.id, v));
    else setDraft(a.label);
  };
  return (
    <motion.li className="acct" layout {...listItem}>
      <div className="acct-head">
        <span className="acct-icon" aria-hidden><KeyRound size={14} /></span>
        {editing ? (
          <Input
            ref={input}
            className="acct-rename"
            value={draft}
            aria-label="Account name"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void save();
              if (e.key === 'Escape') { setDraft(a.label); setEditing(false); }
            }}
          />
        ) : (
          <button type="button" className="acct-label" onClick={() => { setDraft(a.label); setEditing(true); }} title="Rename">
            {a.label}
            <Pencil size={12} className="acct-label-pen" aria-hidden />
          </button>
        )}
        <span className="acct-seen num">{a.lastSeenAt ? `seen ${relTime(a.lastSeenAt, now)}` : 'never connected'}</span>
        <span className="acct-actions">
          <IconButton icon={RotateCw} label="Rotate URL" size="sm" onClick={onRotate} />
          <IconButton icon={Trash} label={lastOne ? 'The last account can’t be removed' : 'Remove account'} size="sm" variant="danger" disabled={lastOne} onClick={onRemove} />
        </span>
      </div>
      <CopyField value={url} placeholder={placeholder} />
    </motion.li>
  );
}

function AddAccount() {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!label.trim()) return;
    setBusy(true);
    const r = await act((x) => x.addAccount(label.trim()), 'Account added');
    setBusy(false);
    if (r) { setLabel(''); setOpen(false); }
  };
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {open ? (
        <motion.div key="f" className="acct-add" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={springSnap}>
          <Input autoFocus value={label} placeholder="Work" aria-label="New account name" onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void add(); if (e.key === 'Escape') setOpen(false); }} />
          <Button variant="ghost" icon={X} onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" icon={Check} loading={busy} disabled={!label.trim()} onClick={add}>Add</Button>
        </motion.div>
      ) : (
        <motion.div key="b" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={springSnap}>
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setOpen(true)}>Add account</Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export const CONNECTOR_STEPS = [
  <>Open <strong>claude.ai</strong> and click <strong>your name</strong> (bottom left).</>,
  <>Choose <strong>Settings</strong>, then <strong>Connectors</strong>.</>,
  <>Click <strong>Add custom connector</strong>.</>,
  <>Name it <strong>Overclock</strong> and paste the connector URL.</>,
  <>Click <strong>Add</strong>.</>,
  <>In a chat, open the <strong>tools menu</strong> and switch <strong>Overclock</strong> on.</>,
];

export function AddToClaude({ defaultOpen }: { defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <div className="disclosure" data-open={open || undefined}>
      <button type="button" className="disclosure-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        <motion.span animate={{ rotate: open ? 0 : -90 }} transition={springSnap} style={{ display: 'grid' }}>
          <ChevronDown size={15} aria-hidden />
        </motion.span>
        How to add it to claude.ai
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring} style={{ overflow: 'hidden' }}>
            <ol className="steps-ol">
              {CONNECTOR_STEPS.map((s, i) => <li key={i}><span>{s}</span></li>)}
            </ol>
            <Button size="sm" variant="ghost" iconRight={ArrowRight} onClick={() => act((x) => x.openExternal('https://claude.ai/settings/connectors'))}>
              Open claude.ai connectors
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Overview card. */
export function AccountsCard() {
  const n = useStore((s) => s.settings.accounts.length);
  return (
    <Card title={n > 1 ? 'Connector URLs' : 'Connector URL'} icon={KeyRound} count={n > 1 ? n : undefined}>
      <p className="acct-hint">Treat these like passwords: anyone holding a URL can ask to use your tools. {ACCOUNTS_HINT}</p>
      <AccountsList />
      <AddToClaude />
    </Card>
  );
}
