import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, FolderGit2, FolderOpen, FolderPlus, HardDrive, Pencil, Plus, Server, ShieldCheck, Trash, TriangleExclamationPoint, X, Zap } from 'lucide-react';
import type { PermissionMode, Project, ProjectInput } from '@core/types';
import { act, useStore } from '../lib/store';
import { listItem } from '../lib/motion';
import { Badge, Button, EmptyState, Field, IconButton, Input, SegmentedControl, Tooltip, type Segment } from '../ui/kit';
import { ConfirmDialog, Dialog } from '../ui/overlay';

export const MODES: (Segment<PermissionMode> & { desc: string })[] = [
  { value: 'ask', label: 'Ask first', icon: ShieldCheck, desc: 'Ask before edits and commands.' },
  { value: 'auto-edits', label: 'Auto edits', icon: Pencil, desc: 'Auto-approve edits, ask for commands.' },
  { value: 'auto-all', label: 'Approve all', icon: Zap, tone: 'warn', desc: 'Approve everything. Claude can change files and run commands without asking.' },
];

export function ModePicker({ value, onChange, full }: { value: PermissionMode; onChange: (m: PermissionMode) => void; full?: boolean }) {
  const m = MODES.find((x) => x.value === value)!;
  return (
    <div className="mode-picker">
      <SegmentedControl label="Permission mode" value={value} onChange={onChange} options={MODES} full={full} />
      <p className="mode-desc" data-warn={value === 'auto-all' || undefined}>
        {value === 'auto-all' && <TriangleExclamationPoint size={13} strokeWidth={2.25} aria-hidden />}
        {m.desc}
      </p>
    </div>
  );
}

export function Projects() {
  const settings = useStore((s) => s.settings);
  const [editing, setEditing] = useState<Project | 'new' | null>(null);
  const [removing, setRemoving] = useState<Project | null>(null);
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Projects</h1>
          <p className="page-sub">Claude works inside the active project’s folder. Nothing outside it is reachable.</p>
        </div>
        <div className="page-actions">
          <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Add project</Button>
        </div>
      </header>

      {settings.projects.length === 0 ? (
        <div className="card">
          <EmptyState icon={FolderGit2} title="No projects yet" body="Add a folder on this machine, or a folder on a server you reach over SSH." action={<Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Add project</Button>} />
        </div>
      ) : (
        <ul className="proj-list">
          <AnimatePresence initial={false}>
            {settings.projects.map((p) => (
              <ProjectCard key={p.id} p={p} active={p.id === settings.activeProjectId} onEdit={() => setEditing(p)} onRemove={() => setRemoving(p)} />
            ))}
          </AnimatePresence>
        </ul>
      )}

      <ProjectDialog open={editing !== null} project={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name ?? 'project'}?`}
        body="Overclock forgets this project. Files on disk are not touched."
        confirmLabel="Remove project"
        onConfirm={async () => { if (removing) await act((a) => a.removeProject(removing.id)); }}
      />
    </div>
  );
}

function ProjectCard({ p, active, onEdit, onRemove }: { p: Project; active: boolean; onEdit: () => void; onRemove: () => void }) {
  const setRelated = (related: string[]) => act((a) => a.updateProject(p.id, { related }));
  const addRelated = async () => {
    const dir = await act((a) => a.pickFolder());
    if (dir && !p.related.includes(dir)) await setRelated([...p.related, dir]);
  };
  return (
    <motion.li className="proj card" data-active={active || undefined} layout {...listItem}>
      <div className="proj-head">
        <span className="proj-icon" data-kind={p.kind}>{p.kind === 'ssh' ? <Server size={17} /> : <HardDrive size={17} />}</span>
        <div className="proj-id">
          <div className="proj-name-row">
            <h2 className="proj-name">{p.name}</h2>
            {active && <Badge tone="accent" icon={Check}>Active</Badge>}
            <Badge>{p.kind === 'ssh' ? `SSH · ${p.ssh?.user ? `${p.ssh.user}@` : ''}${p.ssh?.host ?? ''}` : 'Local'}</Badge>
          </div>
          <div className="proj-root mono" title={p.root}>{p.root}</div>
        </div>
        <div className="proj-actions">
          {!active && <Button size="sm" variant="secondary" onClick={() => act((a) => a.setActiveProject(p.id))}>Set active</Button>}
          <IconButton icon={Pencil} label="Edit project" size="sm" onClick={onEdit} />
          <IconButton icon={Trash} label="Remove project" size="sm" variant="danger" onClick={onRemove} />
        </div>
      </div>

      <div className="proj-grid">
        <div className="proj-sec">
          <div className="proj-k">Permissions</div>
          <ModePicker value={p.mode} onChange={(mode) => act((a) => a.updateProject(p.id, { mode }))} />
        </div>
        <div className="proj-sec">
          <div className="proj-k">Related folders <span className="proj-k-hint">read-only context</span></div>
          {p.kind === 'ssh' ? (
            <p className="muted-note">Related folders are available for local projects.</p>
          ) : (
            <div className="related">
              <AnimatePresence initial={false}>
                {p.related.map((r) => (
                  <motion.span key={r} className="chip chip-x mono" {...listItem} layout>
                    <FolderOpen size={12} aria-hidden />
                    <span className="chip-text" title={r}>{r}</span>
                    <Tooltip label="Remove">
                      <button type="button" className="chip-remove" aria-label={`Remove ${r}`} onClick={() => setRelated(p.related.filter((x) => x !== r))}>
                        <X size={12} />
                      </button>
                    </Tooltip>
                  </motion.span>
                ))}
              </AnimatePresence>
              <Button size="sm" variant="ghost" icon={FolderPlus} onClick={addRelated}>Add folder</Button>
            </div>
          )}
        </div>
      </div>
    </motion.li>
  );
}

const basename = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';

function ProjectDialog({ open, project, onClose }: { open: boolean; project: Project | null; onClose: () => void }) {
  const [kind, setKind] = useState<'local' | 'ssh'>('local');
  const [name, setName] = useState('');
  const [root, setRoot] = useState('');
  const [host, setHost] = useState('');
  const [user, setUser] = useState('');
  const [port, setPort] = useState('22');
  const [identity, setIdentity] = useState('');
  const [mode, setMode] = useState<PermissionMode>('ask');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind(project?.kind ?? 'local');
    setName(project?.name ?? '');
    setRoot(project?.root ?? '');
    setHost(project?.ssh?.host ?? '');
    setUser(project?.ssh?.user ?? '');
    setPort(String(project?.ssh?.port ?? 22));
    setIdentity(project?.ssh?.identityFile ?? '');
    setMode(project?.mode ?? 'ask');
    setTried(false);
  }, [open, project]);

  const browse = async () => {
    const dir = await act((a) => a.pickFolder());
    if (dir) {
      setRoot(dir);
      if (!name) setName(basename(dir));
    }
  };
  const portN = Number(port);
  const errors = {
    root: !root.trim() ? (kind === 'local' ? 'Pick a folder.' : 'Enter the folder path on the server.') : kind === 'ssh' && !root.startsWith('/') && !root.startsWith('~') ? 'Use an absolute POSIX path, like /srv/app.' : undefined,
    host: kind === 'ssh' && !host.trim() ? 'Enter the host name or IP.' : undefined,
    port: kind === 'ssh' && (!Number.isInteger(portN) || portN < 1 || portN > 65535) ? 'Port must be 1–65535.' : undefined,
  };
  const valid = !errors.root && !errors.host && !errors.port;

  const save = async () => {
    setTried(true);
    if (!valid) return;
    const input: ProjectInput = {
      kind,
      name: name.trim() || basename(root) || host,
      root: root.trim(),
      mode,
      ssh: kind === 'ssh' ? { host: host.trim(), user: user.trim() || undefined, port: portN, identityFile: identity.trim() || undefined } : undefined,
    };
    setBusy(true);
    const r = await act((a) => (project ? a.updateProject(project.id, input) : a.addProject(input)), project ? 'Project saved' : 'Project added');
    setBusy(false);
    if (r) onClose();
  };

  const err = (k: keyof typeof errors) => (tried ? errors[k] : undefined);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={project ? `Edit ${project.name}` : 'Add a project'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>{project ? 'Save' : 'Add project'}</Button>
        </>
      }
    >
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {!project && (
          <SegmentedControl
            label="Project location"
            full
            value={kind}
            onChange={setKind}
            options={[{ value: 'local', label: 'This computer', icon: HardDrive }, { value: 'ssh', label: 'Over SSH', icon: Server }]}
          />
        )}
        {kind === 'local' ? (
          <Field label="Folder" error={err('root')}>
            <div className="row">
              <Input mono value={root} onChange={(e) => setRoot(e.target.value)} placeholder="C:\path\to\project" invalid={!!err('root')} />
              <Button icon={FolderOpen} onClick={browse}>Browse</Button>
            </div>
          </Field>
        ) : (
          <>
            <div className="form-grid">
              <Field label="Host" htmlFor="pj-host" error={err('host')}><Input id="pj-host" mono value={host} onChange={(e) => setHost(e.target.value)} placeholder="build-box.lan" invalid={!!err('host')} /></Field>
              <Field label="Port" htmlFor="pj-port" error={err('port')}><Input id="pj-port" mono inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} invalid={!!err('port')} /></Field>
            </div>
            <div className="form-grid form-grid-2">
              <Field label="User" htmlFor="pj-user" hint="Optional"><Input id="pj-user" mono value={user} onChange={(e) => setUser(e.target.value)} placeholder="deploy" /></Field>
              <Field label="Identity file" htmlFor="pj-id" hint="Optional"><Input id="pj-id" mono value={identity} onChange={(e) => setIdentity(e.target.value)} placeholder="~/.ssh/id_ed25519" /></Field>
            </div>
            <Field label="Remote folder" htmlFor="pj-root" error={err('root')}><Input id="pj-root" mono value={root} onChange={(e) => setRoot(e.target.value)} placeholder="/srv/app" invalid={!!err('root')} /></Field>
          </>
        )}
        <Field label="Name" htmlFor="pj-name" hint="Shown in the app and to Claude.">
          <Input id="pj-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={basename(root) || 'my-project'} />
        </Field>
        <Field label="Permissions">
          <ModePicker value={mode} onChange={setMode} full />
        </Field>
      </form>
    </Dialog>
  );
}
