import { BlockList, isIP } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Config { vaultPath: string; stateDir: string; model: string; bind: string; port: number; birthday: string; today?: string }

/** bind 허용 범위: 루프백과 Tailscale 주소만. 그 밖(0.0.0.0, ::, 사설·공인 IP, 호스트 이름)은 거부한다. */
const ALLOWED_BIND = new BlockList();
ALLOWED_BIND.addSubnet('127.0.0.0', 8, 'ipv4');
ALLOWED_BIND.addSubnet('100.64.0.0', 10, 'ipv4');
ALLOWED_BIND.addAddress('::1', 'ipv6');
ALLOWED_BIND.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6');

function isAllowedBind(bind: string): boolean {
  const v = isIP(bind);
  return v !== 0 && ALLOWED_BIND.check(bind, v === 6 ? 'ipv6' : 'ipv4');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const vaultPath = env.RETRO_VAULT;
  if (!vaultPath) throw new Error('RETRO_VAULT is required');
  const bind = env.RETRO_BIND;
  if (!bind) throw new Error('RETRO_BIND is required (e.g. a Tailscale IP)');
  if (!isAllowedBind(bind)) {
    throw new Error(`RETRO_BIND must be a loopback (127.0.0.0/8, ::1) or Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48) IP address, got "${bind}"`);
  }
  const port = env.RETRO_PORT ? Number(env.RETRO_PORT) : 8787;
  if (!Number.isInteger(port) || port <= 0) throw new Error('RETRO_PORT must be a positive integer');
  const birthday = env.RETRO_BIRTHDAY;
  if (!birthday) throw new Error('RETRO_BIRTHDAY is required (YYYY-MM-DD)');
  const bd = new Date(birthday + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday) || isNaN(bd.getTime()) || bd.toISOString().slice(0, 10) !== birthday) {
    throw new Error(`RETRO_BIRTHDAY must be a valid YYYY-MM-DD date, got "${birthday}"`);
  }
  return {
    vaultPath,
    stateDir: env.RETRO_STATE_DIR ?? join(homedir(), '.retro', 'sessions'),
    model: env.RETRO_MODEL ?? 'claude-opus-5-5',
    bind,
    port,
    birthday,
    today: env.RETRO_TODAY,
  };
}
