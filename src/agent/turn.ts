import { createSdkMcpServer, query, tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { AREAS, type Area, type Draft, type RetroContext, type Session } from '../types.js';
import { SUBMIT_TOOL, SYSTEM_PROMPT } from './prompt.js';

export type TurnResult = { type: 'questions'; questions: string[] } | { type: 'draft'; draft: Draft };
export type QueryFn = typeof import('@anthropic-ai/claude-agent-sdk').query;

const SERVER_NAME = 'retro';
const WEEKLY_QUESTION_LIMIT = 4;

const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const fail = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true });

/**
 * 이번 턴에 모델에게 줄 도구를 만든다: ask_questions + ctx.draftTool 에 맞는 submit 도구 하나.
 * 핸들러는 성공하면 sink.result 를 덮어쓴다. 한 턴에 여러 도구를 부르면 마지막으로 성공한 호출이 이긴다.
 */
export function buildTools(
  ctx: RetroContext,
  session: Session,
  sink: { result?: TurnResult },
): { server: ReturnType<typeof createSdkMcpServer>; tools: SdkMcpToolDefinition<any>[] } {
  let askedThisTurn = false; // buildTools 는 턴마다 새로 불린다
  const ask = tool(
    'ask_questions',
    '사용자에게 질문 1~3개를 한다. 호출한 뒤에는 턴을 끝내고 답을 기다린다.',
    { questions: z.array(z.string().min(1)).min(1).max(3) },
    async ({ questions }) => {
      // 한 턴에 한 번만: 두 번째 묶음은 사용자에게 보이지 않으므로 한도를 쓰지 않게 거부한다.
      if (askedThisTurn) {
        return fail('이번 턴에 이미 질문했습니다. 턴을 끝내고 답을 기다리세요.');
      }
      if (ctx.draftTool === 'weekly' && session.questionsAsked + questions.length > WEEKLY_QUESTION_LIMIT) {
        return fail(`질문 한도 ${WEEKLY_QUESTION_LIMIT}개를 넘습니다. submit_weekly_draft를 호출하세요`);
      }
      askedThisTurn = true;
      session.questionsAsked += questions.length;
      sink.result = { type: 'questions', questions };
      return ok('질문을 전달했습니다. 턴을 끝내고 답을 기다리세요.');
    },
  );

  const tools: SdkMcpToolDefinition<any>[] = [ask, submitTool(ctx, sink)];
  return { server: createSdkMcpServer({ name: SERVER_NAME, version: '1.0.0', tools }), tools };
}

function submitTool(ctx: RetroContext, sink: { result?: TurnResult }): SdkMcpToolDefinition<any> {
  const areas = z.enum(AREAS);
  const done = (draft: Draft) => {
    sink.result = { type: 'draft', draft };
    return ok('초안을 받았습니다. 턴을 끝내세요.');
  };
  switch (ctx.draftTool) {
    case 'weekly':
      return tool(
        SUBMIT_TOOL.weekly,
        '주간 회고 초안을 제출한다. done은 6F 영역별로 끝낸 것. 답이 없는 칸은 빈 문자열.',
        {
          done: z.partialRecord(areas, z.array(z.string())),
          joy: z.string(),
          regret: z.string(),
          nextFocus: z.string(),
        },
        async ({ done: d, joy, regret, nextFocus }) =>
          done({ kind: 'weekly', done: d as Partial<Record<Area, string[]>>, joy, regret, nextFocus }),
      );
    case 'document':
      return tool(
        SUBMIT_TOOL.document,
        '월간 이상 회고 문서 초안(마크다운 본문)과 등장한 6F 영역을 제출한다.',
        { markdown: z.string().min(1), areas: z.array(areas) },
        async ({ markdown, areas: a }) => done({ kind: 'document', markdown, areas: a }),
      );
    case 'forty': {
      const allowed = ctx.emptySections ?? [];
      const heading = allowed.length ? z.enum(allowed as [string, ...string[]]) : z.string();
      return tool(
        SUBMIT_TOOL.forty,
        '마흔 회고의 빈 섹션 내용을 제출한다. heading은 빈 섹션 이름 그대로.',
        { sections: z.array(z.object({ heading, body: z.string().min(1) })).min(1) },
        async ({ sections }) => {
          // 스키마(enum)와 별도로 한 번 더 검사한다: 핸들러를 직접 부르는 경로와 빈 목록 대비.
          const bad = sections.filter(s => !allowed.includes(s.heading)).map(s => s.heading);
          if (bad.length) return fail(`빈 섹션이 아닙니다: ${bad.join(', ')}. 허용: ${allowed.join(', ') || '(없음)'}`);
          return done({ kind: 'forty', sections: sections.map(s => ({ heading: s.heading, body: s.body })) });
        },
      );
    }
  }
}

/**
 * 인터뷰 한 턴을 실행한다. 파일시스템·세션 저장소는 건드리지 않는다.
 * session.questionsAsked(핸들러)와 session.agentSessionId(init 메시지)를 갱신한다. 저장은 호출자 몫.
 */
export async function runTurn(args: {
  ctx: RetroContext;
  session: Session;
  prompt: string;
  model: string;
  queryFn?: QueryFn;
}): Promise<{ result: TurnResult; agentSessionId: string }> {
  const { ctx, session, prompt, model, queryFn = query } = args;
  const sink: { result?: TurnResult } = {};
  const { server, tools } = buildTools(ctx, session, sink);

  const stream = queryFn({
    prompt,
    options: {
      model,
      systemPrompt: SYSTEM_PROMPT,
      resume: session.agentSessionId,
      mcpServers: { [SERVER_NAME]: server },
      tools: [], // 내장 파일·Bash 도구를 끈다
      allowedTools: tools.map(t => `mcp__${SERVER_NAME}__${t.name}`),
      settingSources: [],
      maxTurns: 10,
    },
  });

  let agentSessionId: string | undefined;
  let final: { subtype: string; is_error?: boolean; errors?: string[]; result?: string; session_id: string } | undefined;
  for await (const m of stream) {
    if (m.type === 'system' && m.subtype === 'init') agentSessionId = m.session_id;
    else if (m.type === 'result') final = m;
  }

  if (!final) throw new Error('에이전트 턴 실패: result 메시지가 없습니다');
  if (final.subtype !== 'success' || final.is_error) {
    const detail = final.errors?.join('; ') || final.result || '';
    throw new Error(`에이전트 턴 실패 (${final.subtype}${final.is_error ? ', is_error' : ''}): ${detail}`);
  }
  if (!sink.result) {
    throw new Error(`에이전트 턴 실패: 모델이 ask_questions/submit 도구를 호출하지 않았습니다. 응답: ${final.result ?? ''}`);
  }
  agentSessionId ??= final.session_id;
  session.agentSessionId = agentSessionId;
  return { result: sink.result, agentSessionId };
}
