// Browser-only fake of window.overclock so the UI can be built and screenshotted without
// Electron. Loaded through a dynamic import in main.tsx only when window.overclock is missing.
//
// URL params:
//   ?scenario=default|approval|wizard|empty|error   starting state
//   &theme=light|dark                                 overrides settings.appearance.theme
//   &sim=0                                            freeze the simulated event stream
//
// default: Chat 1 is mid-turn with an edit waiting for an inline approval. With sim on, deciding it
// continues the session (tests run, a background process streams, the plan advances, a task is
// delegated), and other chats keep producing calls.
import type {
  ActivityEntry, Approval, ApprovalDecision, ChatMessage, ChatSession, CoreEvent, Handoff, OverclockApi, Plan,
  ProcInfo, Project, ProjectInput, PublicAccount, PublicSettings, SettingsPatch, Snapshot, Status, Task, UserStep,
} from '@core/types';

const q = new URLSearchParams(location.search);
const scenario = q.get('scenario') ?? 'default';
const simOn = q.get('sim') !== '0';

const T = Date.now();
const ago = (s: number) => T - s * 1000;
let seq = 1000;
const uid = (p: string) => `${p}_${(seq++).toString(36)}`;
const listeners = new Set<(e: CoreEvent) => void>();
const send = (e: CoreEvent) => listeners.forEach((l) => l(structuredClone(e)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();

const secrets: Record<string, string> = { acc1: 'k7Qe2vXn9LwR4tYp', acc2: 'Wm3sP8dQz1RfLk6c' };
const rnd = () => Math.random().toString(36).slice(2, 18);
let TUNNEL = 'https://brave-otter-lantern-quietly.trycloudflare.com';
const NGROK = 'https://atlas-dev-7f3k.ngrok-free.app';
const ROOT = 'C:\\Users\\dev\\code\\atlas-web';

// ---- seed data --------------------------------------------------------------
const projects: Project[] = scenario === 'wizard' ? [] : [
  { id: 'p1', name: 'atlas-web', kind: 'local', root: ROOT, related: ['C:\\Users\\dev\\code\\design-tokens'], mode: 'ask', createdAt: ago(86400 * 6) },
  { id: 'p2', name: 'billing-api', kind: 'ssh', root: '/srv/billing-api', ssh: { host: 'build-box.lan', user: 'deploy', port: 22, identityFile: '~/.ssh/id_ed25519' }, related: [], mode: 'auto-edits', createdAt: ago(86400 * 2) },
  { id: 'p3', name: 'notes-scratch', kind: 'local', root: 'D:\\scratch\\notes', related: [], mode: 'auto-all', createdAt: ago(3600 * 5) },
];

const live = scenario === 'default' || scenario === 'approval' || scenario === 'calm';
const calm = scenario === 'calm';
const accounts: PublicAccount[] = !live
  ? [{ id: 'acc1', label: 'Personal', createdAt: ago(60), lastSeenAt: null }]
  : [
      { id: 'acc1', label: 'Personal', createdAt: ago(86400 * 6), lastSeenAt: ago(3) },
      { id: 'acc2', label: 'Work', createdAt: ago(86400 * 2), lastSeenAt: ago(25) },
    ];

let settings: PublicSettings = {
  port: 47821,
  accounts,
  launchAtLogin: false,
  ipAllowlist: { enabled: true, cidrs: ['160.79.104.0/21', '153.61.208.0/20'] },
  tunnel: { mode: 'quick', autoStart: true, hasNamedToken: false, namedHostname: '', externalUrl: '', hasNgrokToken: false, ngrokDomain: '' },
  activeProjectId: projects[0]?.id ?? null,
  projects,
  approvalTimeoutSec: 90,
  notify: {
    desktop: true,
    includeContent: false,
    on: { taskDone: true, needsYou: true, failed: true, claudeNotify: true },
    ntfy: { enabled: false, server: 'https://ntfy.sh', topic: '' },
    telegram: { enabled: true, hasToken: true, chatId: '', linkCode: null },
  },
  apiWorkers: { enabled: true, hasApiKey: true, model: 'claude-sonnet-4-5', maxConcurrent: 2, budgetUsd: 10, spentUsd: 3.42 },
  appearance: { theme: (q.get('theme') as 'light' | 'dark') ?? 'dark', reduceMotion: 'system' },
  transcript: 'compact',
  onboarded: scenario !== 'wizard',
};

let status: Status = {
  server: { state: live || scenario === 'error' ? 'on' : 'off', port: settings.port },
  tunnel: scenario === 'error'
    ? { state: 'error', url: null, mode: 'quick', error: 'cloudflared exited with code 1: failed to request quick tunnel (429 Too Many Requests)', binaryFound: true }
    : { state: live ? 'on' : 'off', url: live ? TUNNEL : null, mode: 'quick', binaryFound: true },
  connectorUrl: null,
  connectors: [],
  lastSeenAt: live ? ago(3) : null,
  killed: false,
};

const S = {
  c1: { sessionId: 's1', sessionLabel: 'Chat 1' },
  c2: { sessionId: 's2', sessionLabel: 'Work · Chat 2' },
  c3: { sessionId: 's3', sessionLabel: 'Chat 3' },
};
const Y = (h: number, m = 0) => {
  const d = new Date(T - 86_400_000);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};
let sessions: ChatSession[] = live ? [
  { id: 's1', label: 'Chat 1', title: 'Coupon-safe checkout totals', accountId: 'acc1', accountLabel: 'Personal', clientName: 'claude-ai', createdAt: ago(1900), lastSeenAt: ago(3), calls: 23, autoApprove: false, live: true, messageCount: 5 },
  { id: 's2', label: 'Work · Chat 2', title: 'Checkout e2e test (T3)', accountId: 'acc2', accountLabel: 'Work', clientName: 'claude-ai', createdAt: ago(1500), lastSeenAt: ago(25), calls: 12, autoApprove: true, live: true, messageCount: 2 },
  { id: 's3', label: 'Chat 3', accountId: 'acc1', accountLabel: 'Personal', clientName: 'claude-ai', createdAt: ago(900), lastSeenAt: ago(640), calls: 5, autoApprove: false, live: true, messageCount: 0 },
  { id: 's4', label: 'Chat 1', title: 'Fix the flaky login test', accountId: 'acc1', accountLabel: 'Personal', clientName: 'claude-ai', createdAt: Y(16, 2), lastSeenAt: Y(16, 41), calls: 31, autoApprove: false, live: false, messageCount: 4 },
  { id: 's5', label: 'Chat 2', title: 'Move env config to zod', accountId: 'acc1', accountLabel: 'Personal', clientName: 'claude-ai', createdAt: Y(10, 15), lastSeenAt: Y(10, 52), calls: 18, autoApprove: false, live: false, messageCount: 2 },
  { id: 's6', label: 'Work · Chat 1', title: 'Billing API pagination', accountId: 'acc2', accountLabel: 'Work', clientName: 'claude-ai', createdAt: T - 86_400_000 * 4, lastSeenAt: T - 86_400_000 * 4 + 2_400_000, calls: 44, autoApprove: false, live: false, messageCount: 0 },
] : [];

type EntryIn = Partial<ActivityEntry> & { tool: string; summary: string; at: number; dur?: number; s?: { sessionId: string; sessionLabel: string } };
const A = (o: EntryIn): ActivityEntry => {
  const { at, dur, s, ...rest } = o;
  const st = o.state ?? 'ok';
  return {
    id: o.id ?? uid('a'), ...(s ?? S.c1), state: st, startedAt: at, endedAt: st === 'running' ? undefined : at + (dur ?? 140),
    ...rest, tool: o.tool, summary: o.summary,
  } as ActivityEntry;
};

const CART_DIFF = `--- a/src/lib/cart.ts
+++ b/src/lib/cart.ts
@@ -38,11 +38,14 @@ export function priceLine(item: CartItem): PriceLine {
   const unit = item.price.amount;
   const qty = Math.max(1, item.quantity);
-  const currency = item.price.currency;
+  const currency = item.price.currency ?? DEFAULT_CURRENCY;
   const subtotal = unit * qty;
-  const discount = item.coupon ? subtotal * item.coupon.rate : 0;
+  const discount = item.coupon
+    ? Math.min(subtotal, subtotal * item.coupon.rate)
+    : 0;

   return {
     id: item.id,
     label: item.title,
-    total: subtotal - discount,
+    total: round2(subtotal - discount),
+    currency,
   };
 }`;
const CART_FIX = `--- a/src/lib/cart.ts
+++ b/src/lib/cart.ts
@@ -40,3 +40,3 @@ export function priceLine(item: CartItem): PriceLine {
   const qty = Math.max(1, item.quantity);
-  const currency = item.price.currency ?? DEFAULT_CURRENCY;
+  const currency: string = item.price.currency ?? DEFAULT_CURRENCY;
   const subtotal = unit * qty;`;
const CHECKOUT_DIFF = `--- a/src/routes/checkout.tsx
+++ b/src/routes/checkout.tsx
@@ -112,10 +112,12 @@ export function OrderSummary({ cart }: Props) {
   const lines = cart.items.map(priceLine);
-  const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
-  const tax = subtotal * TAX_RATE;
+  const subtotal = round2(lines.reduce((sum, l) => sum + l.total, 0));
+  const tax = round2(subtotal * TAX_RATE);
+  const total = round2(subtotal + tax);

   return (
     <dl className="summary">
       <Row label="Subtotal" value={formatMoney(subtotal)} />
       <Row label="Tax" value={formatMoney(tax)} />
-      <Row label="Total" value={formatMoney(subtotal + tax)} strong />
+      <Row label="Total" value={formatMoney(total)} strong />
     </dl>`;

const TSC_FAIL = "src/lib/cart.ts(42,7): error TS2322: Type 'string | undefined' is not assignable to type 'string'.\n  Type 'undefined' is not assignable to type 'string'.\n\nFound 1 error in src/lib/cart.ts:42";

let activity: ActivityEntry[] = live ? [
  // Turn 1: orientation (~31 min ago)
  A({ tool: 'record_turn', summary: 'user', at: ago(1880), dur: 10 }),
  A({ tool: 'get_context', summary: 'atlas-web', at: ago(1870), dur: 30, input: '{}', output: 'Project atlas-web (local) at C:\\Users\\dev\\code\\atlas-web. Mode: ask. Related: design-tokens (read-only).' }),
  A({ tool: 'list_dir', summary: 'src/', at: ago(1862), dur: 22, input: '{"path":"src"}', output: 'components/\nlib/\nroutes/\nstyles/\nmain.tsx\nvite-env.d.ts' }),
  A({ tool: 'read_file', summary: 'src/routes/checkout.tsx', at: ago(1850), dur: 41, input: '{"path":"src/routes/checkout.tsx"}', output: "import { priceLine } from '../lib/cart';\nimport { formatMoney } from '../lib/money';\n\nconst TAX_RATE = 0.0825;\n…(214 lines)" }),
  A({ tool: 'search', summary: '"useCart(" in src/**', at: ago(1842), dur: 380, input: '{"pattern":"useCart\\\\(","glob":"src/**"}', output: 'src/routes/checkout.tsx:18:  const cart = useCart();\nsrc/components/CartBadge.tsx:7:  const { items } = useCart();\nsrc/components/MiniCart.tsx:22:  const cart = useCart();' }),
  A({ id: 'a_plan1', tool: 'set_plan', summary: 'Ship coupon-safe checkout totals with an e2e test', at: ago(1835), dur: 20 }),
  A({ tool: 'read_file', summary: 'src/lib/cart.ts', at: ago(1828), dur: 35, input: '{"path":"src/lib/cart.ts"}', output: "export const DEFAULT_CURRENCY = 'USD';\n\nexport function priceLine(item: CartItem): PriceLine {\n…(96 lines)" }),
  // Turn 2: fix + typecheck (~14 min ago)
  A({ id: 'a_edit1', tool: 'edit_file', summary: 'src/lib/cart.ts', at: ago(860), dur: 7400, diff: CART_DIFF, stat: { added: 6, removed: 3 }, input: '{"path":"src/lib/cart.ts","old":"const currency = item.price.currency;…","new":"…"}', output: 'Edited src/lib/cart.ts (+6 −3).' }),
  A({ tool: 'run_command', summary: 'npm run typecheck', at: ago(845), dur: 11400, state: 'error', error: TSC_FAIL, output: '> atlas-web@2.3.1 typecheck\n> tsc --noEmit\n\n' + TSC_FAIL, input: '{"command":"npm run typecheck"}' }),
  A({ tool: 'edit_file', summary: 'src/lib/cart.ts', at: ago(826), dur: 900, diff: CART_FIX, stat: { added: 1, removed: 1 }, output: 'Edited src/lib/cart.ts (+1 −1).' }),
  A({ tool: 'run_command', summary: 'npm run typecheck', at: ago(818), dur: 9800, output: '> atlas-web@2.3.1 typecheck\n> tsc --noEmit\n\n(no errors)', input: '{"command":"npm run typecheck"}' }),
  A({ tool: 'update_plan', summary: 'Typecheck passes → done', at: ago(806), dur: 15 }),
  A({ id: 'a_deleg', tool: 'delegate_task', summary: 'T3 Write checkout e2e test', at: ago(800), dur: 60 }),
  A({ tool: 'notify', summary: 'Typecheck is green. Delegated the e2e test to another chat (T3).', at: ago(795), dur: 300 }),
  // Turn 3: current (~40s ago)
  A({ id: 'a_step', tool: 'request_user_step', summary: 'Sign in to the Stripe CLI', at: ago(44), dur: 40 }),
  A({ tool: 'git_diff', summary: 'src/lib/cart.ts', at: ago(38), dur: 120, output: 'src/lib/cart.ts | 9 ++++++---\n1 file changed, 6 insertions(+), 3 deletions(-)' }),
  A({ tool: 'start_process', summary: 'npm run dev', at: ago(30), dur: 300, input: '{"command":"npm run dev","background":true}', output: 'Started pr1 in the background.' }),
  A({ tool: 'read_file', summary: 'src/routes/checkout.tsx', at: ago(14), dur: 38, output: '…(214 lines)' }),
  calm
    ? A({ id: 'a_live', tool: 'edit_file', summary: 'src/routes/checkout.tsx', at: ago(6), dur: 4200, diff: CHECKOUT_DIFF, stat: { added: 4, removed: 3 }, output: 'Edited src/routes/checkout.tsx (+4 −3).' })
    : A({ id: 'a_live', tool: 'edit_file', summary: 'src/routes/checkout.tsx', at: ago(6), state: 'running', input: '{"path":"src/routes/checkout.tsx","old":"const subtotal = lines.reduce(…","new":"…"}' }),
  // Chat 2
  A({ s: S.c2, tool: 'claim_task', summary: 'T3 Write checkout e2e test', at: ago(780), dur: 40 }),
  A({ s: S.c2, tool: 'read_file', summary: 'playwright.config.ts', at: ago(760), dur: 35 }),
  A({ s: S.c2, tool: 'write_file', summary: 'tests/checkout.spec.ts', at: ago(420), dur: 300, diff: '--- /dev/null\n+++ b/tests/checkout.spec.ts\n@@ -0,0 +1,6 @@\n+import { test, expect } from \'@playwright/test\';\n+\n+test(\'applies SAVE10\', async ({ page }) => {\n+  await page.goto(\'/checkout\');\n+  await expect(page.getByTestId(\'total\')).toHaveText(\'$41.39\');\n+});', stat: { added: 6, removed: 0 } }),
  A({ s: S.c2, tool: 'run_command', summary: 'npx playwright test checkout --reporter=line', at: ago(25), state: 'running' }),
  // Chat 3
  A({ s: S.c3, tool: 'write_file', summary: 'scripts/seed.ts', at: ago(700), dur: 30000, state: 'denied' }),
  A({ s: S.c3, tool: 'screenshot', summary: 'primary display', at: ago(650), dur: 640 }),
] : [];

const M = (sessionId: string, role: ChatMessage['role'], at: number, text: string, kind: ChatMessage['kind'] = role === 'user' ? 'verbatim' : 'recap'): ChatMessage =>
  ({ id: uid('m'), sessionId, role, text, at, kind });

const REPLY_1 = `I read the cart and checkout code. Money is computed with plain floats in **three** places, and two of them can produce wrong totals:

1. \`priceLine()\` lets a coupon discount exceed the subtotal when \`rate > 1\`.
2. \`priceLine()\` never rounds the line total, so \`0.1 + 0.2\` style drift reaches the UI.
3. \`OrderSummary\` computes tax on the unrounded subtotal.

The smallest fix is one helper and two call sites:

\`\`\`ts
export const round2 = (n: number) => Math.round(n * 100) / 100;

const discount = item.coupon ? Math.min(subtotal, subtotal * item.coupon.rate) : 0;
return { ...line, total: round2(subtotal - discount) };
\`\`\`

| Where | Problem | Fix |
|---|---|---|
| \`cart.ts:41\` | discount > subtotal | clamp |
| \`cart.ts:47\` | unrounded total | \`round2\` |
| \`checkout.tsx:118\` | tax on raw subtotal | round first |

I set a plan with these steps. Say the word and I will start with \`cart.ts\`; see the [rounding notes](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/round) for why \`Math.round\` is enough here.`;

let messages: ChatMessage[] = live ? [
  M('s1', 'user', ago(1880), 'Our checkout total is sometimes off by a cent when a coupon is applied. Can you find where money is computed and tell me what is wrong before changing anything?'),
  M('s1', 'assistant', ago(1815), REPLY_1, 'exact'),
  M('s1', 'user', ago(872), 'Go ahead and fix cart.ts. Run the typecheck after, and hand the e2e test to another chat so we can keep going.'),
  M('s1', 'assistant', ago(790), 'Clamped the coupon discount and added round2 in cart.ts. Typecheck failed once on an optional currency, fixed it, now green. Delegated the e2e test as T3.'),
  M('s1', 'user', ago(52), 'Now round the order summary too, and tell me when the tests pass. I will do the Stripe login in a minute.'),
  ...(scenario === 'calm' ? [M('s1', 'assistant', ago(1), 'Rounded subtotal, tax and total in OrderSummary. Checkout unit tests pass (3/3). Waiting on your Stripe login for the webhook step.')] : []),
  M('s2', 'user', ago(785), 'Pick up T3 from the board and write the checkout e2e test.'),
  M('s2', 'assistant', ago(410), 'Claimed T3 and scaffolded tests/checkout.spec.ts with the SAVE10 coupon case. Running it against the dev server next.'),
  M('s4', 'user', Y(16, 3), 'The login e2e test fails about one run in five on CI. Can you find out why?'),
  M('s4', 'assistant', Y(16, 18), "It is a race, not a flaky backend. The test clicks **Sign in** before the CSRF token request resolves, so the first POST is rejected about 20% of the time.\n\n- The token fetch starts in a `useEffect`.\n- The button is enabled immediately.\n- CI machines are slower, so the window is wider there.\n\nI would disable the button until the token is loaded rather than adding a retry to the test.", 'exact'),
  M('s4', 'user', Y(16, 20), 'Agreed, do that.'),
  M('s4', 'assistant', Y(16, 40), "Done. `LoginForm` now keeps **Sign in** disabled until the token arrives, and the test waits on the enabled state:\n\n```ts\nawait expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();\nawait page.getByRole('button', { name: 'Sign in' }).click();\n```\n\n50 consecutive local runs passed.", 'exact'),
  M('s5', 'user', Y(10, 16), 'Replace our hand-rolled env parsing with a zod schema.'),
  M('s5', 'assistant', Y(10, 51), 'Added src/env.ts with a zod schema for 14 variables, replaced 9 process.env reads, and made startup fail fast with a readable error.'),
] : [];
const savedActivity: Record<string, ActivityEntry[]> = {
  s4: [
    A({ s: { sessionId: 's4', sessionLabel: 'Chat 1' }, tool: 'search', summary: '"csrf" in src/**', at: Y(16, 5), dur: 300, output: 'src/auth/LoginForm.tsx:14:  const csrf = useCsrfToken();\nsrc/auth/useCsrfToken.ts:3:export function useCsrfToken() {' }),
    A({ s: { sessionId: 's4', sessionLabel: 'Chat 1' }, tool: 'read_file', summary: 'src/auth/LoginForm.tsx', at: Y(16, 6), dur: 40 }),
    A({ s: { sessionId: 's4', sessionLabel: 'Chat 1' }, tool: 'run_command', summary: 'npx playwright test login --repeat-each=20', at: Y(16, 9), dur: 61000, state: 'error', error: '4 failed, 16 passed', output: '  ✘ login › signs in (403 Forbidden: CSRF token missing)' }),
    A({ s: { sessionId: 's4', sessionLabel: 'Chat 1' }, tool: 'edit_file', summary: 'src/auth/LoginForm.tsx', at: Y(16, 24), dur: 5000, stat: { added: 3, removed: 1 }, diff: "--- a/src/auth/LoginForm.tsx\n+++ b/src/auth/LoginForm.tsx\n@@ -30,3 +30,5 @@\n-  <Button type=\"submit\">Sign in</Button>\n+  <Button type=\"submit\" disabled={!csrf.ready}>\n+    Sign in\n+  </Button>" }),
    A({ s: { sessionId: 's4', sessionLabel: 'Chat 1' }, tool: 'run_command', summary: 'npx playwright test login --repeat-each=50', at: Y(16, 30), dur: 140000, output: '  50 passed (2.3m)' }),
  ],
  s5: [
    A({ s: { sessionId: 's5', sessionLabel: 'Chat 2' }, tool: 'find_files', summary: '**/*.ts containing process.env', at: Y(10, 18), dur: 200 }),
    A({ s: { sessionId: 's5', sessionLabel: 'Chat 2' }, tool: 'write_file', summary: 'src/env.ts', at: Y(10, 30), dur: 4000, stat: { added: 38, removed: 0 } }),
    A({ s: { sessionId: 's5', sessionLabel: 'Chat 2' }, tool: 'run_command', summary: 'npm run typecheck', at: Y(10, 44), dur: 9000 }),
  ],
};

let approvals: Approval[] = [];
if (live) {
  approvals.push(
    { id: 'ap_hist', kind: 'write', tool: 'edit_file', title: 'Edit src/lib/cart.ts', ...S.c1, projectName: 'atlas-web', path: 'src/lib/cart.ts', diff: CART_DIFF, createdAt: ago(860), expiresAt: ago(770), activityId: 'a_edit1', state: 'allowed', decidedBy: 'user' },
    { id: 'ap_live', kind: 'write', tool: 'edit_file', title: 'Edit src/routes/checkout.tsx', ...S.c1, projectName: 'atlas-web', path: 'src/routes/checkout.tsx', diff: CHECKOUT_DIFF, createdAt: now() - 5000, expiresAt: now() + 85000, activityId: 'a_live', state: calm ? 'allowed' : 'pending', decidedBy: calm ? 'user' : undefined },
  );
}
if (scenario === 'approval') {
  approvals.push(
    { id: 'ap2', kind: 'exec', tool: 'run_command', title: 'Run a command', ...S.c2, projectName: 'atlas-web', command: 'npm install --save-dev @playwright/test@1.49.1 && npx playwright install chromium', cwd: ROOT, createdAt: now() - 2000, expiresAt: now() + 88000, state: 'pending' },
    { id: 'ap4', kind: 'exec', tool: 'run_command', title: 'Run a command', sessionId: null, sessionLabel: 'API worker', projectName: 'atlas-web', command: 'npx eslint . --fix', cwd: ROOT, createdAt: now() - 1500, expiresAt: now() + 88500, state: 'pending' },
  );
}

let steps: UserStep[] = live ? [
  { id: 'st1', title: 'Sign in to the Stripe CLI', instructions: 'The checkout tests need a test-mode webhook secret. Run this once in a terminal and finish the browser login it opens.', command: 'stripe login --project-name atlas-web', cwd: ROOT, expect: 'Prints "Done! The Stripe CLI is configured"', sessionLabel: 'Chat 1', createdAt: ago(44), state: 'pending' },
  { id: 'st2', title: 'Approve the OAuth app in GitHub', instructions: 'Open github.com → Settings → Applications and approve "atlas-preview" for the org so preview deploys can post statuses.', sessionLabel: 'Work · Chat 2', createdAt: ago(120), state: 'pending' },
] : [];

const task = (o: Partial<Task> & { title: string; state: Task['state'] }): Task => ({
  id: uid('t'), shortId: `T${seq % 100}`, brief: o.brief ?? 'Do the thing.', runner: 'chat', createdBy: 'Chat 1', progress: [],
  createdAt: ago(1000), updatedAt: ago(100), ...o,
});
let tasks: Task[] = live ? [
  task({ shortId: 'T1', title: 'Audit checkout for currency rounding bugs', state: 'done', runner: 'api', claimedBy: 'API worker', costUsd: 0.184, tokens: { input: 48210, output: 3120 }, createdAt: ago(1820),
    brief: 'Read src/lib/cart.ts and src/routes/checkout.tsx. List every place where money is computed with floats and propose a fix for each.',
    progress: [{ at: ago(1700), note: 'Read 6 files under src/lib' }, { at: ago(1600), note: 'Found 3 float multiplications without rounding' }],
    result: 'Found 3 issues:\n\n1. priceLine() — discount can exceed subtotal when rate > 1.\n   Fix: clamp with Math.min(subtotal, subtotal * rate).\n\n2. priceLine() — total is not rounded.\n   Fix: round2(subtotal - discount)\n\n3. checkout.tsx:118 — tax computed on unrounded total.\n\n```ts\nexport const round2 = (n: number) => Math.round(n * 100) / 100;\n```' }),
  task({ shortId: 'T2', title: 'Migrate date helpers to Temporal', state: 'failed', runner: 'api', claimedBy: 'API worker', costUsd: 0.051, createdBy: 'Work · Chat 2', error: 'Budget step limit reached after 12 tool calls.', progress: [{ at: ago(1900), note: 'Mapped 14 call sites' }] }),
  task({ shortId: 'T3', title: 'Write checkout e2e test', state: 'running', runner: 'chat', claimedBy: 'Work · Chat 2', createdAt: ago(800),
    brief: 'Add a Playwright test that adds two items, applies coupon SAVE10 and checks the order total. Use the existing fixtures in tests/fixtures.',
    progress: [{ at: ago(780), note: 'Claimed' }, { at: ago(420), note: 'Scaffolded tests/checkout.spec.ts' }, { at: ago(25), note: 'Running the spec against the dev server' }] }),
  task({ shortId: 'T4', title: 'Summarise open PR review comments', state: 'running', runner: 'api', claimedBy: 'API worker', costUsd: 0.022, createdBy: 'Work · Chat 2', progress: [{ at: ago(30), note: 'Fetched 18 comments from 4 PRs' }] }),
  task({ shortId: 'T5', title: 'Add skeleton states to the order history page', state: 'queued', runner: 'chat', createdAt: ago(1500), brief: 'The orders page flashes empty before data loads. Add skeleton rows matching the table layout.' }),
  task({ shortId: 'T6', title: 'Bump eslint to v10 and fix new warnings', state: 'queued', runner: 'api', createdBy: 'Work · Chat 2' }),
  task({ shortId: 'T7', title: 'Draft release notes for 2.4', state: 'cancelled', runner: 'chat', createdBy: 'Chat 3' }),
] : [];

let plan: Plan | null = live ? {
  goal: 'Ship coupon-safe checkout totals with an e2e test',
  sessionLabel: 'Chat 1',
  updatedAt: ago(806),
  steps: [
    { id: 'pl1', text: 'Find every float money calculation', state: 'done' },
    { id: 'pl2', text: 'Clamp discounts and round line totals', state: 'done' },
    { id: 'pl3', text: 'Typecheck passes', state: 'done' },
    { id: 'pl4', text: 'Round the order summary (subtotal, tax, total)', state: 'doing' },
    { id: 'pl5', text: 'E2E test covers coupon SAVE10', state: 'doing', note: 'Delegated to Work · Chat 2 as T3' },
    { id: 'pl6', text: 'Stripe webhook secret for test mode', state: 'blocked', note: 'Waiting on you: Stripe CLI login' },
    { id: 'pl7', text: 'Open PR with summary', state: 'todo' },
  ],
} : null;

let handoff: Handoff | null = live ? {
  id: 'h1', sessionLabel: 'Chat 1', createdAt: ago(800),
  summary: 'Checkout totals now clamp discounts and round to cents. Typecheck is green. E2E test is in progress in Work · Chat 2.',
  done: ['Clamped coupon discount', 'Added round2 helper', 'Typecheck green'],
  next: ['Round the order summary', 'Get Stripe test webhook secret', 'Open PR'],
  files: ['src/lib/cart.ts', 'src/routes/checkout.tsx', 'tests/checkout.spec.ts'],
} : null;

let processes: ProcInfo[] = live ? [
  { id: 'pr1', command: 'npm run dev', cwd: ROOT, ...pick(S.c1), background: true, state: 'running', startedAt: ago(30) },
  { id: 'pr2', command: 'npx playwright test checkout --reporter=line', cwd: ROOT, ...pick(S.c2), background: false, state: 'running', startedAt: ago(25) },
  { id: 'pr3', command: 'npm run typecheck', cwd: ROOT, ...pick(S.c1), background: false, state: 'exited', exitCode: 0, startedAt: ago(818), endedAt: ago(808) },
] : [];
function pick(s: { sessionLabel: string }) {
  return { sessionLabel: s.sessionLabel };
}

const output = new Map<string, string>([
  ['pr1', '\x1b[36m> atlas-web@2.3.1 dev\x1b[0m\n> vite --port 5173\n\n  \x1b[32mVITE v6.2.0\x1b[0m  ready in \x1b[1m412 ms\x1b[0m\n\n  ➜  Local:   \x1b[36mhttp://localhost:5173/\x1b[0m\n  ➜  Network: use --host to expose\n'],
  ['pr2', '\nRunning 3 tests using 2 workers\n\n  ✓  1 [chromium] › checkout.spec.ts:12:3 › adds two items (1.8s)\n'],
  ['pr3', '> atlas-web@2.3.1 typecheck\n> tsc --noEmit\n\n'],
]);

// ---- helpers ----------------------------------------------------------------
const pub = (): PublicSettings => ({ ...settings, projects, accounts: settings.accounts.map((a) => ({ ...a })) });
function connectorsFor(up: boolean): Pick<Status, 'connectors' | 'connectorUrl'> {
  const connectors = settings.accounts.map((a) => ({ accountId: a.id, label: a.label, url: up ? `${TUNNEL}/mcp/${secrets[a.id] ?? (secrets[a.id] = rnd())}` : null }));
  return { connectors, connectorUrl: connectors[0]?.url ?? null };
}
Object.assign(status, connectorsFor(live));
const tunnelUp = () => status.tunnel.state === 'on';
function setStatus(patch: Partial<Status>) {
  status = { ...status, ...patch };
  send({ type: 'status', status });
}
function pushActivity(e: ActivityEntry) {
  activity = [...activity.filter((x) => x.id !== e.id), e];
  send({ type: 'activity', entry: e });
  const s = sessions.find((x) => x.id === e.sessionId);
  if (s && e.state === 'running') {
    const ns = { ...s, calls: s.calls + 1, lastSeenAt: now() };
    sessions = sessions.map((x) => (x.id === s.id ? ns : x));
    send({ type: 'session', session: ns });
    setStatus({ lastSeenAt: now() });
  }
}
function upsertTask(t: Task) {
  tasks = [...tasks.filter((x) => x.id !== t.id), t];
  send({ type: 'task', task: t });
}
function upsertProc(p: ProcInfo) {
  processes = [...processes.filter((x) => x.id !== p.id), p];
  send({ type: 'process', proc: p });
}
function out(id: string, chunk: string) {
  output.set(id, (output.get(id) ?? '') + chunk);
  send({ type: 'process-output', id, chunk });
}
function setApproval(a: Approval) {
  approvals = [...approvals.filter((x) => x.id !== a.id), a];
  send({ type: 'approval', approval: a });
}
function deepMerge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch as T;
  const r: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) r[k] = deepMerge(r[k], v);
  return r as T;
}
const toast = (level: 'info' | 'success' | 'warn' | 'error', message: string) => send({ type: 'toast', toast: { id: uid('toast'), level, message } });

// ---- API --------------------------------------------------------------------
const mock: OverclockApi = {
  async snapshot(): Promise<Snapshot> {
    await wait(120);
    return structuredClone({ status, settings: pub(), sessions, messages, activity, approvals, steps, tasks, plan, handoff, processes, version: '0.1.0' });
  },
  onEvent(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  async startServices() {
    if (settings.tunnel.mode === 'ngrok' && !settings.tunnel.hasNgrokToken) throw new Error('Add your ngrok authtoken first.');
    TUNNEL = settings.tunnel.mode === 'ngrok' ? NGROK : 'https://brave-otter-lantern-quietly.trycloudflare.com';
    setStatus({ killed: false, server: { state: 'starting', port: settings.port }, tunnel: { ...status.tunnel, mode: settings.tunnel.mode, state: 'starting', error: undefined } });
    await wait(500);
    setStatus({ server: { state: 'on', port: settings.port } });
    await wait(1300);
    status = { ...status, tunnel: { ...status.tunnel, state: 'on', url: TUNNEL } };
    setStatus(connectorsFor(true));
    if (!status.lastSeenAt) {
      // Pretend the user added the connector and Claude called in.
      setTimeout(() => {
        const acc = settings.accounts[0];
        const s: ChatSession = { id: 's1', label: 'Chat 1', accountId: acc.id, accountLabel: acc.label, clientName: 'claude-ai', createdAt: now(), lastSeenAt: now(), calls: 1, autoApprove: false, live: true, messageCount: 0 };
        sessions = [s];
        send({ type: 'session', session: s });
        setStatus({ lastSeenAt: now() });
        pushActivity(A({ tool: 'get_context', summary: settings.projects[0]?.name ?? 'project', at: now(), dur: 28 }));
      }, 6000);
    }
  },
  async stopServices() {
    setStatus({ server: { state: 'off', port: settings.port }, tunnel: { ...status.tunnel, state: 'off', url: null }, ...connectorsFor(false) });
  },
  async killSwitch() {
    for (const p of processes.filter((p) => p.state === 'running')) upsertProc({ ...p, state: 'killed', endedAt: now(), exitCode: null });
    for (const a of approvals.filter((a) => a.state === 'pending')) setApproval({ ...a, state: 'denied', decidedBy: 'kill' });
    setStatus({ killed: true, server: { state: 'off', port: settings.port }, tunnel: { ...status.tunnel, state: 'off', url: null }, ...connectorsFor(false) });
    toast('warn', 'Kill switch: tunnel, server and all processes stopped.');
  },
  async rotateSecret() {
    await mock.rotateAccount(settings.accounts[0].id);
  },
  async addAccount(label) {
    const a: PublicAccount = { id: uid('acc'), label, createdAt: now(), lastSeenAt: null };
    settings.accounts = [...settings.accounts, a];
    send({ type: 'settings', settings: pub() });
    setStatus(connectorsFor(tunnelUp()));
    return a;
  },
  async renameAccount(id, label) {
    settings.accounts = settings.accounts.map((a) => (a.id === id ? { ...a, label } : a));
    send({ type: 'settings', settings: pub() });
    setStatus(connectorsFor(tunnelUp()));
  },
  async rotateAccount(id) {
    await wait(300);
    secrets[id] = rnd();
    setStatus(connectorsFor(tunnelUp()));
    toast('info', 'New URL issued. Re-add the connector in claude.ai.');
  },
  async removeAccount(id) {
    if (settings.accounts.length <= 1) throw new Error('The last account cannot be removed.');
    settings.accounts = settings.accounts.filter((a) => a.id !== id);
    send({ type: 'settings', settings: pub() });
    setStatus(connectorsFor(tunnelUp()));
  },
  async renameChat(id, title) {
    sessions = sessions.map((c) => (c.id === id ? { ...c, title } : c));
    const c = sessions.find((x) => x.id === id);
    if (c) send({ type: 'session', session: c });
  },
  async deleteChat(id) {
    const c = sessions.find((x) => x.id === id);
    if (c?.live) throw new Error('Live chats cannot be deleted.');
    sessions = sessions.filter((x) => x.id !== id);
    messages = messages.filter((m) => m.sessionId !== id);
    send({ type: 'session-removed', id });
    toast('success', 'Chat deleted.');
  },
  async exportChat(id) {
    await wait(300);
    const c = sessions.find((x) => x.id === id);
    return c ? `C:\\Users\\dev\\Documents\\${(c.title ?? c.label).replace(/[^\w]+/g, '-')}.md` : null;
  },
  async chatActivity(id) {
    await wait(120);
    return structuredClone(savedActivity[id] ?? []);
  },
  async importClaudeExport() {
    await wait(600);
    const ms = messages.filter((m) => m.sessionId === 's1').map((m) => (m.role === 'assistant' ? { ...m, kind: 'exact' as const } : m));
    messages = [...messages.filter((m) => m.sessionId !== 's1'), ...ms];
    send({ type: 'chat-messages', sessionId: 's1', messages: ms });
    toast('success', 'Updated 1 chat with ' + ms.length + ' messages.');
    return { conversations: 37, matched: 1, messages: ms.length };
  },
  async updateSettings(patch: SettingsPatch) {
    const { telegram, ...notifyRest } = patch.notify ?? {};
    const { apiKey, ...apiRest } = patch.apiWorkers ?? {};
    const { namedToken, ngrokToken, ...tunnelRest } = patch.tunnel ?? {};
    settings = deepMerge(settings, { ...patch, notify: notifyRest, apiWorkers: apiRest, tunnel: tunnelRest });
    if (telegram?.token !== undefined) settings.notify.telegram.hasToken = telegram.token.length > 0;
    if (telegram?.enabled !== undefined) settings.notify.telegram.enabled = telegram.enabled;
    if (apiKey !== undefined) settings.apiWorkers.hasApiKey = apiKey.length > 0;
    if (namedToken !== undefined) settings.tunnel.hasNamedToken = namedToken.length > 0;
    if (ngrokToken !== undefined) settings.tunnel.hasNgrokToken = ngrokToken.length > 0;
    send({ type: 'settings', settings: pub() });
    return pub();
  },
  async addProject(input: ProjectInput) {
    const p: Project = { id: uid('p'), related: [], mode: 'ask', createdAt: now(), ...input };
    projects.push(p);
    if (!settings.activeProjectId) settings.activeProjectId = p.id;
    send({ type: 'settings', settings: pub() });
    return p;
  },
  async updateProject(id, patch) {
    const i = projects.findIndex((p) => p.id === id);
    projects[i] = { ...projects[i], ...patch, related: patch.related ?? projects[i].related };
    send({ type: 'settings', settings: pub() });
    return projects[i];
  },
  async removeProject(id) {
    projects.splice(projects.findIndex((p) => p.id === id), 1);
    if (settings.activeProjectId === id) settings.activeProjectId = projects[0]?.id ?? null;
    send({ type: 'settings', settings: pub() });
  },
  async setActiveProject(id) {
    settings.activeProjectId = id;
    send({ type: 'settings', settings: pub() });
  },
  async pickFolder() {
    await wait(250);
    return 'C:\\Users\\dev\\code\\new-project';
  },
  async decideApproval(id: string, decision: ApprovalDecision) {
    const a = approvals.find((x) => x.id === id);
    if (!a) return;
    setApproval({ ...a, state: decision === 'deny' ? 'denied' : 'allowed', decidedBy: 'user' });
    if (decision === 'allow-chat' && a.sessionId) await mock.setSessionAutoApprove(a.sessionId, true);
    const row = a.activityId ? activity.find((e) => e.id === a.activityId) : undefined;
    if (row) {
      if (decision === 'deny') pushActivity({ ...row, state: 'denied', endedAt: now() });
      else {
        await wait(350);
        const stat = a.diff ? { added: (a.diff.match(/^\+(?!\+\+)/gm) ?? []).length, removed: (a.diff.match(/^-(?!--)/gm) ?? []).length } : undefined;
        pushActivity({ ...row, state: 'ok', endedAt: now(), diff: a.diff, stat, output: a.diff ? `Edited ${a.path} (+${stat!.added} −${stat!.removed}).` : 'Done.' });
      }
    }
    if (id === 'ap_live' && simOn) void continueSession(decision !== 'deny');
  },
  async resolveStep(id, outcome, note) {
    const s = steps.find((x) => x.id === id);
    if (!s) return;
    const ns: UserStep = { ...s, state: outcome, note };
    steps = steps.map((x) => (x.id === id ? ns : x));
    send({ type: 'step', step: ns });
  },
  async setSessionAutoApprove(sessionId, on) {
    sessions = sessions.map((s) => (s.id === sessionId ? { ...s, autoApprove: on } : s));
    const s = sessions.find((x) => x.id === sessionId);
    if (s) send({ type: 'session', session: s });
  },
  async createTask(input) {
    const t = task({ ...input, shortId: `T${tasks.length + 1}`, state: 'queued', createdAt: now(), updatedAt: now(), createdBy: 'You' });
    upsertTask(t);
    return t;
  },
  async cancelTask(id) {
    const t = tasks.find((x) => x.id === id);
    if (t) upsertTask({ ...t, state: 'cancelled', updatedAt: now() });
  },
  async retryTask(id) {
    const t = tasks.find((x) => x.id === id);
    if (t) upsertTask({ ...t, state: 'queued', error: undefined, result: undefined, claimedBy: undefined, updatedAt: now() });
  },
  async startTaskInChat(id) {
    const t = tasks.find((x) => x.id === id);
    if (t) toast('info', `Prompt for ${t.shortId} copied. Paste it into the new chat and send.`);
  },
  async clearPlan() {
    plan = null;
    send({ type: 'plan', plan });
  },
  async copyResumePrompt() {},
  async stopProcess(id) {
    const p = processes.find((x) => x.id === id);
    if (!p) return;
    out(id, '\n^C\n');
    upsertProc({ ...p, state: 'killed', exitCode: null, endedAt: now() });
  },
  async processOutput(id) {
    await wait(80);
    return output.get(id) ?? '';
  },
  async clearActivity() {
    activity = [];
  },
  async telegramStartLink() {
    await wait(300);
    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    settings.notify.telegram.linkCode = code;
    send({ type: 'settings', settings: pub() });
    setTimeout(() => {
      settings.notify.telegram.chatId = '81723311';
      settings.notify.telegram.linkCode = null;
      send({ type: 'settings', settings: pub() });
      toast('success', 'Telegram linked.');
    }, 7000);
    return code;
  },
  async testNotification() {
    await wait(400);
    toast('success', 'Test notification sent to desktop and Telegram.');
  },
  async copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* headless browsers may refuse; fine for a mock */
    }
  },
  async openExternal(url) {
    window.open(url, '_blank', 'noopener');
  },
};

// ---- simulation ---------------------------------------------------------------
/** A tool call that runs for `ms` and then settles. */
async function call(o: Omit<EntryIn, "at"> & { ms?: number; result?: Partial<ActivityEntry> }) {
  const e = A({ ...o, at: now(), state: 'running' });
  pushActivity(e);
  await wait(o.ms ?? 600);
  const done = { ...e, state: 'ok' as const, endedAt: now(), ...o.result };
  pushActivity(done);
  return done;
}

/** What Chat 1 does after the inline edit is decided. */
async function continueSession(allowed: boolean) {
  await wait(1400);
  if (!allowed) {
    await call({ tool: 'read_file', summary: 'src/routes/checkout.tsx', ms: 300, result: { output: '…(214 lines)' } });
    await call({ tool: 'notify', summary: 'You denied the checkout edit. Want me to try a smaller change?', ms: 200 });
    const reply = M('s1', 'assistant', now(), 'You declined the OrderSummary edit, so nothing changed. I can try a smaller change that only rounds the tax line.');
    messages = [...messages, reply];
    send({ type: 'message', message: reply });
    return;
  }
  const cmd = 'npm test -- checkout';
  const e = A({ tool: 'run_command', summary: cmd, at: now(), state: 'running', input: `{"command":"${cmd}"}` });
  pushActivity(e);
  await wait(3200);
  pushActivity({ ...e, state: 'ok', endedAt: now(), output: ' PASS  src/routes/checkout.test.tsx\n  OrderSummary\n    ✓ rounds subtotal (4 ms)\n    ✓ rounds tax (2 ms)\n    ✓ total equals subtotal + tax (1 ms)\n\nTests: 3 passed, 3 total' });
  await wait(900);
  if (plan) {
    plan = { ...plan, updatedAt: now(), steps: plan.steps.map((s) => (s.id === 'pl4' ? { ...s, state: 'done' as const } : s)) };
    send({ type: 'plan', plan });
  }
  await call({ tool: 'update_plan', summary: 'Round the order summary → done', ms: 200 });
  await wait(1200);
  const t = task({ shortId: 'T8', title: 'Add a currency snapshot test for every locale', state: 'queued', runner: 'chat', createdAt: now(), updatedAt: now(),
    brief: 'For each locale in src/i18n, render OrderSummary with a fixed cart and snapshot the formatted total.' });
  upsertTask(t);
  await call({ tool: 'delegate_task', summary: 'T8 Add a currency snapshot test for every locale', ms: 250 });
  await wait(1000);
  await call({ tool: 'notify', summary: 'Checkout totals are rounded end to end. Tests pass.', ms: 250 });
  await wait(700);
  const reply = M('s1', 'assistant', now(), 'Rounded subtotal, tax and total in OrderSummary. Checkout unit tests pass (3/3). Delegated a per-locale snapshot test as T8. The Stripe webhook step still needs your login.');
  messages = [...messages, reply];
  send({ type: 'message', message: reply });
}

function simulate() {
  // Background process output.
  setInterval(() => out('pr1', `\x1b[2m${new Date().toLocaleTimeString()}\x1b[0m \x1b[32m[vite]\x1b[0m hmr update /src/routes/checkout.tsx\n`), 6000);
  const lines = [
    '  ✓  2 [chromium] › checkout.spec.ts:28:3 › applies SAVE10 (2.4s)\n',
    '\x1b[31m  ✘  3 [chromium] › checkout.spec.ts:44:3 › shows total with tax (5.0s)\x1b[0m\n',
    '\n    Error: expect(received).toHaveText(expected)\n    Expected: "$41.39"\n    Received: "$41.388"\n',
    '\n  1 failed\n  2 passed (9.6s)\n',
  ];
  let li = 0;
  const trickle = setInterval(() => {
    if (li < lines.length) return out('pr2', lines[li++]);
    clearInterval(trickle);
    const p = processes.find((x) => x.id === 'pr2');
    if (p?.state === 'running') upsertProc({ ...p, state: 'exited', exitCode: 1, endedAt: now() });
    const row = activity.find((e) => e.sessionId === 's2' && e.state === 'running');
    if (row) pushActivity({ ...row, state: 'error', endedAt: now(), error: '1 failed, 2 passed', output: lines.join('') });
  }, 2600);

  // Chat 2 keeps working.
  const c2: [string, string][] = [['read_file', 'tests/fixtures/cart.ts'], ['search', '"getByTestId(\'total\')" in tests/**'], ['report_progress', 'T3 Fixing the tax assertion']];
  let i = 0;
  setInterval(() => {
    const [tool, summary] = c2[i++ % c2.length];
    void call({ s: S.c2, tool, summary, ms: 500 + Math.random() * 1200 });
  }, 9000);

  // Board movement.
  setTimeout(() => {
    const t = tasks.find((x) => x.shortId === 'T6');
    if (t?.state === 'queued') upsertTask({ ...t, state: 'running', claimedBy: 'API worker', progress: [{ at: now(), note: 'Claimed by API worker' }], updatedAt: now() });
  }, 9000);
  setTimeout(() => {
    const t = tasks.find((x) => x.shortId === 'T4');
    if (t?.state === 'running') upsertTask({ ...t, state: 'done', costUsd: 0.061, result: '18 comments across 4 PRs. 11 are nits, 5 ask for tests, 2 block merge (#212 auth refresh, #219 migration order).', progress: [...t.progress, { at: now(), note: 'Summary written' }], updatedAt: now() });
  }, 15000);

  // Now and then, Chat 2 needs a decision while you look at Chat 1 (sheet + "Go to chat").
  setInterval(async () => {
    if (approvals.some((a) => a.state === 'pending')) return;
    const e = A({ s: S.c2, tool: 'run_command', summary: 'git push origin feat/checkout-e2e', at: now(), state: 'running' });
    pushActivity(e);
    const a: Approval = { id: uid('ap'), kind: 'exec', tool: 'run_command', title: 'Run a command', ...S.c2, projectName: 'atlas-web', command: e.summary, cwd: ROOT, createdAt: now(), expiresAt: now() + settings.approvalTimeoutSec * 1000, activityId: e.id, state: 'pending' };
    setApproval(a);
    setTimeout(() => {
      const cur = approvals.find((x) => x.id === a.id);
      if (cur?.state === 'pending') {
        setApproval({ ...cur, state: 'expired', decidedBy: 'timeout' });
        pushActivity({ ...e, state: 'denied', endedAt: now() });
      }
    }, settings.approvalTimeoutSec * 1000);
  }, 60000);
}

if (simOn && live) setTimeout(simulate, 1500);

window.overclock = mock;
export {};
