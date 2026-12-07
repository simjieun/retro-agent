import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { loadConfig } from './config.js';
import { SessionStore } from './sessions.js';
import { RetroService } from './service.js';
import { runTurn } from './agent/turn.js';

const RELAY_RULES =
  '`display` 텍스트를 바꾸지 말고 그대로 사용자에게 보여 줄 것. ' +
  '사용자의 답을 요약하거나 고치지 말고 그대로 `answer`에 넣을 것. ' +
  '사용자가 초안을 승인하면 `retro_finish`의 action `save`, 고칠 점을 말하면 `revise`.';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

async function guarded(fn: () => Promise<string> | string): Promise<ToolResult> {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

const withId = (r: { display: string; sessionId: string }) => `${r.display}\n\n(sessionId: ${r.sessionId})`;

function buildServer(service: RetroService): McpServer {
  const server = new McpServer(
    { name: 'retro', version: '1.0.0' },
    { instructions: `회고 인터뷰 도구. ${RELAY_RULES}` },
  );

  server.registerTool('retro_start', {
    description: `회고 기간(예: "이번 주")으로 인터뷰를 시작한다. ${RELAY_RULES}`,
    inputSchema: { period: z.string() },
  }, ({ period }) => guarded(async () => withId(await service.start(period))));

  server.registerTool('retro_answer', {
    description: `사용자의 답을 전달하고 다음 질문 또는 초안을 받는다. ${RELAY_RULES}`,
    inputSchema: { sessionId: z.string(), answer: z.string() },
  }, ({ sessionId, answer }) => guarded(async () => withId(await service.answer(sessionId, answer))));

  server.registerTool('retro_finish', {
    description: `초안을 저장(save)하거나 수정 요청(revise, request 필수)을 보낸다. overwrite는 save에만 적용하고, 사용자가 명시적으로 덮어쓰라고 했을 때만 true. ${RELAY_RULES}`,
    inputSchema: {
      sessionId: z.string(),
      action: z.enum(['save', 'revise']),
      request: z.string().optional(),
      overwrite: z.boolean().optional(),
    },
  }, ({ sessionId, action, request, overwrite }) => {
    if (action === 'revise') {
      const req = request?.trim();
      if (!req) return fail('revise에는 request(고칠 점)가 필요해. 사용자가 말한 수정 요청을 그대로 넣어 줘.');
      return guarded(async () => withId(await service.finish(sessionId, { action: 'revise', request: req })));
    }
    return guarded(async () => withId(await service.finish(sessionId, { action: 'save', ...(overwrite !== undefined ? { overwrite } : {}) })));
  });

  server.registerTool('retro_status', {
    description: `진행 중인 회고 세션 목록을 보여 준다. ${RELAY_RULES}`,
    inputSchema: {},
  }, () => guarded(() => service.status()));

  return server;
}

const jsonError = (res: http.ServerResponse, code: number, message: string) => {
  if (res.headersSent) return;
  res.writeHead(code, { 'content-type': 'application/json' }).end(
    JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }),
  );
};

export function createApp(service: RetroService): http.Server {
  return http.createServer(async (req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/mcp') return jsonError(res, 404, 'Not found');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return jsonError(res, 405, 'Method not allowed.');
    }
    const server = buildServer(service);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { void transport.close(); void server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      console.error('MCP request failed:', err instanceof Error ? err.message : err);
      jsonError(res, 500, 'Internal server error');
    }
  });
}

export function main(): void {
  const config = loadConfig();
  const service = new RetroService({ config, store: new SessionStore(config.stateDir), runTurn });
  createApp(service).listen(config.port, config.bind, () => {
    console.log(`retro MCP listening on http://${config.bind}:${config.port}/mcp`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
