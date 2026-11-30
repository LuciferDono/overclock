import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Project } from './types';

export interface DirEntry {
  name: string;
  type: 'file' | 'dir' | 'link' | 'other';
  size: number;
}

export interface SearchOpts {
  glob?: string;
  ignoreCase?: boolean;
  literal?: boolean;
  context?: number;
}

/** File + process access for one project. Local disk or a host over SSH. */
export interface Backend {
  readonly kind: 'local' | 'ssh';
  readonly root: string;
  readonly shellName: string;
  /** Resolve a path (relative to root, or absolute) and verify it stays inside allowed folders. */
  resolve(p: string, access: 'read' | 'write'): Promise<string>;
  display(abs: string): string;
  readFile(abs: string): Promise<Buffer>;
  writeFile(abs: string, data: string): Promise<void>;
  exists(abs: string): Promise<boolean>;
  listDir(abs: string): Promise<DirEntry[]>;
  findFiles(pattern: string, dirAbs: string): Promise<string[]>;
  search(pattern: string, dirAbs: string, opts: SearchOpts): Promise<string>;
  spawnShell(command: string, cwdAbs: string): ChildProcess;
  /** Run a program with an argument array, never through a shell. */
  execFile(file: string, args: string[], cwdAbs: string): ChildProcess;
}

export class PathError extends Error {}

/** Collects a child's output; rejects only on spawn failure. */
export function collect(child: ChildProcess, input?: string | Buffer): Promise<{ code: number | null; out: Buffer; err: string }> {
  return new Promise((resolve, reject) => {
    const out: Buffer[] = [];
    let err = '';
    child.stdout?.on('data', (d: Buffer) => out.push(d));
    child.stderr?.on('data', (d: Buffer) => (err += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out: Buffer.concat(out), err }));
    if (input !== undefined) child.stdin?.end(input);
  });
}

const isWin = process.platform === 'win32';

/** UNC and device paths would make the OS open network shares before any check runs. */
const UNC_OR_DEVICE = /^(\\\\|\/\/|\\\?\\|\\\.\\)/;

let pwshPath: string | null | undefined;
/** PowerShell 7 passes quotes to native programs correctly; 5.1 strips them. Prefer it when installed. */
function findPwsh(): string | null {
  if (pwshPath !== undefined) return pwshPath;
  const r = spawnSync('where.exe', ['pwsh'], { encoding: 'utf8', windowsHide: true });
  pwshPath = r.status === 0 ? (r.stdout.split(/\r?\n/)[0]?.trim() ?? null) || null : null;
  return pwshPath;
}

// ───────────────────────────── local ─────────────────────────────

export class LocalBackend implements Backend {
  readonly kind = 'local' as const;
  get shellName() {
    return isWin ? (findPwsh() ? 'PowerShell 7 (Windows)' : 'Windows PowerShell 5.1 (avoid embedded double quotes in native command arguments)') : `${process.env.SHELL || '/bin/sh'}`;
  }
  private readonly related: string[];

  constructor(
    readonly root: string,
    related: string[],
    private readonly rgPath: string | null,
  ) {
    this.related = related;
  }

  private async realish(p: string): Promise<string> {
    // realpath of the deepest existing ancestor + the not-yet-existing remainder.
    let cur = p;
    const rest: string[] = [];
    for (;;) {
      try {
        const real = await fs.realpath(cur);
        return path.join(real, ...rest.reverse());
      } catch {
        const parent = path.dirname(cur);
        if (parent === cur) return p;
        rest.push(path.basename(cur));
        cur = parent;
      }
    }
  }

  private within(base: string, target: string): boolean {
    const rel = path.relative(base, target);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  }

  async resolve(p: string, access: 'read' | 'write'): Promise<string> {
    if (UNC_OR_DEVICE.test(p)) throw new PathError(`Refused: network and device paths are not allowed (${p}).`);
    const abs = path.resolve(this.root, p || '.');
    // Lexical check before touching the filesystem, so a hostile path never reaches realpath.
    const bases = access === 'read' ? [this.root, ...this.related] : [this.root];
    if (!bases.some((b) => this.within(path.resolve(b), abs))) {
      throw new PathError(access === 'write' ? `Refused: ${p} is outside the project folder ${this.root}.` : `Refused: ${p} is outside the project folder and its related folders.`);
    }
    const real = await this.realish(abs);
    const rootReal = await this.realish(this.root);
    if (this.within(rootReal, real)) return real;
    if (access === 'read') {
      for (const r of this.related) {
        if (this.within(await this.realish(r), real)) return real;
      }
    }
    throw new PathError(
      access === 'write'
        ? `Refused: ${p} is outside the project folder ${this.root}.`
        : `Refused: ${p} is outside the project folder and its related folders.`,
    );
  }

  display(abs: string): string {
    const rel = path.relative(this.root, abs);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : abs;
  }

  readFile(abs: string) {
    return fs.readFile(abs);
  }

  async writeFile(abs: string, data: string) {
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, data);
  }

  async exists(abs: string) {
    try {
      await fs.stat(abs);
      return true;
    } catch {
      return false;
    }
  }

  async listDir(abs: string): Promise<DirEntry[]> {
    const entries = await fs.readdir(abs, { withFileTypes: true });
    return Promise.all(
      entries.map(async (e) => {
        const type = e.isDirectory() ? 'dir' : e.isFile() ? 'file' : e.isSymbolicLink() ? 'link' : 'other';
        let size = 0;
        if (type === 'file') size = (await fs.stat(path.join(abs, e.name)).catch(() => ({ size: 0 }))).size;
        return { name: e.name, type, size } as DirEntry;
      }),
    );
  }

  private rg(args: string[], cwd: string) {
    if (!this.rgPath) throw new Error('ripgrep is not available in this build.');
    return collect(spawn(this.rgPath, args, { cwd, windowsHide: true }));
  }

  async findFiles(pattern: string, dirAbs: string) {
    const { out } = await this.rg(['--files', '--hidden', '-g', '!.git', '-g', pattern], dirAbs);
    return out
      .toString()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((f) => f.split(path.sep).join('/'));
  }

  async search(pattern: string, dirAbs: string, o: SearchOpts) {
    const args = ['--line-number', '--no-heading', '--color', 'never', '--max-columns', '400', '--max-count', '50', '--hidden', '-g', '!.git'];
    if (o.ignoreCase) args.push('-i');
    if (o.literal) args.push('-F');
    if (o.context) args.push('-C', String(Math.min(o.context, 5)));
    if (o.glob) args.push('-g', o.glob);
    args.push('--', pattern, '.');
    const { code, out, err } = await this.rg(args, dirAbs);
    if (code === 2) throw new Error(err.trim() || 'search failed');
    return out.toString();
  }

  spawnShell(command: string, cwdAbs: string): ChildProcess {
    if (isWin) {
      const pwsh = findPwsh();
      // UTF-8 output; standard native argument passing on PS7; propagate native exit codes.
      const wrapped =
        `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; ` +
        `${pwsh ? "$PSNativeCommandArgumentPassing='Standard'; " : ''}$global:LASTEXITCODE=0\n${command}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`;
      return spawn(pwsh ?? 'powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrapped], {
        cwd: cwdAbs,
        windowsHide: true,
        env: { ...process.env, NO_COLOR: '1' },
      });
    }
    return spawn(process.env.SHELL || '/bin/sh', ['-lc', command], {
      cwd: cwdAbs,
      detached: true, // own process group so stop kills the whole tree
      env: { ...process.env, NO_COLOR: '1' },
    });
  }

  execFile(file: string, args: string[], cwdAbs: string): ChildProcess {
    return spawn(file, args, { cwd: cwdAbs, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } });
  }
}

// ───────────────────────────── ssh ─────────────────────────────


/** POSIX single-quote escaping. */
export const shq = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

export class SshBackend implements Backend {
  readonly kind = 'ssh' as const;
  readonly shellName = 'sh over SSH (remote POSIX host)';

  constructor(
    readonly root: string,
    private readonly target: NonNullable<Project['ssh']>,
  ) {}

  private sshArgs(remote: string): string[] {
    const t = this.target;
    const args = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=10'];
    if (t.port) args.push('-p', String(t.port));
    if (t.identityFile) args.push('-i', t.identityFile);
    args.push(t.user ? `${t.user}@${t.host}` : t.host, remote);
    return args;
  }

  private run(remote: string, input?: string) {
    return collect(spawn('ssh', this.sshArgs(remote), { windowsHide: true }), input);
  }

  private async must(remote: string, input?: string): Promise<Buffer> {
    const r = await this.run(remote, input);
    if (r.code !== 0) throw new Error(r.err.trim() || `ssh exited with ${r.code}`);
    return r.out;
  }

  async resolve(p: string, _access: 'read' | 'write'): Promise<string> {
    // ponytail: lexical containment only; a symlink inside the remote root can still point outside.
    // Upgrade path: `realpath -m` on the remote before every access.
    const abs = path.posix.resolve(this.root, (p || '.').replaceAll('\\', '/'));
    const root = path.posix.resolve(this.root);
    if (abs === root || abs.startsWith(root.endsWith('/') ? root : `${root}/`)) return abs;
    throw new PathError(`Refused: ${p} is outside the remote project folder ${this.root}.`);
  }

  display(abs: string) {
    const rel = path.posix.relative(this.root, abs);
    return rel && !rel.startsWith('..') ? rel : abs;
  }

  readFile(abs: string) {
    return this.must(`cat -- ${shq(abs)}`);
  }

  async writeFile(abs: string, data: string) {
    await this.must(`mkdir -p -- ${shq(path.posix.dirname(abs))} && cat > ${shq(abs)}`, data);
  }

  async exists(abs: string) {
    return (await this.run(`test -e ${shq(abs)}`)).code === 0;
  }

  async listDir(abs: string): Promise<DirEntry[]> {
    const out = await this.must(`find ${shq(abs)} -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%f\\n'`);
    return out
      .toString()
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [y, s, ...name] = l.split('\t');
        const type = y === 'd' ? 'dir' : y === 'f' ? 'file' : y === 'l' ? 'link' : 'other';
        return { name: name.join('\t'), type, size: Number(s) || 0 } as DirEntry;
      });
  }

  async findFiles(pattern: string, dirAbs: string) {
    const out = await this.must(
      `cd ${shq(dirAbs)} && if command -v rg >/dev/null 2>&1; then rg --files --hidden -g '!.git' -g ${shq(pattern)}; ` +
        `else find . -type f -not -path '*/.git/*' -name ${shq(pattern.split('/').pop() || '*')} | sed 's|^\\./||'; fi`,
    );
    return out.toString().split('\n').filter(Boolean);
  }

  async search(pattern: string, dirAbs: string, o: SearchOpts) {
    const rg = ['rg', '--line-number', '--no-heading', '--color', 'never', '--max-columns', '400', '--max-count', '50'];
    const gr = ['grep', '-rnI', '--exclude-dir=.git', '-m', '50'];
    if (o.ignoreCase) (rg.push('-i'), gr.push('-i'));
    if (o.literal) (rg.push('-F'), gr.push('-F'));
    else gr.push('-E');
    if (o.context) {
      const c = String(Math.min(o.context, 5));
      rg.push('-C', c);
      gr.push('-C', c);
    }
    if (o.glob) (rg.push('-g', shq(o.glob)), gr.push(`--include=${shq(o.glob)}`));
    const p = shq(pattern);
    const r = await this.run(`cd ${shq(dirAbs)} && if command -v rg >/dev/null 2>&1; then ${rg.join(' ')} -- ${p} .; else ${gr.join(' ')} -- ${p} .; fi`);
    if (r.code !== null && r.code > 1) throw new Error(r.err.trim() || 'search failed');
    return r.out.toString();
  }

  spawnShell(command: string, cwdAbs: string): ChildProcess {
    return spawn('ssh', this.sshArgs(`cd ${shq(cwdAbs)} && ${command}`), { windowsHide: true });
  }

  execFile(file: string, args: string[], cwdAbs: string): ChildProcess {
    return spawn('ssh', this.sshArgs(`cd ${shq(cwdAbs)} && ${[file, ...args].map(shq).join(' ')}`), { windowsHide: true });
  }
}

export function backendFor(project: Project, rgPath: string | null): Backend {
  if (project.kind === 'ssh') {
    if (!project.ssh?.host) throw new Error(`Project ${project.name} has no SSH host.`);
    return new SshBackend(project.root, project.ssh);
  }
  return new LocalBackend(project.root, project.related, rgPath);
}
