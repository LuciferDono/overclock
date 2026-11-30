// Downloads the official cloudflared release binary into resources/bin and verifies its SHA-256.
// Pinned: bump VERSION and the hashes together (digests from the GitHub release assets API).
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '2026.11.2';
const ASSETS = {
  'win32-x64': { name: 'cloudflared-windows-amd64.exe', sha256: '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113', out: 'cloudflared.exe' },
  'linux-x64': { name: 'cloudflared-linux-amd64', sha256: '56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf', out: 'cloudflared' },
};

const key = `${process.env.npm_config_platform || process.platform}-${process.env.npm_config_arch || process.arch}`;
const asset = ASSETS[key];
if (!asset) {
  console.error(`No pinned cloudflared for ${key}. Add it to scripts/fetch-cloudflared.mjs.`);
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, '..', 'resources', 'bin');
const dest = path.join(dir, asset.out);
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

if (existsSync(dest) && sha(readFileSync(dest)) === asset.sha256) {
  console.log(`cloudflared ${VERSION} already present`);
  process.exit(0);
}

const url = `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/${asset.name}`;
console.log(`downloading ${url}`);
const res = await fetch(url, { redirect: 'follow' });
if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());
const got = sha(buf);
if (got !== asset.sha256) throw new Error(`checksum mismatch for ${asset.name}: expected ${asset.sha256}, got ${got}`);
mkdirSync(dir, { recursive: true });
writeFileSync(dest, buf);
if (process.platform !== 'win32') chmodSync(dest, 0o755);
console.log(`cloudflared ${VERSION} verified -> ${dest}`);
