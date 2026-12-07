import { describe, it, expect } from 'vitest';
import type { Options, SDKMessage, McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { SYSTEM_PROMPT, firstMessage } from '../src/agent/prompt.js';
import { buildTools, runTurn, type QueryFn, type TurnResult } from '../src/agent/turn.js';
import type { RetroContext, Session, Period, DraftTool } from '../src/types.js';

const B = '1987-03-14'; // 가상의 생년월일 (RETRO_BIRTHDAY)

const week: Period = { kind: 'week', start: '2026-12-01', end: '2026-12-07', label: '2026-W49', key: 'week-2026-W49' };
const life: Period = { kind: 'life', start: B, end: '2026-12-07', label: '인생', key: 'life' };

function ctxOf(draftTool: DraftTool, extra: Partial<RetroContext> = {}): RetroContext {
  return {
    period: draftTool === 'forty' ? life : week,
    draftTool,
    sources: [{ path: 'Calendar/Days/2026-12-01.md', content: '오늘의 핵심: 리팩터링 끝내기' }],
    targetPath: 'Calendar/Days/2026-12-04.md',
    areaMap: { 'Efforts/러닝.md': ['Fitness'] },
    ...extra,
  };
}

function sessionOf(extra: Partial<Session> = {}): Session {
  return {
    id: 'sess-1', periodKey: week.key, period: week, status: 'asking', questionsAsked: 0,
    createdAt: '2026-12-07T00:00:00Z', updatedAt: '2026-12-07T00:00:00Z', ...extra,
  };
}

type Call = { name: string; arguments: Record<string, unknown> };
type FakeResult = { subtype: 'success'; is_error?: boolean; result?: string } | { subtype: 'error_max_turns' | 'error_during_execution'; errors: string[] };

/**
 * 가짜 queryFn. 넘겨받은 options.mcpServers.retro 서버에 MCP 클라이언트로 붙어
 * (모델이 하듯) 도구를 호출한 뒤 init → result 메시지를 흘린다. 실제 API 호출은 없다.
 */
function fakeQuery(calls: Call[], opts: { result?: FakeResult; seen?: { options?: Options; toolResults: unknown[]; toolNames?: string[] } } = {}): QueryFn {
  const seen = opts.seen;
  const fn = (params: { prompt: unknown; options?: Options }) => {
    async function* gen(): AsyncGenerator<SDKMessage, void> {
      const options = params.options!;
      if (seen) seen.options = options;
      const server = options.mcpServers!.retro as McpSdkServerConfigWithInstance;
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.instance.connect(serverSide);
      const client = new Client({ name: 'fake-model', version: '0' });
      await client.connect(clientSide);
      if (seen) seen.toolNames = (await client.listTools()).tools.map(t => t.name);
      yield { type: 'system', subtype: 'init', session_id: 's1' } as unknown as SDKMessage;
      for (const c of calls) {
        const r = await client.callTool(c);
        if (seen) seen.toolResults.push(r);
      }
      await client.close();
      const res = opts.result ?? { subtype: 'success' };
      yield { type: 'result', session_id: 's1', result: '', total_cost_usd: 0, ...res } as unknown as SDKMessage;
    }
    return gen();
  };
  return fn as unknown as QueryFn;
}

const textOf = (r: any): string => r.content.map((c: any) => c.text).join('');

describe('runTurn', () => {
  it('questions come back via ask_questions', async () => {
    const session = sessionOf();
    const out = await runTurn({
      ctx: ctxOf('weekly'), session, prompt: '시작', model: 'm',
      queryFn: fakeQuery([{ name: 'ask_questions', arguments: { questions: ['지난주 약속은 어떻게 됐어?', '하이라이트는?'] } }]),
    });
    expect(out).toEqual({ result: { type: 'questions', questions: ['지난주 약속은 어떻게 됐어?', '하이라이트는?'] }, agentSessionId: 's1' });
    expect(session.questionsAsked).toBe(2);
    expect(session.agentSessionId).toBe('s1');
  });

  it('ask_questions rejects beyond weekly limit of 4', async () => {
    const session = sessionOf({ questionsAsked: 3 });
    const seen = { toolResults: [] as unknown[] };
    await expect(runTurn({
      ctx: ctxOf('weekly'), session, prompt: '답', model: 'm',
      queryFn: fakeQuery([{ name: 'ask_questions', arguments: { questions: ['a?', 'b?'] } }], { seen }),
    })).rejects.toThrow();
    expect((seen.toolResults[0] as any).isError).toBe(true);
    expect(textOf(seen.toolResults[0])).toContain('submit_weekly_draft');
    expect(session.questionsAsked).toBe(3);
  });

  it('passes resume and disables builtin tools', async () => {
    const session = sessionOf({ agentSessionId: 'prev-agent' });
    const seen = { toolResults: [] as unknown[] } as { options?: Options; toolResults: unknown[]; toolNames?: string[] };
    await runTurn({
      ctx: ctxOf('weekly'), session, prompt: '답', model: 'claude-x',
      queryFn: fakeQuery([{ name: 'ask_questions', arguments: { questions: ['q?'] } }], { seen }),
    });
    const o = seen.options!;
    expect(o.resume).toBe('prev-agent');
    expect(o.tools).toHaveLength(0);
    expect(o.model).toBe('claude-x');
    expect(o.systemPrompt).toBe(SYSTEM_PROMPT);
    expect(o.allowedTools).toEqual(['mcp__retro__ask_questions', 'mcp__retro__submit_weekly_draft']);
    expect(o.settingSources).toEqual([]);
    expect(o.maxTurns).toBe(10);
    expect(Object.keys(o.mcpServers!)).toEqual(['retro']);
    expect(session.agentSessionId).toBe('s1');
  });

  it('registers only the submit tool matching draftTool', async () => {
    const seen = { toolResults: [] as unknown[] } as { toolResults: unknown[]; toolNames?: string[] };
    await runTurn({
      ctx: ctxOf('document'), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([{ name: 'ask_questions', arguments: { questions: ['q?'] } }], { seen }),
    });
    expect(seen.toolNames!.sort()).toEqual(['ask_questions', 'submit_document_draft']);
  });

  it('weekly draft comes back via submit_weekly_draft', async () => {
    const draft = { done: { Work: ['리팩터링 끝냄'], Fitness: ['러닝 3번'] }, joy: '동생이랑 산책', regret: '', nextFocus: '배포' };
    const out = await runTurn({
      ctx: ctxOf('weekly'), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([{ name: 'submit_weekly_draft', arguments: draft }]),
    });
    expect(out.result).toEqual({ type: 'draft', draft: { kind: 'weekly', ...draft } });
  });

  it('weekly draft rejects Finance as an area', async () => {
    const seen = { toolResults: [] as unknown[] };
    await expect(runTurn({
      ctx: ctxOf('weekly'), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([{ name: 'submit_weekly_draft', arguments: { done: { Finance: ['적금'] }, joy: '', regret: '', nextFocus: '' } }], { seen }),
    })).rejects.toThrow();
    expect((seen.toolResults[0] as any).isError).toBe(true);
  });

  it('document draft comes back via submit_document_draft', async () => {
    const out = await runTurn({
      ctx: ctxOf('document'), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([{ name: 'submit_document_draft', arguments: { markdown: '# 11월 돌아보기', areas: ['Family'] } }]),
    });
    expect(out.result).toEqual({ type: 'draft', draft: { kind: 'document', markdown: '# 11월 돌아보기', areas: ['Family'] } });
  });

  it('forty submit rejects unknown heading', async () => {
    const seen = { toolResults: [] as unknown[] };
    await expect(runTurn({
      ctx: ctxOf('forty', { emptySections: ['Fitness', '30대 선택'] }), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([{ name: 'submit_forty_sections', arguments: { sections: [{ heading: 'Family', body: '...' }] } }], { seen }),
    })).rejects.toThrow();
    expect((seen.toolResults[0] as any).isError).toBe(true);
  });

  it('forty submit accepts headings from emptySections', async () => {
    const out = await runTurn({
      ctx: ctxOf('forty', { emptySections: ['Fitness', '30대 선택'] }), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([{ name: 'submit_forty_sections', arguments: { sections: [{ heading: 'Fitness', body: '달리기를 시작했어.' }] } }]),
    });
    expect(out.result).toEqual({ type: 'draft', draft: { kind: 'forty', sections: [{ heading: 'Fitness', body: '달리기를 시작했어.' }] } });
  });

  it('last successful tool call wins', async () => {
    const out = await runTurn({
      ctx: ctxOf('document'), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([
        { name: 'submit_document_draft', arguments: { markdown: 'm', areas: [] } },
        { name: 'ask_questions', arguments: { questions: ['하나 더?'] } },
      ]),
    });
    expect(out.result).toEqual({ type: 'questions', questions: ['하나 더?'] });
  });

  it('throws with subtype and errors on error result', async () => {
    await expect(runTurn({
      ctx: ctxOf('weekly'), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([{ name: 'ask_questions', arguments: { questions: ['q?'] } }], { result: { subtype: 'error_max_turns', errors: ['too many'] } }),
    })).rejects.toThrow(/error_max_turns.*too many/);
  });

  it('throws on a success result flagged is_error', async () => {
    await expect(runTurn({
      ctx: ctxOf('weekly'), session: sessionOf(), prompt: 'x', model: 'm',
      queryFn: fakeQuery([{ name: 'ask_questions', arguments: { questions: ['q?'] } }], { result: { subtype: 'success', is_error: true, result: 'API Error' } }),
    })).rejects.toThrow(/is_error.*API Error/);
  });

  it('rejects a second ask_questions in the same turn', async () => {
    const session = sessionOf();
    const seen = { toolResults: [] as unknown[] };
    const out = await runTurn({
      ctx: ctxOf('weekly'), session, prompt: 'x', model: 'm',
      queryFn: fakeQuery([
        { name: 'ask_questions', arguments: { questions: ['첫 질문?'] } },
        { name: 'submit_weekly_draft', arguments: { done: {}, joy: '', regret: '', nextFocus: '' } },
        { name: 'ask_questions', arguments: { questions: ['둘째?'] } },
      ], { seen }),
    });
    expect((seen.toolResults[2] as any).isError).toBe(true);
    expect(session.questionsAsked).toBe(1);
    expect(out.result.type).toBe('draft');
  });

  it('throws when the model calls no tool', async () => {
    await expect(runTurn({
      ctx: ctxOf('weekly'), session: sessionOf(), prompt: 'x', model: 'm', queryFn: fakeQuery([]),
    })).rejects.toThrow();
  });
});

describe('buildTools', () => {
  it('exposes tool definitions whose handlers fill the sink', async () => {
    const session = sessionOf();
    const sink: { result?: TurnResult } = {};
    const { server, tools } = buildTools(ctxOf('weekly'), session, sink);
    expect(server.name).toBe('retro');
    expect(tools.map(t => t.name).sort()).toEqual(['ask_questions', 'submit_weekly_draft']);
    const ask = tools.find(t => t.name === 'ask_questions')!;
    const r = await ask.handler({ questions: ['q1?', 'q2?', 'q3?'] }, {});
    expect(r.isError).toBeFalsy();
    expect(sink.result).toEqual({ type: 'questions', questions: ['q1?', 'q2?', 'q3?'] });
    expect(session.questionsAsked).toBe(3);
    const r2 = await ask.handler({ questions: ['q4?', 'q5?'] }, {});
    expect(r2.isError).toBe(true);
    expect(session.questionsAsked).toBe(3);
  });

  it('does not cap questions for non-weekly kinds', async () => {
    const session = sessionOf({ questionsAsked: 10 });
    const sink: { result?: TurnResult } = {};
    const ask = buildTools(ctxOf('document'), session, sink).tools.find(t => t.name === 'ask_questions')!;
    expect((await ask.handler({ questions: ['q?'] }, {})).isError).toBeFalsy();
    expect(session.questionsAsked).toBe(11);
  });

  it('forty handler rejects heading outside emptySections', async () => {
    const sink: { result?: TurnResult } = {};
    const submit = buildTools(ctxOf('forty', { emptySections: ['Fun'] }), sessionOf(), sink).tools.find(t => t.name === 'submit_forty_sections')!;
    const r = await submit.handler({ sections: [{ heading: 'Family', body: 'x' }] }, {});
    expect(r.isError).toBe(true);
    expect(sink.result).toBeUndefined();
  });
});

describe('prompt', () => {
  it('system prompt forbids Finance', () => expect(SYSTEM_PROMPT).toMatch(/Finance/));

  it('system prompt names the tools and 6 areas', () => {
    for (const s of ['ask_questions', 'submit_weekly_draft', 'submit_document_draft', 'submit_forty_sections', 'Family', 'Figurehead', 'Fitness', 'Friends', 'Fun', 'Work', '반말']) {
      expect(SYSTEM_PROMPT).toContain(s);
    }
  });

  it('weekly question count is per string and step 4 is one string', () => {
    expect(SYSTEM_PROMPT).toContain('질문 개수는 ask_questions에 넘긴 문자열 개수로 센다');
    expect(SYSTEM_PROMPT).toContain('4번의 두 질문은 반드시 문자열 하나로 합쳐 묻는다');
  });

  it('system prompt keeps the per-kind flows', () => {
    for (const s of ['「10월 돌아보기」', '가족 점수', '감사·아쉬움·배움', '마흔 회고를 다 채운 뒤']) expect(SYSTEM_PROMPT).toContain(s);
    expect(SYSTEM_PROMPT).toMatch(/마흔 회고를 다 채운 뒤[^\n]*submit_document_draft/);
  });

  it('C1 birthday that continues the forty note follows the forty rules', () => {
    expect(SYSTEM_PROMPT).toMatch(/생일 회고[^\n]*마흔 회고 이어 쓰기[^\n]*submit_forty_sections/);
  });

  it('M3 forty rules keep template label lines and fill after them', () => {
    expect(SYSTEM_PROMPT).toMatch(/마흔 회고 이어 쓰기[\s\S]*템플릿 라벨 줄[^\n]*"- 감사한 것:"[^\n]*그대로 두고[^\n]*뒤에/);
    expect(SYSTEM_PROMPT).toContain('산문으로 바꾸지 않는다');
  });

  it('weekly firstMessage says to skip step 1 without a previous promise', () => {
    expect(firstMessage(ctxOf('weekly'))).toContain('- 지난주 약속: 없음 (1번 질문은 건너뛴다)');
    expect(firstMessage(ctxOf('weekly', { previousPromise: '배포' }))).toContain('- 지난주 약속: 배포');
  });

  it('firstMessage carries period, target, promise, sections, areaMap and sources', () => {
    const m = firstMessage(ctxOf('forty', {
      previousPromise: '배포 끝내기', emptySections: ['Fitness', '30대 선택'],
      sources: [{ path: 'Calendar/Days/2026-12-01.md', content: '오늘의 핵심: 리팩터링' }],
    }));
    expect(m).toContain('인생');
    expect(m).toContain('Calendar/Days/2026-12-04.md');
    expect(m).toContain('배포 끝내기');
    expect(m).toContain('30대 선택');
    expect(m).toContain('Efforts/러닝.md');
    expect(m).toContain('<source path="Calendar/Days/2026-12-01.md">');
    expect(m).toContain('오늘의 핵심: 리팩터링');
    expect(m).toContain('submit_forty_sections');
  });
});
