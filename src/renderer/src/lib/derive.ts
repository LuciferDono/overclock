import type { Status } from '@core/types';
import type { DotState } from '../ui/kit';
import { relTime } from './format';

/** Claude counts as "connected" if it called in within this window. */
export const CLAUDE_FRESH_MS = 5 * 60_000;

export interface ConnSummary {
  dot: DotState;
  title: string;
  detail: string;
  tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'accent';
  /** detail is raw error output from a process (render monospace). */
  raw?: boolean;
}

export function connection(status: Status, now: number): ConnSummary {
  const { server, tunnel, lastSeenAt, killed } = status;
  if (killed) return { dot: 'error', tone: 'danger', title: 'Stopped by kill switch', detail: 'Tunnel, server and processes are down. Start again when ready.' };
  if (!tunnel.binaryFound && (tunnel.mode === 'quick' || tunnel.mode === 'named'))
    return { dot: 'error', tone: 'danger', title: 'cloudflared is missing', detail: 'The tunnel binary was not found. Reinstall Overclock, or switch the tunnel to ngrok or External in Settings.' };
  if (server.state === 'error') return { dot: 'error', tone: 'danger', title: 'Server failed', detail: server.error ?? 'The local server could not start.', raw: !!server.error };
  if (tunnel.state === 'error') return { dot: 'error', tone: 'danger', title: 'Tunnel failed', detail: tunnel.error ?? 'The tunnel could not start.', raw: !!tunnel.error };
  if (server.state === 'starting' || tunnel.state === 'starting')
    return { dot: 'starting', tone: 'warn', title: 'Starting', detail: server.state === 'on' ? 'Server up. Opening the tunnel…' : 'Starting the local server…' };
  if (server.state === 'off' && tunnel.state === 'off') return { dot: 'off', tone: 'neutral', title: 'Offline', detail: 'Start the connection so claude.ai can reach this machine.' };
  if (server.state === 'on' && tunnel.state !== 'on')
    return { dot: 'warn', tone: 'warn', title: 'Local only', detail: 'The server is running but the tunnel is off, so claude.ai cannot reach it.' };
  if (lastSeenAt && now - lastSeenAt < CLAUDE_FRESH_MS)
    return { dot: 'on', tone: 'ok', title: 'Claude connected', detail: `Last call ${relTime(lastSeenAt, now)}` };
  return {
    dot: 'on',
    tone: 'accent',
    title: lastSeenAt ? 'Ready' : 'Waiting for Claude',
    detail: lastSeenAt ? `Claude last called ${relTime(lastSeenAt, now)}` : 'Add the connector in claude.ai, then use it in a chat.',
  };
}

export const isUp = (s: Status) => s.server.state === 'on' || s.server.state === 'starting' || s.tunnel.state === 'on' || s.tunnel.state === 'starting';
