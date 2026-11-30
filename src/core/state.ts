import path from 'node:path';
import type { Approval, ApprovalDecision, Handoff, Plan, PlanStep, Task, TaskRunner, UserStep } from './types';
import { Bus, readJson, uid, waitFor, writeJson } from './util';

// ───────────────────────────── approvals ─────────────────────────────

export type ApprovalOutcome = ApprovalDecision | 'expired';

export class Approvals {
  private items = new Map<string, { a: Approval; resolve: (d: ApprovalOutcome) => void }>();
  private history: Approval[] = [];

  constructor(private bus: Bus) {}

  list(): Approval[] {
    return [...[...this.items.values()].map((i) => i.a), ...this.history.slice(-20)];
  }

  pendingCount() {
    return this.items.size;
  }

  request(
    input: Omit<Approval, 'id' | 'createdAt' | 'expiresAt' | 'state'>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<ApprovalOutcome> {
    const now = Date.now();
    const a: Approval = { ...input, id: uid(), createdAt: now, expiresAt: now + timeoutMs, state: 'pending' };
    if (signal?.aborted) return Promise.resolve('expired');
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(a.id, 'expired', 'timeout'), timeoutMs);
      const onAbort = () => this.settle(a.id, 'expired', 'timeout');
      signal?.addEventListener('abort', onAbort, { once: true });
      this.items.set(a.id, {
        a,
        resolve: (d) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve(d);
        },
      });
      this.bus.emitEvent({ type: 'approval', approval: { ...a } });
    });
  }

  private settle(id: string, d: ApprovalOutcome, by: NonNullable<Approval['decidedBy']>) {
    const item = this.items.get(id);
    if (!item) return false;
    this.items.delete(id);
    item.a.state = d === 'expired' ? 'expired' : d === 'deny' ? 'denied' : 'allowed';
    item.a.decidedBy = by;
    this.history.push(item.a);
    if (this.history.length > 50) this.history.shift();
    this.bus.emitEvent({ type: 'approval', approval: { ...item.a } });
    item.resolve(d);
    return true;
  }

  decide(id: string, d: ApprovalDecision, by: 'user' | 'phone' = 'user') {
    // Phones may only deny.
    if (by === 'phone' && d !== 'deny') return false;
    return this.settle(id, d, by);
  }

  denyAll(by: 'phone' | 'kill' | 'user') {
    let n = 0;
    for (const id of [...this.items.keys()]) if (this.settle(id, 'deny', by)) n++;
    return n;
  }
}

// ───────────────────────────── steps for you ─────────────────────────────

export class Steps {
  private items: UserStep[] = [];

  constructor(private bus: Bus) {}

  list() {
    return this.items.slice(-30);
  }

  pendingCount() {
    return this.items.filter((s) => s.state === 'pending').length;
  }

  create(input: Omit<UserStep, 'id' | 'createdAt' | 'state'>): UserStep {
    const s: UserStep = { ...input, id: uid(), createdAt: Date.now(), state: 'pending' };
    this.items.push(s);
    if (this.items.length > 200) this.items = this.items.filter((x, i) => x.state === 'pending' || i >= this.items.length - 100);
    this.bus.emitEvent({ type: 'step', step: { ...s } });
    return s;
  }

  get(id: string) {
    return this.items.find((s) => s.id === id);
  }

  resolve(id: string, outcome: 'done' | 'declined', note?: string) {
    const s = this.get(id);
    if (!s || s.state !== 'pending') return false;
    s.state = outcome;
    s.note = note;
    this.bus.emitEvent({ type: 'step', step: { ...s } });
    return true;
  }

  wait(id: string, timeoutMs: number, signal?: AbortSignal) {
    return waitFor(
      (fire) => this.bus.onEvent((e) => e.type === 'step' && e.step.id === id && fire()),
      () => {
        const s = this.get(id);
        return s && s.state !== 'pending' ? s : undefined;
      },
      timeoutMs,
      signal,
    );
  }
}

// ───────────────────────────── task board ─────────────────────────────

export class Board {
  private tasks: Task[];
  private seq: number;
  private file: string;

  constructor(
    private bus: Bus,
    dataDir: string,
  ) {
    this.file = path.join(dataDir, 'tasks.json');
    const saved = readJson<{ seq: number; tasks: Task[] }>(this.file, { seq: 0, tasks: [] });
    this.seq = saved.seq;
    // Work that was mid-flight when the app closed cannot resume itself.
    this.tasks = saved.tasks.map((t) =>
      t.state === 'running' && t.runner === 'api' ? { ...t, state: 'failed', error: 'Overclock was closed while this ran.' } : t,
    );
  }

  private save() {
    writeJson(this.file, { seq: this.seq, tasks: this.tasks.slice(-200) });
  }

  private emit(t: Task) {
    t.updatedAt = Date.now();
    this.save();
    this.bus.emitEvent({ type: 'task', task: structuredClone(t) });
  }

  list() {
    return this.tasks.slice(-100);
  }

  find(idOrShort: string) {
    const k = idOrShort.trim().toUpperCase();
    return this.tasks.find((t) => t.id === idOrShort || t.shortId === k);
  }

  create(title: string, brief: string, runner: TaskRunner, createdBy: string): Task {
    const now = Date.now();
    const t: Task = { id: uid(), shortId: `T${++this.seq}`, title, brief, runner, state: 'queued', createdBy, progress: [], createdAt: now, updatedAt: now };
    this.tasks.push(t);
    if (this.tasks.length > 300) this.tasks = this.tasks.filter((x, i) => x.state === 'queued' || x.state === 'running' || i >= this.tasks.length - 200);
    this.emit(t);
    return t;
  }

  /** Claim a specific queued task, or the oldest queued chat task. */
  claim(idOrShort: string | undefined, by: string, key?: string): Task | string {
    const t = idOrShort ? this.find(idOrShort) : this.tasks.find((x) => x.state === 'queued' && x.runner === 'chat');
    if (!t) return idOrShort ? `No task ${idOrShort}.` : 'No queued tasks waiting for a chat worker.';
    if (t.state !== 'queued') return `${t.shortId} is ${t.state}${t.claimedBy ? ` (claimed by ${t.claimedBy})` : ''}.`;
    t.state = 'running';
    t.claimedBy = by;
    t.claimKey = key;
    this.emit(t);
    return t;
  }

  /** With `key`, only the worker that claimed the task may write to it. */
  private owned(idOrShort: string, key?: string): Task | string {
    const t = this.find(idOrShort);
    if (!t) return `No task ${idOrShort}.`;
    if (key !== undefined && t.claimKey !== key) return `${t.shortId} is not claimed by you.`;
    return t;
  }

  progress(idOrShort: string, note: string, key?: string): Task | string {
    const t = this.owned(idOrShort, key);
    if (typeof t === 'string') return t;
    if (key !== undefined && t.state !== 'running') return `${t.shortId} is ${t.state}.`;
    t.progress.push({ at: Date.now(), note: note.slice(0, 2000) });
    if (t.progress.length > 100) t.progress.shift();
    this.emit(t);
    return t;
  }

  finish(idOrShort: string, ok: boolean, text: string, key?: string): Task | string {
    const t = this.owned(idOrShort, key);
    if (typeof t === 'string') return t;
    if (t.state === 'cancelled') return t;
    if (t.state !== 'running') return `${t.shortId} is already ${t.state}.`;
    t.state = ok ? 'done' : 'failed';
    if (ok) t.result = text;
    else t.error = text;
    this.emit(t);
    return t;
  }

  addCost(id: string, usd: number, input: number, output: number) {
    const t = this.find(id);
    if (!t) return;
    t.costUsd = (t.costUsd ?? 0) + usd;
    t.tokens = { input: (t.tokens?.input ?? 0) + input, output: (t.tokens?.output ?? 0) + output };
    this.emit(t);
  }

  cancel(idOrShort: string) {
    const t = this.find(idOrShort);
    if (!t || t.state === 'done' || t.state === 'failed') return false;
    t.state = 'cancelled';
    this.emit(t);
    return true;
  }

  retry(idOrShort: string) {
    const t = this.find(idOrShort);
    if (!t || t.state === 'queued' || t.state === 'running') return false;
    Object.assign(t, { state: 'queued', claimedBy: undefined, claimKey: undefined, result: undefined, error: undefined, progress: [] });
    this.emit(t);
    return true;
  }

  nextQueued(runner: TaskRunner) {
    return this.tasks.find((t) => t.state === 'queued' && t.runner === runner);
  }

  waitAll(ids: string[], timeoutMs: number, signal?: AbortSignal) {
    const settled = () => ids.every((id) => {
      const t = this.find(id);
      return !t || ['done', 'failed', 'cancelled'].includes(t.state);
    });
    return waitFor(
      (fire) => this.bus.onEvent((e) => e.type === 'task' && fire()),
      () => (settled() ? true : undefined),
      timeoutMs,
      signal,
    );
  }
}

// ───────────────────────────── plan + handoff ─────────────────────────────

export class Journal {
  plan: Plan | null = null;
  handoff: Handoff | null = null;
  private dir = '';

  constructor(
    private bus: Bus,
    private dataDir: string,
  ) {}

  /** Plans and handoffs are per project. */
  load(projectId: string | null) {
    this.dir = projectId ? path.join(this.dataDir, 'projects', projectId) : '';
    this.plan = this.dir ? readJson<Plan | null>(path.join(this.dir, 'plan.json'), null) : null;
    const hs = this.dir ? readJson<Handoff[]>(path.join(this.dir, 'handoffs.json'), []) : [];
    this.handoff = hs.at(-1) ?? null;
    this.bus.emitEvent({ type: 'plan', plan: this.plan });
    this.bus.emitEvent({ type: 'handoff', handoff: this.handoff });
  }

  setPlan(goal: string, steps: string[], sessionLabel: string) {
    this.plan = {
      goal,
      steps: steps.map((text, i) => ({ id: String(i + 1), text, state: i === 0 ? 'doing' : 'todo' })),
      sessionLabel,
      updatedAt: Date.now(),
    };
    this.savePlan();
    return this.plan;
  }

  updateStep(stepId: string, state: PlanStep['state'], note?: string) {
    if (!this.plan) return null;
    const s = this.plan.steps.find((x) => x.id === stepId);
    if (!s) return null;
    s.state = state;
    if (note !== undefined) s.note = note;
    // Moving one step to "done" starts the next untouched one.
    if (state === 'done' && !this.plan.steps.some((x) => x.state === 'doing')) {
      const next = this.plan.steps.find((x) => x.state === 'todo');
      if (next) next.state = 'doing';
    }
    this.plan.updatedAt = Date.now();
    this.savePlan();
    return this.plan;
  }

  addSteps(steps: string[]) {
    if (!this.plan) return null;
    let n = this.plan.steps.length;
    for (const text of steps) this.plan.steps.push({ id: String(++n), text, state: 'todo' });
    this.plan.updatedAt = Date.now();
    this.savePlan();
    return this.plan;
  }

  clearPlan() {
    this.plan = null;
    this.savePlan();
  }

  private savePlan() {
    if (this.dir) writeJson(path.join(this.dir, 'plan.json'), this.plan);
    this.bus.emitEvent({ type: 'plan', plan: this.plan ? structuredClone(this.plan) : null });
  }

  writeHandoff(h: Omit<Handoff, 'id' | 'createdAt'>) {
    const handoff: Handoff = { ...h, id: uid(), createdAt: Date.now() };
    if (this.dir) {
      const file = path.join(this.dir, 'handoffs.json');
      const hs = readJson<Handoff[]>(file, []);
      hs.push(handoff);
      writeJson(file, hs.slice(-20));
    }
    this.handoff = handoff;
    this.bus.emitEvent({ type: 'handoff', handoff });
    return handoff;
  }
}
