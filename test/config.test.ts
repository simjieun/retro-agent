import { test, expect } from 'vitest';
import { loadConfig } from '../src/config.js';

const B = '1987-03-14'; // 가상의 생년월일

test('defaults', () => {
  const c = loadConfig({ RETRO_VAULT: '/v', RETRO_BIRTHDAY: B, RETRO_BIND: '100.64.0.5' });
  expect(c).toMatchObject({ vaultPath: '/v', model: 'claude-opus-5-5', bind: '100.64.0.5', port: 8787, birthday: B });
  expect(c.stateDir).toMatch(/\.retro\/sessions$/);
});
test('requires RETRO_VAULT', () => expect(() => loadConfig({ RETRO_BIND: '100.64.0.5', RETRO_BIRTHDAY: B })).toThrow(/RETRO_VAULT/));
test('rejects public bind', () => expect(() => loadConfig({ RETRO_VAULT: '/v', RETRO_BIRTHDAY: B, RETRO_BIND: '0.0.0.0' })).toThrow(/RETRO_BIND/));
test('RETRO_TODAY override', () => expect(loadConfig({ RETRO_VAULT: '/v', RETRO_BIRTHDAY: B, RETRO_BIND: '127.0.0.1', RETRO_TODAY: '2026-11-02' }).today).toBe('2026-11-02'));

test('M2 bind accepts only loopback and Tailscale ranges', () => {
  for (const ok of ['127.0.0.1', '127.1.2.3', '100.64.0.1', '100.100.100.100', '100.127.255.255', '::1', 'fd7a:115c:a1e0::1', 'fd7a:115c:a1e0:ab12:4843:cd96:6258:b240']) {
    expect(loadConfig({ RETRO_VAULT: '/v', RETRO_BIRTHDAY: B, RETRO_BIND: ok }).bind).toBe(ok);
  }
  for (const bad of ['0.0.0.0', '::', '192.168.0.10', '10.0.0.1', '8.8.8.8', '100.63.255.255', '100.128.0.1', 'fd7a:115c:a1e1::1', 'fe80::1', 'localhost', 'abc']) {
    expect(() => loadConfig({ RETRO_VAULT: '/v', RETRO_BIRTHDAY: B, RETRO_BIND: bad }), bad).toThrow(/RETRO_BIND.*(loopback|Tailscale)/);
  }
});

test('requires a valid RETRO_BIRTHDAY', () => {
  expect(() => loadConfig({ RETRO_VAULT: '/v', RETRO_BIND: '127.0.0.1' })).toThrow(/RETRO_BIRTHDAY/);
  for (const bad of ['1987-3-14', '1987-02-30', '1987-13-01', 'abc']) {
    expect(() => loadConfig({ RETRO_VAULT: '/v', RETRO_BIND: '127.0.0.1', RETRO_BIRTHDAY: bad }), bad).toThrow(/RETRO_BIRTHDAY/);
  }
});
