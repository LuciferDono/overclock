import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

/** Anthropic's published outbound ranges (platform.claude.com/docs/en/api/ip-addresses). */
export const ANTHROPIC_OUTBOUND_CIDRS = ['160.79.104.0/21', '153.61.208.0/20'];

export function newSecret(): string {
  return randomBytes(24).toString('base64url'); // 32 chars, 192 bits
}

export function secretEquals(a: string, b: string): boolean {
  if (!a || !b) return false;
  // Hash first so lengths always match for timingSafeEqual.
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

function toBigInt(ip: string): { v: 4 | 6; n: bigint } | null {
  if (ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  const kind = isIP(ip);
  if (kind === 4) {
    const n = ip.split('.').reduce((acc, p) => (acc << 8n) + BigInt(Number(p)), 0n);
    return { v: 4, n };
  }
  if (kind === 6) {
    const [head, tail = ''] = ip.split('::');
    const h = head ? head.split(':') : [];
    const t = tail ? tail.split(':') : [];
    // Embedded IPv4 in the last group is rare for client IPs; treat as unsupported.
    if ([...h, ...t].some((g) => g.includes('.'))) return null;
    const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
    if (groups.length !== 8) return null;
    const n = groups.reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g || '0', 16)), 0n);
    return { v: 6, n };
  }
  return null;
}

export function isValidCidr(cidr: string): boolean {
  const [addr, bitsStr] = cidr.trim().split('/');
  const ip = toBigInt(addr ?? '');
  if (!ip) return false;
  if (bitsStr === undefined) return true;
  const bits = Number(bitsStr);
  return Number.isInteger(bits) && bits >= 0 && bits <= (ip.v === 4 ? 32 : 128);
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const [addr, bitsStr] = cidr.trim().split('/');
  const a = toBigInt(ip);
  const b = toBigInt(addr ?? '');
  if (!a || !b || a.v !== b.v) return false;
  const width = a.v === 4 ? 32 : 128;
  const bits = bitsStr === undefined ? width : Number(bitsStr);
  if (!Number.isInteger(bits) || bits < 0 || bits > width) return false;
  const shift = BigInt(width - bits);
  return a.n >> shift === b.n >> shift;
}

export function ipAllowed(ip: string | undefined, cidrs: string[]): boolean {
  if (!ip) return false;
  return cidrs.some((c) => ipInCidr(ip, c));
}
