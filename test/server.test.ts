import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/server.js';
import type { RetroService } from '../src/service.js';

let server: Server, client: Client | undefined, base: string;
let svc: { start: any; answer: any; finish: any; status: any };

const reply = (display: string) => ({ sessionId: 'S1', state: 'asking' as const, display });

beforeEach(async () => {
  svc = {
    start: vi.fn(async () => reply('첫 질문입니다')),
    answer: vi.fn(async () => reply('다음 질문')),
    finish: vi.fn(async () => ({ sessionId: 'S1', state: 'saved' as const, display: '저장함' })),
    status: vi.fn(() => '- 진행 중 없음'),
  };
  server = createApp(svc as unknown as RetroService);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await client?.close();
  client = undefined;
  await new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); });
});

async function connect() {
  client = new Client({ name: 't', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  return client;
}
const text = (r: any) => r.content[0].text as string;

test('lists 4 tools; retro_start description says 그대로', async () => {
  const c = await connect();
  const { tools } = await c.listTools();
  expect(tools.map(t => t.name).sort()).toEqual(['retro_answer', 'retro_finish', 'retro_start', 'retro_status']);
  expect(tools.find(t => t.name === 'retro_start')!.description).toContain('그대로');
  expect(c.getInstructions()).toContain('그대로');
});

test('retro_start returns display plus sessionId suffix', async () => {
  const c = await connect();
  const r = await c.callTool({ name: 'retro_start', arguments: { period: '이번 주' } });
  expect(svc.start).toHaveBeenCalledWith('이번 주');
  expect(text(r)).toBe('첫 질문입니다\n\n(sessionId: S1)');
});

test('retro_answer and retro_status', async () => {
  const c = await connect();
  const r = await c.callTool({ name: 'retro_answer', arguments: { sessionId: 'S1', answer: '그냥 그랬어' } });
  expect(svc.answer).toHaveBeenCalledWith('S1', '그냥 그랬어');
  expect(text(r)).toContain('다음 질문');
  const s = await c.callTool({ name: 'retro_status', arguments: {} });
  expect(text(s)).toBe('- 진행 중 없음');
});

test('retro_finish save passes overwrite; revise passes request', async () => {
  const c = await connect();
  await c.callTool({ name: 'retro_finish', arguments: { sessionId: 'S1', action: 'save', overwrite: true } });
  expect(svc.finish).toHaveBeenLastCalledWith('S1', { action: 'save', overwrite: true });
  await c.callTool({ name: 'retro_finish', arguments: { sessionId: 'S1', action: 'revise', request: '더 짧게', overwrite: true } });
  expect(svc.finish).toHaveBeenLastCalledWith('S1', { action: 'revise', request: '더 짧게' });
});

test('retro_finish revise without request is isError and service not called', async () => {
  const c = await connect();
  for (const request of [undefined, '', '   ']) {
    const r: any = await c.callTool({ name: 'retro_finish', arguments: { sessionId: 'S1', action: 'revise', ...(request === undefined ? {} : { request }) } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('request');
  }
  expect(svc.finish).not.toHaveBeenCalled();
});

test('service throw becomes isError result with message', async () => {
  svc.answer.mockRejectedValueOnce(new Error('세션을 찾을 수 없어: X'));
  const c = await connect();
  const r: any = await c.callTool({ name: 'retro_answer', arguments: { sessionId: 'X', answer: 'a' } });
  expect(r.isError).toBe(true);
  expect(text(r)).toBe('세션을 찾을 수 없어: X');
  // server still alive
  expect(text(await c.callTool({ name: 'retro_status', arguments: {} }))).toBe('- 진행 중 없음');
});

test('404 for other paths, 405 for GET/DELETE on /mcp', async () => {
  expect((await fetch(`${base}/other`, { method: 'POST' })).status).toBe(404);
  expect((await fetch(`${base}/mcp`, { method: 'GET' })).status).toBe(405);
  expect((await fetch(`${base}/mcp`, { method: 'DELETE' })).status).toBe(405);
});
