import type { Config } from './config.js';
import { parsePeriod } from './period.js';
import { buildContext } from './vault/context.js';
import { saveDraft } from './vault/write.js';
import { firstMessage } from './agent/prompt.js';
import type { runTurn as RunTurn } from './agent/turn.js';
import type { SessionStore } from './sessions.js';
import { AREAS, type Draft, type Reply, type Session } from './types.js';

type FinishOpts = { action: 'save'; overwrite?: boolean } | { action: 'revise'; request: string };

const SEOUL_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
/** 오늘 날짜(YYYY-MM-DD)를 호스트 시간대와 상관없이 Asia/Seoul 기준으로 만든다. */
export const seoulToday = (now: Date = new Date()): string => SEOUL_DATE.format(now);

const FIELD_LABEL: Record<string, string> = {
  done: '끝낸 것', joy: '즐거웠던 순간', regret: '이번 주 후회한 말', nextFocus: '다음 주 가장 중요한 것',
};

const numbered = (qs: string[]) => qs.map((q, i) => `${i + 1}. ${q}`).join('\n');

export function renderPreview(draft: Draft): string {
  switch (draft.kind) {
    case 'weekly': {
      const done = AREAS.filter(a => draft.done[a]?.length).map(a => `\t- ${a}: ${draft.done[a]!.join(', ')}`);
      return [
        '- **끝낸 것:**' + (done.length ? '\n' + done.join('\n') : ''),
        `- **즐거웠던 순간:** ${draft.joy}`,
        `- **이번 주 후회한 말:** ${draft.regret}`,
        `- **다음 주 가장 중요한 것:** ${draft.nextFocus}`,
      ].join('\n');
    }
    case 'document':
      return draft.markdown;
    case 'forty':
      return draft.sections.map(s => `${s.heading}\n${s.body}`).join('\n\n');
  }
}

export class RetroService {
  private config: Config;
  private store: SessionStore;
  private runTurn: typeof RunTurn;
  private now: () => string;

  constructor(deps: { config: Config; store: SessionStore; runTurn: typeof RunTurn; now?: () => string }) {
    this.config = deps.config;
    this.store = deps.store;
    this.runTurn = deps.runTurn;
    this.now = deps.now ?? (() => seoulToday());
  }

  private today(): string { return this.config.today ?? this.now(); }

  /** 같은 키(세션 id 또는 기간 key)의 호출을 프로세스 안에서 한 줄로 세운다. 앞 호출이 실패해도 다음은 돈다. */
  private locks = new Map<string, Promise<unknown>>();
  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    this.locks.set(key, tail);
    void tail.then(() => { if (this.locks.get(key) === tail) this.locks.delete(key); });
    return run;
  }

  private load(id: string): Session {
    const s = this.store.get(id);
    if (!s) throw new Error(`세션을 찾을 수 없어: ${id}`);
    return s;
  }

  private reply(s: Session, targetPath?: string): Reply {
    if (s.status === 'drafted' && s.draft) {
      const target = targetPath ?? buildContext(this.config.vaultPath, s.period, this.today(), this.config.birthday).targetPath;
      return {
        sessionId: s.id, state: 'drafted',
        display: `${renderPreview(s.draft)}\n\n저장 위치: ${target}\n\n이대로 저장할까? 고칠 점을 말해 줘.`,
      };
    }
    return { sessionId: s.id, state: 'asking', display: numbered(s.lastQuestions ?? []) };
  }

  /** 복제본에서 턴을 돌리고 성공했을 때만 저장한다(실패하면 저장된 세션은 그대로). */
  private async turn(session: Session, prompt: string): Promise<Reply> {
    const ctx = buildContext(this.config.vaultPath, session.period, this.today(), this.config.birthday);
    const work = structuredClone(session);
    const { result, agentSessionId } = await this.runTurn({ ctx, session: work, prompt, model: this.config.model });
    work.agentSessionId = agentSessionId;
    if (result.type === 'questions') {
      work.status = 'asking';
      work.lastQuestions = result.questions;
    } else {
      work.status = 'drafted';
      work.draft = result.draft;
    }
    this.store.save(work);
    return this.reply(work, ctx.targetPath);
  }

  async start(periodText: string): Promise<Reply> {
    const period = parsePeriod(periodText, this.today(), this.config.birthday);
    return this.serial(`period:${period.key}`, () => this.startLocked(period));
  }

  private async startLocked(period: Session['period']): Promise<Reply> {
    const open = this.store.findOpen(period.key);
    if (open && (open.draft || open.lastQuestions?.length)) return this.reply(open);
    // 첫 턴이 성공할 때만 저장한다(turn 이 성공 시 save). 저장된 빈 세션은 첫 턴을 다시 돌린다.
    const session = open ?? this.store.build(period);
    const ctx = buildContext(this.config.vaultPath, period, this.today(), this.config.birthday);
    if (ctx.draftTool === 'forty' && !ctx.emptySections?.length) {
      throw new Error('이미 다 채운 마흔 회고야. 손으로 쓴 노트라 덮어쓰지 않아. 더 쓰고 싶으면 노트에 직접 적어 줘.');
    }
    return this.turn(session, firstMessage(ctx));
  }

  answer(sessionId: string, answer: string): Promise<Reply> {
    return this.serial(`session:${sessionId}`, () => this.answerLocked(sessionId, answer));
  }

  private async answerLocked(sessionId: string, answer: string): Promise<Reply> {
    const s = this.load(sessionId);
    if (s.status === 'saved') throw new Error('이미 저장한 회고야. 새로 시작해 줘.');
    return this.turn(s, '사용자 답:\n' + answer);
  }

  finish(sessionId: string, opts: FinishOpts): Promise<Reply> {
    return this.serial(`session:${sessionId}`, () => this.finishLocked(sessionId, opts));
  }

  private async finishLocked(sessionId: string, opts: FinishOpts): Promise<Reply> {
    const s = this.load(sessionId);
    if (s.status === 'saved') throw new Error('이미 저장한 회고야.');
    if (s.status !== 'drafted' || !s.draft) throw new Error('아직 초안이 없어. 질문에 먼저 답해 줘.');
    if (opts.action === 'revise') return this.turn(s, '수정 요청:\n' + opts.request);

    const today = this.today();
    const ctx = buildContext(this.config.vaultPath, s.period, today, this.config.birthday);
    if (s.draft.kind !== ctx.draftTool) {
      // 초안을 만든 뒤 저장 대상이 바뀌었다(예: 그사이 마흔 회고를 다 채움). 낡은 초안은 버리고 처음부터 다시 묻는다.
      s.status = 'asking';
      s.draft = undefined;
      s.lastQuestions = undefined;
      s.agentSessionId = undefined;
      s.questionsAsked = 0;
      this.store.save(s);
      return {
        sessionId: s.id, state: 'conflict',
        display: `초안을 만든 뒤 저장 대상이 바뀌었어(${ctx.targetPath}). 이 초안은 저장하지 않았어. 같은 회고를 다시 시작하면 새로 물어볼게.`,
      };
    }
    const r = saveDraft(this.config.vaultPath, ctx, s.draft, { overwrite: opts.overwrite, today });
    if (r.ok) {
      s.status = 'saved';
      this.store.save(s);
      return { sessionId: s.id, state: 'saved', display: `저장했어: ${r.path}` };
    }
    if (r.reason === 'handwritten') {
      return { sessionId: s.id, state: 'conflict', display: `같은 이름의 노트가 이미 있어. 손으로 쓴 노트라 덮어쓰지 않아. (${r.fields.join(', ')})` };
    }
    if (r.reason === 'filled') {
      return { sessionId: s.id, state: 'conflict', display: `이미 채워진 칸: ${r.fields.join(', ')}. 덮어쓰려면 overwrite: true` };
    }
    return {
      sessionId: s.id, state: 'conflict',
      display: `초안의 칸(${r.fields.map(f => FIELD_LABEL[f] ?? f).join(', ')})에 맞는 칸을 노트에서 찾지 못했어. 아무것도 저장하지 않았어.`,
    };
  }

  status(): string {
    const open = this.store.listOpen();
    if (!open.length) return '진행 중인 회고가 없어.';
    return open.map(s => `- ${s.period.label} · ${s.status} · ${s.id}`).join('\n');
  }
}
