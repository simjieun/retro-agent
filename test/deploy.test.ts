import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const unit = readFileSync(join(root, 'deploy/retro.service'), 'utf8');
const section = (name: string) => unit.split(/^\[/m).find(s => s.startsWith(`${name}]`)) ?? '';

test('I2 unit pins TZ=Asia/Seoul and README says so', () => {
  expect(section('Service')).toMatch(/^Environment=TZ=Asia\/Seoul$/m);
  expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('TZ=Asia/Seoul');
});

test('I4 unit restarts after 5s and never hits the start limit', () => {
  expect(section('Service')).toMatch(/^RestartSec=5$/m);
  expect(section('Unit')).toMatch(/^StartLimitIntervalSec=0$/m);
});

test('M6 package requires Node 22+ and has no stray main', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  expect(pkg.engines).toEqual({ node: '>=22' });
  expect(pkg.main).toBeUndefined();
  expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('Node.js 22 이상');
});
